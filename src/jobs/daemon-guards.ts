/**
 * 데몬 골격 조각 — 잠금 건강 판정(lockHealth)과 30초 안전망(startSafetyPoll) · 안전망 한 번의 순서(makeSafetyTick — 브리프 B1 틱 기록).
 *
 * 실행 구조 리뉴얼 T3에서 구 데몬 루프 판정 모듈(src/notes — Task 10에서 삭제)로부터 **이사**했다. 그 파일의 판정 본체(우선순위
 * 사다리·신호 병합·페이로드 파서)는 잡 스케줄러(scheduler.ts·signals.ts)로 대체돼 T9가 파일째 지우지만,
 * 이 둘은 스펙 §3 "유지" 목록(잠금 건강 확인·30초 안전망)이라 새 데몬도 그대로 쓴다.
 * scheduler.ts와 따로 둔 이유: startSafetyPoll은 타이머를 쥐는 조각이라, "DB·타이머를 건드리지 않는다"는
 * 스케줄러의 약속을 깨지 않게 한다. 둘 다 상주 러너(import하면 프로세스가 도는 파일) 밖에 있어야
 * 테스트가 닿는다.
 */

/** 잠금 상태 — `held`(그대로 쥐고 있다) · `reacquired`(끊겼다 다시 잡았다) · `lost`(남이 쥐었다). */
export type LockHealth = "held" | "reacquired" | "lost";

/**
 * advisory lock이 아직 내 세션의 것인가. 잠금은 **세션**에 붙으므로 잠금 커넥션이 조용히 끊겼다
 * 다시 붙으면 프로세스는 살아 있는데 잠금만 사라진다 — 그 창에 둘째 러너가 들어오면 같은 단위를
 * 동시에 돈다.
 *
 * 입력은 "내 백엔드가 그 잠금 행을 몇 개 쥐고 있나"(pg_locks 조회 결과)와 "0이었을 때 다시 잡아
 * 봤더니 잡혔나"뿐이다. 행이 있으면 재획득 값은 보지 않는다 — 사실이 시도보다 먼저다.
 */
export function lockHealth(count: number, reacquired: boolean): LockHealth {
  if (count > 0) return "held";
  return reacquired ? "reacquired" : "lost";
}

/** 안전망 폴링 손잡이 — 종료 경로에서 `stop()`을 부른다. */
export type SafetyPoll = { stop: () => void };

/**
 * NOTIFY 유실을 덮는 주기 깨우기. `setInterval` 한 줄을 굳이 감싸는 이유는 둘이다.
 *   1. 주기가 상수 한 원천(NOTE_RUNNER_SAFETY_POLL_MS)에서만 오게 한다 — 러너에 리터럴을 적으면
 *      화면 문구·주석과 조용히 갈린다.
 *   2. 콜백이 던져도 타이머가 죽지 않게 한다. DB 일시 장애로 이 그물이 걷히면 데몬은 살아 있는데
 *      일감만 쌓이는, 로그에도 안 남는 고장이 된다(LISTEN은 이미 끊겼을 수 있다).
 * 시작 직후에는 부르지 않는다 — 기동 직후 첫 판정은 호출부가 이미 한 번 했다.
 */
export function startSafetyPoll(fn: () => void, ms: number, onError?: (e: unknown) => void): SafetyPoll {
  const id = setInterval(() => {
    try { fn(); } catch (e) { onError?.(e); }
  }, ms);
  return { stop: () => { clearInterval(id); } };
}

/**
 * 안전망 한 번의 순서(브리프 B1) — **잠금 점검 → 틱 기록 → 판정**. 틱(heartbeat)을 pump 안이 아니라 여기에 거는
 * 이유: pump는 running 가드로 직렬이라 긴 LLM 호출 동안 다음 판이 곧바로 돌아온다 — 맥박이 그 안에 있으면 바쁜
 * 데몬이 죽은 것처럼 보인다. 이 자리는 30초마다 반드시 지난다. 점검 뒤에 두는 이유: 잠금 상실이면 점검이 프로세스를
 * 끝내므로 물러나는 데몬이 틱을 찍지 않는다. beat는 던지지 않는 손잡이(heartbeat.ts createTickBeat)를 받는다 —
 * 쓰기 실패가 판정을 막지 않게. checkLock도 제 실패를 삼키는 쪽이 호출부(scripts/note-run.ts)다.
 */
export function makeSafetyTick(deps: {
  checkLock: () => Promise<void>;
  beat: () => Promise<void>;
  pump: () => Promise<void>;
}): () => Promise<void> {
  return async () => {
    await deps.checkLock();
    await deps.beat();
    await deps.pump();
  };
}
