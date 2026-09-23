/**
 * T9 — 노트 러너 데몬의 판단 조각(순수). "언제 깨우나"가 OS 틱에서 프로세스 안으로 들어오면서
 * 생긴 상태 기계다: 깨어난 이유(신호)와 지금 사정(일시정지·백로그·시간 창)을 받아 **한 가지 행동**을
 * 돌려준다. DB·타이머·프로세스를 건드리지 않는 이유는 claude-args.ts·run-budget.ts와 같다 —
 * 상주 러너(scripts/note-run.ts)는 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다.
 *
 * 우선순위(스펙 §7.4·§7.5·§8.3)와 그 근거:
 *   1. paused    — 한도 일시정지는 **모든 것을 이긴다**(D10 자동 재개 없음). paper_ready는 백로그에
 *                  남을 뿐이고, 사람이 /status [재개]를 누르면 API가 paused 3컬럼을 비운 **뒤**
 *                  `resume`을 보내므로 여기엔 paused=false로 들어온다(그래서 resume 예외 분기가 없다).
 *   2. run_now   — /status [지금 실행]. 창 무시 + 배치 1회 = 종전 runNowRequested의 뜻 그대로라
 *                  drain_notes가 아니라 drain_all이다(사람이 누른 한 번에 큐가 다 돌아야 한다).
 *   2b. curate   — /status [지금 큐레이션]. 호출 1회짜리 별도 큐라 노트 백로그보다 먼저 간다(사람이
 *                  누른 한 번이 30초 뒤로 밀리면 버튼이 먹통으로 읽힌다). paused는 못 넘는다 —
 *                  한도는 "지금은 아무도 못 답한다"이고 큐레이션도 LLM 호출을 쓴다(§8.3).
 *                  run_now보다 아래인 이유: run_now는 큐 전체(drain_all)라 더 넓은 요청이다.
 *   3. paper_ready·resume·백로그 — note→suggest는 **시간 창을 보지 않는다**(D9 즉시 처리).
 *                  백로그>0이 신호 없이도 여기 오는 것이 30초 안전망의 본체다(NOTIFY 유실 복구).
 *   4. tick ∧ 창  — enrich·verify는 예산 배치라 정책 창 안에서만(§7.5). 그 틱에 **큐레이션 주기**가
 *                  도래했으면(curateDue) 그 틱은 큐레이션이 가져가고 배치는 다음 틱이 잇는다(R5).
 *                  주기를 데몬이 직접 재는 이유: 주간 러너가 NOTIFY만 보내면 데몬이 꺼져 있던 주의
 *                  큐레이션이 통째로 사라진다(신호에는 run_now 같은 플래그가 없다).
 *   5. 그 밖      — 대기.
 */

/** 데몬을 깨우는 사유. `tick`만 내부 타이머의 것이고 나머지 넷은 채널 note_runner의 어휘다. */
export type LoopSignal = "paper_ready" | "run_now" | "curate" | "resume" | "tick";

export type LoopState = {
  paused: boolean;
  /** 지금 처리할 수 있는 논문 수(note 대상 ∪ suggest 대상). 0/양수만 쓰므로 상한은 호출부가 캡한다. */
  backlog: number;
  signal: LoopSignal | null;
  inWindow: boolean;
  /** 개념 큐레이션 주기가 됐나(마지막 ok curate가 없거나 JOB_INTERVAL_DAYS.curate일보다 오래됨).
   *  판정은 curateDue(ops/schedule.ts)가 하고 호출부는 그 답만 싣는다 — 주간 러너가 아니라 **데몬이**
   *  주기를 재는 이유는 R5다: NOTIFY만 하는 주간 스텝은 데몬이 꺼져 있던 회차에 통째로 유실된다. */
  curateDue: boolean;
};

export type LoopAction =
  | { kind: "wait" }
  | { kind: "drain_notes" }   // note→suggest, 창 무시, 논문당 순차
  | { kind: "drain_batch" }   // enrich·verify, 정책 예산대로
  | { kind: "drain_curate" }  // 개념 큐레이션 1회(후보 → 판정 1 → 적용)
  | { kind: "drain_all" };    // 위 둘(창 무시 + 배치 1회)

export function planNextWork(s: LoopState): LoopAction {
  if (s.paused) return { kind: "wait" };
  if (s.signal === "run_now") return { kind: "drain_all" };
  if (s.signal === "curate") return { kind: "drain_curate" };
  if (s.signal === "paper_ready" || s.signal === "resume" || s.backlog > 0) return { kind: "drain_notes" };
  if (s.signal === "tick" && s.inWindow && s.curateDue) return { kind: "drain_curate" };
  if (s.signal === "tick" && s.inWindow) return { kind: "drain_batch" };
  return { kind: "wait" };
}

/** 처리 중에 겹쳐 온 신호의 등급. 직렬 루프라 진행 중 신호는 플래그로 모였다가 한 번에 판정된다 —
 *  그때 tick이 run_now를 덮으면 사람이 누른 [지금 실행]이 배치 한 판으로 줄어든다. */
const SIGNAL_RANK: Record<LoopSignal, number> = { run_now: 4, curate: 3, resume: 2, paper_ready: 1, tick: 0 };

export function mergeSignal(cur: LoopSignal | null, next: LoopSignal): LoopSignal {
  return cur === null || SIGNAL_RANK[next] > SIGNAL_RANK[cur] ? next : cur;
}

const PAPER_READY_PREFIX = "paper_ready:";

/** 채널 페이로드 → 신호. 모르는 값은 null(로그만 남기고 무시 — 오타·구버전 송신자를 신호로 삼지 않는다).
 *  `paper_ready:<id>`의 id는 여기서 쓰지 않는다: 어느 논문인지는 선별이 DB로 다시 판단하므로
 *  페이로드의 id를 믿고 그 논문만 처리하면 같은 창에 준비된 다른 논문이 다음 틱까지 밀린다. */
export function parseNotifyPayload(payload: string): LoopSignal | null {
  if (payload === "run_now") return "run_now";
  if (payload === "resume") return "resume";
  if (payload === "curate") return "curate";
  if (payload.startsWith(PAPER_READY_PREFIX) && payload.length > PAPER_READY_PREFIX.length) return "paper_ready";
  return null;
}

// 데몬 골격 조각 둘(lockHealth·startSafetyPoll)은 실행 구조 리뉴얼 T3에서 src/jobs/daemon-guards.ts로
// 이사했다 — 이 파일은 T9가 통째로 지우므로, 그때까지 기존 import(scripts/note-run.ts·테스트)가 깨지지 않게 다시 내보내기만 한다.
export { lockHealth, startSafetyPoll, type LockHealth, type SafetyPoll } from "@/jobs/daemon-guards";
