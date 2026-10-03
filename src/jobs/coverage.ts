/**
 * 수확 잡(s2·cwc·github·authors)의 **커버리지** — 대상 중 가장 오래 묵은 수확이 며칠 전인가, 그리고 그것으로 정하는 회차 크기.
 *
 * 왜 있나: 회차 크기와 주기가 상수이던 동안 서재가 커지면 "한 바퀴"가 조용히 길어졌다(10-03 실측: s2 주 10편 → 한 논문이 열 주에
 * 한 번). 정본을 상한 숫자가 아니라 **목표 최대 나이**로 두고, 회차 크기는 실행 때 대상 수로 계산한다(사용자 결정 10-03 —
 * "상한 × 주기 ≥ 대상 수"). 같은 사실을 운영 화면(/status/jobs 범위 줄)과 홈 경보(수확 지연)가 읽는다.
 *
 * 술어 한 벌: 대상·시각의 정의는 각 수확기의 선택 술어와 **같은 모양**이다(어긋나면 화면이 거짓말한다). 회차 크기를 정하는
 * countTargets와 화면의 loadCoverage가 같은 targetFacts를 부른다 — 두 벌이면 "대상 95"인데 회차는 다른 수로 나눈다.
 * 서버 모듈이다(drizzle·수확기 대상 함수) — 클라 컴포넌트는 view.ts가 일수로 풀어 준 JobRowView.coverage만 본다.
 */
import { count, inArray, isNotNull, min } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, papers, repoStats } from "@/db/schema";
import { githubBatchLimit, githubTargets } from "@/ingest/github";
import { authorProfileTargets } from "@/ingest/harvest";

/** 수확 잡의 목표 최대 나이(일) — 어떤 대상도 이보다 오래 묵지 않는다. 회차 크기 = ⌈대상 ÷ 목표⌉(매일 한 회차). 상수가 아니라
 *  목표가 정본인 이유: 상한 숫자는 서재가 커지면 조용히 뜻을 잃는다(10-03: s2 주 10편 = 한 논문 열 주에 한 번). 균등 정책
 *  (Cho & Garcia-Molina 2003 — 평균 신선도에서 비례 정책을 이긴다)이라 대상마다 같은 목표. 예산이 수요에 못 미칠 때(√배분,
 *  arXiv 2001.11500)는 아직 멀다 — 그때는 achievableDays가 알려 준다. */
export const TARGET_MAX_AGE_DAYS = { s2: 10, cwc: 7, github: 4, authors: 7 } as const;
export type CoverageJob = keyof typeof TARGET_MAX_AGE_DAYS;
export const COVERAGE_JOBS = Object.keys(TARGET_MAX_AGE_DAYS) as CoverageJob[];

export type Coverage = {
  job: CoverageJob;
  targets: number;
  oldestAt: Date | null;
  /** 한 번도 수확 안 된 대상 수. */
  never: number;
  targetDays: number;
  roundSize: number;
  /** 회차당 외부 예산(github만 — 무인증 레이트 한도). */
  budget: number | null;
  achievableDays: number;
};

const DAY = 86_400_000;

/** 매일 한 회차일 때 목표 안에 대상 전부를 도는 회차 크기. 대상이 0이어도 1 — 회차 크기 0은 수확기에 "아무것도 하지 마"다. */
export function roundSizeFor(targets: number, targetDays: number): number {
  return Math.max(1, Math.ceil(targets / targetDays));
}

/** 예산으로 실제 지킬 수 있는 최대 나이(일). 예산이 없으면 목표 그대로, 있으면 한 바퀴에 드는 날수와 목표 중 큰 쪽. */
export function achievableDaysFor(targets: number, targetDays: number, budget: number | null): number {
  if (budget == null) return targetDays;
  return Math.max(targetDays, Math.ceil(targets / budget));
}

/** 지연 판정 — 가장 오래된 수확이 목표의 두 배를 넘었을 때만 stale(한 회차 실패·하루 밀림은 경보가 아니다). 수확 기록이 없는
 *  대상(never)은 지연으로 세지 않는다: 수확기는 미수확을 먼저 뽑으므로(`nulls first`·repo_stats 행 없음 먼저) never가 오래 남는
 *  것은 예산 부족뿐이고 그것은 achievableDays가 보인다. 새 설치·수확 직전에 경보가 뜨면 안 된다(10-03 리뷰). */
export function coverageState(c: Coverage, now: Date): "ok" | "stale" {
  if (c.oldestAt == null) return "ok";
  return now.getTime() - c.oldestAt.getTime() > 2 * c.targetDays * DAY ? "stale" : "ok";
}

type Facts = { targets: number; oldestAt: Date | null; never: number };

/** 잡 하나의 대상 수·가장 오래된 수확 시각·미수확 수 — 집계 질의 1~2개(행을 다 읽지 않는다). */
async function targetFacts(db: Db, job: CoverageJob): Promise<Facts> {
  switch (job) {
    case "s2": {
      // 출처: src/ingest/harvest.ts harvestBatch(where s2_id is not null · s2_fetched_at asc nulls first). 폴백 논문(s2 없음·arxiv
      // 있음)은 세지 않는다 — fillS2ForFallbackPapers가 따로 돌고, 채워지면 s2_id가 생겨 여기 합류한다.
      const [r] = await db
        .select({ targets: count(), fetched: count(papers.s2FetchedAt), oldestAt: min(papers.s2FetchedAt) })
        .from(papers)
        .where(isNotNull(papers.s2Id));
      return { targets: r.targets, oldestAt: r.oldestAt ?? null, never: r.targets - r.fetched };
    }
    case "cwc": {
      // 출처: src/ingest/harvest-cwc.ts harvestCwcBatch(where arxiv_id is not null · cwc_fetched_at asc nulls first).
      const [r] = await db
        .select({ targets: count(), fetched: count(papers.cwcFetchedAt), oldestAt: min(papers.cwcFetchedAt) })
        .from(papers)
        .where(isNotNull(papers.arxivId));
      return { targets: r.targets, oldestAt: r.oldestAt ?? null, never: r.targets - r.fetched };
    }
    case "github": {
      // 출처: src/ingest/github.ts harvestGithubStats(대상 = githubTargets · repo_stats 행 없음 = 미수확 · fetched_at 오래된 순).
      const keys = await githubTargets(db);
      if (keys.length === 0) return { targets: 0, oldestAt: null, never: 0 };
      const [r] = await db
        .select({ fetched: count(), oldestAt: min(repoStats.fetchedAt) })
        .from(repoStats)
        .where(inArray(repoStats.repoKey, keys));
      return { targets: keys.length, oldestAt: r.oldestAt ?? null, never: keys.length - r.fetched };
    }
    case "authors": {
      // 출처: src/ingest/harvest.ts harvestAuthorProfiles(대상 = authorProfileTargets · 성공 시 author_fetched_at 기록).
      const ids = [...(await authorProfileTargets(db)).keys()];
      if (ids.length === 0) return { targets: 0, oldestAt: null, never: 0 };
      const [r] = await db
        .select({ fetched: count(authors.authorFetchedAt), oldestAt: min(authors.authorFetchedAt) })
        .from(authors)
        .where(inArray(authors.id, ids));
      return { targets: ids.length, oldestAt: r.oldestAt ?? null, never: ids.length - r.fetched };
    }
  }
}

/** 회차 크기 계산용 대상 수 — loadCoverage와 같은 술어(targetFacts 한 벌). */
export async function countTargets(db: Db, job: CoverageJob): Promise<number> {
  return (await targetFacts(db, job)).targets;
}

/** loadCoverage 결과를 프로세스 안에 들고 있는 시간 — 데몬 비싼 셈 캐시(state.ts WORK_CACHE_TTL_MS 5분)와 같은 값·같은 이유.
 *  github·authors의 대상 함수가 paper_repos·저자 전 행을 읽어(topAuthors) 홈 요청·30초 새로고침마다 돌리기엔 비싸고, 수확은 하루
 *  한 회차라 5분 늦은 범위 줄·경보는 뜻이 같다. 홈 경보와 /status/jobs가 같은 캐시를 쓴다. 회차 크기(countTargets)는 캐시를
 *  거치지 않는다 — 수확 회차는 그 순간의 대상 수로 나눈다. */
export const COVERAGE_CACHE_TTL_MS = 5 * 60_000;
type CoverageCache = { at: Date; value: Record<CoverageJob, Coverage> };
/** db 객체별 한 칸 — 실전은 싱글턴 하나라 사실상 모듈 변수 한 칸이고, 테스트는 PGlite를 테스트마다 새로 만들어 서로 새지 않는다. */
let coverageCache = new WeakMap<Db, CoverageCache>();

/** 캐시를 비운다(테스트·수동 확인용). */
export function resetCoverageCache(): void {
  coverageCache = new WeakMap();
}

/** 네 잡의 커버리지 — 순서대로(웹 풀을 한 요청이 여럿 잡지 않게, 저장소의 직렬 읽기 관례). 센 지 COVERAGE_CACHE_TTL_MS 안이면
 *  캐시를 돌려준다(fresh = 무시하고 다시 센다). now는 캐시 나이 기준일 뿐 — 나이·지연은 읽는 쪽이 coverageState·일수로 계산한다
 *  (사실과 판정을 한 곳에 섞지 않는다). 실패는 캐시에 담지 않는다(던진 그대로 — 호출부가 격리한다). */
export async function loadCoverage(
  db: Db, opts: { now?: Date; fresh?: boolean } = {},
): Promise<Record<CoverageJob, Coverage>> {
  const now = opts.now ?? new Date();
  const hit = coverageCache.get(db);
  if (!opts.fresh && hit != null) {
    const age = now.getTime() - hit.at.getTime();
    if (age >= 0 && age < COVERAGE_CACHE_TTL_MS) return hit.value;
  }
  const out = {} as Record<CoverageJob, Coverage>;
  for (const job of COVERAGE_JOBS) {
    const f = await targetFacts(db, job);
    const targetDays = TARGET_MAX_AGE_DAYS[job];
    const budget = job === "github" ? githubBatchLimit() : null;
    out[job] = {
      job, ...f, targetDays,
      roundSize: roundSizeFor(f.targets, targetDays),
      budget,
      achievableDays: achievableDaysFor(f.targets, targetDays, budget),
    };
  }
  coverageCache.set(db, { at: now, value: out });
  return out;
}
