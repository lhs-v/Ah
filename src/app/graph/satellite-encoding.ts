/** 위성 인코딩(G-1): 색은 Area 팔레트에서 영구 반납했다 — 구분은 모양으로만 한다.
 *  이전: 모델=#f2994a(=HUE.generative)·데이터셋=#5ecb8a(=HUE.vision) → 지도에서 Area 색과 오독.
 *  위성은 "이 논문에 딸린 자원이 있다"는 부가 정보이고 Area는 본질 분류다 — 같은 채널(색)을 다투지 않는다.
 *  지도 렌더·계보 카드·범례·계약 테스트의 단일 원천(리터럴 이중화 금지).
 *  색뿐 아니라 크기·궤도 기하도 여기 있다 — "모양으로 구분한다"는 주장은 그만한 화면 픽셀이 있어야
 *  성립하고, 그 픽셀 수는 렌더에 흩어진 리터럴이 아니라 검증 가능한 함수여야 한다. */

/** 위성 단일 색 — 무채 고명도 1색(어느 Area hue보다 밝다. 명도 차 계약은 satellite-encoding.test.ts). */
export const SAT_COLOR = "#e8edff";

/** 위성 3종 모양 — 채운 원 / 채운 사각 / 윤곽 원(채움-윤곽 대비 + 원-각 대비).
 *  크기 인코딩은 레포만 유지(stars log).
 *  ⚠ 실루엣 구분은 "충분한 화면 픽셀"이 전제다. 화면 반경 1.5px 시절 실측:
 *    disc와 square가 4×4px bbox에서 peak alpha 0.85로 사실상 동일(차이는 모서리 4픽셀),
 *    ring은 선폭 0.6px < 1px라 완전 피복 픽셀이 없어 '어두운 점'으로 읽혔다.
 *  그 전제를 아래 기하(satRadius·satRingLineWidth·satOrbit)가 책임진다. */
export const SAT_SHAPE = { repo: "disc", model: "square", dataset: "ring" } as const;

export type SatShape = (typeof SAT_SHAPE)[keyof typeof SAT_SHAPE];

// ── 크기·궤도 기하 ────────────────────────────────────────────────────────────
// 튜닝 입구는 아래 상수 3개뿐이다(렌더에는 크기 리터럴이 없다).

/** 화면 고정 ↔ 그래프 단위 확대의 전환 배율.
 *  이하: 화면 크기 고정(원경에서 위성이 노드를 압도하지 않게). 이상: 그래프 단위로 함께 확대
 *  — 확대는 사용자가 위성을 '식별하려는' 바로 그 순간이므로 거기서 커져야 한다.
 *  라벨 폰트의 같은 관용구 Math.max(9, 11/globalScale)의 전환점(11/9≈1.22)과 같은 대역으로 잡았다. */
export const SAT_ZOOM_PIVOT = 1.5;

/** 모델·데이터셋 기준 반경 = 피벗 이하에서의 화면 px 반경(지름 6.4px).
 *  이 값이 하한인 이유: 사각의 모서리는 원보다 반변×(√2−1)≈1.2px 더 뻗어야 '각'이 면으로 남고,
 *  윤곽 원은 안에 지름 5px 이상의 구멍이 남아야 '채운 원'과 갈린다. 3px(구 1.5 반경)로는 둘 다 불가. */
export const SAT_BASE_RAD = 3.2;

/** 노드 edge ↔ 가장 큰 위성의 안쪽 edge 간격(화면 px, 모든 배율 동일).
 *  4.5인 이유: traceOn 진행 호가 노드 edge+2.4px에 선폭 2px로 그려져 바깥 끝이 edge+3.4px다.
 *  그보다 밖이어야 위성이 흔적 링을 덮지 않는다(구 4px 중심 기준 궤도는 실효 2.2px로 이미 겹쳤다). */
const SAT_ORBIT_GAP_PX = 4.5;

/** 공식 레포 위성의 기준 반경 — 위성의 유일한 크기 인코딩(stars 로그, 계수 1/2).
 *  별 0개면 모델·데이터셋과 같은 기준선에서 출발하고, 10배마다 화면 반경 +0.5px. */
export function satRepoBaseRad(stars: number): number {
  return SAT_BASE_RAD + Math.log10(1 + Math.max(0, stars)) / 2;
}

/** 위성 반경(그래프 단위). 화면 반경 = 반환값 × globalScale = baseRad × max(1, globalScale/피벗).
 *  즉 피벗 이하 상수, 이상 비례 확대. 나눗셈 클램프(곱셈형)라 stars 인코딩의 상대 비율이
 *  모든 배율에서 그대로 보존된다(가산형이면 고배율에서 크기 차가 눌린다).
 *  ⚠ 구 `sat.rad / globalScale`은 전 구간 화면 상수라 확대해도 위성이 1픽셀도 커지지 않았다.
 *  호출 게이트는 globalScale ≥ 0.5(graph3-client 위성 블록). */
export function satRadius(baseRad: number, globalScale: number): number {
  return baseRad / Math.min(globalScale, SAT_ZOOM_PIVOT);
}

/** 윤곽 원 선폭(그래프 단위). 화면 선폭이 1px 미만이면 어떤 픽셀도 완전히 칠해지지 않아
 *  최대 알파가 선폭에 비례해 떨어진다 — 사용자에게는 '윤곽 원'이 아니라 '어두운 점'이다(구 0.6px).
 *  화면 1.2px 하한으로 완전 피복을 보장하고, 반경 비례항(0.3)이 고배율에서 선을 함께 키워
 *  '실선 원'으로 남긴다. 두 항의 합이 아니라 max라 안쪽 구멍은 항상 반경의 85% 이상 남는다. */
export function satRingLineWidth(radGraphUnits: number, globalScale: number): number {
  return Math.max(1.2 / globalScale, radGraphUnits * 0.3);
}

/** 위성 하나가 궤도 중심에서 바깥으로 차지하는 끝(그래프 단위).
 *  윤곽 원은 선폭 절반이 rad 밖으로 나가므로 모양과 무관하게 가장 두꺼운 경우로 통일해 잡는다
 *  — 모양별로 다르게 잡으면 같은 노드의 위성들이 서로 다른 궤도에 서서 '궤도'로 안 읽힌다. */
function satOuterExtent(baseRad: number, globalScale: number): number {
  const rad = satRadius(baseRad, globalScale);
  return rad + satRingLineWidth(rad, globalScale) / 2;
}

/** 한 노드의 위성 전체가 공유하는 궤도 반경(그래프 단위) — 위성마다 다른 반경을 주지 않는다.
 *  가장 큰 위성의 안쪽 끝이 노드 edge에서 정확히 SAT_ORBIT_GAP_PX 화면 px 떨어지고(배율 무관),
 *  나머지는 더 멀어진다 → 어떤 위성도 노드도 traceOn 링도 덮지 않는다.
 *  ⚠ 중심 기준(node r + 상수)으로 두면 위성이 커진 만큼 노드를 파고든다. 가장자리 기준이어야 한다. */
export function satOrbit(nodeRad: number, baseRads: readonly number[], globalScale: number): number {
  let maxExtent = 0;
  for (const b of baseRads) maxExtent = Math.max(maxExtent, satOuterExtent(b, globalScale));
  return nodeRad + maxExtent + SAT_ORBIT_GAP_PX / globalScale;
}
