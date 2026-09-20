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
import { desc, eq, and, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { jobRuns } from "@/db/schema";
import { LimitError } from "@/notes/llm-limit";
import type { JobName, RunFailure } from "./schedule";
import type { CurateRunSummary } from "@/curate/run";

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

/** blocked 회차 summary의 추가 칸 — 생산자는 러너의 BlockedSignal 한 곳, 소비자는 summarizeRun. */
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
export async function recordRun<T>(db: Db, job: JobName, fn: () => Promise<T>): Promise<T> {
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
 * 소비자는 아래 `summarizeRun`이다. 둘을 사람 눈으로만 잇던 동안, 러너에 큐가 하나 늘었는데
 * 화면이 그 카운트를 통째로 못 읽는 일이 실제로 났다. 이제 러너의 반환이
 * `satisfies NoteRunSummary`이고 `summarizeRun`의 `pick`이 이 타입의 `keyof`를 받으므로
 * **한쪽에서 키 이름을 바꾸면 반대쪽에서 tsc가 터진다.**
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
   *  (tests/ops/job-runs.test.ts summarizeRun V 칸)를 같은 커밋에서 갱신했다(V-Task 5 → 저자 T3). */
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
 * 잡으로 확장한 것. 생산자 실측(생산 경로는 recordRun 8스텝(weekly-steps)+weekly 행(run-weekly)뿐):
 *   · weekly  → run-weekly.ts가 직접 기록({ok, steps, ranAt})            — satisfies 그 자리
 *   · rebuild → buildCitationsForCorpus(BuildReport)                     — satisfies는 조립(weekly-steps)
 *   · judge   → judgeBatch(JudgeBatchResult)                             — satisfies는 조립(weekly-steps)
 *   · authors·evolution 등 비객체 반환 → toSummary가 {value}로 감싼다     — satisfies 그 자리
 *   · 실패 회차(전 잡 공통) → recordRun catch가 {error} 기록              — satisfies 그 자리
 * 키를 여기 선언하고 생산자가 satisfies, 소비자(SummarizableKey 또는 Partial 캐스트 참조)가
 * 같은 타입을 물면 **한쪽에서 키가 바뀔 때 tsc가 터진다**(bare 문자열이던 시절엔 무신호 표류).
 * (cwc·s2·github·conferences 요약(done·remaining류)은 summarizeRun이 현재 아무 키도 읽지 않아
 *  "완료"로 남는다 — 표시 확장은 이 표에 타입을 얹는 의식적 계약 변경으로만.)
 */
export type WeeklyRunSummary = { ok: boolean; steps: number; ranAt: unknown };
export type RebuildRunSummary = { auto: number; pending: number; unrecognizedStyle: string[] };
export type JudgeRunSummary = { judged: number; promoted: number };
export type ValueRunSummary = { value: unknown };
/** 실패 회차 shape — 생산자는 아래 recordRun의 catch 한 곳(satisfies 그 자리). */
export type ErrorRunSummary = { error: string };

/** `summarizeRun`의 `pick`이 읽는 숫자 키 — 노트 러너 shape + 주간 계열 shape의 keyof(전부 타입
 *  연결·bare 문자열 0). 비숫자 키(error·unrecognizedStyle)는 pick 밖 — 본문에서 Partial<shape>
 *  캐스트 참조로 같은 타입에 묶는다(S-Task C 리뷰: bare 접근은 동반 개명 때 무신호 소실).
 *  (구 "updated"는 S-Task C2 실측에서 생산자 0 — recordRun 경로 어느 잡도 그 키를 안 남긴다 — 이라 제거.) */
type SummarizableKey =
  | keyof NoteRunSummary
  | keyof WeeklyRunSummary
  | keyof RebuildRunSummary
  | keyof JudgeRunSummary
  | keyof ValueRunSummary;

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

/**
 * job_run.summary 한 줄 요약 — 잡별 주요 카운트만 뽑는다(전체 JSON은 노이즈). /status 이력 ②.
 *
 * 화면(status/page.tsx)에 살던 것을 여기로 옮겼다: 러너가 무엇을 남기는지는 계약인데 화면 안
 * private 함수로 두면 테스트가 못 닿아, 큐가 하나 늘었을 때 그 회차 전체가 "완료" 한 단어로 남았다.
 */
export function summarizeRun(summary: Record<string, unknown>): string {
  // 비숫자 키는 pick(숫자 전용) 밖 — bare 키 접근이면 생산자·shape 동반 개명 때 이 칸만 조용히
  // 죽는다(S-Task C 리뷰 실측). Partial<shape> 캐스트로 참조를 타입에 묶는다: 키가 개명되면
  // 여기가 tsc 빨강. 런타임 방어(typeof·isArray)는 유지 — summary는 DB jsonb(과거 행 포함)다.
  const err = (summary as Partial<ErrorRunSummary>).error;
  if (typeof err === "string") return `오류: ${err.slice(0, 80)}`;
  const parts: string[] = [];
  // blocked 회차(§8.3)는 맨 앞에 선다 — 뒤에 묻히면 "실패 1" 옆에서 고장처럼 읽힌다.
  // 비숫자 키라 pick(숫자 전용) 밖이고, error·unrecognizedStyle과 같은 Partial 캐스트 규율을 쓴다.
  const blockedReason = (summary as Partial<BlockedRunSummary>).blockedReason;
  if (typeof blockedReason === "string") {
    const reset = (summary as Partial<BlockedRunSummary>).resetAt;
    parts.push(`⏸ 한도 일시정지(${blockedReason}${typeof reset === "string" ? ` · 재설정 ${reset}` : ""})`);
  }
  // 큐레이션 회차(개념 층 §3.1). 칸이 전부 숫자인데도 pick 밖에 두는 이유는 **키 충돌**이다:
  // `candidates`는 judge(JudgeBatchResult)가, `skipped`는 s2 수확 리포트가 이미 생산 중이라
  // pick으로 올리면 그 두 잡의 요약 줄이 조용히 바뀐다. 대신 curate 회차만 갖는 `called`(boolean)를
  // 입구로 삼아 이 묶음 안에서만 읽는다 — 다른 잡은 이 키가 없어 한 글자도 안 바뀐다.
  // Partial 캐스트로 참조를 타입에 묶는 규율은 error·unrecognizedStyle과 같다(키가 개명되면 여기 tsc 빨강).
  const curate = summary as Partial<CurateRunSummary>;
  if (typeof curate.called === "boolean") {
    parts.push(`큐레이션 후보 ${curate.candidates ?? 0}`);
    // 후보 0이라 호출조차 안 한 회차와 부르고 빈손인 회차는 다르다 — 이력이 그 둘을 구분해야
    // "큐레이터가 일을 안 한다"는 의심에 답할 수 있다(§3.1 호출은 백로그가 있을 때만).
    if (!curate.called) parts.push("호출 없음");
    // 묶음별 호출(0050) — 후보 수만으로는 "한 묶음이 30을 채웠나, 세 묶음이 나눠 가졌나"를 못 읽는데
    // 그 차이가 곧 다음 주에 무엇이 굶는가다. 0050 이전 행에는 이 키가 없어 한 글자도 안 바뀐다.
    else if (typeof curate.calls === "number") parts.push(`호출 ${curate.calls}`);
    if ((curate.merged ?? 0) > 0) parts.push(`병합 ${curate.merged}`);
    if ((curate.renamed ?? 0) > 0) parts.push(`개명 ${curate.renamed}`);
    if ((curate.proposed ?? 0) > 0) parts.push(`제안 ${curate.proposed}`);
    // 라벨이 "보류"였던 것이 최종 리뷰 m6에서 갈렸다: 안전장치에 걸린 강등분은 바로 위 `제안`이 이미
    // 세고, 이 칸이 세는 것은 **이번 회차가 손대지 않은** 항목(회차 중복·개념 부재·mergeMethod 거절)이다.
    if ((curate.skipped ?? 0) > 0) parts.push(`건너뜀 ${curate.skipped}`); // 중복·부재·실패
    // 출력을 못 읽은 묶음(수정 라운드 1 C) — 그 묶음은 노출 도장도 "다르다" 기억도 안 남기므로
    // 다음 회차가 같은 후보를 그대로 다시 본다. 0이 아닌 회차가 이어지면 공급자·프롬프트를 의심하라.
    if ((curate.unreadable ?? 0) > 0) parts.push(`출력 못 읽음 ${curate.unreadable}`);
  }
  const pick = (key: SummarizableKey, label: string) => {
    const v = summary[key];
    if (typeof v === "number" && v > 0) parts.push(`${label} ${v}`);
  };
  pick("auto", "확정");
  pick("pending", "대기");
  pick("promoted", "승격");
  pick("judged", "판정");
  pick("steps", "스텝");
  // 노트 러너는 한 회차에 네 큐를 돈다(all) — 합계만 보이면 어느 큐가 밀렸는지 이력에서 못 읽는다.
  // 나열은 큐 순서(note→suggest→verify→enrich) 그대로.
  pick("doneA", "정리 노트");
  pick("doneB", "연결 제안");
  // 공급자 이중화(§6) — "누가 이 회차를 돌렸나·폴백이 몇 번 났나". 세 값이 한 사실의 세 면이라
  // pick 세 줄로 흩지 않고 한 묶음("claude 3·codex 1·폴백 1")으로 붙인다. 0 칸을 빼는 규율은
  // 다른 칸과 같다 — 단일 공급자로만 도는 보통 회차는 "claude 12" 한 조각만 는다.
  // 키를 SummarizableKey에 묶는 이유는 pick과 같다(bare 문자열이면 동반 개명 때 무신호 소실).
  const llmKeys: readonly (readonly [SummarizableKey, string])[] =
    [["llmClaude", "claude"], ["llmCodex", "codex"], ["llmFallbacks", "폴백"]];
  const llmParts = llmKeys
    .filter(([k]) => typeof summary[k] === "number" && (summary[k] as number) > 0)
    .map(([k, label]) => `${label} ${summary[k] as number}`);
  if (llmParts.length > 0) parts.push(llmParts.join("·"));
  pick("doneV", "검증"); // V 큐(신규 벤치마크 제안 검증) — 착지한 종수(검증 라인 V-Task 5)
  // 저자 검증기(저자 스펙 §4.6) — doneV에 합산되지만 판정 종류가 벤치마크와 달라 칸을 가른다(단위가
  // 다른 숫자는 갈라 둔다 규율). 벤치마크만 도는 회차는 전부 0이라 줄이 안 바뀐다(0 칸은 안 싣는다).
  pick("vProfiled", "저자 프로필");
  pick("vCorrected", "저자 교정");
  pick("vAmbiguous", "저자 모호");
  pick("vPromoted", "기관 승격"); // 기관 검증기(기관 스펙 §5.5) — judge의 pick("promoted","승격")(:147)과 키·라벨 분리
  pick("doneD", "절 보강");
  pick("failed", "실패"); // 논문(A·B) 실패. 지금은 notes 잡만 이 키를 남긴다.
  pick("failedV", "검증 실패");
  // 파싱 실패는 실패(failedV)와 뜻이 다르지만(카드 pending 유지·재선정) 이력에는 떠야 한다 —
  // 전량 파싱 실패 회차가 '완료'로 남으면 재선정 루프(다음 회차 같은 대상 재호출)가 숨는다.
  pick("vUnparsed", "검증 파싱실패");
  pick("failedD", "절 보강 실패");
  pick("dSectionSumMismatch", "⚠ 절 집계 불일치"); // 도달 불가여야 정상 — 보이면 인입이 절을 흘린 것
  pick("value", "결과"); // authors 등 숫자 원반환은 recordRun이 {value:N}으로 감싼다.
  const unrecognized = (summary as Partial<RebuildRunSummary>).unrecognizedStyle;
  if (Array.isArray(unrecognized) && unrecognized.length > 0) {
    parts.push(`형식 미인식 ${unrecognized.length}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "완료";
}

/** 최근 실행 이력(startedAt 내림) — 상태 탭 ②. */
export async function recentRuns(db: Db, limit: number = 20): Promise<JobRunRow[]> {
  return db.select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(limit);
}

/** 잡별 마지막 성공(ok=true)의 startedAt — 신선도 판정의 입력. 실패 실행은 제외. */
export async function lastOkBySource(db: Db): Promise<Partial<Record<JobName, Date>>> {
  const rows = await db
    .select({ job: jobRuns.job, startedAt: jobRuns.startedAt })
    .from(jobRuns)
    .where(eq(jobRuns.ok, true))
    .orderBy(desc(jobRuns.startedAt));
  const map: Partial<Record<JobName, Date>> = {};
  for (const r of rows) {
    // 내림차순이므로 소스별 최초 등장이 곧 마지막 성공.
    if (!(r.job in map)) map[r.job as JobName] = r.startedAt;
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
export async function lastOkRunOf(db: Db, job: JobName): Promise<JobRunRow | null> {
  const [row] = await db
    .select()
    .from(jobRuns)
    .where(and(eq(jobRuns.job, job), eq(jobRuns.ok, true)))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  return row ?? null;
}

/** 특정 잡의 마지막 성공 시각(없으면 null) — 러너 신선도 가드용. */
export async function lastOkOf(db: Db, job: JobName): Promise<Date | null> {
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
export async function runFailureStreak(db: Db, job: JobName, limit: number = 20): Promise<RunFailure | null> {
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
 */
export async function abortUnfinishedRuns(db: Db): Promise<number> {
  const rows = await db
    .update(jobRuns)
    .set({ status: "aborted", ok: false, finishedAt: new Date(), summary: { ...ABORTED_RUN_SUMMARY } })
    .where(isNull(jobRuns.finishedAt))
    .returning({ id: jobRuns.id });
  return rows.length;
}
