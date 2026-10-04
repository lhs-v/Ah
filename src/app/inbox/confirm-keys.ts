// 출처 확정 카드(venue-card.tsx)의 확인 단계 키 판정 — 순수 모듈(테스트 경계). 구 /venues/confirm 덱에서 옮겼다(2026-10-04 인박스).
/** 확인 단계 연도 입력의 키(감사 B5 리뷰) — 입력에 autoFocus가 있어 무대 키(입력 포커스는 무시)가 Enter를 받지 못한다.
 *  그래서 입력이 직접: Enter = [확정] · Esc = [취소]. IME 조합 중 Enter는 조합 확정이라 건드리지 않는다.
 *  자동 반복(키를 누르고 있음)은 무시한다 — 제안을 고른 Enter를 누른 채 있으면 확인 단계 입력이 그 반복을 받아 연도 없이
 *  확정되던 길을 막는다(최종 리뷰 F2). */
export function confirmStepKey(key: string, isComposing: boolean, repeat = false): "confirm" | "cancel" | null {
  if (isComposing || repeat) return null;
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "cancel";
  return null;
}
