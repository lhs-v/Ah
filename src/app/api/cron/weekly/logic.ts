/**
 * weekly 루틴 로직 — route.ts에서 분리해 테스트 가능하게.
 *
 * in-flight 가드(I2): 로컬 단일 사용자 전제.
 * 인증은 플랜 5 Auth 몫 — 여기선 동시 이중 실행 차단만.
 */

// 모듈 스코프 in-flight 가드 — 단일 사용자 로컬 전제(Auth 없음).
// reset()은 테스트 전용(모듈 상태 초기화).
let _running = false;
export const weeklyRunning = {
  get value() { return _running; },
  set(v: boolean) { _running = v; },
  reset() { _running = false; },
};

export type WeeklySteps = {
  cwc: () => Promise<unknown>;
  /** GitHub 직접 측정(07-17i) — 혜성 채널 스타 속도. 무인증이면 회당 50(60/h 예산), 토큰이면 전량. */
  github: () => Promise<unknown>;
  /** §9 학회 라벨(07-18) — 목록 1 + sha ~10요청 변경 감지, 전량 스캔은 신규/리비전 변경 시만. */
  conferences: () => Promise<unknown>;
  s2: () => Promise<unknown>;
  authors: () => Promise<unknown>;
  rebuild: () => Promise<unknown>;
  judge: () => Promise<unknown>;
  evolution: () => Promise<unknown>;
};

export type WeeklyResult = {
  status: number;
  body: Record<string, unknown>;
};

/**
 * 주간 갱신 로직 — 실제 DB 연결과 분리해 테스트 가능.
 * 각 단계를 순차 실행하며 부분 실패 허용(멱등).
 */
export async function weeklyHandler(steps: WeeklySteps): Promise<WeeklyResult> {
  if (_running) {
    return { status: 409, body: { error: "이미 실행 중" } };
  }
  _running = true;
  try {
    const result: Record<string, unknown> = {};

    try { result.cwc = await steps.cwc(); } catch (e) { result.cwc = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.github = await steps.github(); } catch (e) { result.github = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.conferences = await steps.conferences(); } catch (e) { result.conferences = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.s2 = await steps.s2(); } catch (e) { result.s2 = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.authors = { updated: await steps.authors() }; } catch (e) { result.authors = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.rebuild = await steps.rebuild(); } catch (e) { result.rebuild = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { result.judge = await steps.judge(); } catch (e) { result.judge = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }
    try { await steps.evolution(); result.evolution = { ok: true }; } catch (e) { result.evolution = { error: String(e instanceof Error ? e.message : e).slice(0, 300) }; }

    return { status: 200, body: { ok: true, ranAt: new Date().toISOString(), steps: result } };
  } finally {
    _running = false;
  }
}
