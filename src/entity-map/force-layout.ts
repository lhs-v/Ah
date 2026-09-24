/**
 * 관계(힘) 배치(스펙 §3 "관계" · E2·E8) — 순수(DB·네트워크·난수 0), 같은 입력 같은 좌표.
 *
 * 초기 = 편수 desc(동률 slug) 황금각 나선(큰 노드가 안쪽 — src/app/institutions/movement-layout.ts와 같은 발상, 코드는 별개).
 * FORCE_ITER회 고정 반복, 회차마다 힘을 모아 한 번에 옮기되 이동 폭 상한 FORCE_STEP_MAX를 선형으로 식힌다.
 * 힘: ① 척력 전 쌍 FORCE_REPULSE/d²(쌍당 FORCE_REPULSE_MAX 상한) ② 스프링 FORCE_SPRING·norm·(d − FORCE_L0) —
 * shown 여부와 무관하게 **후보 엣지 전부**(숨은 선도 위치에는 기여) ③ 중심 중력 FORCE_GRAVITY(약하게)
 * ④ groups(멤버 ≥ HULL_MIN_MEMBERS)의 무게중심 자석 FORCE_MAGNET — 저자 렌즈 껍질 재료. 마지막에 상자 클램프.
 * 고립 노드는 척력만 받아 바깥으로 밀린다 — 범례 주의문 "위치의 중심은 중요도가 아닙니다"의 이유.
 * nodes의 hullGroup은 build가 groups를 만드는 재료이고, 이 함수는 groups만 본다(자석 대상 = groups 한 벌).
 */
import {
  FORCE_GRAVITY, FORCE_ITER, FORCE_L0, FORCE_MAGNET, FORCE_REPULSE, FORCE_REPULSE_MAX, FORCE_SPRING,
  FORCE_STEP_MAX, HULL_MIN_MEMBERS, MAP_H, MAP_PAD, MAP_W,
} from "./vocab";
import { cmpStr } from "./edges";
import type { EntityEdge, EntityNode, XY } from "./types";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

export function forceLayout(
  nodes: Pick<EntityNode, "id" | "slug" | "papers" | "hullGroup">[],
  edges: Pick<EntityEdge, "source" | "target" | "norm">[],
  groups: Map<string, string[]>,
): Map<string, XY> {
  const order = [...nodes].sort((a, b) => b.papers - a.papers || cmpStr(a.slug, b.slug));
  const n = order.length;
  if (n === 0) return new Map();
  const cx = MAP_W / 2, cy = MAP_H / 2;
  const spread = Math.min(MAP_W, MAP_H) / 2 - MAP_PAD;
  const x = order.map((_, i) => cx + spread * Math.sqrt((i + 0.5) / n) * Math.cos(i * GOLDEN));
  const y = order.map((_, i) => cy + spread * Math.sqrt((i + 0.5) / n) * Math.sin(i * GOLDEN));
  const index = new Map(order.map((node, i) => [node.id, i]));

  const springs = edges
    .filter((e) => e.source !== e.target && index.has(e.source) && index.has(e.target) && e.norm > 0)
    .map((e) => ({ a: index.get(e.source)!, b: index.get(e.target)!, k: FORCE_SPRING * e.norm }))
    .sort((p, q) => p.a - q.a || p.b - q.b);
  const magnets = [...groups.entries()]
    .sort((p, q) => cmpStr(p[0], q[0]))
    .map(([, ids]) => [...new Set(ids)].filter((id) => index.has(id)).map((id) => index.get(id)!).sort((p, q) => p - q))
    .filter((members) => members.length >= HULL_MIN_MEMBERS);

  const fx = new Float64Array(n), fy = new Float64Array(n);
  for (let it = 0; it < FORCE_ITER; it++) {
    fx.fill(0);
    fy.fill(0);
    // ① 척력(전 쌍)
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = x[j] - x[i], dy = y[j] - y[i];
        let d2 = dx * dx + dy * dy;
        if (d2 < 1e-6) { dx = (j - i) * 0.01; dy = 0.01; d2 = dx * dx + dy * dy; } // 겹침 탈출도 결정론
        const d = Math.sqrt(d2);
        const f = Math.min(FORCE_REPULSE / d2, FORCE_REPULSE_MAX);
        fx[i] -= (dx / d) * f; fy[i] -= (dy / d) * f;
        fx[j] += (dx / d) * f; fy[j] += (dy / d) * f;
      }
    }
    // ② 스프링(후보 엣지 전부, norm 가중)
    for (const s of springs) {
      const dx = x[s.b] - x[s.a], dy = y[s.b] - y[s.a];
      const d = Math.max(1e-3, Math.hypot(dx, dy));
      const f = s.k * (d - FORCE_L0);
      fx[s.a] += (dx / d) * f; fy[s.a] += (dy / d) * f;
      fx[s.b] -= (dx / d) * f; fy[s.b] -= (dy / d) * f;
    }
    // ③ 중심 중력
    for (let i = 0; i < n; i++) {
      fx[i] += (cx - x[i]) * FORCE_GRAVITY;
      fy[i] += (cy - y[i]) * FORCE_GRAVITY;
    }
    // ④ 그룹 무게중심 자석
    for (const members of magnets) {
      let mx = 0, my = 0;
      for (const i of members) { mx += x[i]; my += y[i]; }
      mx /= members.length; my /= members.length;
      for (const i of members) {
        fx[i] += (mx - x[i]) * FORCE_MAGNET;
        fy[i] += (my - y[i]) * FORCE_MAGNET;
      }
    }
    // 이동 — 폭 상한을 선형 냉각 · 상자 클램프
    const cap = FORCE_STEP_MAX * (1 - it / FORCE_ITER);
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(fx[i], fy[i]);
      const scale = len > cap ? cap / len : 1;
      x[i] = Math.min(MAP_W - MAP_PAD, Math.max(MAP_PAD, x[i] + fx[i] * scale));
      y[i] = Math.min(MAP_H - MAP_PAD, Math.max(MAP_PAD, y[i] + fy[i] * scale));
    }
  }

  const round = (v: number) => Math.round(v * 100) / 100;
  return new Map(order.map((node, i) => [node.id, { x: round(x[i]), y: round(y[i]) }]));
}
