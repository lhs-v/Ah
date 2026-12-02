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
 * S2 잡(s2·authors)은 2026-10-25부터 회차 안에 **429 회로**(s2Circuit — 연속 S2_429_CIRCUIT건)가 있다: 걸리면 그 자리에서 멈추고
 * partial + counters.circuit 1 → backoff.ts가 1시간 물러난다. 처리 1건 이상 partial은 주기 판정에서 "돌았다"다(job-runs isDoneRun).
 *
 * 주입 경계(HarvestFns): 외부 API를 부르는 함수 묶음. 테스트는 목, 실전은 REAL_HARVEST_FNS.
 *
 * 형상: 러너 계약 타입(JobCtx·RoundResult·JobRunners·HarvestJobId)은 runners/types.ts 한 벌이다(판정 R28) —
 * 이 파일은 레지스트리(src/jobs/registry.ts, Task 6)를 import하지 않는다. 레지스트리가 이쪽을 `...HARVEST_RUNNERS`로
 * 펼칠 뿐이다(의존 방향 한 쪽 — 순환 없음).
 * counters 키(판정 R36): 요약(Task 8)이 그대로 읽는 계약이다 — 이름을 바꾸면 이력 요약 문구가 비는 곳이 생긴다.
 * 수확 잡은 LLM을 부르지 않는다 — llm* 키·provider·model·resetAt을 싣지 않는다.
 */
import { and, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { runAuthorDuplicates } from "@/authors/duplicate-run";
import { papers } from "@/db/schema";
import {
  harvestBatch, harvestAuthorProfiles, fillS2ForFallbackPapers, s2DueWhere,
  type HarvestDeps, type HarvestReport, type AuthorHarvestDeps, type S2FillDeps,
} from "@/ingest/harvest";
import { applySeedAliases } from "@/institutions/seed";
import {
  s2ById, s2PaperMetaBatch, s2ByArxivId, s2References, s2CitationContexts, s2AuthorsBatch, s2AuthorHarvest, s2RetryCount, resetS2RetryCount,
  s2CitationCountsBatch, type S2BatchFacts,
} from "@/ingest/semantic-scholar";
import { snapshotCitationCounts } from "@/ingest/citation-history";
import { emitCitationRiseNews } from "@/events/paper-events";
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
import {
  DEFAULT_CAPTURE_DEPS, RECAPTURE_PER_ROUND, countRecaptureBacklog, recaptureTransient, type CaptureDeps, type RecaptureReport,
} from "@/capture/capture";
import { formatRunError } from "@/ops/job-runs";
import { TARGET_MAX_AGE_DAYS, countDueTargets, countTargets, dueCutoff, roundSizeFor } from "@/jobs/coverage";
import { JOB_META } from "@/jobs/registry-meta";
import type { HarvestJobId, JobCtx, JobRunners, RoundResult } from "@/jobs/runners/types";

// ─── 수확 deps 조립(구 주간 스텝 조립의 복사본 — 진입점에서 다시 조립하지 말 것, S-Task B1 규율) ───
/** S2 호출 간격(ms) — s2Gate 1rps 위에 얹는 예의 간격(구 주간 값 그대로). */
export const S2_PACE_MS = 1100; // 실린 해 백필(scripts/fill-venue-years.ts)도 같은 간격을 쓴다
/** S2 수확 fetch 조립 — 계량은 묶음 선조회(s2PaperMetaBatch · S2_BATCH_MAX편에 1요청, 2026-11-25) + 답이 없는 논문만 한 편씩(s2ById) · 편당 최대
 *  2요청 더(참고문헌·인용 맥락 — 바뀔 수 있을 때만: harvestPaper 머리 주석). paceMs는 운영 노브라 진입점이 정한다(잡 1100 고정 · 수동 body.paceMs). */
export function s2HarvestDeps(paceMs: number): HarvestDeps {
  return { paper: s2ById, batch: s2PaperMetaBatch, references: s2References, reception: s2CitationContexts, paceMs };
}
/** 폴백 논문(메타 사슬 2·3단으로 들어온 s2Id null 논문) S2 채움 조립 — S2 호출 1종. */
export function s2FillDeps(paceMs: number): S2FillDeps {
  return { byArxivId: s2ByArxivId, paceMs };
}
/** 저자 프로필 수확 조립 — 묶음 한 번(프로필 + 논문 목록, s2AuthorsBatch · 2026-11-25 저자마다 2호출에서) + 묶음이 답하지 못한 id만 한 명씩
 *  (s2AuthorHarvest). harvestAuthorProfiles의 deps 인자. */
export const authorHarvestDeps: AuthorHarvestDeps = { batch: s2AuthorsBatch, one: s2AuthorHarvest };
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
  /** s2 fill도 authors처럼 deps를 러너가 감싸 실패를 센다(fillS2ForFallbackPapers는 개별 실패를 미색인처럼 삼킨다).
   *  shouldStop = S2 429 회로(s2Circuit)·종료 신호 — 대상 사이마다 묻는다(2026-10-25 후속 5). s2Batch·authors도 같다. */
  s2FillDeps: S2FillDeps;
  s2Fill: (db: Db, deps: S2FillDeps, shouldStop: () => boolean) => Promise<number>;
  /** 재수확 fetch 3종 원천(s2HarvestDeps — 수동 /api/harvest와 같은 조립). 러너가 S2 429 회로로 감싸 s2Batch에 넘긴다. */
  s2Deps: HarvestDeps;
  s2Batch: (db: Db, deps: HarvestDeps, intervalDays: number, shouldStop: () => boolean) => Promise<HarvestReport>;
  seedAliases: (db: Db) => Promise<unknown>;
  /** 같은 사람 두 저자 행 확인(저자 스펙 §17.5) — s2 회차 끝. 새 S2 저자 id로 새 행이 생기는 곳이 이 회차(재수확)와 인입이라, 갈린 행이 여기서
   *  보인다. 규칙은 스크립트와 한 벌(runAuthorDuplicates — auto는 합치고 card는 인박스 카드 표로). merged = 이번에 합친 행 수. */
  authorDuplicates: (db: Db) => Promise<{ merged: number; cards: number }>;
  /** authors는 deps를 러너가 감싸 실패를 센다(harvestAuthorProfiles는 개별 실패를 삼키고 number만 돌려준다). */
  authorDeps: AuthorHarvestDeps;
  authors: (db: Db, deps: AuthorHarvestDeps, intervalDays: number, shouldStop: () => boolean) => Promise<number>;
  rebuild: (db: Db) => Promise<BuildReport>;
  /** 인용 수 스냅숏(citations.snapshot)의 S2 묶음 요청(`POST /paper/batch` — ≤ S2_BATCH_MAX id). 나누기·쓰기는 snapshotCitationCounts. */
  s2CountsBatch: (ids: readonly string[]) => Promise<Map<string, S2BatchFacts>>;
  /** S2 요청 층의 재시도 눈금(semantic-scholar.ts 모듈 카운터) — s2·authors 회차가 시작에 reset, 끝에 count를 읽어
   *  counters.retries로 남긴다(S2가 그 회차에 얼마나 거절했는지가 이력에 보인다). */
  s2Retries: { reset: () => void; count: () => number };
  /** 포착 다시 묻기(2026-11-08)의 S2 조회 원천 — 포착과 같은 운영 deps(DEFAULT_CAPTURE_DEPS). 러너가 S2 429 회로로 감싸 recapture에 넘긴다. */
  captureDeps: CaptureDeps;
  /** 포착 다시 묻기 — 대화 포착 중 S2가 답하지 못한 ref를 s2 회차가 다시 묻는다(capture.ts recaptureTransient). manual = [지금 실행](억제·포기 무시). */
  recapture: (db: Db, deps: CaptureDeps, opts: { manual: boolean; shouldStop: () => boolean; log: (m: string) => void }) => Promise<RecaptureReport>;
};

/** 실전 조립 — 회차 크기는 상수가 아니라 실행 때 계산한다: ⌈대상 × 주기 ÷ 목표 최대 나이⌉(src/jobs/coverage.ts TARGET_MAX_AGE_DAYS —
 *  기본은 매일 한 회차, 사람이 주기를 늘리면 한 회차가 그 날수만큼의 몫을 져 목표 안에 대상 전부를 돈다). 상수이던 동안 서재가
 *  커지면 한 바퀴가 조용히 길어졌다(10-03: s2 주 10편 = 한 논문 열 주에 한 번). github은 레이트 예산(githubBatchLimit — 토큰
 *  유무별)을 넘지 않는다 — 모자라면 예산만큼이고, 그때 실제로 지킬 수 있는 나이는 화면의 커버리지 줄(achievableDays)이 말한다.
 *  s2 폴백 채움 10은 그대로(대상이 아니라 회전 두드림). authors도 10-04부터 같은 식이다(전에는 7일마다 대상 전원을 한 회차에
 *  돌아 20~25분 동안 데몬을 독점했다).
 *  s2·authors는 2026-10-25부터 **목표 나이를 넘긴 대상만** 집는다(staleBefore = coverage.ts dueCutoff — 회차 크기는 상한일 뿐,
 *  신선한 논문으로 채우지 않는다). 종전에는 신선도와 무관하게 오래된 순 머리 N편이라, 매시간 돌던 동안 같은 논문을 하루 24번 받았다. */
export const REAL_HARVEST_FNS: HarvestFns = {
  cwcBatch: async (db, intervalDays) =>
    harvestCwcBatch(db, cwcHarvestDeps, roundSizeFor(await countTargets(db, "cwc"), TARGET_MAX_AGE_DAYS.cwc, intervalDays)),
  seedBenchmarks: (db) => seedCwcBenchmarks(db),
  github: async (db, intervalDays) =>
    harvestGithubStats(db, githubHarvestDeps,
      Math.min(githubBatchLimit(), roundSizeFor(await countTargets(db, "github"), TARGET_MAX_AGE_DAYS.github, intervalDays))),
  conferences: (db) => harvestConferences(db, confHarvestDeps),
  s2FillDeps: s2FillDeps(S2_PACE_MS),
  s2Fill: (db, deps, shouldStop) => fillS2ForFallbackPapers(db, deps, 10, { shouldStop }),
  s2Deps: s2HarvestDeps(S2_PACE_MS),
  s2Batch: async (db, deps, intervalDays, shouldStop) =>
    harvestBatch(db, deps, roundSizeFor(await countTargets(db, "s2"), TARGET_MAX_AGE_DAYS.s2, intervalDays),
      { staleBefore: dueCutoff("s2", new Date()), shouldStop }),
  seedAliases: (db) => applySeedAliases(db),
  authorDuplicates: async (db) => {
    const r = await runAuthorDuplicates(db, { apply: true });
    return { merged: r.merged.length, cards: r.cards };
  },
  authorDeps: authorHarvestDeps,
  authors: async (db, deps, intervalDays, shouldStop) =>
    harvestAuthorProfiles(db, deps, S2_PACE_MS,
      roundSizeFor(await countTargets(db, "authors"), TARGET_MAX_AGE_DAYS.authors, intervalDays),
      { staleBefore: dueCutoff("authors", new Date()), shouldStop }),
  rebuild: (db) => buildCitationsForCorpus(db),
  s2CountsBatch: s2CitationCountsBatch,
  s2Retries: { reset: resetS2RetryCount, count: s2RetryCount },
  captureDeps: DEFAULT_CAPTURE_DEPS,
  recapture: (db, deps, opts) => recaptureTransient(db, deps, { limit: RECAPTURE_PER_ROUND, ...opts }),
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
/** circuitAfter = S2 429 회로가 걸렸으면 그때까지 이어진 429 수(s2Circuit.trippedAt) — 있으면 partial이고 사유 머리에
 *  "S2 429 회로 — 연속 거절 n건에 중단"이 선다(격리된 일시 실패 사유는 뒤에 잇는다). counters.circuit = 1은 호출부가 싣는다(backoff.ts가 읽는 표지).
 *  n은 처리한 대상 수가 아니다 — 회로를 연 연속 S2 거절(재시도 포함) 수다. 성공 수는 counters의 잡별 칸(authors updated · s2 done+filled+recaptured)이고
 *  /status 요약이 부분 회차 머리에 "성공 N · 실패 M"으로 세운다(src/jobs/summary.ts OUTCOME_RULES — 옛 말 "n건 뒤 중단"은 2026-11-18까지 · 사용자가
 *  "프로필 15 · … 6건 뒤 중단"을 앞뒤가 안 맞게 읽었다). */
function settle(
  unitCount: number, counters: Record<string, number>, errors: readonly string[], circuitAfter: number | null = null,
): RoundResult {
  const reason = partialReason(errors);
  if (circuitAfter != null) {
    const head = `S2 429 회로 — 연속 거절 ${circuitAfter}건에 중단(남은 대상은 다음 회차)`;
    return { status: "partial", unitCount, counters, error: (reason ? `${head} · ${reason}` : head).slice(0, 300) };
  }
  return reason ? { status: "partial", unitCount, counters, error: reason } : { status: "ok", unitCount, counters };
}

/** S2 429 회로 문턱 — 회차 안에서 S2 거절(요청 층 재시도 1회 = 1건 · "Semantic Scholar 429"로 끝난 호출 1건)이 성공 없이 이만큼
 *  이어지면 그 자리에서 회차를 멈춘다(2026-10-25 후속 5). S2_MAX_RETRIES 2라 한 호출이 끝내 429면 3건 — 두 호출이 연달아 거절되면
 *  걸린다. 성공 한 번이 이음을 끊는다(4건 뒤 성공이면 안 걸린다). 걸린 회차는 partial + counters.circuit 1 → backoff.ts가 끝 시각
 *  + 1시간 동안 그 잡을 열지 않는다. 종전에는 429가 나도 회차가 대상 끝까지 두드려(retries 19~49) 거절을 더 불렀다. */
export const S2_429_CIRCUIT = 5;
const S2_429 = /Semantic Scholar 429\b/;
/** 회로가 열린 뒤에 온 호출 — 수확 함수가 shouldStop을 대상 사이에만 묻기 때문에 한 대상 안의 뒤 요청(참고문헌·맥락)이 여기 온다. */
export const S2_CIRCUIT_OPEN = "S2 429 회로 열림 — 이 회차에서는 더 부르지 않는다";

/**
 * S2 429 회로(순수 상태 + deps 감싸기) — retries = 요청 층 재시도 눈금(semantic-scholar.ts s2RetryCount, 회차 시작에 리셋된다).
 * guard(f): 호출 전후 눈금 차(그 호출 안의 재시도 수) + 429로 끝났으면 1을 이음에 더하고, 성공하면 이음을 0으로. 문턱에 닿으면 열린다
 * (tripped). 열린 뒤의 호출은 부르지 않고 S2_CIRCUIT_OPEN으로 던진다(수확 함수는 그것을 그 대상의 실패로 격리한다 — 일시 실패가 아니라
 * partial 사유에는 안 들어간다). 수확 함수의 대상 사이 shouldStop에 `tripped`를 넘겨 남은 대상은 다음 회차로 미룬다.
 */
export function s2Circuit(retries: () => number, limit: number = S2_429_CIRCUIT) {
  let streak = 0;
  let trippedAt: number | null = null;
  const guard = <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      if (trippedAt != null) throw new Error(S2_CIRCUIT_OPEN);
      const before = retries();
      try {
        const out = await f(...a);
        streak = 0;
        return out;
      } catch (e) {
        streak += Math.max(0, retries() - before) + (S2_429.test(String(e)) ? 1 : 0);
        if (streak >= limit) trippedAt = streak;
        throw e;
      }
    };
  return { guard, tripped: () => trippedAt != null, trippedAt: () => trippedAt };
}
/** deps 함수를 감싸 던져진 실패를 모은다 — 수확 함수가 개별 실패를 삼키는 자리(s2 fill·authors)에서
 *  러너가 일시 실패를 볼 유일한 창이다. 예외는 그대로 다시 던진다(수확 함수의 격리 동작 무변).
 *  같은 인자의 호출이 뒤에 통과하면 그 실패는 뺀다(2026-12-02 — 저자 수확의 회차 끝 다시 보내기: 받은 저자를 일시 실패로 세면
 *  다 받은 회차가 partial로 보인다). S2 조임은 counters.retries에 그대로 남는다. */
function failureWatcher() {
  const errors: string[] = [];
  const failedBy = new Map<string, string>(); // 호출 인자(JSON) → 그 실패
  const watch = <A extends unknown[], R>(f: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      const key = JSON.stringify(a);
      try {
        const out = await f(...a);
        const recovered = failedBy.get(key);
        if (recovered !== undefined) {
          errors.splice(errors.indexOf(recovered), 1);
          failedBy.delete(key);
        }
        return out;
      } catch (e) {
        const msg = String(e).slice(0, 200);
        errors.push(msg);
        failedBy.set(key, msg);
        throw e;
      }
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
/** s2 할 일 = 폴백 논문(s2Id null ∧ arxivId — fill이 회전하며 두드린다) + 재수확 회차 대상(harvest.ts s2DueWhere — s2Id 있고
 *  s2_fetched_at이 null이거나 목표 최대 나이(coverage.ts dueCutoff)를 넘긴 논문 — harvestBatch의 where 그 자체·countDueTargets와 한 벌).
 *  0이면 주기가 와도 돌지 않는다(순서 의존 대체, §2). 2026-10-25까지는 낡음 기준이 정책 intervalDays(기본 7 — 실제 주기 1과도 달랐다)였다. */
export async function s2Backlog(db: Db, now: Date = new Date()): Promise<number> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(papers)
    .where(or(and(isNull(papers.s2Id), isNotNull(papers.arxivId)), s2DueWhere(dueCutoff("s2", now))));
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
      // 할 일 = 폴백 논문 + 재수확 대상(s2Backlog) + 포착 다시 묻기 대기(포기 전 — 2026-11-08).
      hasWork: async ({ db }) => (await s2Backlog(db)) + (await countRecaptureBacklog(db)),
      runRound: guarded(async ({ db, policy, shouldStop, manual, log }) => {
        fns.s2Retries.reset();
        // S2 429 회로 하나를 채움·재수확이 함께 쓴다(같은 S2) — 걸리면 그 자리에서 멈추고 남은 대상은 다음 회차(s2Circuit).
        const circuit = s2Circuit(fns.s2Retries.count);
        const stop = () => shouldStop() || circuit.tripped();
        // 폴백 논문을 먼저 두드린다 — 성공하면 s2Id가 생겨 바로 아래 재수확 대상으로 합류한다.
        const fill = failureWatcher();
        const filled = await fns.s2Fill(db, { ...fns.s2FillDeps, byArxivId: fill.watch(circuit.guard(fns.s2FillDeps.byArxivId)) }, stop);
        const d = fns.s2Deps;
        const r = await fns.s2Batch(db, {
          ...d, paper: circuit.guard(d.paper), batch: d.batch && circuit.guard(d.batch),
          references: circuit.guard(d.references), reception: circuit.guard(d.reception),
        }, intervalOf("s2", policy), stop);
        // 포착 다시 묻기(2026-11-08) — 대화 포착 중 S2가 답하지 못한 ref를 같은 회로로 다시 묻는다. 재수확 뒤에 둔다: 회차의 본업이 먼저고,
        // 앞에서 회로가 열렸으면 묻지 않는다(stop). 새 논문은 인입이 s2_id를 채운 뒤 다음 회차의 재수확에 합류한다. 던지면 격리된 실패 하나.
        let rc: RecaptureReport;
        try {
          const cd = fns.captureDeps;
          rc = await fns.recapture(db, { ...cd, s2MatchByTitle: circuit.guard(cd.s2MatchByTitle), s2ByDoi: circuit.guard(cd.s2ByDoi) }, { manual, shouldStop: stop, log });
        } catch (e) {
          rc = { tried: 0, resolved: 0, notFound: 0, cleared: 0, skipped: 0, failed: [String(e).slice(0, 200)] };
        }
        // 재수확은 저자 행을 갈아 끼운다(소속은 같은 저자의 첫 쪽 값을 옮길 뿐 S2 문자열은 쓰지 않는다 — 기관 스펙 §15.1). 저자 목록이 바뀐
        // 논문은 링크의 저자 수가 달라지고 첫 쪽 읽기 원본이 비워지므로(paper-authors.ts) 씨앗 적용(재구축까지 한다)으로 링크를 맞춘다.
        await fns.seedAliases(db);
        // 같은 사람 두 저자 행(저자 스펙 §17.5) — 재수확·인입이 새 S2 저자 id로 새 행을 만든 뒤라 여기서 본다. 던지면 격리된 실패 하나(수확은 그대로 선다).
        let merged = 0;
        const dupErrors: string[] = [];
        try {
          merged = (await fns.authorDuplicates(db)).merged;
        } catch (e) {
          dupErrors.push(`저자 합치기 확인 실패: ${String(e).slice(0, 200)}`);
        }
        // failed = 채움 단계에서 가로챈 실패 + 재수확 실패 + 다시 묻기에서 또 답하지 못한 것 + 저자 합치기 확인 실패(키 표 R36은 그대로 — 갈래의 합).
        const errors = [...fill.errors, ...r.failed.map((f) => f.error), ...rc.failed, ...dupErrors];
        // refsSkipped·receptionSkipped = 답이 바뀔 수 없어 안 보낸 요청 수(10-04 — harvestPaper 머리 주석). 요약 문장에는 안 싣는다(counters만).
        // recaptured = 다시 물어(또는 그 사이 서재에 생겨) 논문에 이은 포착 ref 수 — 요약 "포착 다시 찾음 n".
        return settle(filled + r.done + rc.resolved, {
          filled, done: r.done, skipped: r.skipped, missing: r.missing, failed: errors.length, remaining: r.remaining,
          retries: fns.s2Retries.count(), refsSkipped: r.refsSkipped, receptionSkipped: r.receptionSkipped, recaptured: rc.resolved,
          ...(merged > 0 ? { authorsMerged: merged } : {}),
          ...(circuit.tripped() ? { circuit: 1 } : {}),
        }, errors, circuit.trippedAt());
      }),
    },
    authors: {
      // 할 일 = 목표 나이(coverage.ts TARGET_MAX_AGE_DAYS.authors)를 넘긴 대상 저자(countDueTargets — harvestAuthorProfiles 선택과 같은 술어). 종전 대상 전수는 늘 참이었다.
      hasWork: ({ db }) => countDueTargets(db, "authors"),
      runRound: guarded(async ({ db, policy, shouldStop }) => {
        fns.s2Retries.reset();
        const circuit = s2Circuit(fns.s2Retries.count);
        const { errors, watch } = failureWatcher();
        const updated = await fns.authors(
          db, { batch: watch(circuit.guard(fns.authorDeps.batch)), one: watch(circuit.guard(fns.authorDeps.one)) },
          intervalOf("authors", policy), () => shouldStop() || circuit.tripped(),
        );
        return settle(updated, {
          updated, failed: errors.length, retries: fns.s2Retries.count(), ...(circuit.tripped() ? { circuit: 1 } : {}),
        }, errors, circuit.trippedAt());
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
        // 인용 급증 소식(2026-11-25 — 지도 혜성과 한 규칙): 점을 찍은 자리에서 방금 혜성이 된 논문만. 묶음 일부가 실패해도 찍힌 점으로 판정한다(던지지 않는다).
        const news = await emitCitationRiseNews(db);
        const counters = {
          targets: r.targets, requests: r.requests, points: r.points, influential: r.influential, missing: r.missing,
          failed: r.failed.length, retries: fns.s2Retries.count(), news,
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
