// 구 그래프(v1) 힘 설정 중 현역만 잔존 — forceConfig·linkDistance·clamp는 v1과 함께 제거됨.
// nodeRadiusByCitations가 graph3-client 렌더(노드 반경·히트영역)에서 소비되고, nodeRadius는 그 폴백(미수확 인용)이다.
// (E-2 §1.2 force 전량 해제 이후 collide 힘 소비는 없음 — 순수 반경 함수로만 잔존.)
/** 노드 반지름 — degree(연결도) 기반 sqrt 스케일. nodeRadiusByCitations의 미수확 폴백(저점 7 정렬). */
export function nodeRadius(degree: number): number {
  return 7 + Math.sqrt(Math.max(0, degree)) * 2;
}

/** 피인용 크기 스케일(07-17 재규격 — 사용자 "저점 높이고 상단 차이 키우자"):
 *  구 log10(4+3.5log)은 0인용을 4(지각 하한 미만)로, 1k↔120k를 ~7 차이로 뭉갰다.
 *  ^0.25 거듭제곱: 저점 7(테크니컬 리포트도 보임) · 1k≈13.5 · 10k≈18.5 · 46k≈24 · 120k≈28.5 · 상한 30.
 *  미수확(null)은 degree 폴백. */
export function nodeRadiusByCitations(citationCount: number | null, degree: number): number {
  if (citationCount == null) return nodeRadius(degree);
  return Math.min(30, 7 + 1.15 * Math.pow(Math.max(0, citationCount), 0.25));
}
