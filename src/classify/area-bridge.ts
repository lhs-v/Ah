/**
 * F-1 Task 2 — CWC 분류 사실(tasks.areaCwcId)을 내 Area로 잇는 다리(순수 함수).
 *
 * §5e와 충돌하지 않는 다리 메우기: 하드코딩 SEED_RULES(이름 regex)를 쓰지 않고, CWC의 분류
 * 사실을 쓴다 — §6b "CWC = 기본값 계층"과 정합하고 regex보다 근거가 강하다. mapAllTasks에서
 * seedRuleArea(regex) 위에 우선순위로 얹혀, regex는 콜드스타트 폴백으로 격하된다(§5e대로).
 *
 * 실측 근거(2026-07-25, ah-db-1 — 기존 taskAreaMap(source=seed) 61건을 area_cwc_id별로 집계):
 *   areas 테이블 cwc_id→name: 1=Vision · 2=Language · 3=General · 6=Audio · 8=Other · 9=Video
 *   1=Vision   → vision 17 · generative 3           (vision 압도적 지배 → 결정론 가능)
 *   2=Language → lm 7 · audio 1 · generative 1       (lm 압도적 지배 → 결정론 가능)
 *   6=Audio    → audio 5 · generative 2              (audio 지배 → 결정론 가능)
 *   9=Video    → vision 8 · generative 1             (vision 지배 → 결정론 가능)
 *   3=General  → rl-agents 5 · lm 3 · vision 2        (분산 — CWC 자신도 뭉뚱그린 catch-all)
 *   8=Other    → (현재 taskAreaMap에 근거 행 없음 — 이름 자체가 catch-all)
 * 3(General)·8(Other)·null은 CWC 자신도 분류를 포기한 자리라 결정론 매핑을 걸지 않는다
 * (근거 없는 배정이 되므로 사람 또는 Pass C 몫으로 남긴다).
 */

/** CWC area cwcId → 내 Area slug. 지배적 대응이 실측으로 확인된 4건만 담는다(3·8·null은 없음). */
export const CWC_AREA_TO_MY_AREA: Record<string, string> = {
  "1": "vision", // Vision
  "2": "lm", // Language
  "6": "audio", // Audio
  "9": "vision", // Video
};

/**
 * CWC area cwcId(tasks.areaCwcId)로 내 Area slug를 결정한다(순수 함수).
 * 결정론 매핑이 없거나(General·Other·정의 밖 id) 입력이 없으면 null(모호 — 결정론 금지).
 */
export function areaFromCwcArea(areaCwcId: string | null | undefined): string | null {
  if (!areaCwcId) return null;
  return CWC_AREA_TO_MY_AREA[areaCwcId] ?? null;
}
