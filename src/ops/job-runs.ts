/**
 * §10 job_runs 읽기·요약 형상 계층 — 실행 사실의 읽기 쪽 단일 원천(신선도·이력 표 모두 여기서).
 *
 * **쓰기는 여기 없다**(실행 구조 리뉴얼 — 최종 리뷰 M3): 회차·버킷 행을 여닫는 것은 src/jobs/run-record.ts
 * (openRound·closeRound·recordUnitStart·recordUnitEnd — 데몬 걸음 loop.ts가 부른다) 한 벌이고, 종전의 잡 래퍼
 * (회차를 감싸 ok/summary를 쓰고 blocked 신호 예외로 한도를 가르던 것)는 소비처 0으로 은퇴했다. 남은 것:
 *   - 과거·현행 summary의 **형상 타입**(생산자·소비자 계약 — 아래 *RunSummary) — 이력 화면이 옛 행도 읽는다.
 *   - 읽기 질의(recentRuns·lastFreshBySource)와 실패 연속 셈(failureStreakOf — src/jobs/backoff.ts가 판정한다).
 *   - 회차 성공·신선 술어(isOkRun·isFreshRun — audit A33: 구 `ok` 불리언 대신 status + finished_at 한 벌).
 *   - 실패 로그 한 줄(formatRunError)·기동 복구(abortUnfinishedRuns).
 */
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns } from "@/db/schema";
import type { RunFailure } from "./schedule";
// 질의 인자 = job_runs.job 어휘(현행 JobId ∪ 구 이름 — 실행 구조 Task 1). 구 JobName(schedule.ts의 구 간격 표에서
// 파생)은 verify.author 같은 새 잡 id를 몰라 실행 구조 Task 8에서 갈아탔다.
import type { JobRunName } from "@/jobs/ids";
// 실패 사유 한 줄(formatRunError)이 codex `--json` 사건 줄의 오류 글을 읽는다 — 읽는 규칙은 순수 모듈(jobs/call-usage.ts) 한 곳.
import { codexEventReason, reasonLine } from "@/jobs/call-usage";

export type JobRunRow = typeof jobRuns.$inferSelect;

/** 성공 회차 = status 'ok' ∧ 종결(finished_at not null) — 구 `ok` 불리언의 대체(audit A33). 진행 중 행(열린 회차·
 *  다시 연 버킷 — 구 ok가 true로 남던 자리)은 성공이 아니다. 주기 도래(lastOkAt)·연속 실패가 이것을 쓴다. */
export function isOkRun(r: Pick<JobRunRow, "status" | "finishedAt">): boolean {
  return r.status === "ok" && r.finishedAt != null;
}

/** 주기 판정이 "돌았다"고 치는 회차(2026-10-25 후속 5) = 성공(isOkRun) ∪ 종결된 partial 중 **처리 1건 이상**(unit_count ≥ 1 —
 *  회차 잡의 처리 수: s2 = 채움+재수확 · authors = 갱신 저자 · github = 측정 저장소). 처리 0건 partial(전부 실패)은 세지 않는다 —
 *  다음 회차를 하루 미룰 이유가 없고, 그 사이 대기는 백오프(partial 1단계·S2 429 회로)가 건다. 소비자는 state.ts runFactsOf(lastDoneAt).
 *  (2026-12-02) S2 수확(JOB_META.retryPartial — s2·authors)에는 쓰지 않는다 — runFactsOf가 ok만 세어 부분 회차를 그날 다시 돌린다. */
export function isDoneRun(r: Pick<JobRunRow, "status" | "finishedAt"> & { unitCount?: number }): boolean {
  return isOkRun(r) || (r.status === "partial" && r.finishedAt != null && (r.unitCount ?? 0) >= 1);
}

/** 신선도가 세는 회차 = 종결된 ok ∪ partial(audit A35) — partial은 수확이 한 걸음 나아간 회차다(S2 429 등).
 *  데몬의 주기 도래(isOkRun)와 다른 질문이다: partial 뒤에도 잡은 다음 틱에 이어 가지만 데이터는 새로 들어왔다. */
const FRESH_RUN_STATUSES = ["ok", "partial"] as const satisfies readonly JobRunRow["status"][];
export function isFreshRun(r: Pick<JobRunRow, "status" | "finishedAt">): boolean {
  return r.finishedAt != null && (FRESH_RUN_STATUSES as readonly string[]).includes(r.status);
}

/** blocked 회차 summary의 추가 칸 — 생산자는 src/jobs/run-record.ts(blockedFields — 판정 R37 고정 형상),
 *  소비자는 src/jobs/summary.ts summarizeRun·src/jobs/view.ts(재개 예정 추정). */
export type BlockedRunSummary = { blockedReason: string; resetAt: string | null };

/**
 * 노트·검증 계열 잡이 `job_runs.summary`에 남기는 shape — **생산자와 소비자를 잇는 계약**.
 *
 * 생산자는 잡 러너(src/jobs/runners/* — note·suggest·enrich·verify.* 단위 결과의 counters, 버킷 행에 run-record가
 * 누적)이고 과거 행은 은퇴한 구 노트 러너가 남긴 것이다. 소비자는 `src/jobs/summary.ts`의 라벨 표(note·suggest +
 * 구 `notes` 표)다. 둘을 사람 눈으로만 잇던 동안, 러너에 큐가 하나 늘었는데 화면이 그 카운트를 통째로 못 읽는
 * 일이 실제로 났다. 라벨 표가 `Vocab<NoteRunSummary>`(= 이 타입의 `keyof`)로 묶이므로 **이 타입에서 키 이름을
 * 바꾸면 라벨 표에서 tsc가 터진다**(카운터 칸 묶음 PassVTally·EnrichTally도 이 타입의 키를 그대로 쓴다).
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
  dCreated: number; dUpdated: number; dNoChange: number; dNotFound: number;
  dUnparsed: number; dIdentical: number; dSkippedLocked: number; dUnanswered: number;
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
  /** 인용 검증기 칸(2026-10-04 인박스 스펙 §7) — 묶음 단위 vCitationBatches(doneV에 합산) + 쌍 단위 판정 4칸(확인·아님·못 정함·못 읽음 —
   *  단위가 쌍이라 doneV·targetsV와 합치지 않는다). */
  vCitationBatches: number; vSame: number; vDifferent: number; vUnsure: number; vUnread: number;
  /** 출처 검증기 칸(2026-10-04 인박스 스펙 §7 verify.venue) — 논문 단위 답 셋(확정·게재처 없음·못 정함) + 다시 볼 것(근거 URL 재시도 —
   *  답을 미룸) — 넷 다 doneV에 합산. */
  vVenueAssigned: number; vVenueUnpublished: number; vVenueUnsure: number; vVenueRetry: number;
  /** LLM 공급자별 호출 수·폴백 횟수(이중화 설계 §6) — 단위가 "LLM 호출 1회"라 논문·개념·검증
   *  어느 칸에도 안 합친다. llmClaude+llmCodex+llmAgy = 그 회차의 총 호출 수이고, llmFallbacks는 **그 합계의
   *  부분집합**이다 — 주 공급자가 죽어 보조가 답한 횟수(그 호출도 보조 쪽 칸에 이미 세어져 있다).
   *  0이 아닌 회차는 주 공급자 가용성을 의심하라는 신호(로그 '폴백:' 줄에 사유가 함께 남는다). */
  llmClaude: number; llmCodex: number; llmFallbacks: number;
  /** agy가 답한 호출 수(2026-12-09 — 호출 종류 설계 §13.6) — 총 호출 수에 더한다(llmClaude+llmCodex+llmAgy). agy를 안 부른 회차엔 칸이 없다. */
  llmAgy?: number;
  /** 큰 모델로 다시 물은 수(2026-11-26 — trackLlm callStrong) — llmClaude+llmCodex+llmAgy의 부분집합(폴백처럼). 다시 묻지 않은 회차엔 칸이 없다. */
  llmEscalated?: number;
  /** 그 회차의 선택. model은 공급자 라벨("claude:sonnet"·"codex:gpt-6.2-astra" — providerLabel) */
  pass: string; model: string; effort: string;
};

/**
 * 주간 계열 잡 요약 shape(S-Task C2) — NoteRunSummary의 키 계약을 비-notes 잡으로 확장한 것. 대부분 **과거 행
 * 읽기용**이다(생산하던 구 주간 묶음·잡 래퍼는 은퇴했다 — 지금 생산은 src/jobs/runners/*·run-record.ts):
 *   · weekly  → 구 묶음 회차가 남긴 {ok, steps, ranAt}                    — 과거 행만
 *   · rebuild → buildCitationsForCorpus(BuildReport)                     — 현행 생산은 수확 잡 러너(harvest.ts)
 *   · authors·evolution 등 비객체 반환 → 구 잡 래퍼가 {value}로 감싼 행     — 과거 행만(0051 이전)
 *   · 실패 회차 → {error}                                                 — 구 래퍼 행 + 현행 run-record 회차 행
 * 소비자(src/jobs/summary.ts 잡별 라벨 표 `Vocab<shape>`)가 같은 타입을 물면 **키가 바뀔 때 tsc가 터진다**
 * (bare 문자열이던 시절엔 무신호 표류).
 * (cwc·s2·github·conferences 요약은 실행 구조 Task 8부터 수확 리포트 타입(CwcHarvestReport·HarvestReport·
 *  GithubReport·ConfReport)과 새 러너 counters 키 표에 묶인 라벨 표가 읽는다 — 이 파일에 shape를 더 얹지 않는다.)
 */
export type WeeklyRunSummary = { ok: boolean; steps: number; ranAt: unknown };
export type RebuildRunSummary = { auto: number; pending: number; unrecognizedStyle: string[] };
export type ValueRunSummary = { value: unknown };
/** 실패 회차 shape — 과거 행은 구 잡 래퍼, 현행은 run-record 회차 행의 error 칸. */
export type ErrorRunSummary = { error: string };

/**
 * 실패 로그 한 줄 — message에 stderr를 덧붙인다. `execFileSync`가 던지는 오류의 message는
 * "Command failed: claude.cmd -p"뿐이라 **왜** 죽었는지(사용 한도·인증·네트워크)가 로그에 안 남는다.
 * 08-06 자정 회차의 실패 18건이 정확히 이 상태였다 — 원인(한도)을 로그가 스스로 말했어야 했다.
 * 진짜 사유는 stderr에 있고 `execFileSync` 오류 객체가 그것을 `stderr` 필드로 들고 온다.
 */
export function formatRunError(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const exec = execFailureOf(e);
  if (exec != null) return formatExecFailure(msg, exec);
  // DB 오류(drizzle)의 message는 "Failed query: <SQL 전문>\nparams: …"라 300자가 SQL로 차고, 진짜 사유(드라이버·Postgres 오류)는
  // cause에만 있다 — 앞에 싣는다. 2026-11-27 스포트라이트 회차 실패의 사유 "Max number of parameters (65534) exceeded"가 이렇게 잘렸다.
  const cause = causeMessageOf(e);
  const head = cause !== "" && !msg.includes(cause) ? `${cause} — ${msg}` : msg;
  const stderr = (e as { stderr?: unknown } | null)?.stderr;
  const detail = stderr == null ? "" : String(stderr).trim();
  return (detail ? `${head} — ${detail}` : head).slice(0, RUN_ERROR_MAX);
}

/** 오류가 감싼 원인(Error cause — drizzle DrizzleQueryError가 드라이버 오류를 여기 둔다)의 사유 한 줄. 없으면 "". */
function causeMessageOf(e: unknown): string {
  const cause = (e as { cause?: unknown } | null)?.cause;
  if (cause == null) return "";
  return (cause instanceof Error ? cause.message : String(cause)).trim();
}

/** 실패 사유 한 줄의 상한 — 로그 한 줄·job_runs.summary.error(300)·단위 실패 사유가 같은 길이. */
const RUN_ERROR_MAX = 300;
/** stderr가 비었을 때 덧붙이는 stdout 꼬리 상한(사유 상한 안에서 더 줄어든다 — 머리 "명령 · exit"가 먼저 선다). */
const STDOUT_TAIL_MAX = 300;

type ExecFailure = { status: number | null; signal: string | null; killed: boolean; code: string | null; stdout: string; stderr: string };

/** child_process(execFileSync·spawnSync) 예외인가 — Node는 status·signal 칸을 **키로** 싣는다(값은 null일 수 있다). 그 밖의 예외는 null. */
function execFailureOf(e: unknown): ExecFailure | null {
  if (e == null || typeof e !== "object") return null;
  const o = e as Record<string, unknown>;
  if (!("status" in o) && !("signal" in o)) return null;
  const text = (v: unknown) => (v == null ? "" : String(v));
  return {
    status: typeof o.status === "number" ? o.status : null,
    signal: typeof o.signal === "string" ? o.signal : null,
    killed: o.killed === true,
    code: typeof o.code === "string" ? o.code : null,
    stdout: text(o.stdout), stderr: text(o.stderr),
  };
}

/** "Command failed: <명령줄 전문>"의 명령줄을 실행 파일 이름 하나로(`"C:\…\codex.exe" exec …` → `codex.exe`). 10-16~17 사유 400자 중
 *  350자가 명령줄이라 화면에서 사유가 안 보였다 — 무엇이 죽었는지는 이름이면 충분하다. 그 밖의 첫 줄은 그대로. */
export function shortenCommandLine(line: string): string {
  const PREFIX = "Command failed: ";
  if (!line.startsWith(PREFIX)) return line;
  const cmd = line.slice(PREFIX.length).trimStart();
  const token = cmd.startsWith('"') ? cmd.slice(1, Math.max(1, cmd.indexOf('"', 1))) : cmd.split(/\s+/)[0] ?? "";
  const name = token.split(/[\\/]/).pop() ?? token;
  return `${PREFIX}${name}`;
}

/**
 * 실행 실패 사유 — `"<원 메시지 첫 줄(명령줄은 실행 파일 이름만)> · exit <코드|신호> · stdout: …"`(2026-10-19 잡 실패 조사 B1).
 * 10-16 09:34~10-17 09:37 KST에 codex·claude가 2~3초 만에 **stderr 없이** 비정상 종료했는데 사유가 "Command failed: <명령줄>"뿐이라
 * 아무것도 알 수 없었다 — 종료 코드·신호·강제 종료 여부와, stderr가 비었으면 stdout 꼬리를 싣는다(stderr가 있으면 그것이 사유다 — codex 오류 사건의 글이 있으면 그것이 먼저, 아래).
 * 원 메시지는 **첫 줄만**: Node가 message 뒤에 stderr를 이미 붙여 오므로(checkExecSyncError) 통째로 쓰면 stderr가 두 번 실린다.
 * 꼬리를 쓰는 이유: codex는 결정적 `Error:` 줄 앞에 배너를 찍는다(llm-call primaryFailureReason과 같은 판단).
 * 사유의 우선순위(llm-call primaryFailureReason과 같다): ① codex 오류 사건의 글 — codex는 `--json`이라(호출 종류 설계 §8) 실패 사유가 stdout의 `error` · `turn.failed` 사건으로 온다(parseCodexEvents).
 * stderr 배너나 stdout의 JSON 꼬리가 사유 자리에 서면 단위 오류 · 실행 이력에 `{"type":"turn.failed",…}` 조각이 실리거나 진짜 사유가 잘려 나간다 ② stderr ③ stdout 꼬리.
 */
function formatExecFailure(msg: string, x: ExecFailure): string {
  const first = shortenCommandLine(msg.split(/\r?\n/)[0] ?? "");
  const how = x.signal ?? (x.status != null ? String(x.status) : x.code ?? "?");
  const head = `${first} · exit ${how}${x.killed ? "(killed)" : ""}`;
  const events = codexEventReason(x.stdout);
  const stderr = reasonLine(x.stderr);
  const stdout = reasonLine(x.stdout);
  const [sep, body, cap] = events !== "" ? [" — ", events, RUN_ERROR_MAX] : stderr !== "" ? [" — ", stderr, RUN_ERROR_MAX] : stdout !== "" ? [" · stdout: ", stdout, STDOUT_TAIL_MAX] : ["", "", 0];
  if (body === "") return head.slice(0, RUN_ERROR_MAX);
  const room = Math.min(cap, RUN_ERROR_MAX - head.length - sep.length);
  if (room <= 1) return head.slice(0, RUN_ERROR_MAX); // 말줄임표 한 칸도 못 남으면 머리만
  const tail = body.length > room ? `…${body.slice(-(room - 1))}` : body;
  return `${head}${sep}${tail}`;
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

/** 회차 행 전체 수 — /status 실행 이력 머리 "모두 보기 N →"(N = min(이 수, /status/jobs 이력 상한)). */
export async function countRuns(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(jobRuns);
  return row?.n ?? 0;
}

/** 신선 회차 한 줄 — 시각(startedAt)과 상태(ok | partial — 카드가 "수확(부분)"을 가른다). */
export type FreshRun = { at: Date; status: JobRunRow["status"] };

/** 잡별 마지막 신선 회차(isFreshRun — 종결된 ok ∪ partial) — 신선도 판정의 입력. 실패·진행 중은 제외. */
export async function lastFreshBySource(db: Db): Promise<Partial<Record<JobRunName, FreshRun>>> {
  const rows = await db
    .select({ job: jobRuns.job, startedAt: jobRuns.startedAt, status: jobRuns.status })
    .from(jobRuns)
    .where(and(inArray(jobRuns.status, [...FRESH_RUN_STATUSES]), isNotNull(jobRuns.finishedAt)))
    .orderBy(desc(jobRuns.startedAt));
  const map: Partial<Record<JobRunName, FreshRun>> = {};
  for (const r of rows) {
    // 내림차순이므로 소스별 최초 등장이 곧 마지막 신선 회차.
    if (!(r.job in map)) map[r.job] = { at: r.startedAt, status: r.status };
  }
  return map;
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
  rows: readonly Pick<JobRunRow, "startedAt" | "finishedAt" | "status">[],
): RunFailure | null {
  let n = 0;
  let at: Date | null = null;
  for (const r of rows) {
    if (isOkRun(r)) break;                // 성공을 만나면 그 앞은 이미 갚은 빚이다
    if (r.status === "blocked") continue; // 한도는 실패가 아니다(위 도크)
    if (at == null) at = r.startedAt;     // 가장 최근 실패의 시각
    n += 1;
  }
  return at == null ? null : { at, n };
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
 * 잡 종류를 가리지 않는다(스펙 문언 그대로). 잠금이 데몬 한 프로세스를 보증하므로 기동 시점에 열린 행은
 * 전부 죽은 프로세스의 것이다(버킷·회차 행 모두 — 여는 쪽은 run-record 한 벌).
 *
 * 요약은 덮지 않고 **병합**한다(`summary || {"reason":"runner restarted"}` — 실행 구조 Task 8 코디네이터 판정 a).
 * 즉시·배치 잡의 버킷 행(Task 7)은 단위가 도는 동안 열려 있어, 단위 도중 죽으면 그 시간 앞 단위들의 집계와
 * LLM 호출 수(llmClaude·llmCodex·llmAgy — todayLlmCalls의 원천)가 이 행에 이미 있다. 사유 한 칸으로 덮으면 이력과
 * 일일 총량 시드에서 그 호출들이 사라진다. 회차 행은 열 때 요약이 비어 있어 결과가 사유 한 칸 그대로다.
 */
export async function abortUnfinishedRuns(db: Db): Promise<number> {
  const rows = await db
    .update(jobRuns)
    .set({
      status: "aborted", finishedAt: new Date(),
      summary: sql`coalesce(${jobRuns.summary}, '{}'::jsonb) || ${JSON.stringify(ABORTED_RUN_SUMMARY)}::jsonb`,
    })
    .where(isNull(jobRuns.finishedAt))
    .returning({ id: jobRuns.id });
  return rows.length;
}
