/**
 * 앵커 묶음 어휘 정본(스펙 §2 · A1·A8·A9 · §3 cluster) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 문턱(0.2)·애매 여유(0.05)·겹침 경고(0.8)·정의 가중(3)은 §1 탐침(C행)으로 잰 값이다.
 * 계산(assign), 범례(anchor-legend, 클라), 배치(layout), API가 같은 숫자를 봐야 편수와 색이 갈라지지 않는다.
 * 다른 파일에 숫자를 다시 적지 않는다.
 * 왜 import 0인가: schema.ts가 ANCHOR_KINDS를 상대 경로("../anchors/vocab")로 읽는다. drizzle-kit은 schema를 번들할 때
 * `@/` 별칭을 못 푼다(src/jobs/ids.ts 전례). "use client" 파일도 이 모듈을 읽는다(tests/db/anchor-schema.test.ts 핀).
 */

/** 앵커가 될 수 있는 엔티티 종류 — method=개념(methods) · task=태스크(tasks). anchors.kind의 TS enum(DDL은 text). */
export const ANCHOR_KINDS = ["method", "task"] as const;
export type AnchorKind = (typeof ANCHOR_KINDS)[number];

/** 동시 앵커 상한(A1). DB 제약이 아니라 API 검증이다(store.addAnchor) — 팔레트 6색과 같은 수. */
export const ANCHOR_MAX = 6;
/** 1순위 centered cosine이 이 값 미만이면 잔여(A3·A8 — 탐침 C: 0.2에서 잔여 6/96). */
export const ANCHOR_THRESHOLD = 0.2;
/** 1·2순위 차가 이 값 미만이면 "애매"로 센다(A9 — 범례의 앵커별 애매 편수). */
export const AMBIGUOUS_MARGIN = 0.05;
/** 두 앵커 중심의 centered cosine이 이 값 이상이면 겹침 경고(A9 — 막지 않는다). */
export const OVERLAP_WARN = 0.8;
/** 중심 = (Σ링크 벡터 + 이 가중·정의 벡터)/(n + 가중) − μ, 곧 가중 평균(A8·R8). 링크가 적은 앵커에서만 눈에 띄게 작동한다(탐침: Agents 4↔9편). */
export const DEF_PRIOR_WEIGHT = 3;
/** cluster 배치 softmax 온도(§3 — 논문 위치 = Σ softmax(sims/τ)·극점). */
export const CLUSTER_TAU = 0.15;
/** 잔여 논문이 놓이는 바깥 띠 반지름(극점 원 = 1). */
export const RESIDUAL_RADIUS = 1.15;
/** 승격 제안 개수(A4 — 잔여 논문이 가장 많이 걸린 개념·태스크 상위 N). */
export const PROPOSAL_LIMIT = 3;
/**
 * 승격 제안에서 뺄 "범용" 문턱(A4 보정) — 전체 논문(벡터 보유) 중 이 비율 이상에 링크된 엔티티는 축이 못 된다.
 * 실측(09-24): 앵커 0일 때 제안이 Transformer 47·Softmax 44·Fine-tuning 43편 = 어디에나 붙는 개념이었다.
 */
export const GENERIC_SHARE = 0.3;

/**
 * 앵커 절 화면(/tasks·/concepts — src/app/anchor-sections.tsx)의 치수 한 벌(2026-09-25 사용자 결정).
 * SECTION_ROW_LIMIT: 전체 화면에서 절마다 보이는 행 수 — 넘으면 절 끝 "모두 보기 →"(그 절 필터 화면, 캡 없음)로 간다.
 * RAIL_W·RAIL_GAP: 넓은 화면(1200px 이상)의 왼쪽 레일 폭과 간격(px). 레일 top = NAV_BAR_H + RAIL_GAP.
 * MAIN_W: 두 목록의 본문 폭(px, 렌즈 페이지 공통 900) — 넓은 화면에서는 MAIN_W + RAIL_W + 2·RAIL_GAP로 넓어진다.
 */
export const SECTION_ROW_LIMIT = 12;
export const RAIL_W = 240;
export const RAIL_GAP = 12;
export const MAIN_W = 900;
