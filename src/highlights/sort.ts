type Sortable = { page: number; position: Record<string, unknown> };

type BoundingRect = { y1?: number; x1?: number; width?: number; height?: number };
// 신 모델(하이라이트 2.0)의 rect — 페이지 폭/높이 대비 % 비율(0~1). annotations.HighlightRects 참조.
type PctRect = { x?: number; y?: number; w?: number; h?: number };

function rectOf(h: Sortable): { normY: number; normX: number } {
  const pos = h.position as { boundingRect?: BoundingRect; rects?: unknown };
  const br = pos.boundingRect;
  // 구 모델(rph): boundingRect(뷰포트 픽셀) — 저장된 페이지 치수로 정규화해야
  // 서로 다른 줌 배율에서 만든 하이라이트끼리도 비교 가능하다.
  if (br && br.height && br.width && br.y1 != null && br.x1 != null) {
    return { normY: br.y1 / br.height, normX: br.x1 / br.width };
  }
  // 신 모델(하이라이트 2.0): boundingRect 부재 → position.rects[0]의 %(이미 0~1 정규화) 사용.
  // Task 4 인계: rects[0].y/x 폴백으로 신 모델 하이라이트도 문서 배치순 정렬한다.
  const rects = Array.isArray(pos.rects) ? (pos.rects as PctRect[]) : null;
  const r0 = rects && rects.length > 0 ? rects[0] : null;
  if (r0 && typeof r0.y === "number" && typeof r0.x === "number") {
    return { normY: r0.y, normX: r0.x };
  }
  // 둘 다 없으면(손상 행) 페이지 내 맨 뒤로.
  return { normY: Number.POSITIVE_INFINITY, normX: Number.POSITIVE_INFINITY };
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
