/**
 * Area 범례 로직(G-1) — 색 단독 채널 해소의 순수 부분.
 *
 * 통계 도넛(72px·무라벨)과 비계보 모드 범례는 "어느 색이 어느 분야인가"를 같은 규칙으로 말해야 한다.
 * 캔버스·JSX는 테스트할 수 없으니 "무엇을 몇 줄 쓸지" 결정만 여기로 분리한다 — 두 소비처의 단일 원천.
 * 소비처: graph3-client.tsx의 StatsPanel(도넛 아래 라벨) · LegendPanel(분야색 절).
 */

/** 범례 한 줄의 재료 — 이름·색점·편수. 호출자는 areaCounts(name→n)와 areaHueOf(name)로 만든다. */
export type AreaCount = { name: string; hue: string; count: number };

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
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "ko"));
  const rows = live.slice(0, Math.max(0, topN));
  const restCount = live.slice(rows.length).reduce((s, a) => s + a.count, 0);
  return { rows, restCount };
}

/**
 * 범례의 "분야색" 절을 보일지 — 노드가 실제로 Area 색으로 칠해질 때만 키를 보인다.
 *   · geneology: Area 칩 행(격리 토글 겸)이 이미 전체 키다 → 중복 표시 금지.
 *   · venue: 분야색 토글이 꺼지면 별이 중립 청백(graph3-client drawHue) → 키가 거짓이므로 숨긴다.
 *   · cluster·actor·concept: 채움이 항상 myAreaHue → 항상 표시.
 * (mode를 유니온으로 좁히지 않는다 — 모드 유니온의 원천은 graph3-client의 상태 선언 하나여야 한다.)
 */
export const showsAreaKey = (mode: string, venueFieldColor: boolean): boolean =>
  mode !== "geneology" && (mode !== "venue" || venueFieldColor);
