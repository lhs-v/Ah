/**
 * 수확 잡(s2·cwc·github·authors)의 **커버리지** — 대상 중 가장 오래 묵은 수확이 며칠 전인가, 목표를 크게 넘긴 대상이 몇인가,
 * 그리고 그것으로 정하는 회차 크기.
 *
 * 왜 있나: 회차 크기와 주기가 상수이던 동안 서재가 커지면 "한 바퀴"가 조용히 길어졌다(10-03 실측: s2 주 10편 → 한 논문이 열 주에
 * 한 번). 정본을 상한 숫자가 아니라 **목표 최대 나이**로 두고, 회차 크기는 실행 때 대상 수로 계산한다(사용자 결정 10-03 —
 * "상한 × 주기 ≥ 대상 수"). 같은 사실을 운영 화면(/status/jobs 범위 줄)과 홈 경보(수확 지연)가 읽는다.
 *
 * 술어 한 벌: 대상·시각의 정의는 각 수확기의 선택 술어와 **같은 모양**이다(어긋나면 화면이 거짓말한다). 회차 크기를 정하는
 * countTargets와 화면의 loadCoverage가 같은 targetFacts를 부른다 — 두 벌이면 "대상 95"인데 회차는 다른 수로 나눈다.
 * 서버 모듈이다(drizzle·수확기 대상 함수) — 클라 컴포넌트는 view.ts가 일수로 풀어 준 JobRowView.coverage만 본다.
 */
import { and, count, inArray, isNotNull, isNull, lt, min, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, papers, repoStats } from "@/db/schema";
import { githubBatchLimit, githubTargets } from "@/ingest/github";
import { authorProfileTargets, s2DueWhere } from "@/ingest/harvest";

/** 수확 잡의 목표 최대 나이(일) — 어떤 대상도 이보다 오래 묵지 않는다. 네 잡 모두 매일 한 회차에 회차 크기 = ⌈대상 × 주기 ÷
 *  목표⌉다(authors는 10-04부터 — 전에는 7일마다 대상 전원을 한 회차에 돌았다). 상수가 아니라 목표가 정본인 이유: 상한 숫자는
 *  서재가 커지면 조용히 뜻을 잃는다(10-03: s2 주 10편 = 한 논문 열 주에 한 번). 균등 정책(Cho & Garcia-Molina 2003 — 평균
 *  신선도에서 비례 정책을 이긴다)이라 대상마다 같은 목표. 예산이 수요에 못 미칠 때(√배분, arXiv 2001.11500)는 아직 멀다 —
 *  그때는 achievableDays가 알려 준다.
 *  cwc가 14인 이유(사용자 결정 10-05, 종전 7): 리더보드 순위는 며칠 단위로 바뀌지 않는다 — 목표를 두 배로 늘려 요청이 절반이다
 *  (회차 크기는 roundSizeFor가 따라 준다: 96편이면 매일 7편).
 *  authors가 21인 이유(사용자 결정 2026-12-02, 종전 7): 저자 지표(h-index·인용 수)와 논문 목록은 몇 주 단위로 바뀐다. 대상이 785명으로
 *  늘어 7일이면 매일 113명인데, 회차가 S2 거절로 일부씩 못 받아 7일을 넘겼거나 못 받은 저자가 41%였다 — 대상을 줄이는 안(서재 3편을
 *  셀 때 팀 보고서 빼기)은 Demis Hassabis(서재 5편 중 4편이 팀 보고서)처럼 중요한 저자까지 빼서, 대상은 그대로 두고 목표를 세 배로
 *  했다(매일 38명 · 받는 양 3분의 1). S2 거절은 대부분 논문 계량 회차에서 나므로 이것으로 크게 줄지는 않는다. */
export const TARGET_MAX_AGE_DAYS = { s2: 10, cwc: 14, github: 4, authors: 21 } as const;
export type CoverageJob = keyof typeof TARGET_MAX_AGE_DAYS;
export const COVERAGE_JOBS = Object.keys(TARGET_MAX_AGE_DAYS) as CoverageJob[];

export type Coverage = {
  job: CoverageJob;
  targets: number;
  oldestAt: Date | null;
  /** 한 번도 수확 안 된 대상 수. */
  never: number;
  /** 수확 시각이 now − 2 × 목표보다 이른 대상 수(never는 세지 않는다 — 수확 시각이 없다). */
  stale: number;
  targetDays: number;
  /** 매일 한 회차 기준 회차 크기(실제 회차는 정책 주기를 곱한다 — 러너). */
  roundSize: number;
  /** 회차당 외부 예산(github만 — 무인증 레이트 한도). */
  budget: number | null;
  achievableDays: number;
};

const DAY = 86_400_000;

/** 목표 안에 대상 전부를 도는 회차 크기 — intervalDays마다 한 회차면 한 회차가 그 날수만큼의 몫을 진다. 대상이 0이어도 1 —
 *  회차 크기 0은 수확기에 "아무것도 하지 마"다. */
export function roundSizeFor(targets: number, targetDays: number, intervalDays: number = 1): number {
  return Math.max(1, Math.ceil((targets * intervalDays) / targetDays));
}

/** 실제로 지킬 수 있는 최대 나이(일)와 그 원인. 한 회차 = 회차 크기(roundSizeFor)를 예산으로 자른 것,
 *  한 바퀴 = ⌈대상 ÷ 한 회차⌉ 회차 × 주기(intervalDays마다 한 회차). achievableDays = 목표와 한 바퀴 중 큰 쪽.
 *  budgetBound = 예산이 실제로 회차를 잘랐다(budget 있음 ∧ 회차 크기 > budget) — 화면이 "예산으로는"과 "지금 주기로는"을
 *  가르는 근거다. 매일 한 회차(주기 1)면 예산에 안 묶인 잡의 한 바퀴는 언제나 목표 안이다(회차 크기 = ⌈대상 ÷ 목표⌉). 주기가
 *  길면 회차가 그 몫을 지되 회차 사이 간격만큼 나이가 계단으로 늘어(목표 10·주기 3이면 4회차 × 3 = 12일) 목표를 넘을 수 있다. */
export function coverageCycle(
  targets: number, targetDays: number, budget: number | null, intervalDays: number = 1,
): { achievableDays: number; budgetBound: boolean } {
  const wanted = roundSizeFor(targets, targetDays, intervalDays);
  const perRound = budget != null && wanted > budget ? budget : wanted;
  const budgetBound = perRound !== wanted;
  const cycleDays = Math.ceil(targets / perRound) * intervalDays;
  return { achievableDays: Math.max(targetDays, cycleDays), budgetBound };
}

/** 화면·경보의 "N일 전" — 올림이다: "N일 전"은 N일까지 묵었다는 뜻이라, 두 배를 넘긴 대상이 글에서도 목표의 두 배보다 크게
 *  보인다(내림이면 20.5일이 "20일 전"으로 읽혀 목표 10일의 두 배를 안 넘긴 것처럼 보인다). 범위 줄과 홈 경보가 이 한 벌을 쓴다. */
export function ageDays(at: Date, now: Date): number {
  return Math.max(0, Math.ceil((now.getTime() - at.getTime()) / DAY));
}

/** 지연이라 부르는 최소 대상 수·비율(1/10). */
const STALE_MIN = 2;
const STALE_SHARE = 10;

/**
 * 지연 판정 — 목표의 두 배를 넘긴 대상이 **2개 이상이고 대상의 1/10 이상**일 때만 stale. "가장 오래된 하나"로 판정하지 않는
 * 이유: 뒤처진 대상(일시 실패가 이어져 수확 시각이 멈춘 대상 등)은 늘 몇 개 있을 수 있다 — 하나로 판정하면 경보가 꺼지지
 * 않는다. 지연 경보는 "수확 자체가 멈췄다"의 신호여야 한다.
 * 미수확(never)은 세지 않는다 — 수확 시각이 없어 얼마나 묵었는지 모르고, 새 설치·수확 직전에 경보가 뜨면 안 된다. 결정적 실패
 * 대상(삭제된 레포·S2에서 사라진 논문·저자 — 404 등)은 10-04부터 수확기가 시도 시각을 찍어(cwc 미발견 분기와 같은 모양) never로
 * 남지 않고 `nulls first` 머리도 먹지 않는다. 일시 실패(429·5xx·네트워크)는 시각을 안 찍는다. 예산 부족은 achievableDays가 보인다.
 */
export function coverageState(c: Coverage): "ok" | "stale" {
  return c.stale >= STALE_MIN && c.stale * STALE_SHARE >= c.targets ? "stale" : "ok";
}

type Facts = { targets: number; oldestAt: Date | null; never: number; stale: number };

/** 잡 하나의 대상 수·가장 오래된 수확 시각·미수확 수·지연 수 — 집계 질의 1~2개(행을 다 읽지 않는다). 지연 수는 같은 집계의
 *  filter 한 칸(cutoff = now − 2 × 목표, 비교값은 컬럼 인코더로 묶는다 — lt). */
async function targetFacts(db: Db, job: CoverageJob, now: Date): Promise<Facts> {
  const cutoff = new Date(now.getTime() - 2 * TARGET_MAX_AGE_DAYS[job] * DAY);
  const staleOf = (cond: SQL) => sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
  switch (job) {
    case "s2": {
      // 출처: src/ingest/harvest.ts harvestBatch(where s2_id is not null · s2_fetched_at asc nulls first). 폴백 논문(s2 없음·arxiv
      // 있음)은 세지 않는다 — fillS2ForFallbackPapers가 따로 돌고, 채워지면 s2_id가 생겨 여기 합류한다.
      const [r] = await db
        .select({
          targets: count(), fetched: count(papers.s2FetchedAt), oldestAt: min(papers.s2FetchedAt),
          stale: staleOf(lt(papers.s2FetchedAt, cutoff)),
        })
        .from(papers)
        .where(isNotNull(papers.s2Id));
      return { targets: r.targets, oldestAt: r.oldestAt ?? null, never: r.targets - r.fetched, stale: r.stale };
    }
    case "cwc": {
      // 출처: src/ingest/harvest-cwc.ts harvestCwcBatch(where arxiv_id is not null · cwc_fetched_at asc nulls first).
      const [r] = await db
        .select({
          targets: count(), fetched: count(papers.cwcFetchedAt), oldestAt: min(papers.cwcFetchedAt),
          stale: staleOf(lt(papers.cwcFetchedAt, cutoff)),
        })
        .from(papers)
        .where(isNotNull(papers.arxivId));
      return { targets: r.targets, oldestAt: r.oldestAt ?? null, never: r.targets - r.fetched, stale: r.stale };
    }
    case "github": {
      // 출처: src/ingest/github.ts harvestGithubStats(대상 = githubTargets · repo_stats 행 없음 = 미수확 · fetched_at 오래된 순).
      const keys = await githubTargets(db);
      if (keys.length === 0) return { targets: 0, oldestAt: null, never: 0, stale: 0 };
      const [r] = await db
        .select({ fetched: count(), oldestAt: min(repoStats.fetchedAt), stale: staleOf(lt(repoStats.fetchedAt, cutoff)) })
        .from(repoStats)
        .where(inArray(repoStats.repoKey, keys));
      return { targets: keys.length, oldestAt: r.oldestAt ?? null, never: keys.length - r.fetched, stale: r.stale };
    }
    case "authors": {
      // 출처: src/ingest/harvest.ts harvestAuthorProfiles(대상 = authorProfileTargets · author_fetched_at 오래된 순(null 먼저) ·
      // 받은 저자·S2가 모르는 저자(한 명 조회도 404) 시 author_fetched_at 기록 — 묶음 수확 2026-11-25).
      const ids = [...(await authorProfileTargets(db)).keys()];
      if (ids.length === 0) return { targets: 0, oldestAt: null, never: 0, stale: 0 };
      const [r] = await db
        .select({
          fetched: count(authors.authorFetchedAt), oldestAt: min(authors.authorFetchedAt),
          stale: staleOf(lt(authors.authorFetchedAt, cutoff)),
        })
        .from(authors)
        .where(inArray(authors.id, ids));
      return { targets: ids.length, oldestAt: r.oldestAt ?? null, never: ids.length - r.fetched, stale: r.stale };
    }
  }
}

/** 회차 크기 계산용 대상 수 — loadCoverage와 같은 술어(targetFacts 한 벌). */
export async function countTargets(db: Db, job: CoverageJob): Promise<number> {
  return (await targetFacts(db, job, new Date())).targets;
}

/** 회차 대상이 되는 수확 시각의 문턱 = now − 목표 최대 나이(2026-10-25 후속 5). 이보다 먼저 수확한(또는 미수확) 대상만 회차가 집는다 —
 *  지연(stale) 판정의 2 × 목표와 다른 칸이다(지연 = "수확이 멈췄다" 경보, 이것 = "이제 다시 받을 때"). */
export function dueCutoff(job: CoverageJob, now: Date): Date {
  return new Date(now.getTime() - TARGET_MAX_AGE_DAYS[job] * DAY);
}

/**
 * 지금 회차 대상인 수(2026-10-25 후속 5) — 목표 최대 나이를 넘긴(또는 한 번도 안 받은) 대상. 수확 잡 hasWork(s2·authors)가 이것을 쓰고,
 * 수확기 선택과 **같은 술어**다: s2 = harvest.ts s2DueWhere(harvestBatch의 where 그 자체) · authors = authorProfileTargets ∩
 * (author_fetched_at null ∨ < 문턱)(harvestAuthorProfiles의 authorDue와 같은 뜻 — 그쪽은 시각을 JS로 정렬하므로 JS 술어). 종전 hasWork는
 * 신선도와 무관한 전수(authors)·intervalDays 기준 낡음(s2)이라 "할 일 있음"이 사실상 늘 참이었다.
 */
export async function countDueTargets(db: Db, job: "s2" | "authors", now: Date = new Date()): Promise<number> {
  const cutoff = dueCutoff(job, now);
  if (job === "s2") {
    const [r] = await db.select({ n: count() }).from(papers).where(s2DueWhere(cutoff));
    return r.n;
  }
  const ids = [...(await authorProfileTargets(db)).keys()];
  if (ids.length === 0) return 0;
  const [r] = await db
    .select({ n: count() })
    .from(authors)
    .where(and(inArray(authors.id, ids), or(isNull(authors.authorFetchedAt), lt(authors.authorFetchedAt, cutoff))));
  return r.n;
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
 *  캐시를 돌려준다(fresh = 무시하고 다시 센다). now는 캐시 나이와 지연 수의 기준 시각이다(5분 캐시라 지연 수도 최대 5분 묵는다 —
 *  2 × 목표 일 단위 판정에는 뜻이 같다). 실패는 캐시에 담지 않는다(던진 그대로 — 호출부가 격리한다). */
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
    const f = await targetFacts(db, job, now);
    const targetDays = TARGET_MAX_AGE_DAYS[job];
    const budget = job === "github" ? githubBatchLimit() : null;
    out[job] = {
      job, ...f, targetDays,
      roundSize: roundSizeFor(f.targets, targetDays),
      budget,
      // 매일 한 회차 기준 — 캐시라 잡의 주기를 모른다. 화면(view.ts coverageViewOf)이 유효 주기로 다시 계산한다.
      achievableDays: coverageCycle(f.targets, targetDays, budget).achievableDays,
    };
  }
  coverageCache.set(db, { at: now, value: out });
  return out;
}
