/**
 * Area 범례 로직(G-1) — 색 단독 채널 해소의 순수 부분.
 *
 * 통계 도넛(72px·무라벨)과 비계보 모드 범례는 "어느 색이 어느 분야인가"를 같은 규칙으로 말해야 한다.
 * 캔버스·JSX는 테스트할 수 없으니 "무엇을 몇 줄 쓸지" 결정만 여기로 분리한다 — 두 소비처의 단일 원천.
 * 소비처: graph3-client.tsx의 StatsPanel(도넛 아래 라벨 — topAreaLabels) · LegendPanel(앵커색 절 — 2026-11-18부터 하늘의 앵커 순서로 모두 적는다, 앵커 6개 상한).
 */
import { cmpStr } from "@/lib/cmp";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";

/** 범례 한 줄의 재료 — 이름·색점·편수. key = 집계 키(anchorId | RESIDUAL_ANCHOR.key — 판정 R17): 이름이 같은 개념·태스크
 *  앵커가 한 줄로 합쳐지지 않게 React key·조회는 key로, 화면 글자는 name으로 한다. 키가 따로 없는 입력(순수 픽스처)은 생략. */
export type AreaCount = { key?: string; name: string; hue: string; count: number };

/**
 * 앵커 집계 키(anchorId, 잔여 = RESIDUAL_ANCHOR.key) → 활성 논문 수. 범례("분야색" 절)의 입력이자, 통계 도넛
 * (map-stats.areaCounts)이 반드시 일치해야 하는 상대편이다.
 *
 * 왜 여기 있나: 이 집계가 graph3-client의 layout useMemo 안에만 있었을 때, 계약 테스트는 그 루프를
 * 손으로 베껴 map-stats와 비교할 수밖에 없었다 — 즉 클라 규칙의 *사본*에 대고 검증하는 것이라
 * 진짜 루프를 고치면 테스트는 초록인 채 화면만 갈라진다. topAreaLabels를 이 모듈로 뽑은 이유와 같다.
 *
 * 키가 이름이 아니라 anchorId인 이유(앵커 묶음 R17): 개념 앵커와 태스크 앵커는 이름이 같을 수 있다.
 * 이름은 소비처가 노드의 anchorName으로 붙인다(graph3-client areaNameOf).
 * 세는 대상 = 지도에 실제로 떠 있는 논문(kind='paper' ∧ mapStatus='active').
 * 필터를 호출자에게 맡기지 않고 여기서 드는 이유: map-stats가 고정하는 계약이 바로 이 모집단이라,
 * 모집단 판정이 규칙 밖에 있으면 공유되는 것이 절반뿐이다.
 * (노드 타입을 G2Node로 좁히지 않는다 — showsAreaKey가 mode를 유니온으로 좁히지 않는 것과 같은 이유.)
 */
export function areaCountsFromNodes(
  nodes: readonly { kind: string; mapStatus: string; anchorId: string | null }[],
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const n of nodes) {
    if (n.kind !== "paper" || n.mapStatus !== "active") continue;
    const key = n.anchorId ?? RESIDUAL_ANCHOR.key;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** Top-N 행 + 접은 나머지 편수(0이면 접을 것이 없다). */
export type AreaLegend = { rows: AreaCount[]; restCount: number };

/** 기본 표시 줄 수 — 도넛 아래·범례 절이 공유(두 소비처가 각자 3을 적지 않게). */
const TOP_AREA_N = 3;

/**
 * 편수 내림차순 Top-N + 나머지 합계. 0편 Area는 후보에서도 합계에서도 제외한다
 * (지도에 논문이 한 편도 없는 Area가 범례 한 줄을 차지하면 키가 거짓이 된다).
 * 동점은 Area명 오름차순으로 끊어 같은 데이터가 항상 같은 범례를 만든다(결정론).
 * 입력 배열은 훼손하지 않는다 — 호출자는 seriation 순서(layout.areaOrder)를 그대로 유지해야 한다.
 */
export function topAreaLabels(areas: AreaCount[], topN: number = TOP_AREA_N): AreaLegend {
  const live = areas
    .filter((a) => a.count > 0)
    .sort((a, b) => b.count - a.count || cmpStr(a.name, b.name));
  const rows = live.slice(0, Math.max(0, topN));
  const restCount = live.slice(rows.length).reduce((s, a) => s + a.count, 0);
  return { rows, restCount };
}

/**
 * 범례의 "분야색" 절을 보일지 — 노드가 실제로 Area 색으로 칠해질 때만 키를 보인다.
 *   · geneology: Area 칩 행(격리 토글 겸)이 이미 전체 키다 → 중복 표시 금지.
 *   · venue: 분야색 토글이 꺼지면 별이 중립 청백(graph3-client drawHue) → 키가 거짓이므로 숨긴다.
 *   (배치는 계보·출처 둘 — 군집·개념 탭은 지도 보기 구조 2026-11-18에 걷었다. entity는 논문 범례를 그리지 않는다 — 자체 범례 entity-map-legend.)
 * (mode를 유니온으로 좁히지 않는다 — 모드 유니온의 원천은 graph3-client의 상태 선언 하나여야 한다.)
 */
export const showsAreaKey = (mode: string, venueFieldColor: boolean): boolean =>
  mode !== "geneology" && (mode !== "venue" || venueFieldColor);
