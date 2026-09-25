/**
 * 관계(힘) 배치(스펙 §3 "관계" · E2·E8) — 순수(DB·네트워크·난수 0), 같은 입력 같은 좌표.
 *
 * 초기 = 편수 desc(동률 slug) 황금각 나선(큰 노드가 안쪽 — src/app/institutions/movement-layout.ts와 같은 발상, 코드는 별개).
 * FORCE_ITER회 고정 반복, 회차마다 힘을 모아 한 번에 옮기되 이동 폭 상한 FORCE_STEP_MAX를 선형으로 식힌다.
 * 힘: ① 척력 전 쌍 FORCE_REPULSE/d²(쌍당 FORCE_REPULSE_MAX 상한) ② 스프링 FORCE_SPRING·norm·(d − FORCE_L0) —
 * shown 여부와 무관하게 **후보 엣지 전부**(숨은 선도 위치에는 기여) ③ 중심 중력 FORCE_GRAVITY(약하게)
 * ④ groups(멤버 ≥ HULL_MIN_MEMBERS)의 무게중심 자석 FORCE_MAGNET — 저자 렌즈 껍질 재료
 * ⑤ 테두리 되밀기 — 상자 [MAP_PAD, W−PAD]×[MAP_PAD, H−PAD] 밖으로 나간 거리에 비례(계수 FORCE_EDGE_PUSH). 회차마다 하드 클램프하면
 *    노드가 테두리에 쌓여서(시인성 묶음 2026-09-25) 반복 중에는 힘으로만 되밀고, 반복이 끝난 뒤 한 번만 하드 클램프한다.
 * 충돌·여백 패스: 모든 쌍(인덱스 순)에 대해 중심 거리 < NODE_OVERLAP_RATIO·(rᵢ+rⱼ) + 2·NODE_MARGIN(r = nodeRadius(papers))이면
 * 모자란 만큼 반씩 대칭으로 민다(Gephi Noverlap · d3 forceCollide). 반복이 끝난 뒤(하드 클램프 다음) 최대 COLLIDE_ITER회 —
 * 민 좌표는 상자로 자른다. 그 앞 마지막 COLLIDE_ITER회 반복에도 이동 뒤 한 패스씩 돈다(자석이 뭉쳐 놓은 덩어리를 미리 풀어
 * 두어야 끝 패스가 수렴한다 — 113명 전원을 한 자석 그룹에 넣은 극단 입력에서 여백 부족이 뒤 패스만 ~1.8 → 둘 다 ~0.45).
 * 고립 노드는 척력만 받아 바깥으로 밀린다 — 범례 주의문 "위치의 중심은 중요도가 아닙니다"의 이유.
 * nodes의 hullGroup은 build가 groups를 만드는 재료이고, 이 함수는 groups만 본다(자석 대상 = groups 한 벌).
 */
import { nodeRadius } from "@/graph/force-config";
import {
  COLLIDE_ITER, FORCE_EDGE_PUSH, FORCE_GRAVITY, FORCE_ITER, FORCE_L0, FORCE_MAGNET, FORCE_REPULSE, FORCE_REPULSE_MAX, FORCE_SPRING,
  FORCE_STEP_MAX, HULL_MIN_MEMBERS, MAP_H, MAP_PAD, MAP_W, NODE_MARGIN, NODE_OVERLAP_RATIO,
} from "./vocab";
import { cmpStr } from "@/lib/cmp";
import type { EntityEdge, EntityNode, XY } from "./types";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const X_MIN = MAP_PAD, X_MAX = MAP_W - MAP_PAD, Y_MIN = MAP_PAD, Y_MAX = MAP_H - MAP_PAD;
const clampX = (v: number) => Math.min(X_MAX, Math.max(X_MIN, v));
const clampY = (v: number) => Math.min(Y_MAX, Math.max(Y_MIN, v));
/** 상자 밖으로 나간 만큼(안이면 0)의 되미는 방향 거리. */
const overshoot = (v: number, lo: number, hi: number) => (v < lo ? lo - v : v > hi ? hi - v : 0);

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

  // 충돌·여백 한 패스 — 인덱스 순 대칭 밀기(결정론). box면 민 좌표를 상자 안으로 자른다. 겹친 쌍이 있었으면 true.
  const r = order.map((node) => nodeRadius(node.papers));
  const collidePass = (box: boolean): boolean => {
    const cX = box ? clampX : (v: number) => v;
    const cY = box ? clampY : (v: number) => v;
    let moved = false;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const minD = NODE_OVERLAP_RATIO * (r[i] + r[j]) + 2 * NODE_MARGIN;
        let dx = x[j] - x[i], dy = y[j] - y[i];
        let d2 = dx * dx + dy * dy;
        if (d2 >= minD * minD) continue;
        if (d2 < 1e-6) { dx = (j - i) * 0.01; dy = 0.01; d2 = dx * dx + dy * dy; } // 겹침 탈출도 결정론
        const d = Math.sqrt(d2);
        const push = (minD - d) / 2;
        const ux = dx / d, uy = dy / d;
        x[i] = cX(x[i] - ux * push); y[i] = cY(y[i] - uy * push);
        x[j] = cX(x[j] + ux * push); y[j] = cY(y[j] + uy * push);
        moved = true;
      }
    }
    return moved;
  };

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
    // ⑤ 테두리 되밀기(거리 비례 — 하드 클램프 대신)
    for (let i = 0; i < n; i++) {
      fx[i] += overshoot(x[i], X_MIN, X_MAX) * FORCE_EDGE_PUSH;
      fy[i] += overshoot(y[i], Y_MIN, Y_MAX) * FORCE_EDGE_PUSH;
    }
    // 이동 — 폭 상한을 선형 냉각
    const cap = FORCE_STEP_MAX * (1 - it / FORCE_ITER);
    for (let i = 0; i < n; i++) {
      const len = Math.hypot(fx[i], fy[i]);
      const scale = len > cap ? cap / len : 1;
      x[i] += fx[i] * scale;
      y[i] += fy[i] * scale;
    }
    // 마지막 COLLIDE_ITER회는 이동 뒤 충돌 패스도 한 번 — 자석·스프링이 뭉쳐 놓은 덩어리를 힘과 함께 풀어 둔다
    if (it >= FORCE_ITER - COLLIDE_ITER) collidePass(false);
  }
  // 하드 클램프는 한 번만
  for (let i = 0; i < n; i++) {
    x[i] = clampX(x[i]);
    y[i] = clampY(y[i]);
  }

  // 충돌·여백 패스(상자 안) — 겹침이 없어질 때까지 최대 COLLIDE_ITER회
  for (let it = 0; it < COLLIDE_ITER; it++) if (!collidePass(true)) break;

  const round = (v: number) => Math.round(v * 100) / 100;
  return new Map(order.map((node, i) => [node.id, { x: round(x[i]), y: round(y[i]) }]));
}
