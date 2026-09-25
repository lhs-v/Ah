/**
 * 시간축 × 앵커 극점 배치(스펙 §3 "시간축" · E2·E12) — 순수(DB·네트워크·난수 0).
 *
 * x = 중앙값 연도를 **서재 전체 연도 범위**에 선형 투영(슬라이더와 무관하게 축 고정 — mental map 안정).
 * y = 앵커 k개를 position 순으로 위→아래 등간격 극점에 놓고 Σ share_i·극점_i(반반이면 두 극점 가운데).
 *     anchorShare가 [](전부 잔여)면 바닥 잔여 띠 MAP_H − MAP_PAD/2.
 * 겹침은 **세로로만** 푼다 — x가 곧 시간이라 가로로 밀면 연도가 거짓말을 한다. x asc(동률 slug) 순서로
 * COLLIDE_ITER회, 중심 거리 < NODE_OVERLAP_RATIO·(rᵢ+rⱼ) + 2·NODE_MARGIN(r = nodeRadius(papers) — 관계 배치 충돌 패스와 같은
 * 최소 거리)인 쌍을 위아래로 대칭 밀어낸다.
 * 클램프는 [MAP_PAD/2, MAP_H − MAP_PAD/2] — 스펙 문언 [pad, H−pad]는 잔여 띠(H − pad/2)를 지우므로 띠까지 넓혔다.
 * yearX·poleY는 클라가 연도 격자·극점 라벨을 같은 식으로 그리도록 내보낸다(식 한 벌).
 */
import { nodeRadius } from "@/graph/force-config";
import { COLLIDE_ITER, MAP_H, MAP_PAD, MAP_W, NODE_MARGIN, NODE_OVERLAP_RATIO } from "./vocab";
import { cmpStr } from "./edges";
import type { EntityNode, XY } from "./types";

type TimeNode = Pick<EntityNode, "id" | "slug" | "papers" | "medianYear" | "anchorShare">;

/** 연도 → x. 범위가 한 해뿐이거나 연도가 없으면 가운데. */
export function yearX(year: number | null, years: { min: number; max: number }): number {
  if (year == null || years.max === years.min) return MAP_W / 2;
  return MAP_PAD + ((year - years.min) / (years.max - years.min)) * (MAP_W - 2 * MAP_PAD);
}

/** i번째 앵커 극점의 y(position 순, 위→아래 등간격). 앵커 1개면 가운데. */
export function poleY(i: number, anchorCount: number): number {
  if (anchorCount <= 1) return MAP_H / 2;
  return MAP_PAD + (i * (MAP_H - 2 * MAP_PAD)) / (anchorCount - 1);
}

const Y_MIN = MAP_PAD / 2;
const Y_MAX = MAP_H - MAP_PAD / 2;
const clampY = (y: number) => Math.min(Y_MAX, Math.max(Y_MIN, y));

export function timeLayout(nodes: TimeNode[], years: { min: number; max: number }, anchorCount: number): Map<string, XY> {
  const placed = nodes
    .map((n) => {
      const x = yearX(n.medianYear, years);
      const y = n.anchorShare.length === 0
        ? MAP_H - MAP_PAD / 2
        : n.anchorShare.reduce((s, share, i) => s + share * poleY(i, anchorCount), 0);
      return { id: n.id, slug: n.slug, x, y: clampY(y), r: nodeRadius(n.papers) };
    })
    .sort((a, b) => a.x - b.x || cmpStr(a.slug, b.slug));

  for (let it = 0; it < COLLIDE_ITER; it++) {
    let moved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i], b = placed[j];
        const minD = NODE_OVERLAP_RATIO * (a.r + b.r) + 2 * NODE_MARGIN;
        // x asc 정렬이라 dx ≥ 0이지만, minD는 쌍마다 반지름이 달라 뒤쪽 노드가 크면 커진다 — 이번 쌍이
        // dx ≥ minD로 안 겹쳐도 그다음 쌍은 더 큰 minD로 여전히 겹칠 수 있어 조기 break를 걸 수 없다
        // (n은 최대 ~135라 전 쌍 O(n²)×COLLIDE_ITER은 수 ms).
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (dx * dx + dy * dy >= minD * minD) continue;
        const need = Math.sqrt(minD * minD - dx * dx); // 세로만으로 떨어져야 하는 거리
        const push = (need - Math.abs(dy)) / 2;
        const dir = dy < 0 ? -1 : 1; // 같은 높이면 정렬 뒤쪽이 아래로(결정론)
        a.y = clampY(a.y - dir * push);
        b.y = clampY(b.y + dir * push);
        moved = true;
      }
    }
    if (!moved) break;
  }

  const round = (v: number) => Math.round(v * 100) / 100;
  return new Map(placed.map((p) => [p.id, { x: round(p.x), y: round(p.y) }]));
}

/** 활동 막대의 x 구간(첫~마지막 연도). 한 해뿐이거나 구간이 없으면 null. */
export function activitySpanX(span: [number, number] | null, years: { min: number; max: number }): [number, number] | null {
  if (span == null || span[0] === span[1]) return null;
  return [yearX(span[0], years), yearX(span[1], years)];
}
