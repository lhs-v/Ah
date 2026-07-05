type Sortable = { page: number; position: Record<string, unknown> };

function rectOf(h: Sortable): { y1: number; x1: number } {
  const br = (h.position as { boundingRect?: { y1?: number; x1?: number } }).boundingRect;
  // boundingRect가 없으면(손상 행) 페이지 내 맨 뒤로
  return { y1: br?.y1 ?? Number.MAX_SAFE_INTEGER, x1: br?.x1 ?? Number.MAX_SAFE_INTEGER };
}

/** 문서 배치 순: 페이지 → 세로(y1) → 가로(x1). 서버(listHighlights)와 클라이언트(추가 시)가 공유한다. */
export function sortHighlights<T extends Sortable>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    const ra = rectOf(a);
    const rb = rectOf(b);
    if (ra.y1 !== rb.y1) return ra.y1 - rb.y1;
    return ra.x1 - rb.x1;
  });
}
