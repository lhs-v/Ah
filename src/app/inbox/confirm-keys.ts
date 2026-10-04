// 출처 확정 카드(venue-card.tsx)의 확인 단계 키 판정 — 순수 모듈(테스트 경계). 구 /venues/confirm 덱에서 옮겼다(2026-10-04 인박스).
/** 확인 단계 연도 입력의 키(감사 B5 리뷰) — 입력에 autoFocus가 있어 무대 키(입력 포커스는 무시)가 Enter를 받지 못한다.
 *  그래서 입력이 직접: Enter = [확정] · Esc = [취소]. IME 조합 중 Enter는 조합 확정이라 건드리지 않는다. */
export function confirmStepKey(key: string, isComposing: boolean): "confirm" | "cancel" | null {
  if (isComposing) return null;
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "cancel";
  return null;
}
