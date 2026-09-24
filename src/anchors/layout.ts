/**
 * 앵커 극점 배치(스펙 §3 "그래프 cluster 모드") — 순수 함수. T6 그래프가 로더의 view.assign을 그대로 넘겨 부른다(R9).
 * 결과가 비어 있으면 화면은 PCA 배치로 폴백한다.
 *
 * 왜 벡터 전체로 놓나(A2): 색·그룹은 1순위로 정하지만 위치는 sims 전체로 정한다. 그래서 교차 분야 논문은 두 극 사이에,
 * 문턱에 못 미친 논문도 가까운 쪽 근처(바깥 띠)에 놓인다. 좌표계는 화면 기준(y가 아래)이다. 12시 = (0, −1)이고, 시계방향으로 등간격이다.
 * 열 찾기: 앵커 id → out.anchors의 인덱스 = sims의 열(R24 인덱스 계약 — assign.ts 머리).
 * 재료 없는 앵커(R4)는 극점(이름 라벨 자리)은 두지만 softmax에서는 뺀다. 열 값 0이 논문을 빈 극으로 끌어가지 않게 하려는 것이다.
 * 재료 있는 앵커가 하나도 없으면 빈 Map 둘을 돌려준다. 호출자는 papers.size === 0을 폴백 신호로 읽는다.
 */
import { CLUSTER_TAU, RESIDUAL_RADIUS } from "./vocab";
import type { AssignOutput } from "./assign";

export type XY = { x: number; y: number };

export function anchorPoleLayout(out: AssignOutput, order: readonly string[]): { poles: Map<string, XY>; papers: Map<string, XY> } {
  const col = new Map(out.anchors.map((a, i) => [a.id, i]));
  const live = [...new Set(order)].filter((id) => col.has(id));
  const usable = live.filter((id) => !out.anchors[col.get(id)!].noMaterial);
  if (usable.length === 0) return { poles: new Map(), papers: new Map() };

  const poles = new Map<string, XY>(live.map((id, k) => {
    const t = (2 * Math.PI * k) / live.length;
    return [id, { x: Math.sin(t), y: -Math.cos(t) }];
  }));

  const papers = new Map<string, XY>();
  for (const [paperId, a] of out.byPaper) {
    if (a.sims.length === 0) continue;
    const s = usable.map((id) => a.sims[col.get(id)!] ?? 0);
    const max = Math.max(...s);
    const w = s.map((v) => Math.exp((v - max) / CLUSTER_TAU)); // max를 빼서 넘침을 막는다. softmax 값은 그대로다.
    const z = w.reduce((p, q) => p + q, 0);
    let x = 0;
    let y = 0;
    usable.forEach((id, k) => { const p = poles.get(id)!; x += (w[k] / z) * p.x; y += (w[k] / z) * p.y; });
    if (a.residual) {
      const len = Math.hypot(x, y);
      // 합이 0이면(대칭) 방향이 없다. 1순위 극 방향으로 둔다(동률이면 앞 order — 결정론).
      const dir = len > 1e-9 ? { x: x / len, y: y / len } : poles.get(usable[s.indexOf(max)])!;
      x = dir.x * RESIDUAL_RADIUS;
      y = dir.y * RESIDUAL_RADIUS;
    }
    papers.set(paperId, { x, y });
  }
  return { poles, papers };
}
