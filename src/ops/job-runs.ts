/**
 * §10 job_runs 기록 계층 — 실행 사실의 단일 원천(신선도·이력 20 모두 여기서).
 *
 * recordRun: 잡을 감싸 startedAt→실행→ok/summary/finishedAt을 기록한다. 예외는 요약에 남기고
 * 재던진다(호출부의 부분 실패 문법 유지 — 던지되 사실은 관찰 가능). §6.5 ④ 예외 아님(사실 기록).
 * blocked(§8.3): fn이 `BlockedSignal`을 던지면 그 회차는 `status='blocked'`(ok=false)로 닫고
 * 신호가 실어 온 집계를 그대로 요약에 남긴다 — 예외는 그대로 재던져 호출부가 조용히 멈춘다.
 * `LimitError`가 신호 없이 그대로 올라온 회차도 blocked다(집계가 없으니 요약은 `{error}`).
 * 즉 catch는 3갈래다: BlockedSignal → LimitError → 그 밖(failed). 앞 둘이 blocked.
 */
import { desc, eq, and, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns } from "@/db/schema";
import { LimitError } from "@/notes/llm-limit";
import type { RunFailure } from "./schedule";
// 질의 인자 = job_runs.job 어휘(현행 JobId ∪ 구 이름 — 실행 구조 Task 1). 구 JobName(schedule.ts의 구 간격 표에서
// 파생)은 verify.author 같은 새 잡 id를 몰라 실행 구조 Task 8에서 갈아탔다.
import type { JobRunName } from "@/jobs/ids";

export type JobRunRow = typeof jobRuns.$inferSelect;

/**
 * 한도 blocked 신호(§8.3) — `failed`와 **뜻이 다른 종결**이라 예외 종류로 가른다.
 * 러너가 정책을 일시정지한 뒤 이걸 던지면 recordRun이 회차를 blocked로 닫고 **그대로 재던진다**
 * (호출부가 종료 경로를 고른다 — 여기서 삼키면 러너가 남은 큐로 계속 가 버린다).
 * summary를 신호가 들고 오는 이유는 `{error}` 덮어쓰기를 피하려는 것이다(그 전까지의 집계 보존).
 */
export class BlockedSignal extends Error {
  constructor(readonly summary: Record<string, unknown>, message: string) {
    super(message);
    this.name = "BlockedSignal";
  }
}

/** blocked 회차 summary의 추가 칸 — 생산자는 러너의 BlockedSignal·Task 7 run-record, 소비자는 src/jobs/summary.ts summarizeRun. */
export type BlockedRunSummary = { blockedReason: string; resetAt: string | null };

/** fn 반환을 summary jsonb로 정규화 — 객체는 그대로, 비객체(숫자 등)는 {value}로 감싼다. */
function toSummary(value: unknown): Record<string, unknown> {
  if (value != null && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  // ValueRunSummary 생산 지점(단일) — authors처럼 숫자 원반환하는 잡의 summary 형상.
  return { value } satisfies ValueRunSummary;
}

/** 잡 실행을 감싸 이력을 남긴다 — fn의 반환을 그대로 통과시키므로 기존 호출부를 감싸기만 하면 된다.
 *  status는 ok boolean과 대체로 **동기**다(ok→'ok', throw→'failed'). 예외 둘: 한도(§8.3)는 여기 catch가
 *  'blocked'로 닫고(ok=false), 좌초 종결 'aborted'는 회차 밖이라 abortUnfinishedRuns(같은 파일 말미)가
 *  기동 때 쓴다 — 여정 스펙 §8.3·§7.3. */
export async function recordRun<T>(db: Db, job: JobRunName, fn: () => Promise<T>): Promise<T> {
  const [run] = await db.insert(jobRuns).values({ job }).returning({ id: jobRuns.id });
  try {
    const out = await fn();
    await db
      .update(jobRuns)
      .set({ ok: true, status: "ok", finishedAt: new Date(), summary: toSummary(out) })
      .where(eq(jobRuns.id, run.id));
    return out;
  } catch (e) {
    // (T8) blocked 신호(§8.3) — 한도는 고장이 아니다. ok=false지만 {error}로 덮지 않고 신호가
    // 들고 온 집계를 그대로 남긴다(막히기 전까지 몇 편 끝냈는지가 이력에서 사라지면 안 된다).
    if (e instanceof BlockedSignal) {
      await db
        .update(jobRuns)
        .set({ ok: false, status: "blocked", finishedAt: new Date(), summary: e.summary })
        .where(eq(jobRuns.id, run.id));
      throw e;
    }
    const message = String(e instanceof Error ? e.message : e).slice(0, 300);
    // (T9용 선제 배치) 데몬 루프는 BlockedSignal을 만들지 않고 LimitError를 그대로 올린다 —
    // 그 회차도 blocked다(D10). 집계를 들고 오지 않으므로 summary는 {error} 그대로다.
    const status = e instanceof LimitError ? ("blocked" as const) : ("failed" as const);
    await db
      .update(jobRuns)
      .set({ ok: false, status, finishedAt: new Date(), summary: { error: message } satisfies ErrorRunSummary })
      .where(eq(jobRuns.id, run.id));
    throw e;
  }
}

/**
 * 노트 러너가 `job_runs.summary`에 남기는 shape — **생산자와 소비자를 잇는 계약**.
 *
 * 생산자는 `scripts/note-run.ts`(import하면 main()이 도는 파일이라 테스트가 못 닿는다)이고
 * 소비자는 `src/jobs/summary.ts`의 라벨 표(note·suggest + 구 `notes` 표)다. 둘을 사람 눈으로만 잇던
 * 동안, 러너에 큐가 하나 늘었는데 화면이 그 카운트를 통째로 못 읽는 일이 실제로 났다. 이제 러너의
 * 반환이 `satisfies NoteRunSummary`이고 라벨 표가 `Vocab<NoteRunSummary>`(= 이 타입의 `keyof`)로
 * 묶이므로 **한쪽에서 키 이름을 바꾸면 반대쪽에서 tsc가 터진다.**
 *
 * 규율: **단위가 다른 숫자는 갈라 둔다.** 논문(A·B)과 개념·분야(D)는 비용도 소진 수단도 달라
 * `targets`/`done`/`failed`에 합치면 이력에서 어느 쪽이 밀렸는지 못 읽는다.
 */
export type NoteRunSummary = {
  /** 논문 큐(A·B) */
  targets: number; done: number; failed: number;
  targetsA: number; targetsB: number; doneA: number; doneB: number;
  /** 연결 제안 인입 결과 */
  deposited: number; autoApplied: number; skippedRejected: number; skippedUnknown: number;
  /** 개념·분야 큐(D) — `EnrichTally`를 그대로 펼친 것(notes/run-enrich.ts) */
  targetsD: number; doneD: number; failedD: number;
  dCreated: number; dUpdated: number; dNoChange: number;
  dUnparsed: number; dIdentical: number; dSkippedLocked: number;
  dSectionSumMismatch: number;
  /** 검증 큐(V — 신규 벤치마크 제안 자동 검증 + 저자 정체성·프로필) — `PassVTally`를 그대로 펼친 것
   *  (verify/run-verify.ts). outcome→키 매핑의 원천은 verify/verifier.ts VerifyOutcomeKind 도크
   *  (autoRejected→vListRejected 예외 포함). 키 확장은 의식적 계약 변경이다 — 트립와이어
   *  (tests/jobs/summary.test.ts verify.* 칸 — 실행 구조 Task 8이 옮김)를 같은 커밋에서 갱신한다(V-Task 5 → 저자 T3). */
  targetsV: number; doneV: number; failedV: number;
  vCreated: number; vFolded: number; vOriginPaper: number; vRejected: number;
  vAutoApproved: number; vListRejected: number; vUnparsed: number;
  /** 저자 검증기 칸(저자 스펙 §4.6 — "요약 키 공용 합산" 이월 해소). failedV·vUnparsed는 공용. */
  vProfiled: number; vCorrected: number; vAmbiguous: number;
  /** 기관 검증기 칸(기관 스펙 §5.5) — 승격 묶음 단위. 프로필은 vProfiled 공용. */
  vPromoted: number;
  /** LLM 공급자별 호출 수·폴백 횟수(이중화 설계 §6) — 단위가 "LLM 호출 1회"라 논문·개념·검증
   *  어느 칸에도 안 합친다. llmClaude+llmCodex = 그 회차의 총 호출 수이고, llmFallbacks는 **그 합계의
   *  부분집합**이다 — 주 공급자가 죽어 보조가 답한 횟수(그 호출도 보조 쪽 칸에 이미 세어져 있다).
   *  0이 아닌 회차는 주 공급자 가용성을 의심하라는 신호(로그 '폴백:' 줄에 사유가 함께 남는다). */
  llmClaude: number; llmCodex: number; llmFallbacks: number;
  /** 그 회차의 선택. model은 공급자 라벨("claude:sonnet"·"codex:gpt-6-astra" — providerLabel) */
  pass: string; model: string; effort: string;
};

/**
 * 주간 계열 잡 요약 shape(S-Task C2) — NoteRunSummary에서 증명된 satisfies 계약을 비-notes
 * 잡으로 확장한 것. 생산자 실측(은퇴 전 기준 — 수확 스텝·weekly 묶음 행. 지금 생산은 src/jobs/runners/*·run-record.ts):
 *   · weekly  → 구 묶음 회차가 기록({ok, steps, ranAt}) — 과거 행 읽기용            — satisfies 그 자리
 *   · rebuild → buildCitationsForCorpus(BuildReport)                     — satisfies는 수확 잡 러너(harvest.ts)
 *   · judge   → judgeBatch(JudgeBatchResult)                             — satisfies는 수확 잡 러너(harvest.ts)
 *   · authors·evolution 등 비객체 반환 → toSummary가 {value}로 감싼다     — satisfies 그 자리
 *   · 실패 회차(전 잡 공통) → recordRun catch가 {error} 기록              — satisfies 그 자리
 * 키를 여기 선언하고 생산자가 satisfies, 소비자(src/jobs/summary.ts 잡별 라벨 표 `Vocab<shape>`)가
 * 같은 타입을 물면 **한쪽에서 키가 바뀔 때 tsc가 터진다**(bare 문자열이던 시절엔 무신호 표류).
 * (cwc·s2·github·conferences 요약은 실행 구조 Task 8부터 수확 리포트 타입(CwcHarvestReport·HarvestReport·
 *  GithubReport·ConfReport)과 새 러너 counters 키 표에 묶인 라벨 표가 읽는다 — 이 파일에 shape를 더 얹지 않는다.)
 */
export type WeeklyRunSummary = { ok: boolean; steps: number; ranAt: unknown };
export type RebuildRunSummary = { auto: number; pending: number; unrecognizedStyle: string[] };
export type JudgeRunSummary = { judged: number; promoted: number };
export type ValueRunSummary = { value: unknown };
/** 실패 회차 shape — 생산자는 아래 recordRun의 catch 한 곳(satisfies 그 자리). */
export type ErrorRunSummary = { error: string };

/**
 * 실패 로그 한 줄 — message에 stderr를 덧붙인다. `execFileSync`가 던지는 오류의 message는
 * "Command failed: claude.cmd -p"뿐이라 **왜** 죽었는지(사용 한도·인증·네트워크)가 로그에 안 남는다.
 * 08-06 자정 회차의 실패 18건이 정확히 이 상태였다 — 원인(한도)을 로그가 스스로 말했어야 했다.
 * 진짜 사유는 stderr에 있고 `execFileSync` 오류 객체가 그것을 `stderr` 필드로 들고 온다.
 */
export function formatRunError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const stderr = (e as { stderr?: unknown } | null)?.stderr;
  const detail = stderr == null ? "" : String(stderr).trim();
  return (detail ? `${msg} — ${detail}` : msg).slice(0, 300);
}

/** 최근 실행 이력(startedAt 내림) — /status 이력 · /status/jobs 이력 표(§5 최근 50). job을 주면 그 잡만
 *  (이력 표 잡 필터 · 표 로더의 잡별 최근 N — 둘이 같은 질의를 쓰게 인자로 연다). 인덱스 (job, startedAt). */
export async function recentRuns(db: Db, limit: number = 20, job?: JobRunName): Promise<JobRunRow[]> {
  return db
    .select()
    .from(jobRuns)
    .where(job == null ? undefined : eq(jobRuns.job, job))
    .orderBy(desc(jobRuns.startedAt))
    .limit(limit);
}

/** 잡별 마지막 성공(ok=true)의 startedAt — 신선도 판정의 입력. 실패 실행은 제외. */
export async function lastOkBySource(db: Db): Promise<Partial<Record<JobRunName, Date>>> {
  const rows = await db
    .select({ job: jobRuns.job, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(eq(jobRuns.ok, true))
    .orderBy(desc(jobRuns.startedAt));
  const map: Partial<Record<JobRunName, Date>> = {};
  for (const r of rows) {
    // 내림차순이므로 소스별 최초 등장이 곧 마지막 성공.
    if (!(r.job in map)) map[r.job] = r.startedAt;
  }
  return map;
}

/**
 * 특정 잡의 마지막 **성공** 회차 한 행(없으면 null) — job_runs_job_started_idx를 타는 1행 조회.
 *
 * 시각만 필요한 곳(lastOkOf)과 요약까지 필요한 곳(/status 큐레이션 카드)이 갈리는데 질의를 두 벌
 * 적으면 "마지막 성공"의 뜻(ok=true만 · startedAt 기준)이 한쪽에서만 바뀌는 날이 온다. 질의는
 * 여기 한 벌이고 아래 lastOkOf는 그 결과에서 칸 하나를 꺼낼 뿐이다.
 */
export async function lastOkRunOf(db: Db, job: JobRunName): Promise<JobRunRow | null> {
  const [row] = await db
    .select()
    .from(jobRuns)
    .where(and(eq(jobRuns.job, job), eq(jobRuns.ok, true)))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  return row ?? null;
}

/** 특정 잡의 마지막 성공 시각(없으면 null) — 러너 신선도 가드용. */
export async function lastOkOf(db: Db, job: JobRunName): Promise<Date | null> {
  return (await lastOkRunOf(db, job))?.startedAt ?? null;
}

/**
 * 마지막 성공 이후의 연속 실패(순수) — 입력은 **startedAt 내림차순** 회차 목록이다.
 *
 * 세는 규칙 둘:
 *   - blocked는 세지 않고 **연속도 끊지 않는다**. 한도는 그 잡의 고장이 아니라 공급자의 벽이고
 *     (§8.3) 이미 정책 일시정지가 받고 있다 — 논문 실패 억제가 LimitError를 안 받는 것과 같은 규율.
 *   - aborted는 **센다**. 좌초는 그 회차가 못 끝났다는 사실이고, 기동마다 같은 회차를 다시 여는
 *     증폭(잠금 상실 → 재시작 반복)을 막는 자리가 정확히 여기다.
 */
export function failureStreakOf(
  rows: readonly Pick<JobRunRow, "startedAt" | "ok" | "status">[],
): RunFailure | null {
  let n = 0;
  let at: Date | null = null;
  for (const r of rows) {
    if (r.ok) break;                      // 성공을 만나면 그 앞은 이미 갚은 빚이다
    if (r.status === "blocked") continue; // 한도는 실패가 아니다(위 도크)
    if (at == null) at = r.startedAt;     // 가장 최근 실패의 시각
    n += 1;
  }
  return at == null ? null : { at, n };
}

/** 위 판정의 입력을 읽어 온다 — 최근 limit 회차만 본다(대기에 24h 상한이 있어 n이 더 커져도 답이 같다). */
export async function runFailureStreak(db: Db, job: JobRunName, limit: number = 20): Promise<RunFailure | null> {
  const rows = await db
    .select({ startedAt: jobRuns.startedAt, ok: jobRuns.ok, status: jobRuns.status })
    .from(jobRuns)
    .where(eq(jobRuns.job, job))
    .orderBy(desc(jobRuns.startedAt))
    .limit(limit);
  return failureStreakOf(rows);
}

/** 좌초 회차의 요약 — 사유를 문자열 하나로 못박는다(소비자가 문자열을 지어내지 않게). */
export const ABORTED_RUN_SUMMARY = { reason: "runner restarted" } as const;

/**
 * 기동 복구(D11·스펙 §7.3) — finished_at null 행을 전부 `aborted`로 닫고 건수를 돌려준다.
 *
 * 상주 데몬은 강제 종료를 전제로 산다(스케줄러가 실패 시 1분 뒤 무제한 재시작): 프로세스가 죽으면
 * 그 회차 행은 영영 미완으로 남아 이력·신선도에 구멍을 낸다. 잠금이 advisory lock으로 옮겨간 뒤로
 * 이 행들은 더 이상 "동시 실행 판정"의 재료가 아니므로(연결이 끊기면 커널이 잠금을 푼다), 남은
 * 용도는 정직한 이력뿐이다 — 그래서 추측(좌초 창 산식)이 아니라 사실(닫혔는가)로 닫는다.
 *
 * 잡 종류를 가리지 않는다(스펙 문언 그대로). 마침 돌고 있던 주간 러너의 행까지 닫히지만, 그쪽
 * recordRun이 끝나며 **같은 id**를 ok/finishedAt/summary로 다시 UPDATE하므로 자기 치유된다.
 *
 * 요약은 덮지 않고 **병합**한다(`summary || {"reason":"runner restarted"}` — 실행 구조 Task 8 코디네이터 판정 a).
 * 즉시·배치 잡의 버킷 행(Task 7)은 단위가 도는 동안 열려 있어, 단위 도중 죽으면 그 시간 앞 단위들의 집계와
 * LLM 호출 수(llmClaude·llmCodex — todayLlmCalls의 원천)가 이 행에 이미 있다. 사유 한 칸으로 덮으면 이력과
 * 일일 총량 시드에서 그 호출들이 사라진다. 회차 행은 열 때 요약이 비어 있어 결과가 사유 한 칸 그대로다.
 */
export async function abortUnfinishedRuns(db: Db): Promise<number> {
  const rows = await db
    .update(jobRuns)
    .set({
      status: "aborted", ok: false, finishedAt: new Date(),
      summary: sql`coalesce(${jobRuns.summary}, '{}'::jsonb) || ${JSON.stringify(ABORTED_RUN_SUMMARY)}::jsonb`,
    })
    .where(isNull(jobRuns.finishedAt))
    .returning({ id: jobRuns.id });
  return rows.length;
}
