type Sortable = { page: number; position: Record<string, unknown> };

type BoundingRect = { y1?: number; x1?: number; width?: number; height?: number };

function rectOf(h: Sortable): { normY: number; normX: number } {
  const br = (h.position as { boundingRect?: BoundingRect }).boundingRect;
  // boundingRect가 없거나 치수가 0이면(손상 행) 페이지 내 맨 뒤로
  if (!br || !br.height || !br.width || br.y1 == null || br.x1 == null) {
    return { normY: Number.POSITIVE_INFINITY, normX: Number.POSITIVE_INFINITY };
  }
  // y1/x1은 하이라이트 생성 시점의 뷰포트 픽셀값 — 저장된 페이지 치수로 정규화해야
  // 서로 다른 줌 배율에서 만든 하이라이트끼리도 비교 가능하다
  return { normY: br.y1 / br.height, normX: br.x1 / br.width };
}

/** 문서 배치 순: 페이지 → 세로(정규화 y) → 가로(정규화 x). 서버(listHighlights)와 클라이언트(추가 시)가 공유한다. */
export function sortHighlights<T extends Sortable>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    const ra = rectOf(a);
    const rb = rectOf(b);
    if (ra.normY !== rb.normY) return ra.normY - rb.normY;
    return ra.normX - rb.normX;
  });
}
