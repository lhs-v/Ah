// 노트 러너 동시 실행 가드(H-5) — claude -p 구독 한도를 이중 실행으로 태우지 않도록.
// 미완(finishedAt null) 실행이 staleMs 내면 잠금, 초과면 좌초(크래시)로 보고 통과.
//
// S-Task A3(위험 대장 S6-K): 기본 2h의 원 근거("편당 ~2분·회당 기본 3편")는 낡았다 — 기본
// limitPerRun 10·API 상한 50에 V·D 큐까지 붙어 정상 회차가 2h를 넘길 수 있고, 넘기면 다음 틱이
// 좌초로 오판해 병행 실행(가드가 막으려던 바로 그것)이 난다. 그래서 staleMs를 인자화하고, 생산
// 호출부(scripts/note-run.ts)는 noteRunStaleMsFor(그 회차의 정책 예산)를 넘긴다. 기본값은 기존
// 2h 그대로다(인자 미전달 시 동작 무손 — 기존 테스트가 그 계약을 지킨다).

/** LLM 호출 1회의 상한 — 러너 callProvider(공급자 모듈 경유)의 execFileSync timeout과 **같은 값이어야 한다**(그쪽이
 *  이 상수를 import해 한 원천이다). 아래 산식의 "호출당 최악 소요"가 이 값에서 나온다. */
export const CLAUDE_CALL_TIMEOUT_MS = 15 * 60_000;

/** 인자 미전달 시의 stale 판정 창(기존 2h) — noteRunStaleMsFor의 **하한**이기도 하다(아래 산식). */
export const NOTE_RUN_STALE_MS = 2 * 60 * 60 * 1000;

/** 산식의 상한 캡(24h). 예산 기반 창은 예산에 선형이라 캡이 없으면 큰 예산이 좌초 감지를 며칠씩
 *  무력화한다 — 캡을 물면 크래시 후에도 늦어도 하루 뒤 틱은 돈다. 캡에 물리는 것은 수동 대예산
 *  (--limit 100류)만이 아니라 **정책 경로도 포함**이다: API 상한(각 0~50)을 다 쓰면 50/50/50 =
 *  200호출 = 산식 50h로 예약 회차도 캡을 넘는다. 그런 회차가 실제로 24h를 넘겨 달리면 다음 틱이
 *  좌초로 오판하는 창이 **잔존**한다 — 캡은 그 창과 "좌초 감지 무력화"를 맞바꾼 절충이지 창의
 *  제거가 아니다(보통 회차: 기본 논문 10편 = 5h로 캡과 멀다). 정책 상한(0~50)을 올리는 후속
 *  변경이 오면 이 캡을 함께 재보정할 것. */
export const NOTE_RUN_STALE_CAP_MS = 24 * 60 * 60 * 1000;

/**
 * 이번 회차의 정책 예산 → stale 판정 창.
 *
 * 산식: (논문 예산×2 + 개념 예산 + 검증 예산) × CLAUDE_CALL_TIMEOUT_MS(폴백이면 ×2 — 주·보조
 * 각 timeout), [2h, 24h]로 클램프.
 * 괄호 안은 그 회차의 **최대 claude -p 호출 수**다 — 논문 1편 = A+B 2회, 개념·분야 1종 = 1회,
 * 검증 1종 = 1회(run-budget.ts가 예산을 셋으로 가르는 이유와 같은 산수). 호출당 최악 소요는
 * callProvider(공급자 모듈 경유)의 execFileSync timeout(15분)이 물리적 상한이라 그 상수를 그대로 쓴다 — 즉 이 창을
 * 넘기고도 미완이면 그 실행은 정의상 좌초다(모든 호출이 timeout을 다 써도 끝났어야 할 시각).
 * 하한 2h: 작은 예산(--limit 1 = 30분)이 가드를 예민하게 만들지 않는다 — DB·선별 오버헤드는
 * 산식 밖이고, 기존 기본(2h)이 언제나 최소 여유다.
 *
 * ⚠ 이 창은 "직전 미완 실행이 좌초인가"의 판정인데 입력은 **이번** 회차의 예산이다 — 직전 회차의
 * 예산은 job_runs에 없다(summary는 완주 시에만 쓰인다). 예산의 원천이 정책 한 행이라 회차 간
 * 예산이 거의 같으므로 이번 값이 근사로 성립하고, 정책을 크게 **내린** 직후 한 번은 창이 실제보다
 * 짧을 수 있다 — 그 창도 하한 2h 밑으론 안 내려가니 기존 가드보다 나빠지지는 않는다.
 *
 * opts.fallback(공급자 이중화 §5): 폴백이 켜진 회차는 한 호출이 주 timeout을 다 쓰고 보조
 * timeout까지 갈 수 있으므로 **호출당 최악 소요가 ×2**다. 하한·캡은 그대로 물린다(캡에 물리는
 * 예산 구간만 넓어진다 — 그만큼 좌초 오판 창이 잔존한다는 뜻이고, 위 캡 주석의 절충과 같다).
 */
export function noteRunStaleMsFor(
  budget: { paperLimit: number; enrichLimit: number; verifyLimit: number },
  opts: { fallback?: boolean } = {},
): number {
  const calls = budget.paperLimit * 2 + budget.enrichLimit + budget.verifyLimit;
  const perCallMs = CLAUDE_CALL_TIMEOUT_MS * (opts.fallback ? 2 : 1);
  return Math.min(NOTE_RUN_STALE_CAP_MS, Math.max(NOTE_RUN_STALE_MS, calls * perCallMs));
}

export function isNoteRunLocked(
  last: { startedAt: Date; finishedAt: Date | null } | null,
  now: Date,
  staleMs: number = NOTE_RUN_STALE_MS,
): boolean {
  if (!last || last.finishedAt) return false;
  return now.getTime() - last.startedAt.getTime() < staleMs;
}
