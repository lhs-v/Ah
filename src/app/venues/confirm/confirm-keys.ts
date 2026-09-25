// /venues/confirm 확인 단계 키 판정 — page.tsx는 Next 페이지라 기본 export 밖 export를 두지 않는다(순수 모듈로 분리).
/** 확인 단계 연도 입력의 키(감사 B5 리뷰) — 입력에 autoFocus가 있어 덱 공용 키(입력 포커스는 무시)가 Enter를 받지 못한다.
 *  그래서 입력이 직접: Enter = [확정] · Esc = [취소]. IME 조합 중 Enter는 조합 확정이라 건드리지 않는다. 순수(테스트 경계). */
export function confirmStepKey(key: string, isComposing: boolean): "confirm" | "cancel" | null {
  if (isComposing) return null;
  if (key === "Enter") return "confirm";
  if (key === "Escape") return "cancel";
  return null;
}
