// GitHub 직접 측정(07-17i) — 혜성 채널의 CWC 의존 탈피(사용자 결정).
//   대상 = 공식 레포 ∪ 논문별 최다 스타 레포(distinct owner/name — 실측 105개).
//   저장 = repo_stats 2점 롤링 창: starsPerHour = (stars−prevStars)/경과시간(직전 두 관측 사이의 평균 — 10-03부터 목표 최대 나이
//   4일(src/jobs/coverage.ts)이라 대개 며칠 평균 속도).
//   이력 = repo_star_history에 수확 한 번 = 한 점(10-03 — 24시간 안의 재관측은 점 없음, history-gap.ts).
//   레이트: 무인증 60/h(IP) — 회당 상한 + 응답 X-RateLimit-Remaining < 임계면 조기 중단(stale-first라
//   다음 주기가 이어받는다). GITHUB_TOKEN(.env.local, 선택) 있으면 5,000/h — 전량 1회에 순환.

import { asc, eq, max } from "drizzle-orm";
import { paperRepos, repoStarHistory, repoStats } from "@/db/schema";
import type { Db } from "@/db/client";
import { dueForPoint } from "./history-gap";

const GH_UA = "PaperWiki/0.1 (personal research library)";
/** 요청 한 건의 시간 상한(ms). */
const GH_TIMEOUT_MS = 30_000;
/** 남은 레이트가 이 값 미만이면 중단 — 같은 IP의 다른 용무(사용자 브라우징 등) 예산을 남긴다. */
export const RATE_STOP_THRESHOLD = 5;
/** 회전 최소 창(ms) — 이보다 짧은 재실행은 0-창 발산 방지를 위해 현재값만 갱신.
 *  이력 점 간격(24시간)은 별개 — history-gap.ts의 MIN_POINT_GAP_MS(cwc 수확과 한 벌). */
const MIN_WINDOW_MS = 3600_000;

export type GhRepoInfo = { stars: number; pushedAt: string | null; rateRemaining: number | null };
/** 레포가 사라졌다는 확정(404 삭제·451 법적 차단) — 다시 두드려도 같다. null(일시 실패)과 가른다. */
export type GhRepoGone = { gone: true };
export type GithubDeps = { fetchRepo: (repoKey: string) => Promise<GhRepoInfo | GhRepoGone | null> };
/** points = 이번 회차에 repo_star_history에 더한 점 수(24시간 안의 재관측은 done에만 센다).
 *  gone = 사라진 레포(시도 시각만 찍음) · skipped = 일시 실패(403 레이트·5xx·네트워크 — 시각 그대로). */
export type GithubReport = {
  targets: number; done: number; skipped: number; gone: number; rateStopped: boolean; rateRemaining: number | null; points: number;
};

/** GitHub REST로 레포 1개 조회. 404·451은 { gone: true }(결정적), 그 밖의 오류(403 레이트·5xx·네트워크·본문 불량)는
 *  null(일시적 — 호출부 스킵). 토큰은 선택(무인증 60/h·토큰 5,000/h). */
export async function ghFetchRepo(repoKey: string): Promise<GhRepoInfo | GhRepoGone | null> {
  const headers: Record<string, string> = { "User-Agent": GH_UA, Accept: "application/vnd.github+json" };
  const token = process.env.GITHUB_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    // 30초 상한 — 응답 없는 연결이 회차(= 데몬 전체)를 붙잡지 않게. 시간 초과도 fetch가 던져 아래 null(일시 실패 — 건너뜀)로 간다.
    res = await fetch(`https://api.github.com/repos/${repoKey}`, { headers, signal: AbortSignal.timeout(GH_TIMEOUT_MS) });
  } catch {
    return null;
  }
  const remaining = Number(res.headers.get("x-ratelimit-remaining"));
  if (res.status === 404 || res.status === 451) return { gone: true };
  if (!res.ok) return null;
  const j = (await res.json()) as { stargazers_count?: number; pushed_at?: string | null };
  if (typeof j.stargazers_count !== "number") return null;
  return { stars: j.stargazers_count, pushedAt: j.pushed_at ?? null, rateRemaining: Number.isFinite(remaining) ? remaining : null };
}

type SnapshotRow = { stars: number; fetchedAt: Date; prevStars: number | null; prevFetchedAt: Date | null; starsPerHour: number | null };

/** 2점 롤링 회전(순수): 기존 스냅숏 + 새 관측 → 새 행 값.
 *  기존 없음=부트스트랩(velocity null). 창<1h=현재값만 갱신(prev·velocity 유지). 그 외=회전+속도 계산. */
export function rotateSnapshot(existing: SnapshotRow | null, stars: number, now: Date): SnapshotRow {
  if (!existing) {
    return { stars, fetchedAt: now, prevStars: null, prevFetchedAt: null, starsPerHour: null };
  }
  const dtMs = now.getTime() - existing.fetchedAt.getTime();
  if (dtMs < MIN_WINDOW_MS) {
    return { ...existing, stars, fetchedAt: existing.fetchedAt }; // 현재 스타만 갱신·창 유지
  }
  const perHour = (stars - existing.stars) / (dtMs / 3600_000);
  return { stars, fetchedAt: now, prevStars: existing.stars, prevFetchedAt: existing.fetchedAt, starsPerHour: perHour };
}

/** 측정 대상 repoKey 목록: 공식 레포 ∪ 논문별 최다 스타 레포(distinct). */
export async function githubTargets(db: Db): Promise<string[]> {
  const rows = await db
    .select({ paperId: paperRepos.paperId, owner: paperRepos.owner, name: paperRepos.name, stars: paperRepos.stars, isOfficial: paperRepos.isOfficial })
    .from(paperRepos);
  const keys = new Set<string>();
  const topByPaper = new Map<string, { key: string; stars: number }>();
  for (const r of rows) {
    if (!r.owner || !r.name) continue;
    const key = `${r.owner}/${r.name}`;
    if (r.isOfficial) keys.add(key);
    const cur = topByPaper.get(r.paperId);
    if (!cur || (r.stars ?? 0) > cur.stars) topByPaper.set(r.paperId, { key, stars: r.stars ?? 0 });
  }
  for (const t of topByPaper.values()) keys.add(t.key);
  return [...keys];
}

/** 배치 수확: stale-first(repo_stats 미보유 → 오래된 순)로 limit개. 레이트 임계 미만이면 조기 중단.
 *  now = 테스트 주입용(생략하면 레포마다 그 순간의 시각 — 기존 동작). */
export async function harvestGithubStats(db: Db, deps: GithubDeps, limit: number, now?: Date): Promise<GithubReport> {
  const targets = await githubTargets(db);
  const statRows = await db.select().from(repoStats).orderBy(asc(repoStats.fetchedAt));
  const fetchedAtOf = new Map(statRows.map((r) => [r.repoKey, r.fetchedAt.getTime()] as const));
  const ordered = [...targets].sort((a, b) => (fetchedAtOf.get(a) ?? -Infinity) - (fetchedAtOf.get(b) ?? -Infinity));
  // 레포별 마지막 이력 점 — 루프 안에서 레포마다 묻지 않도록 한 번에 읽는다.
  const lastPointRows = await db
    .select({ repoKey: repoStarHistory.repoKey, last: max(repoStarHistory.observedAt) })
    .from(repoStarHistory)
    .groupBy(repoStarHistory.repoKey);
  const lastPointOf = new Map(lastPointRows.map((r) => [r.repoKey, r.last] as const));

  const report: GithubReport = { targets: targets.length, done: 0, skipped: 0, gone: 0, rateStopped: false, rateRemaining: null, points: 0 };
  for (const key of ordered.slice(0, Math.max(0, limit))) {
    const info = await deps.fetchRepo(key);
    if (!info) { report.skipped++; continue; } // 일시 실패 — 시각을 안 찍어 다음 회차가 다시 머리에서 집는다
    if ("gone" in info) {
      // 사라진 레포(404·451) — 시도 시각을 찍어 stale-first 머리에서 뺀다(cwc 미발견 분기와 같은 뜻). 안 찍으면 매 회차
      // 머리 자리를 먹고 커버리지의 "가장 오래된 수확"을 붙잡는다. gone_at을 찍고 속도·prev를 비운다 — 별은 기존 값 그대로,
      // 행이 없으면 한 번도 못 본 사라진 레포라 별 0으로 넣는다(0은 "모름"의 자리표시가 아니라 "없다"). 이력 점은 남기지 않는다.
      // 속도를 비우는 이유: 사라진 레포에 지난 속도가 남으면 지도가 아직 크는 혜성으로 읽는다.
      const at = now ?? new Date();
      const cleared = { fetchedAt: at, goneAt: at, starsPerHour: null, prevStars: null, prevFetchedAt: null };
      await db
        .insert(repoStats)
        .values({ repoKey: key, stars: 0, ...cleared })
        .onConflictDoUpdate({ target: repoStats.repoKey, set: cleared });
      report.gone++;
      continue;
    }
    report.rateRemaining = info.rateRemaining;
    const at = now ?? new Date(); // 스냅숏 회전과 이력 점이 같은 시각을 쓴다
    const [existing] = await db.select().from(repoStats).where(eq(repoStats.repoKey, key));
    // 사라졌다 돌아온 레포(gone_at 있음)는 부트스트랩으로 다룬다(속도·prev null) — 기존 창은 별 0(한 번도 못 본 사라진 레포)
    // 이거나 사라지기 전에 멈춘 값이라, 거기서 회전하면 (N−0)/dt·(N−옛 별)/긴 dt가 튀어 지도의 혜성 상위 20%에 거짓으로 든다.
    const next = rotateSnapshot(existing && existing.goneAt == null ? existing : null, info.stars, at);
    const seen = { pushedAt: info.pushedAt ? new Date(info.pushedAt) : null, goneAt: null };
    await db
      .insert(repoStats)
      .values({ repoKey: key, ...next, ...seen })
      .onConflictDoUpdate({
        target: repoStats.repoKey,
        set: { ...next, ...seen },
      });
    if (dueForPoint(lastPointOf.get(key), at)) {
      // onConflictDoNothing — 같은 시각 pk 충돌(이론상) 방어. 2점 창과 달리 덮어쓰지 않고 덧붙이기만 한다.
      const added = await db
        .insert(repoStarHistory)
        .values({ repoKey: key, observedAt: at, stars: info.stars })
        .onConflictDoNothing()
        .returning({ repoKey: repoStarHistory.repoKey });
      report.points += added.length;
    }
    report.done++;
    if (info.rateRemaining != null && info.rateRemaining < RATE_STOP_THRESHOLD) {
      report.rateStopped = true;
      break;
    }
  }
  // 잔여 대상 수 로그용 — 리포트의 targets−(기존 최신 포함 처리분)으로 호출부가 판단.
  return report;
}

/** 수확 잡(github)·수동 배치용 회당 상한: 토큰 있으면 전량(대상 105 규모), 없으면 무인증 60/h 예산 안에서 50. */
export function githubBatchLimit(): number {
  return process.env.GITHUB_TOKEN ? 500 : 50;
}
