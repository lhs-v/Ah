/**
 * 지도 시각 연출 수치 정본(지도 UX 스펙 2026-10-23 §4.2·§4.3 · §7 구현 기록) — 렌더 코드에 연출 리터럴을 두지 않는다. 여기 이름만 쓴다.
 * 시간은 motion.ts, 혜성 색은 comet-color.ts, 위성 기하는 satellite-encoding.ts, 별자리 밝기 정규화는 constellation.ts가 맡는다.
 * 순수 모듈(DB·react 무의존, `"use client"` 없음).
 */

// ── 확대 단계(§2 — Z0 전체 보기 · Z1 · Z2) ─────────────────────────────────────────
/** Z1 문턱(줌 배율) — 성운이 걷히기 시작하고, 링·구분선·연도·코어 윤곽과 앵커 안 상위 인용 별 라벨이 나타난다. */
export const ZOOM_Z1 = 1.6;
/** Z2 문턱 — 성운 0, 별 라벨 전부. 폴드 시트 머리 `이 별로 →`도 이 배율로 간다. */
export const ZOOM_Z2 = 3;
/** 줌 배율 → 확대 단계 0·1·2. */
export function zoomStageOf(gs: number): 0 | 1 | 2 {
  return gs >= ZOOM_Z2 ? 2 : gs >= ZOOM_Z1 ? 1 : 0;
}
/** Z1에서 라벨을 다는 앵커당 상위 인용 별 수. */
export const LABEL_TOP_PER_ANCHOR = 3;

// ── 성운(§2) ────────────────────────────────────────────────────────────────────
/** 성운 단계별 알파(Z0 · Z1 · Z2) — 단계 경계에서 SHORT 페이드. */
export const NEBULA_STAGE_ALPHA = [1, 0.3, 0] as const;
/** 앵커 hue 알파 상한(층을 다 겹쳐도 이하 — nebula.ts). */
export const NEBULA_ALPHA_MAX = 0.12;
/** 굽는 격자 한 변(px — 렌더 텍스처 크기, 레이아웃 치수 아님). 쌍선형 확대로 그리므로 작아도 부드럽다. */
export const NEBULA_GRID = 160;
/** 가우시안 σ = 별 범위 한 변 × 이 비율 — 섹터 하나가 한 덩어리 안개로 읽히는 폭. */
export const NEBULA_SIGMA_FRAC = 0.035;

// ── 혜성 ────────────────────────────────────────────────────────────────────────
/** 방향 없는 혜성(서재 안 최근 인용자 없음 — comet-heading null)은 꼬리 대신 후광 반경을 이만큼 넓힌다. */
export const COMET_NO_HEADING_HALO = 1.3;

// ── 별자리 ──────────────────────────────────────────────────────────────────────
/** 앞 질문으로 가는 인용 실(가장 굵은 실 1개) 알파 — 흐르는 점선. */
export const THREAD_ALPHA = 0.15;
