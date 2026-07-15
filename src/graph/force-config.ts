// 구 그래프(v1) 힘 설정 중 현역만 잔존 — forceConfig·linkDistance·clamp는 v1과 함께 제거됨.
// nodeRadiusByCitations가 graph3-client 렌더(노드 반경·히트영역)에서 소비되고, nodeRadius는 그 폴백(미수확 인용)이다.
// (E-2 §1.2 force 전량 해제 이후 collide 힘 소비는 없음 — 순수 반경 함수로만 잔존.)
/** 노드 반지름 — degree(연결도) 기반 sqrt 스케일. nodeRadiusByCitations의 미수확 폴백. */
export function nodeRadius(degree: number): number {
  return 4 + Math.sqrt(Math.max(0, degree)) * 2.5;
}

/** 실제 영향력 스케일(§2.1): 4 + log10(1+인용수)×3.5, 상한 22. 미수확(null)은 구 degree 스케일 폴백. */
export function nodeRadiusByCitations(citationCount: number | null, degree: number): number {
  if (citationCount == null) return nodeRadius(degree);
  return Math.min(22, 4 + Math.log10(1 + Math.max(0, citationCount)) * 3.5);
}
