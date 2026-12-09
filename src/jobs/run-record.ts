/**
 * 잡 실행 기록(실행 구조 리뉴얼 §5 · Task 7) — job_runs에 "무엇을 어떻게" 남기나의 한 자리.
 *
 * 왜 두 갈래인가:
 *   · 한 단위 잡(note·suggest·enrich·verify.*)은 라운드로빈으로 **1단위씩** 돈다. 단위마다 행을 만들면
 *     노트 백로그 100편이 이력 100행이 되어 표가 그 한 잡으로 덮인다(§5 "행 폭증 방지"). 그래서 같은 잡의
 *     같은 60분 버킷은 **한 행**에 누적한다 — unit_count +1, 카운터 합산, provider/model은 최신값(실제로
 *     답한 값 — §3).
 *   · 회차 잡(주기 잡 curate·수확 6종 — 레지스트리에서 runRound를 가진 잡)은 1회차 = 1행이다. 회차는
 *     수 분을 돌 수 있어 **시작 전에** 행을 연다(finished_at null). 그 사이 프로세스가 죽으면 다음 기동의
 *     abortUnfinishedRuns가 aborted로 닫고, 그 aborted가 연속 실패로 세어져 백오프가 선다(재기동 증폭
 *     방지 — 종전 큐레이션 백오프 규율 그대로).
 *
 * 버킷 행도 단위가 **도는 동안은 열려 있다**(판정 R38): recordUnitStart가 그 시간의 버킷 행을 새로 열거나
 * 다시 열고(finished_at null), recordUnitEnd가 집계를 더해 닫는다. 그래야 화면의 "진행 중"과 저자/기관 상세의
 * "러너 실행 중"이 회차·버킷을 가리지 않고 `finished_at IS NULL ∧ job = …` 한 술어로 선다(끝난 뒤에만 쓰면
 * 버킷 잡은 "진행 중"이 영영 안 뜬다). 대가: 단위 도중 프로세스가 죽으면 기동 복구가 그 시간의 버킷 행을
 * 통째로 aborted로 닫는다 — 요약은 사유 칸을 **병합**해 그 시간 앞 단위들의 집계·호출 수를 남긴다(실행 구조
 * Task 8 판정 a · job-runs abortUnfinishedRuns). 같은 시간의 다음 단위는 aborted를 건너뛰고 새 행을 연다.
 *
 * LLM 호출 수(판정 R35): 원천은 **러너 counters 한 곳**(llmClaude·llmCodex·llmAgy·llmFallbacks — Task 4 trackLlm).
 * 여기는 counters를 합산할 뿐 따로 더하지 않는다(두 원천을 더하면 요약과 일일 시드가 2배가 된다). "오늘 호출"
 * = todayLlmCalls 한 정의 — 데몬 기동 시드(state.ts seedDailyCounter)와 화면(Task 8 view.ts)이 같이 쓴다.
 *
 * 종류별 기록(`summary.kinds` — 호출 종류 설계 §6, 2026-12-06): 러너가 단위(회차) 결과에 싣고(runners/common.ts trackLlm.kinds) 버킷 행은 단위마다 mergeKindTallies로 더하며
 * 회차 행은 그대로 싣는다. 같은 호출을 counters와 같은 자리에서 세므로 종류별 calls의 합 = llmClaude + llmCodex + llmAgy다(여기서 따로 더하지 않는다 — 두 원천이면 어긋난다).
 * 칸의 뜻은 kind-tally.ts 한 곳이고, 그 전 행에는 칸이 없다. 이 기록이 들어가는 시간의 버킷처럼 호출이 이미 쌓였는데 칸이 없는 행에는 칸을 시작하지 않는다 — 칸이 있는 행은 늘 합이 같다.
 *
 * blocked 요약(판정 R37): `{ blockedReason: "limit:<provider>", resetAt: ISO | null }` 고정 형상. 화면의
 * "재개 예정(추정)"은 resetAt null로 판정한다. 사람이 읽는 한도 문장(Task 4 limitReason)은 공급자·시각에서
 * 다시 만들어지므로 싣지 않는다. 한도가 아닌 막힘(blocker — 회차 "embed"·"paused", 단위 "paused")은 이 형상을 쓰지 않는다:
 * 단위는 blocked 집계만 +1(앞선 한도 기록을 지우지 않는다), 회차는 사유 error만(embed는 고정 어휘 blockedReason도).
 *
 * 버킷 status(§5 어휘): 하나라도 blocked → blocked(그 시간의 가장 중요한 사실은 "공급자가 막혔다") ·
 * ok 0 ∧ partial 0 ∧ 실패 → failed · 일부 실패 또는 partial 단위 → partial · 그 밖 ok. 단위 partial(착지했지만
 * 곁일 일부 실패 — verify의 auto 버킷)은 실패로 세지 않고 unitsPartial 칸에 따로 센다. 구 `ok` boolean 칸은
 * 0057에서 지웠다(감사 B6 이월 6 — 진실은 status + finished_at 한 칸).
 */
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns, type LlmProvider } from "@/db/schema";
import { JOB_IDS, type JobId, type JobRunStatus } from "@/jobs/ids";
import { mergeKindTallies, readKindTallies, type KindTallies } from "@/jobs/kind-tally";
import { JOB_META } from "@/jobs/registry-meta";
import type { RoundResult, UnitResult } from "@/jobs/runners/types";

/** 묶음 버킷 = 시계 기준 60분(UTC epoch 정시 — KST는 정수 시간 차라 로컬 정시와도 맞는다). */
export const BUCKET_MS = 60 * 60_000;

export function bucketStart(now: Date): Date {
  return new Date(Math.floor(now.getTime() / BUCKET_MS) * BUCKET_MS);
}

/** 버킷 행의 단위 집계 칸. unitsPartial은 partial 단위가 한 번이라도 있었던 행에만 생긴다(선택 칸). */
export type UnitTally = { unitsOk: number; unitsFailed: number; unitsBlocked: number; unitsPartial?: number };

/** blocked 사유 고정 어휘(판정 R37) — 화면이 `limit:<p>`로 공급자별 최신 정지 행을 찾는다. `embed:ollama`는 공급자 아닌 막힘
 *  (RoundResult.blocker "embed" — 임베딩 서버 연결 안 됨, 2026-10-19 B4): 한도 정지가 아니라 화면의 정지 추정 재료가 아니고, 백오프는 1단계 대기. */
export type BlockedReason = `limit:${LlmProvider}` | typeof EMBED_BLOCKED_REASON;
export const EMBED_BLOCKED_REASON = "embed:ollama";

/** 버킷 행 summary의 고정 칸 — 여기에 잡마다 다른 러너 counters 합산 칸(llmClaude·llmCodex·llmAgy·llmFallbacks
 *  포함)이 더해진다. 소비자는 Task 8 summarizeRun. */
export type BucketRunSummary = UnitTally & {
  lastUnitId: string;
  /** 가장 최근에 실패(또는 partial)한 단위의 사유(회차 행이면 회차가 격리한 실패 — closeRound). `error`가 아닌
   *  이유: `error`는 "행 전체가 예외로 끝났다"는 키다. */
  lastError?: string;
  /** blocked 단위가 있었으면 — 고정 형상(R37). */
  blockedReason?: BlockedReason;
  resetAt?: string | null;
  /** 종류별 기록(kind-tally.ts) — 종류를 하나라도 물은 단위가 있었을 때만 있다. 그 전 행에는 없다. 소비자는 summary.ts의 회차 줄(종류가 여럿인 잡). */
  kinds?: KindTallies;
};

/** 카운터 합산이 건드리지 않는 고정 칸 — 러너 카운터가 우연히 같은 이름을 내도 집계가 오염되지 않게. kinds는 종류별 기록(kind-tally.ts)이라 숫자 합산이 아니라 mergeKindTallies가 더한다. */
const RESERVED = new Set<string>([
  "unitsOk", "unitsFailed", "unitsBlocked", "unitsPartial", "lastUnitId", "lastError", "blockedReason", "resetAt", "error", "kinds",
]);

export function bucketStatus(t: UnitTally): JobRunStatus {
  const partial = t.unitsPartial ?? 0;
  if (t.unitsBlocked > 0) return "blocked";
  if (t.unitsFailed > 0 && t.unitsOk === 0 && partial === 0) return "failed";
  if (t.unitsFailed > 0 || partial > 0) return "partial";
  return "ok";
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** 숫자 카운터 합산. prev는 DB jsonb(과거 행 포함)라 방어적으로 읽고, 고정 칸·비숫자는 더하지 않는다. */
export function addCounters(
  prev: Record<string, unknown>,
  ...adds: Record<string, number>[]
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...prev };
  for (const add of adds) {
    for (const [k, v] of Object.entries(add)) {
      if (RESERVED.has(k) || typeof v !== "number" || !Number.isFinite(v)) continue;
      out[k] = num(out[k]) + v;
    }
  }
  return out;
}

/** 한도 사실 — 어느 공급자가 언제 풀리나(resetAt null = 미상: 정지는 now+1h 탐침, 요약은 resetAt null). */
export type LimitHit = { provider: LlmProvider; resetAt: Date | null };

/** 기록 부가 정보 — 이 단위/회차가 한도로 막혔으면 그 사실(blocked면 필수). 호출 수 칸은 없다(R35). */
export type RecordExtra = { limit: LimitHit | null };

/** 한도 사실 없는 blocked — 배선 고장 사유(공급자 한도가 아닌 막힘은 blocker로 밝힌다 — 그것은 고장이 아니다). 열린 행은 이 사유의 failed로 닫고 같은 말로 던진다. */
const MISSING_LIMIT = "blocked 기록에는 limit(공급자·재설정 시각)이 필요하다 — 걸음 배선 고장";

/** blocked 고정 형상(R37). 호출부가 limit 존재를 먼저 확인한다(없으면 행을 failed로 닫고 던진다 — 추정
 *  표시 재료가 조용히 비지 않게, 그러나 "진행 중"이 거짓으로 남지도 않게). */
function blockedFields(limit: LimitHit): { blockedReason: BlockedReason; resetAt: string | null } {
  return { blockedReason: `limit:${limit.provider}`, resetAt: limit.resetAt ? limit.resetAt.toISOString() : null };
}

/** LLM 호출 수 한 정의 — llmClaude+llmCodex+llmAgy(숫자 칸만 — agy는 2026-12-09부터 · 호출 종류 설계 §13.6). llmFallbacks는 더하지 않는다: 폴백 호출은 이미
 *  답한 공급자 칸에 세어져 있다(부분집합). 러너 결과 counters와 job_runs summary 양쪽에 쓴다. */
export function llmCallsOf(counters: Record<string, unknown>): number {
  return num(counters.llmClaude) + num(counters.llmCodex) + num(counters.llmAgy);
}

/** 오늘(로컬 자정 이후 시작한 행) usesProvider 잡들의 LLM 호출 수 합 — 일일 총량의 "오늘 쓴 양"(R35).
 *  열린 행(진행 중 회차)도 센다. 자정은 Task 3 dailyCounter와 같은 **프로세스 로컬 시계**다 — JS에서 로컬
 *  자정을 계산해 인자로 넘긴다(SQL current_date는 DB 세션 시간대라 프로세스 자정과 어긋날 수 있다). */
export async function todayLlmCalls(db: Db, now: Date = new Date()): Promise<number> {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const providerJobs = JOB_IDS.filter((id) => JOB_META[id].usesProvider);
  const rows = await db.select({ summary: jobRuns.summary }).from(jobRuns)
    .where(and(gte(jobRuns.startedAt, midnight), inArray(jobRuns.job, providerJobs)));
  return rows.reduce((n, r) => n + llmCallsOf(r.summary ?? {}), 0);
}

/** 버킷 행 표지 — summary에 unitsOk 칸이 있는 행만 버킷 행이다. 0051 이전 행·회차 행과 가른다(열린 새
 *  버킷 행은 unit_count 0이라 unit_count로는 못 가른다). */
const IS_BUCKET_ROW = sql`${jobRuns.summary} ->> 'unitsOk' is not null`;
const EMPTY_BUCKET: BucketRunSummary = { unitsOk: 0, unitsFailed: 0, unitsBlocked: 0, lastUnitId: "" };

/** 진행 중 단위의 손잡이 — recordUnitEnd가 받는다. created·prevFinishedAt은 빈손 단위의 되돌리기 재료. */
export type OpenUnit = { runId: string; created: boolean; prevFinishedAt: Date | null };

/** 단위 시작 — 그 잡의 현재 60분 버킷 행을 다시 열거나(finished_at null) 없으면 연다(R38). */
export async function recordUnitStart(db: Db, jobId: JobId, now: Date = new Date()): Promise<OpenUnit> {
  const from = bucketStart(now);
  // aborted 제외: 좌초로 닫힌 행을 되살려 쓰면 "그 시간에 프로세스가 죽었다"는 사실이 지워진다.
  const [row] = await db.select({ id: jobRuns.id, finishedAt: jobRuns.finishedAt }).from(jobRuns)
    .where(and(
      eq(jobRuns.job, jobId),
      gte(jobRuns.startedAt, from),
      lt(jobRuns.startedAt, new Date(from.getTime() + BUCKET_MS)),
      IS_BUCKET_ROW,
      ne(jobRuns.status, "aborted"),
    ))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  if (row) {
    // 다시 연 행은 진행 중이다(finished_at null — audit A33).
    await db.update(jobRuns).set({ finishedAt: null }).where(eq(jobRuns.id, row.id));
    return { runId: row.id, created: false, prevFinishedAt: row.finishedAt };
  }
  const [ins] = await db.insert(jobRuns).values({
    job: jobId, startedAt: now, finishedAt: null, unitCount: 0, status: "ok", summary: { ...EMPTY_BUCKET },
  }).returning({ id: jobRuns.id });
  return { runId: ins.id, created: true, prevFinishedAt: null };
}

/** 단위 끝 — 결과를 버킷 행에 누적하고 닫는다. 빈손(unitId "")이면 흔적을 되돌리고 null(Task 4 규약 ②). */
export async function recordUnitEnd(
  db: Db, open: OpenUnit, u: UnitResult, extra: RecordExtra, now: Date = new Date(),
): Promise<{ runId: string; status: JobRunStatus; unitCount: number } | null> {
  if (u.unitId === "") {
    // 이 걸음이 만든 행이면 지우고, 다시 연 행이면 앞 종료 시각으로 되돌린다 — 빈손은 이력·"진행 중"에 남지 않는다.
    if (open.created) await db.delete(jobRuns).where(eq(jobRuns.id, open.runId));
    // 되돌리기 — 앞 종결 시각으로(status는 다시 열 때 건드리지 않았다).
    else await db.update(jobRuns).set({ finishedAt: open.prevFinishedAt }).where(eq(jobRuns.id, open.runId));
    return null;
  }
  if (u.status === "blocked" && !extra.limit && u.blocker == null) {
    // 배선 고장 — 열린 버킷 행을 failed 단위로 닫은 뒤 던진다(열린 채 두면 "진행 중"이 거짓으로 남는다).
    // blocker가 있으면(쓸 공급자가 이미 정지 중이라 부르지 않은 막힘) 한도가 아니라서 limit 없이 blocked 단위로 센다 — 아래 한도 요약 칸(blockedReason·resetAt)은 쓰지 않아 앞서 남은 진짜 한도 기록을 지우지 않는다.
    await recordUnitEnd(db, open, { ...u, status: "failed", error: MISSING_LIMIT }, { limit: null }, now);
    throw new Error(MISSING_LIMIT);
  }
  const [row] = await db.select().from(jobRuns).where(eq(jobRuns.id, open.runId)).limit(1);
  if (!row) throw new Error(`버킷 행 ${open.runId}이 없다 — 단위 시작 기록이 사라졌다`);
  const prev: Record<string, unknown> = row.summary ?? {};
  const tally: UnitTally = {
    unitsOk: num(prev.unitsOk) + (u.status === "ok" ? 1 : 0),
    unitsFailed: num(prev.unitsFailed) + (u.status === "failed" ? 1 : 0),
    unitsBlocked: num(prev.unitsBlocked) + (u.status === "blocked" ? 1 : 0),
  };
  const partial = num(prev.unitsPartial) + (u.status === "partial" ? 1 : 0);
  if (partial > 0) tally.unitsPartial = partial;
  const status = bucketStatus(tally);
  const summary: Record<string, unknown> = { ...addCounters(prev, u.counters), ...tally, lastUnitId: u.unitId };
  if (u.status === "failed") summary.lastError = (u.error ?? "사유 미상").slice(0, 300);
  if (u.status === "partial" && u.error) summary.lastError = u.error.slice(0, 300);
  if (u.status === "blocked" && extra.limit) Object.assign(summary, blockedFields(extra.limit));
  // 종류별 기록은 앞 단위들의 것(옛 행에는 없다 — 방어적으로 읽는다)에 이 단위의 것을 더한다. 어느 단위도 종류를 안 물었으면 칸을 만들지 않는다.
  // 단 호출이 이미 쌓였는데 종류 칸이 없는 행(이 기록이 들어가는 시간의 버킷 — 그 시간 앞 단위들은 칸 없이 호출 수만 쌓았다)에는 칸을 시작하지 않는다: 시작하면 종류별 calls의 합이
  // llmClaude + llmCodex + llmAgy보다 모자라 "칸이 있는 행은 늘 합이 같다"가 깨진다. 그 행의 회차 줄은 종전 단위 수 그대로다.
  const prevKinds = readKindTallies(prev.kinds);
  const startsLate = Object.keys(prevKinds).length === 0 && llmCallsOf(prev) > 0;
  const kinds = startsLate ? {} : mergeKindTallies(prevKinds, u.kinds);
  if (Object.keys(kinds).length > 0) summary.kinds = kinds;
  else delete summary.kinds; // 시작하지 않은 행에 앞서 남은 모양 틀린 칸도 치운다(읽는 쪽은 어차피 빈 칸으로 읽는다)
  // 공급자 칸은 "마지막으로 답한 값" — 공급자를 싣지 않은 단위는 앞 값을 지우지 않는다.
  const provider = u.provider ?? row.provider ?? null;
  const model = u.provider != null ? (u.model ?? null) : (row.model ?? null);
  const unitCount = row.unitCount + 1;
  await db.update(jobRuns)
    .set({ finishedAt: now, unitCount, status, summary, provider, model })
    .where(eq(jobRuns.id, row.id));
  return { runId: row.id, status, unitCount };
}

/** 회차 행을 연다(finished_at null — 좌초 추적). status는 명시한다(0056에서 기본값 제거 — audit A33): 열린 행은
 *  status가 아니라 finished_at null로 식별한다. */
export async function openRound(db: Db, jobId: JobId, now: Date = new Date()): Promise<string> {
  const [ins] = await db.insert(jobRuns).values({ job: jobId, startedAt: now, status: "ok" }).returning({ id: jobRuns.id });
  return ins.id;
}

/** 회차 행을 결과로 닫는다. partial·failed 사유는 `error`(스펙 §2·Task 5), blocked는 고정 형상(R37)만,
 *  회차 안에서 격리한 실패(RoundResult.lastError — ok 회차도)는 버킷 행과 같은 `lastError` 칸(embed-fix). */
export async function closeRound(
  db: Db, runId: string, r: RoundResult, extra: RecordExtra, now: Date = new Date(),
): Promise<void> {
  if (r.status === "blocked" && !extra.limit && r.blocker == null) {
    // 버킷과 같은 규율 — 열린 회차 행을 failed로 닫은 뒤 던진다.
    await closeRound(db, runId, { ...r, status: "failed", error: MISSING_LIMIT }, { limit: null }, now);
    throw new Error(MISSING_LIMIT);
  }
  const summary: Record<string, unknown> = addCounters({}, r.counters);
  // 종류별 기록 — 회차 하나가 한 단위라 더할 앞이 없다(한도로 막힌 회차 · 실패한 회차도 그 전에 답이 온 호출을 싣는다). 종류를 안 물었으면 칸이 없다.
  if (r.kinds != null && Object.keys(r.kinds).length > 0) summary.kinds = r.kinds;
  if (r.status === "blocked" && extra.limit) Object.assign(summary, blockedFields(extra.limit));
  else {
    // 공급자 아닌 막힘(B4) — 고정 어휘 + 사람이 읽는 사유(error). 한도 형상(resetAt)은 싣지 않는다(재개 시각을 모른다 — 지어내지 않는다).
    if (r.status === "blocked" && r.blocker === "embed") summary.blockedReason = EMBED_BLOCKED_REASON;
    if (r.error) summary.error = r.error.slice(0, 300);
    if (r.lastError) summary.lastError = r.lastError.slice(0, 300);
  }
  await db.update(jobRuns).set({
    finishedAt: now, status: r.status, unitCount: r.unitCount, summary,
    provider: r.provider ?? null, model: r.model ?? null,
  }).where(eq(jobRuns.id, runId));
}
