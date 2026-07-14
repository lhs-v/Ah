// 구 그래프(v1) 힘 설정 중 현역만 잔존 — forceConfig·linkDistance·clamp는 v1 삭제 시 함께 제거(2026-07-14).
// nodeRadius·nodeRadiusByCitations는 graph3-client·collide 힘이 공용으로 계속 사용.
/** 노드 반지름 — 렌더와 collide 힘이 공유한다(degree=연결도 기반, sqrt 스케일). */
export function nodeRadius(degree: number): number {
  return 4 + Math.sqrt(Math.max(0, degree)) * 2.5;
}

/** 실제 영향력 스케일(§2.1): 4 + log10(1+인용수)×3.5, 상한 22. 미수확(null)은 구 degree 스케일 폴백. */
export function nodeRadiusByCitations(citationCount: number | null, degree: number): number {
  if (citationCount == null) return nodeRadius(degree);
  return Math.min(22, 4 + Math.log10(1 + Math.max(0, citationCount)) * 3.5);
}
