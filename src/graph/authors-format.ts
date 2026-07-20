/** 카드 메타 줄의 저자 표기 — "제1저자 외 N명"(순수 함수, 허브·카드 공유).
 * 카드는 서버에서 제1저자명 + 총 저자 수만 받는다(전체 목록 아님). 제1저자 없으면 null. */
export function authorLabel(firstAuthorName: string | null, authorCount: number): string | null {
  if (!firstAuthorName) return null;
  const rest = authorCount - 1;
  return rest > 0 ? `${firstAuthorName} 외 ${rest}명` : firstAuthorName;
}
