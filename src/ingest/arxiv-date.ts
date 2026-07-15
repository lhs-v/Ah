/**
 * arXiv 신형 ID(YYMM.NNNNN)에서 발행 연월을 유도한다.
 * 구형 카테고리형 ID(hep-th/..., math/...)와 null·빈 문자열은 null 반환.
 *
 * 규격: 신형 arXiv ID = `^(\d{2})(\d{2})\.\d{4,5}$`
 * 예: "2103.14030" → "2021-03-01", "1810.04805" → "2018-10-01"
 */
export function arxivMonthDate(arxivId: string | null): string | null {
  if (!arxivId) return null;
  const m = /^(\d{2})(\d{2})\.\d{4,5}$/.exec(arxivId);
  if (!m) return null;
  const yy = parseInt(m[1], 10);
  const mm = parseInt(m[2], 10);
  if (mm < 1 || mm > 12) return null;
  // arXiv 신형 ID는 2007년부터 시작. YY ≥ 07이면 2000+YY, YY < 07이면 2100+YY가 되어야 하지만
  // 실제 아카이브 운용상 현재까지는 YY ∈ [07, 99] 범위 — 모두 20xx로 해석.
  // (2099년 이후가 되면 이 함수를 재고해야 하지만, 그건 먼 미래의 문제다.)
  const year = 2000 + yy;
  const monthStr = String(mm).padStart(2, "0");
  return `${year}-${monthStr}-01`;
}
