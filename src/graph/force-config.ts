// 구 그래프(v1) 힘 설정의 잔재 — 나머지는 그래프 3.0(view3.ts)로 이관됐고, nodeRadius만 graph3-client가 공용으로 계속 사용.
/** 노드 반지름 — 렌더와 collide 힘이 공유한다(degree=연결도 기반, sqrt 스케일). */
export function nodeRadius(degree: number): number {
  return 4 + Math.sqrt(Math.max(0, degree)) * 2.5;
}

/** 실제 영향력 스케일(§2.1): 4 + log10(1+인용수)×3.5, 상한 22. 미수확(null)은 구 degree 스케일 폴백. */
export function nodeRadiusByCitations(citationCount: number | null, degree: number): number {
  if (citationCount == null) return nodeRadius(degree);
  return Math.min(22, 4 + Math.log10(1 + Math.max(0, citationCount)) * 3.5);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * 노드 수에 적응하는 힘 상수.
 * - charge: 반발력. 노드 많을수록 강한 음수(더 밀어냄), [-400,-30] 클램프.
 * - centerStrength: 중심 인력. 노드 많을수록 약하게(퍼짐), 하한 0.02.
 * - collidePadding: 노드 반지름에 더할 여백(겹침 방지).
 */
export function forceConfig(nodeCount: number): {
  charge: number;
  centerStrength: number;
  collidePadding: number;
} {
  const n = Math.max(1, nodeCount);
  return {
    charge: clamp(-30 * (1 + Math.sqrt(n)), -400, -30),
    centerStrength: Math.max(0.02, 0.15 - n * 0.002),
    collidePadding: 4,
  };
}

/**
 * 엣지 이상 길이. semantic은 유사도(weight=유사도×100) 반비례 — 유사할수록 가깝게.
 * citation/wiki는 유사도 개념이 아니라 고정 중간 길이.
 */
export function linkDistance(weight: number, type: string): number {
  if (type === "semantic") return clamp(140 - weight, 30, 140);
  return 60;
}
