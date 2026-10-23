/**
 * 수확 잡(cwc·github·conferences·s2·authors·rebuild · 2026-10-23 citations.snapshot)의 회차 러너(실행 구조 리뉴얼 §2 · Task 5).
 *
 * 왜 여기로 옮기나: 수확은 일요일 03:00 한 줄 배치(8스텝 순차·실패 스텝은 다음 주)였다. 잡 레지스트리로
 * 들어오며 스텝마다 **독립 잡**(자기 주기·자기 백오프·자기 이력 행)이 된다 — 한 스텝의 실패가 뒤 스텝을
 * 한 주 미루지 않는다. 순서 의존은 잡 안에 남긴다(cwc → 벤치마크 시드, s2 폴백 채움 → 재수확 → 기관 별칭).
 * 본문(어떤 함수를 어떤 deps·회차 크기로)은 구 주간 스텝 조립(Task 10에서 삭제)을 **그대로 복사**했다(회차 크기는 10-03부터
 * 목표 최대 나이로 계산한다 — REAL_HARVEST_FNS 주석).
 * 원본은 Task 10이 지운다 — 그 사이 두 벌 공존은 계획된 중복이다(deps 상수도 복사본; /api/harvest는 Task 10이 이쪽으로).
 *
 * 판정(스펙 §3·§5): 대상 단위로 격리된 실패 중 **일시적인 것**(429·5xx·네트워크)이 있으면 partial —
 * 스케줄러가 백오프 없이 다음 틱에 이어 간다. 결정적 실패(404·식별자 없음)는 counters.failed로만 남기고
 * ok — 매 틱 같은 실패로 외부 API를 두드리지 않는다(다음 주기에 회전 순서대로 다시 집힌다). 대상이 사라졌다는
 * 확정(S2 404 → s2 missing · GitHub 404·451 → github gone · 저자 404)은 10-04부터 수확기가 시도 시각을 찍고 실패로 세지 않는다.
 * 스텝 전체가 던지면 failed(잡 백오프 1h×2ⁿ). runRound는 던지지 않는다 — 실패도 RoundResult로 말한다.
 *
 * 주입 경계(HarvestFns): 외부 API를 부르는 함수 묶음. 테스트는 목, 실전은 REAL_HARVEST_FNS.
 *
 * 형상: 러너 계약 타입(JobCtx·RoundResult·JobRunners·HarvestJobId)은 runners/types.ts 한 벌이다(판정 R28) —
 * 이 파일은 레지스트리(src/jobs/registry.ts, Task 6)를 import하지 않는다. 레지스트리가 이쪽을 `...HARVEST_RUNNERS`로
 * 펼칠 뿐이다(의존 방향 한 쪽 — 순환 없음).
 * counters 키(판정 R36): 요약(Task 8)이 그대로 읽는 계약이다 — 이름을 바꾸면 이력 요약 문구가 비는 곳이 생긴다.
 * 수확 잡은 LLM을 부르지 않는다 — llm* 키·provider·model·resetAt을 싣지 않는다.
 */
import { and, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers } from "@/db/schema";
import {
  harvestBatch, harvestAuthorProfiles, fillS2ForFallbackPapers, authorProfileTargets,
  type HarvestDeps, type HarvestReport, type AuthorHarvestDeps, type S2FillDeps,
} from "@/ingest/harvest";
import { applySeedAliases } from "@/institutions/seed";
import {
  s2ById, s2ByArxivId, s2References, s2CitationContexts, s2AuthorDetails, s2AuthorPapers, s2RetryCount, resetS2RetryCount,
  s2CitationCountsBatch, type S2BatchFacts,
} from "@/ingest/semantic-scholar";
import { snapshotCitationCounts } from "@/ingest/citation-history";
import {
  harvestCwcBatch, seedCwcBenchmarks, syncCwcTaxonomy, seedCwcMethods, logCwcDescriptionChanges,
  type CwcHarvestDeps, type CwcHarvestReport,
} from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit, type GithubDeps, type GithubReport } from "@/ingest/github";
import {
  harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage, type ConfDeps, type ConfReport,
} from "@/ingest/conferences";
import { buildCitationsForCorpus, type BuildReport } from "@/citations/build";
import { formatRunError } from "@/ops/job-runs";
import { TARGET_MAX_AGE_DAYS, countTargets, roundSizeFor } from "@/jobs/coverage";
import { JOB_META } from "@/jobs/registry-meta";
import type { HarvestJobId, JobCtx, JobRunners, RoundResult } from "@/jobs/runners/types";

// ─── 수확 deps 조립(구 주간 스텝 조립의 복사본 — 진입점에서 다시 조립하지 말 것, S-Task B1 규율) ───
/** S2 호출 간격(ms) — s2Gate 1rps 위에 얹는 예의 간격(구 주간 값 그대로). */
const S2_PACE_MS = 1100;
/** S2 수확 fetch 조립(편당 최대 3요청 — 참고문헌·인용 맥락은 바뀔 수 있을 때만: harvestPaper 머리 주석). paceMs는 운영 노브라 진입점이 정한다(잡 1100 고정 · 수동 body.paceMs). */
export function s2HarvestDeps(paceMs: number): HarvestDeps {
  return { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs };
}
/** 폴백 논문(메타 사슬 2·3단으로 들어온 s2Id null 논문) S2 채움 조립 — S2 호출 1종. */
export function s2FillDeps(paceMs: number): S2FillDeps {
  return { byArxivId: s2ByArxivId, paceMs };
}
/** 저자 프로필 수확 2연쇄(details·papers) 조립 — harvestAuthorProfiles의 deps 인자. */
export const authorHarvestDeps: AuthorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers };
export const cwcHarvestDeps: CwcHarvestDeps = { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount };
export const confHarvestDeps: ConfDeps = { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage };
export const githubHarvestDeps: GithubDeps = { fetchRepo: ghFetchRepo };

/** CWC 분류·메서드·벤치마크 수동 전체 재시드(/api/harvest cwcSync 분기 전용 — 잡 아님). 반환이 곧 응답 JSON. */
export async function runCwcSync(db: Db) {
  const taxonomy = await syncCwcTaxonomy(db, cwcAreasWithTasks);
  const seed = await seedCwcMethods(db, cwcMethodsPage);
  // 벤치마크 시드(§4-1) — 이전 주기 수확이 papers.benchmark_dataset에 실어온 문자열을 엔티티+링크로 승격(멱등).
  const bench = await seedCwcBenchmarks(db);
  // upstream이 무엇을 바꿨는지 남긴다 — 재수확이 조용히 덮어쓰던 것의 유일한 흔적.
  await logCwcDescriptionChanges(db, { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges });
  return {
    areas: taxonomy.areas,
    tasks: taxonomy.tasks,
    methodsSeeded: seed.methods,
    benchmarksSeeded: bench.benchmarks,
    benchmarkLinks: bench.links,
    descriptionChanges: { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges },
  };
}

// ─── 주입 경계 ─────────────────────────────────────────────────────────────
export type HarvestFns = {
  /** intervalDays = 그 잡의 유효 주기(러너가 정책에서 넘긴다) — 회차 크기가 주기만큼의 몫을 진다(roundSizeFor). */
  cwcBatch: (db: Db, intervalDays: number) => Promise<CwcHarvestReport>;
  seedBenchmarks: (db: Db) => Promise<{ benchmarks: number; links: number }>;
  github: (db: Db, intervalDays: number) => Promise<GithubReport>;
  conferences: (db: Db) => Promise<ConfReport>;
  /** s2 fill도 authors처럼 deps를 러너가 감싸 실패를 센다(fillS2ForFallbackPapers는 개별 실패를 미색인처럼 삼킨다). */
  s2FillDeps: S2FillDeps;
  s2Fill: (db: Db, deps: S2FillDeps) => Promise<number>;
  s2Batch: (db: Db, intervalDays: number) => Promise<HarvestReport>;
  seedAliases: (db: Db) => Promise<unknown>;
  /** authors는 deps를 러너가 감싸 실패를 센다(harvestAuthorProfiles는 개별 실패를 삼키고 number만 돌려준다). */
  authorDeps: AuthorHarvestDeps;
  authors: (db: Db, deps: AuthorHarvestDeps, intervalDays: number) => Promise<number>;
  rebuild: (db: Db) => Promise<BuildReport>;
  /** 인용 수 스냅숏(citations.snapshot)의 S2 묶음 요청(`POST /paper/batch` — ≤ S2_BATCH_MAX id). 나누기·쓰기는 snapshotCitationCounts. */
  s2CountsBatch: (ids: readonly string[]) => Promise<Map<string, S2BatchFacts>>;
  /** S2 요청 층의 재시도 눈금(semantic-scholar.ts 모듈 카운터) — s2·authors 회차가 시작에 reset, 끝에 count를 읽어
   *  counters.retries로 남긴다(S2가 그 회차에 얼마나 거절했는지가 이력에 보인다). */
  s2Retries: { reset: () => void; count: () => number };
};

/** 실전 조립 — 회차 크기는 상수가 아니라 실행 때 계산한다: ⌈대상 × 주기 ÷ 목표 최대 나이⌉(src/jobs/coverage.ts TARGET_MAX_AGE_DAYS —
 *  기본은 매일 한 회차, 사람이 주기를 늘리면 한 회차가 그 날수만큼의 몫을 져 목표 안에 대상 전부를 돈다). 상수이던 동안 서재가
 *  커지면 한 바퀴가 조용히 길어졌다(10-03: s2 주 10편 = 한 논문 열 주에 한 번). github은 레이트 예산(githubBatchLimit — 토큰
 *  유무별)을 넘지 않는다 — 모자라면 예산만큼이고, 그때 실제로 지킬 수 있는 나이는 화면의 커버리지 줄(achievableDays)이 말한다.
 *  s2 폴백 채움 10은 그대로(대상이 아니라 회전 두드림). authors도 10-04부터 같은 식이다(전에는 7일마다 대상 전원을 한 회차에
 *  돌아 20~25분 동안 데몬을 독점했다). */
export const REAL_HARVEST_FNS: HarvestFns = {
  cwcBatch: async (db, intervalDays) =>
    harvestCwcBatch(db, cwcHarvestDeps, roundSizeFor(await countTargets(db, "cwc"), TARGET_MAX_AGE_DAYS.cwc, intervalDays)),
  seedBenchmarks: (db) => seedCwcBenchmarks(db),
  github: async (db, intervalDays) =>
    harvestGithubStats(db, githubHarvestDeps,
      Math.min(githubBatchLimit(), roundSizeFor(await countTargets(db, "github"), TARGET_MAX_AGE_DAYS.github, intervalDays))),
  conferences: (db) => harvestConferences(db, confHarvestDeps),
  s2FillDeps: s2FillDeps(S2_PACE_MS),
  s2Fill: (db, deps) => fillS2ForFallbackPapers(db, deps, 10),
  s2Batch: async (db, intervalDays) =>
    harvestBatch(db, s2HarvestDeps(S2_PACE_MS), roundSizeFor(await countTargets(db, "s2"), TARGET_MAX_AGE_DAYS.s2, intervalDays)),
  seedAliases: (db) => applySeedAliases(db),
  authorDeps: authorHarvestDeps,
  authors: async (db, deps, intervalDays) =>
    harvestAuthorProfiles(db, deps, S2_PACE_MS,
      roundSizeFor(await countTargets(db, "authors"), TARGET_MAX_AGE_DAYS.authors, intervalDays)),
  rebuild: (db) => buildCitationsForCorpus(db),
  s2CountsBatch: s2CitationCountsBatch,
  s2Retries: { reset: resetS2RetryCount, count: s2RetryCount },
};

// ─── 판정 ──────────────────────────────────────────────────────────────────
/** HTTP 상태 토큰 — 실 클라이언트가 던지는 형식에 고정한다: s2Get `Semantic Scholar <status>: <body>`,
 *  cwcGet `CWC <status>: <body>`, conferences getJson `HTTP <status> <url>`. 응답 본문(body)에 섞인 숫자·
 *  "rate limit" 같은 말로 판정이 흔들리지 않게, 상태 토큰이 있으면 **그 상태만** 본다(429·5xx — 520~529 포함). */
const STATUS_TOKEN = /(?:Semantic Scholar|CWC|HTTP) (\d{3})\b/;
/** 상태 토큰이 없는 실패(연결 자체가 안 됨)의 네트워크 어휘 — undici `fetch failed`·Node 소켓 오류 코드·타임아웃. */
const NETWORK = /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_[A-Z_]+|socket hang up|TimeoutError|timed out/;
export function isTransientHarvestError(msg: string): boolean {
  const status = STATUS_TOKEN.exec(msg);
  if (status) {
    const code = Number(status[1]);
    return code === 429 || (code >= 500 && code <= 599);
  }
  return NETWORK.test(msg);
}
/** 격리된 실패 목록 → partial 사유(일시적인 것이 없으면 null). */
export function partialReason(errors: readonly string[]): string | null {
  const t = errors.filter(isTransientHarvestError);
  return t.length === 0 ? null : `일시 실패 ${t.length}건 — ${t[0]}`.slice(0, 300);
}
function settle(unitCount: number, counters: Record<string, number>, errors: readonly string[]): RoundResult {
  const reason = partialReason(errors);
  return reason ? { status: "partial", unitCount, counters, error: reason } : { status: "ok", unitCount, counters };
}
/** deps 함수를 감싸 던져진 실패를 모은다 — 수확 함수가 개별 실패를 삼키는 자리(s2 fill·authors)에서
 *  러너가 일시 실패를 볼 유일한 창이다. 예외는 그대로 다시 던진다(수확 함수의 격리 동작 무변). */
function failureWatcher() {
  const errors: string[] = [];
  const watch = <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      try { return await f(...a); } catch (e) { errors.push(String(e).slice(0, 200)); throw e; }
    };
  return { errors, watch };
}
function guarded(fn: (ctx: JobCtx) => Promise<RoundResult>): (ctx: JobCtx) => Promise<RoundResult> {
  return async (ctx) => {
    try { return await fn(ctx); }
    catch (e) { return { status: "failed", unitCount: 0, counters: {}, error: formatRunError(e) }; }
  };
}

// ─── hasWork ───────────────────────────────────────────────────────────────
/** s2 할 일 = 폴백 논문(s2Id null ∧ arxivId — fill이 회전하며 두드린다) + s2Id 있고 s2FetchedAt이
 *  null이거나 intervalDays보다 낡은 논문. 0이면 주기가 와도 돌지 않는다(순서 의존 대체, §2). */
export async function s2Backlog(db: Db, intervalDays: number, now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - intervalDays * 86_400_000);
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(or(
      and(isNull(papers.s2Id), isNotNull(papers.arxivId)),
      and(isNotNull(papers.s2Id), or(isNull(papers.s2FetchedAt), lt(papers.s2FetchedAt, cutoff))),
    ));
  return n;
}
/** 인용 수 스냅숏 할 일 = 대상 논문 수(snapshotCitationCounts와 같은 술어 — shelved 아님 ∧ s2_id 있음). 0이면 돌지 않는다. */
export async function citationSnapshotBacklog(db: Db): Promise<number> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(and(ne(papers.mapStatus, "shelved"), isNotNull(papers.s2Id)));
  return n;
}
/** 주기만 보는 잡 — 대상이 외부(CWC·GitHub·HF) 목록이거나 전량 재구축이라 로컬에서 셀 수 없다. */
const always = async (): Promise<number> => 1;

// ─── 러너 ──────────────────────────────────────────────────────────────────
/** 수확 잡은 회차 잡이다 — hasWork + runRound만(runOne 없음). 형상은 runners/types.ts JobRunners에서 파생한다
 *  (자체 형상을 두면 레지스트리가 펼칠 때 두 벌이 갈라진다 — 판정 R28). runRound를 필수로 좁힌 것은
 *  테스트·호출부가 `!` 없이 부르게 하려는 것뿐이다. */
type HarvestRunners = Record<HarvestJobId, Required<Pick<JobRunners, "hasWork" | "runRound">>>;

/** 회차 크기에 곱할 유효 주기 — 정책 값(사람이 바꾼 주기), 없으면 메타 기본값(registry-meta는 순수 상수라 의존 방향이 안 꼬인다). */
function intervalOf(id: HarvestJobId, policy: JobCtx["policy"]): number {
  return policy.intervalDays ?? JOB_META[id].defaults.intervalDays ?? 1;
}

export function createHarvestRunners(fns: HarvestFns = REAL_HARVEST_FNS): HarvestRunners {
  return {
    cwc: {
      hasWork: always,
      runRound: guarded(async ({ db, policy }) => {
        const r = await fns.cwcBatch(db, intervalOf("cwc", policy));
        // 방금 수확이 papers.benchmark_dataset에 실은 문자열을 엔티티+링크로 승격(멱등·로컬 DB만).
        const seed = await fns.seedBenchmarks(db);
        return settle(r.done, {
          done: r.done, skipped: r.skipped, failed: r.failed.length, remaining: r.remaining,
          benchmarks: seed.benchmarks, links: seed.links,
        }, r.failed.map((f) => f.error));
      }),
    },
    github: {
      hasWork: always,
      runRound: guarded(async ({ db, policy }) => {
        const r = await fns.github(db, intervalOf("github", policy));
        // points = repo_star_history에 더한 점 수 — /status/jobs에서 이력이 쌓이는지 보이게 남긴다.
        const counters = { targets: r.targets, done: r.done, skipped: r.skipped, gone: r.gone, rateStopped: r.rateStopped ? 1 : 0, points: r.points };
        // 한도 근접 중단 = "한도 전 중단"(§5 partial) — GitHub 창은 1시간이라 다음 틱이 나머지를 잇는다.
        return r.rateStopped
          ? { status: "partial", unitCount: r.done, counters, error: `GitHub 한도 근접(남은 ${r.rateRemaining ?? "?"}) — 나머지는 다음 틱` }
          : { status: "ok", unitCount: r.done, counters };
      }),
    },
    conferences: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.conferences(db);
        return settle(r.scanned.length, {
          conferences: r.conferences, scanned: r.scanned.length, deferred: r.deferred, matched: r.matched,
          labeled: r.labeled, errors: r.errors.length,
        }, r.errors);
      }),
    },
    s2: {
      hasWork: ({ db, policy }) => s2Backlog(db, policy.intervalDays ?? 7),
      runRound: guarded(async ({ db, policy }) => {
        fns.s2Retries.reset();
        // 폴백 논문을 먼저 두드린다 — 성공하면 s2Id가 생겨 바로 아래 재수확 대상으로 합류한다.
        const fill = failureWatcher();
        const filled = await fns.s2Fill(db, { ...fns.s2FillDeps, byArxivId: fill.watch(fns.s2FillDeps.byArxivId) });
        const r = await fns.s2Batch(db, intervalOf("s2", policy));
        // 재수확이 paper_authors.affiliation·affiliations를 다시 쓰므로 새 raw를 pending으로 들이고 링크를 재구축한다.
        await fns.seedAliases(db);
        // failed = 채움 단계에서 가로챈 실패 + 재수확 실패(키 표 R36은 그대로 — 두 단계의 합).
        const errors = [...fill.errors, ...r.failed.map((f) => f.error)];
        // refsSkipped·receptionSkipped = 답이 바뀔 수 없어 안 보낸 요청 수(10-04 — harvestPaper 머리 주석). 요약 문장에는 안 싣는다(counters만).
        return settle(filled + r.done, {
          filled, done: r.done, skipped: r.skipped, missing: r.missing, failed: errors.length, remaining: r.remaining,
          retries: fns.s2Retries.count(), refsSkipped: r.refsSkipped, receptionSkipped: r.receptionSkipped,
        }, errors);
      }),
    },
    authors: {
      hasWork: async ({ db }) => (await authorProfileTargets(db)).size,
      runRound: guarded(async ({ db, policy }) => {
        fns.s2Retries.reset();
        const { errors, watch } = failureWatcher();
        const updated = await fns.authors(
          db, { details: watch(fns.authorDeps.details), papers: watch(fns.authorDeps.papers) }, intervalOf("authors", policy),
        );
        return settle(updated, { updated, failed: errors.length, retries: fns.s2Retries.count() }, errors);
      }),
    },
    rebuild: {
      hasWork: always,
      runRound: guarded(async ({ db }) => {
        const r = await fns.rebuild(db);
        return {
          status: "ok", unitCount: 1,
          counters: {
            auto: r.auto, pending: r.pending, skippedSameMonth: r.skippedSameMonth, s2Only: r.s2Only,
            removedStale: r.removedStale, tierChanged: r.tierChanged, gradeChanged: r.gradeChanged,
            zeroMentionPairs: r.zeroMentionPairs, unrecognizedStyle: r.unrecognizedStyle.length,
          },
        };
      }),
    },
    // 인용 수 스냅숏(2026-10-23 혜성 3묶음) — 대상 전부를 500편 묶음으로 한 회차에. 묶음 실패는 요청 단위로 격리된다(snapshotCitationCounts).
    //   판정: 일시 실패(429·5xx·네트워크)가 있으면 partial(다음 틱에 다시 — 같은 날 점은 덮어써 늘지 않는다) · 요청이 전부 결정적으로
    //   실패했으면 failed(백오프 — 한 번뿐인 요청이 매번 같은 이유로 거절되면 사흘 기다릴 일이 아니다) · 그 밖은 ok.
    "citations.snapshot": {
      hasWork: ({ db }) => citationSnapshotBacklog(db),
      runRound: guarded(async ({ db }) => {
        fns.s2Retries.reset();
        const r = await snapshotCitationCounts(db, fns.s2CountsBatch);
        const counters = {
          targets: r.targets, requests: r.requests, points: r.points, influential: r.influential, missing: r.missing,
          failed: r.failed.length, retries: fns.s2Retries.count(),
        };
        const reason = partialReason(r.failed);
        if (reason) return { status: "partial", unitCount: r.points, counters, error: reason };
        if (r.failed.length > 0 && r.failed.length === r.requests) {
          return { status: "failed", unitCount: r.points, counters, error: `묶음 요청 ${r.requests}건 모두 실패 — ${r.failed[0]}`.slice(0, 300) };
        }
        return { status: "ok", unitCount: r.points, counters };
      }),
    },
  };
}

/** 레지스트리(Task 6)가 `...HARVEST_RUNNERS`로 펼치는 실전 러너. satisfies — 계약 타입 한 벌을 만족하는지
 *  컴파일러가 본다(키 누락·형상 어긋남은 여기서 빨개진다). */
export const HARVEST_RUNNERS = createHarvestRunners() satisfies Record<HarvestJobId, JobRunners>;
