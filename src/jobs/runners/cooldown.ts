/**
 * 단위 억제 기억 — 잡마다 한 벌(설계 §3 "단위 실패 → 그 단위 억제").
 *
 * 왜 필요한가: 한 단위씩 도는 러너는 선별이 결정론이라, 결정적으로 실패하는 top-1이 매 판정마다 다시
 * 뽑힌다(구 run-verify의 R2 논증 — "예산을 1씩 쪼개면 실패한 top-1이 매 호출 다시 뽑힌다"). 그래서
 * 실패한 단위를 지수 백오프로 잠시 빼 둔다. 규칙·만료는 notes/failure-cooldown.ts(순수) 그대로다.
 *
 * 두 층이다(2026-10-05):
 *   · 메모리 책(잡마다 한 벌) — 대기 곡선(failureWaitMs)의 계산 자리. JobCtx(데몬이 조립)에 칸을 늘리지 않는 모듈 상태다.
 *   · DB 표 `job_unit_failures` — 단위별 **연속** 실패 수. 메모리뿐이던 동안 데몬이 재시작할 때마다(로그상 44회) 억제가 0이 되어
 *     결정적으로 실패하는 단위가 재시작마다 다시 시도됐다. 실패 시 +1(noteUnitFailure), 성공 시 행 삭제(noteUnitSuccess), 그리고
 *     프로세스가 그 잡의 억제를 처음 조회할 때 표로 메모리 책을 시드한다(unitSkipIds) — 곡선은 메모리 책의 것 그대로다.
 *   연속 실패가 `UNIT_FAILURE_GIVE_UP`에 닿은 단위는 **포기**한다(선별에서 뺀다). 수동 회차([지금 실행] — ctx.manual)는 억제도 포기도
 *   보지 않고 한 번 시도하며, 성공하면 행이 지워져 포기가 풀린다.
 * 표를 못 읽고 못 쓰면(마이그레이션 전·DB 오류) 메모리 책만으로 종전처럼 돈다 — 억제 기록이 단위를 죽이면 안 된다.
 *
 * 잡마다 따로 두는 이유는 키 공간이 달라서다(note·suggest = 논문 id · enrich = `kind:id` · verify = `name/label` · s2 = `capture:<ref>` —
 * 2026-11-08 포착 다시 묻기) — 같은 논문이 note에서 실패해도 suggest 큐의 그 논문은 굶기지 않는다.
 * 데몬 밖에서 쓰는 자리가 하나 있다(2026-11-08): 웹의 대화 포착이 S2가 답하지 못한(429·5xx·망) ref를 `bumpUnitFailure`로 s2 칸에 남기고,
 * s2 회차가 `failingUnits`로 골라 다시 묻는다(capture.ts recaptureTransient — 억제·포기는 다른 잡과 같은 unitSkipIds). 웹 프로세스에는
 * 걸음이 없으므로 bumpUnitFailure는 표만 쓰고 메모리 책·걸음 기록은 건드리지 않는다.
 * 비우는 자리(데몬): `run:<id>` 수동 신호 → clearUnitCooldowns(id) · `resume:<provider>` → clearUnitCooldowns(). 메모리 책만 비운다
 * (표의 연속 실패 수는 사실이라 그대로다 — 포기된 단위는 수동 회차가 성공시켜야 풀린다).
 * 한도(blocked)·공급자 정지는 여기 오지 않는다 — 대상 탓이 아니라 공급자의 벽이다(러너가 blockedUnit으로 먼저 착지한다).
 */
import { and, asc, eq, lte, sql } from "drizzle-orm";
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, jobUnitFailures } from "@/db/schema";
import type { Db } from "@/db/client";
import { createFailureCooldown, type FailureCooldown } from "@/notes/failure-cooldown";
import { formatRunError } from "@/ops/job-runs";
import type { JobId } from "@/jobs/ids";

/**
 * 같은 단위가 이만큼 **연속** 실패하면 더 시도하지 않는다. 5인 이유: 대기 곡선이 1·2·4·8·16시간이라 다섯 번이면 하루 넘게 다섯 번을
 * 서로 다른 때에 해 본 것이다 — 일시 장애(환경·네트워크)는 그 안에 풀리고, 그래도 실패하면 대상 자체의 결정적 고장으로 본다.
 * 검증 잡의 DB 시도 상한(3 — src/verify/attempt.ts)보다 느슨하게 둔다: 이쪽은 그 상한이 없는 잡(note·suggest·enrich·verify.benchmark)의 안전판이다.
 */
export const UNIT_FAILURE_GIVE_UP = 5;

const LAST_ERROR_MAX = 500;

const books = new Map<JobId, FailureCooldown>();
/** 잡별로 "이 DB에서 시드했다" — 프로세스당 한 번(테스트는 DB를 새로 만들어 서로 새지 않는다). 비우기(clear) 뒤에 다시 시드하지 않는다. */
const seeded = new Map<JobId, WeakSet<Db>>();

type Log = (m: string) => void;

export function unitCooldown(job: JobId): FailureCooldown {
  let book = books.get(job);
  if (book === undefined) {
    book = createFailureCooldown(NOTE_RUNNER_FAIL_COOLDOWN_MS);
    books.set(job, book);
  }
  return book;
}

/** job을 주면 그 잡만, 없으면 전부 — 실패 횟수도 0으로(사람이 "지금 다시"라고 했다). 메모리 책만이다(파일 머리). */
export function clearUnitCooldowns(job?: JobId): void {
  if (job === undefined) {
    for (const book of books.values()) book.clear();
    return;
  }
  books.get(job)?.clear();
}

/**
 * 선별에서 뺄 단위 id — 억제 중(메모리 책) ∪ 포기(표의 연속 실패 ≥ UNIT_FAILURE_GIVE_UP). 수동 회차는 빈 목록.
 * 이 프로세스가 그 잡을 처음 조회하면 표로 메모리 책을 시드한다(재시작 뒤에도 대기가 이어진다 — 만료·상한은 책의 규칙).
 */
export async function unitSkipIds(
  db: Db, job: JobId, now: Date, opts: { manual?: boolean; log?: Log } = {},
): Promise<string[]> {
  const book = unitCooldown(job);
  let rows: { unitId: string; failures: number; lastFailedAt: Date }[] = [];
  try {
    rows = await db
      .select({ unitId: jobUnitFailures.unitId, failures: jobUnitFailures.failures, lastFailedAt: jobUnitFailures.lastFailedAt })
      .from(jobUnitFailures)
      .where(eq(jobUnitFailures.job, job));
    let done = seeded.get(job);
    if (done === undefined) { done = new WeakSet(); seeded.set(job, done); }
    if (!done.has(db)) {
      for (const r of rows) book.restore(r.unitId, r.lastFailedAt, r.failures);
      done.add(db);
    }
  } catch (e) {
    opts.log?.(`실패 기억 읽기 실패(${job}): ${formatRunError(e)} — 이 프로세스의 억제만 본다`);
  }
  if (opts.manual) return [];
  const skip = new Set(book.activeIds(now));
  for (const r of rows) if (r.failures >= UNIT_FAILURE_GIVE_UP) skip.add(r.unitId);
  return [...skip];
}

/**
 * 이 걸음에 표에서 +1 한 단위 실패(2026-10-19 잡 실패 조사 B2) — 공급자 고장(서로 다른 단위의 연속 호출 실패 — loop.ts 회로 차단)이
 * 걸리는 걸음에서 그 연속 구간의 +1을 **되돌린다**: 회로가 걸릴 정도면 단위 탓이 아니다. 10-16 공급자 고장 동안 enrich 단위(cyclegan)가
 * 연속 5회로 포기된 것이 실사고다. 적는 자리는 noteUnitFailure 하나(표 쓰기가 성공했을 때만), 꺼내는 자리는 걸음(executeJob — 데몬이 걸음
 * 시작에 한 번 비우고 끝에 꺼내 StepOutcome.unitFailures에 싣는다). 모듈 상태인 이유: 러너 계약(UnitResult)에 칸을 늘리지 않는다 —
 * 단위 실패를 적는 러너가 넷(note·suggest·enrich·verify)이고, 걸음은 한 번에 하나라 섞이지 않는다.
 */
export type NotedUnitFailure = { job: JobId; unitId: string };
let notedThisStep: NotedUnitFailure[] = [];

/** 쌓인 "이 걸음의 +1"을 꺼내며 비운다(LimitObserver·ProviderBreaker.take와 같은 꼴). */
export function takeNotedUnitFailures(): NotedUnitFailure[] {
  const out = notedThisStep;
  notedThisStep = [];
  return out;
}

/**
 * 표의 연속 실패 수만 1 올린다 — 메모리 책·걸음 기록(notedThisStep)은 건드리지 않는다. 데몬 밖에서 단위를 다음 회차에 맡기는 자리다(파일 머리 —
 * 웹 프로세스에는 걸음이 없어 걸음 기록은 쌓이기만 한다). noteUnitFailure의 표 쓰기도 이것이다(쓰기 한 벌).
 * 반환 = 올린 뒤의 연속 실패 수. 못 썼으면 null(로그만 — 기록이 단위를 죽이면 안 된다).
 */
export async function bumpUnitFailure(
  db: Db, job: JobId, unitId: string, error: string, now: Date, log?: Log,
): Promise<number | null> {
  try {
    const lastError = error.slice(0, LAST_ERROR_MAX);
    const [row] = await db
      .insert(jobUnitFailures)
      .values({ job, unitId, failures: 1, lastFailedAt: now, lastError })
      .onConflictDoUpdate({
        target: [jobUnitFailures.job, jobUnitFailures.unitId],
        set: { failures: sql`${jobUnitFailures.failures} + 1`, lastFailedAt: now, lastError },
      })
      .returning({ failures: jobUnitFailures.failures });
    return row?.failures ?? null;
  } catch (e) {
    log?.(`실패 기억 쓰기 실패(${job} ${unitId}): ${formatRunError(e)}`);
    return null;
  }
}

/** 단위가 실패했다 — 메모리 책에 넣고 표의 연속 실패 수를 1 올린다(bumpUnitFailure). 포기 상한에 닿는 순간 로그 한 줄. */
export async function noteUnitFailure(
  db: Db, job: JobId, unitId: string, error: string, now: Date, log?: Log,
): Promise<void> {
  unitCooldown(job).add(unitId, now);
  const failures = await bumpUnitFailure(db, job, unitId, error, now, log);
  if (failures === null) return;
  notedThisStep.push({ job, unitId });
  if (failures === UNIT_FAILURE_GIVE_UP) {
    log?.(`포기 ${job} ${unitId} — 연속 실패 ${UNIT_FAILURE_GIVE_UP}회, 더 시도하지 않는다([지금 실행]은 한 번 더 시도한다)`);
  }
}

export type FailingUnit = { unitId: string; failures: number; lastFailedAt: Date };

/**
 * 이 잡에서 지금 연속 실패 중인 단위 중 열쇠가 prefix로 시작하는 것 — 오래 기다린 순(마지막 실패가 이른 순, 같으면 열쇠 순). 다시 시도할 대상을
 * 표에서 고르는 자리(s2 회차의 포착 다시 묻기)가 쓴다. 억제·포기를 거르지 않는다 — 그것은 unitSkipIds의 일이다. 못 읽으면 빈 목록(로그만).
 */
export async function failingUnits(db: Db, job: JobId, prefix: string, log?: Log): Promise<FailingUnit[]> {
  try {
    const rows = await db
      .select({ unitId: jobUnitFailures.unitId, failures: jobUnitFailures.failures, lastFailedAt: jobUnitFailures.lastFailedAt })
      .from(jobUnitFailures)
      .where(eq(jobUnitFailures.job, job))
      .orderBy(asc(jobUnitFailures.lastFailedAt), asc(jobUnitFailures.unitId));
    return rows.filter((r) => r.unitId.startsWith(prefix));
  } catch (e) {
    log?.(`실패 기억 읽기 실패(${job}): ${formatRunError(e)}`);
    return [];
  }
}

/** 이 단위가 지금 연속 실패 중인가(열쇠가 정확히 같아야) — 포착의 14일 기억이 "S2가 답하지 못한 ref"를 "못 찾은 ref"로 치지 않으려고 묻는다.
 *  못 읽으면 false(종전처럼 — 기억 쪽 판단으로 돌아간다). */
export async function isFailingUnit(db: Db, job: JobId, unitId: string, log?: Log): Promise<boolean> {
  try {
    const [hit] = await db
      .select({ unitId: jobUnitFailures.unitId })
      .from(jobUnitFailures)
      .where(and(eq(jobUnitFailures.job, job), eq(jobUnitFailures.unitId, unitId)))
      .limit(1);
    return hit != null;
  } catch (e) {
    log?.(`실패 기억 읽기 실패(${job} ${unitId}): ${formatRunError(e)}`);
    return false;
  }
}

/**
 * 단위 실패 +1 하나를 되돌린다(B2 — 공급자 고장의 연속 구간). −1 하고, 0 이하가 되면(그 걸음에 처음 생긴 행) 행을 지운다 — 포기 상한에
 * 닿았던 단위도 다시 선별에 든다. 사이에 성공(noteUnitSuccess)이 행을 지웠으면 할 일이 없다(0행). 마지막 사유·시각은 되돌리지 않는다
 * (옛 값을 남기지 않는다 — 사유 칸은 "마지막 실패"의 기록이라 그대로 둬도 거짓이 아니다). 메모리 책(대기 곡선)은 건드리지 않는다:
 * 공급자 정지(1시간)가 어차피 그 단위들을 쉬게 하고, 책은 재시작이면 표로 다시 시드된다. 실패해도 단위를 죽이지 않는다(로그만).
 */
export async function undoUnitFailure(db: Db, job: JobId, unitId: string, log?: Log): Promise<void> {
  const key = and(eq(jobUnitFailures.job, job), eq(jobUnitFailures.unitId, unitId));
  try {
    await db.update(jobUnitFailures).set({ failures: sql`${jobUnitFailures.failures} - 1` }).where(key);
    await db.delete(jobUnitFailures).where(and(key, lte(jobUnitFailures.failures, 0)));
  } catch (e) {
    log?.(`실패 기억 되돌리기 실패(${job} ${unitId}): ${formatRunError(e)}`);
  }
}

/** 단위가 성공했다 — 연속 실패가 끊겼으니 표의 행을 지운다(포기 표지도 함께 풀린다). */
export async function noteUnitSuccess(db: Db, job: JobId, unitId: string, log?: Log): Promise<void> {
  try {
    await db.delete(jobUnitFailures).where(and(eq(jobUnitFailures.job, job), eq(jobUnitFailures.unitId, unitId)));
  } catch (e) {
    log?.(`실패 기억 지우기 실패(${job} ${unitId}): ${formatRunError(e)}`);
  }
}
