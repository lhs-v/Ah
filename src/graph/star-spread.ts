/**
 * 별 겹침 풀기(2026-11-07 지도 겹침 진단) — 순수·결정적. 위치의 정보(반지름 = 시간, 칸 = 태스크)는 건드리지 않고 칸 안 각도만 조금 민다.
 * 근거: 값 축을 고정하고 다른 축만 미는 beeswarm · 배치의 상대 순서를 지키는 겹침 제거(Misue 외 1995 "Layout Adjustment and the Mental Map",
 * Dwyer 외 2005 "Fast Node Overlap Removal").
 * 고르기는 "누른 자리에서 가장 가까운 별"(Grossman·Balakrishnan 2005 Bubble Cursor) — 지도 라이브러리는 나중에 칠한 별을 주므로 겹친 별을 못 고른다.
 */
import { cmpStr } from "@/lib/cmp";
import { LIGHT_CORE_MAX_PX, LIGHT_CORE_R } from "./fx-scale";
import { wrapPi } from "./singularity";

/** 겹침을 재는 기준 줌 — 폴드·데스크톱 첫 화면 줌(0.76~0.78). 배치는 줌과 무관하게 한 벌이라 한 값으로 잰다. */
export const SPREAD_REF_ZOOM = 0.76;
/** 별 코어 사이에 남길 틈(그래프 단위 — 기준 줌에서 약 7.6px). 실측(288편): 이 값부터 3배 확대에서 손가락 폭 44px 안에 이웃 별이 없어지고, 더 키워도 얻는 것 없이 이동만 는다. */
export const SPREAD_GAP = 10;
const RELAX_ITERS = 240;
const RELAX_STEP = 0.5;

/** 별 코어 반지름(그래프 단위, 기준 줌) — star-render의 코어 규칙과 같은 값. */
export function starClearance(r: number): number {
  return Math.min(r * LIGHT_CORE_R, LIGHT_CORE_MAX_PX / SPREAD_REF_ZOOM);
}

export type PolarStar = {
  id: string;
  angle: number;
  /** 시간 — 고정. */
  radius: number;
  /** 이 별이 차지하는 반지름(코어). 둘의 합 + gap이 최소 거리다. */
  clear: number;
  /** 각도가 벗어나지 못할 칸. 없으면 제한 없음. */
  sector?: { start: number; span: number };
};

/** 겹친 별만 각도로 민다. 민 방향은 지금의 각도 순서를 따르므로 순서가 뒤집히지 않고, 안 겹치는 별은 움직이지 않는다.
 *  반지름순으로 훑어 반지름 차가 최소 거리를 넘는 쌍은 재지 않는다(서재가 커져도 싸다). 칸이 꽉 차 못 푸는 쌍은 칸 안에서 멈춘다. */
export function relaxAngles(stars: readonly PolarStar[], gap: number = SPREAD_GAP, iters: number = RELAX_ITERS): Map<string, number> {
  const order = [...stars].sort((a, b) => a.radius - b.radius || cmpStr(a.id, b.id));
  const n = order.length;
  const ang = order.map((s) => s.angle);
  const delta = new Array<number>(n).fill(0);
  const maxClear = order.reduce((m, s) => Math.max(m, s.clear), 0);
  const window = maxClear * 2 + gap;
  for (let it = 0; it < iters; it++) {
    delta.fill(0);
    let any = false;
    for (let i = 0; i < n; i++) {
      const a = order[i];
      for (let j = i + 1; j < n; j++) {
        const b = order[j];
        const dr = b.radius - a.radius;
        if (dr >= window) break;
        const q = a.clear + b.clear + gap;
        if (dr >= q) continue;
        const da = wrapPi(ang[i] - ang[j]);
        const dist2 = a.radius * a.radius + b.radius * b.radius - 2 * a.radius * b.radius * Math.cos(da);
        if (dist2 >= q * q) continue;
        // 반지름 차로 이미 떨어진 몫을 뺀 나머지를 호 길이로 메운다.
        const want = Math.sqrt(q * q - dr * dr) / Math.max(1e-6, (a.radius + b.radius) / 2);
        const push = (want - Math.abs(da)) / 2;
        if (push <= 0) continue;
        any = true;
        const sign = da < 0 ? -1 : 1; // 각도가 정확히 같으면 정렬 순서(반지름·id)로 — 결정적
        delta[i] += sign * push * RELAX_STEP;
        delta[j] -= sign * push * RELAX_STEP;
      }
    }
    if (!any) break;
    for (let k = 0; k < n; k++) {
      if (delta[k] === 0) continue;
      const s = order[k].sector;
      const v = ang[k] + delta[k];
      ang[k] = s ? Math.min(Math.max(v, s.start), s.start + s.span) : v;
    }
  }
  return new Map(order.map((s, k) => [s.id, ang[k]]));
}

/** 점(x, y)에서 각자의 닿는 거리(reach) 안에 든 별 — 가까운 순(같으면 id 순). 첫 항목이 그 자리의 별이다. */
export function starsNear<T extends { id: string; x: number; y: number; reach: number }>(stars: readonly T[], x: number, y: number): T[] {
  const hits: { star: T; d: number }[] = [];
  for (const s of stars) {
    const d = Math.hypot(s.x - x, s.y - y);
    if (d <= s.reach) hits.push({ star: s, d });
  }
  return hits.sort((a, b) => a.d - b.d || cmpStr(a.star.id, b.star.id)).map((h) => h.star);
}
