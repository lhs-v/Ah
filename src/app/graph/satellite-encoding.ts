/** 위성 인코딩(G-1): 색은 Area 팔레트에서 영구 반납했다 — 구분은 모양으로만 한다.
 *  이전: 모델=#f2994a(=HUE.generative)·데이터셋=#5ecb8a(=HUE.vision) → 지도에서 Area 색과 오독.
 *  위성은 "이 논문에 딸린 자원이 있다"는 부가 정보이고 Area는 본질 분류다 — 같은 채널(색)을 다투지 않는다.
 *  지도 렌더·계보 카드·범례·계약 테스트의 단일 원천(리터럴 이중화 금지).
 *  색뿐 아니라 크기·궤도 기하도 여기 있다 — "모양으로 구분한다"는 주장은 그만한 화면 픽셀이 있어야
 *  성립하고, 그 픽셀 수는 렌더에 흩어진 리터럴이 아니라 검증 가능한 함수여야 한다. */

import { ORBIT_PERIOD_MS, SAT_ORBIT_MODEL_MS, SAT_ORBIT_DATASET_MS } from "@/graph/motion";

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
 *  이하: 화면 크기 고정 — 보장하는 것은 **일정한 화면 발자국**(원경에서 위성이 점점이 뭉개지거나
 *  밀도가 폭발하지 않음)이지, "노드를 압도하지 않음"이 아니다. 노드는 그래프 단위라 축소하면 줄고
 *  위성은 안 줄기 때문에 원경일수록 상대적으로 커진다 — gs=0.5에서 무인용 노드 지름 7.0px 대
 *  모델·데이터셋 위성 6.4px, 99k★ 레포 위성 11.4px로 **호스트 노드를 넘어선다**(미해결·육안 확인 필요).
 *  이상: 그래프 단위로 함께 확대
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

/** 채운 사각의 반변 = 반경 × 이 계수(시각 면적 등가 근사 √π/2≈0.886에 근접).
 *  렌더의 fillRect와 궤도 여유 계산이 반드시 같은 값을 봐야 한다 — 사각은 모서리가
 *  반변×√2, 즉 반경의 1.315배까지 뻗어서 원·윤곽 원보다 바깥이다. 이 계수가 렌더에만
 *  있던 동안 satOuterExtent가 그 모서리를 못 보고 궤도를 좁게 잡았다. */
export const SAT_SQUARE_FACTOR = 0.93;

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
export function satRadius(baseRad: number, globalScale: number, farShrink = false): number {
  // 원경 축소(지도 UX §4.2 위성 — 위 SAT_ZOOM_PIVOT 주석의 미해결): farShrink면 피벗 이하에서도 그래프 단위로 고정해
  //   별과 같은 배율로 줄어든다(화면 반경 = baseRad × gs/피벗). 피벗 이상은 종전과 같은 값(baseRad/피벗)이라 피벗에서 연속.
  if (farShrink) return baseRad / SAT_ZOOM_PIVOT;
  return baseRad / Math.min(globalScale, SAT_ZOOM_PIVOT);
}

/** 윤곽 원 선폭(그래프 단위). 화면 선폭이 1px 미만이면 어떤 픽셀도 완전히 칠해지지 않아
 *  최대 알파가 선폭에 비례해 떨어진다 — 사용자에게는 '윤곽 원'이 아니라 '어두운 점'이다(구 0.6px).
 *  화면 1.2px 하한으로 완전 피복을 보장하고, 반경 비례항(0.3)이 고배율에서 선을 함께 키워
 *  '실선 원'으로 남긴다. 두 항의 합이 아니라 max라 안쪽 구멍이 항상 남는다 — 반경의 81.25%
 *  (1.2px 하한이 지배하는 gs<1.875, 최소 화면 지름 5.2px)에서 85%(비례항 지배) 사이. */
export function satRingLineWidth(radGraphUnits: number, globalScale: number): number {
  return Math.max(1.2 / globalScale, radGraphUnits * 0.3);
}

/** 위성 하나가 중심에서 바깥으로 실제 뻗는 끝(그래프 단위) — graph3-client가 그리는 도형과 1:1.
 *  모양마다 다르다: 사각의 최대 반경은 반변이 아니라 대각선(반경의 1.315배)이라 셋 중 가장 멀다.
 *  ⚠ 한때 모든 모양에 윤곽 원 공식(rad + 선폭/2 = 최대 1.15×rad)을 썼는데, 그것으로는 사각 모서리를
 *  덮지 못해 배율 3.12 이상에서 모서리가 traceOn 링을 파고들었다(12.8 이상에서는 노드까지).
 *  망라 검사: SAT_SHAPE에 모양이 추가되면 여기서 타입 오류가 나 발자국을 선언하게 강제한다. */
function satOuterExtent(shape: SatShape, baseRad: number, globalScale: number, farShrink = false): number {
  const rad = satRadius(baseRad, globalScale, farShrink);
  switch (shape) {
    case "disc": // ctx.arc(rad) + fill() — 채움뿐이라 끝이 곧 반경
      return rad;
    case "square": // fillRect(반변 = rad×계수) — 모서리 대각선이 최대 반경
      return rad * SAT_SQUARE_FACTOR * Math.SQRT2;
    case "ring": // ctx.arc(rad) + stroke() — 선폭 절반이 rad 밖으로 나간다
      return rad + satRingLineWidth(rad, globalScale) / 2;
    default: {
      const _exhaustive: never = shape;
      void _exhaustive; // 도달 불가 — 궤도 계산도 페인트 핫패스라 throw 하지 않는다
      return rad;
    }
  }
}

/** 한 노드의 위성 전체가 공유하는 궤도 반경(그래프 단위) — 위성마다 다른 반경을 주지 않는다.
 *  가장 멀리 뻗는 위성의 안쪽 끝이 노드 edge에서 정확히 SAT_ORBIT_GAP_PX 화면 px 떨어지고(배율 무관),
 *  나머지는 더 멀어진다 → 어떤 위성도 노드도 traceOn 링도 덮지 않는다.
 *  발자국이 모양마다 다르므로 모양을 함께 받는다 — rad만 받으면 사각 모서리를 못 본다.
 *  ⚠ 중심 기준(node r + 상수)으로 두면 위성이 커진 만큼 노드를 파고든다. 가장자리 기준이어야 한다. */
export function satOrbit(
  nodeRad: number,
  sats: readonly { shape: SatShape; rad: number }[],
  globalScale: number,
  farShrink = false,
): number {
  let maxExtent = 0;
  for (const s of sats) maxExtent = Math.max(maxExtent, satOuterExtent(s.shape, s.rad, globalScale, farShrink));
  // 원경 축소면 간격도 별과 같이 줄인다(피벗 이하에서 화면 고정 간격이면 작아진 위성이 노드에서 떠 보인다).
  return nodeRad + maxExtent + SAT_ORBIT_GAP_PX / (farShrink ? Math.max(globalScale, SAT_ZOOM_PIVOT) : globalScale);
}

// ── 위성 꼬리(혜성 2묶음 D — 레포 스타 속도 상위 20%, comet-heading topShareOf) ──────────────────────────────────
// 별 혜성(인용 급증 — 혜성색 코마·꼬리)과 갈라 보이도록 무채(SAT_COLOR) 짧은 꼬리를 그 공식 레포 위성(disc) 뒤로만 붙인다.
/** 길이 = 위성 지름 × (LEN_BASE + LEN_SPEED × 정규화 속도) · 머리 폭 = 위성 지름 × WIDTH(끝 0) · 알파 ALPHA → 0. */
export const SAT_TAIL_LEN_BASE = 3;
export const SAT_TAIL_LEN_SPEED = 3;
export const SAT_TAIL_WIDTH = 0.5;
export const SAT_TAIL_ALPHA = 0.35;
/** 꼬리 스프라이트(오프스크린 1장, 텍스처 px — 레이아웃 치수 아님): 길이 · 높이. */
export const SAT_TAIL_SPRITE_W = 64;
export const SAT_TAIL_SPRITE_H = 16;

/** 꼬리 기하(그래프 단위) — rad = 위성 반경(satRadius 결과), norm = 정규화 스타 속도(0..1, 범위 밖은 자른다). */
export function satTailGeom(rad: number, norm: number): { len: number; width: number } {
  const d = 2 * rad;
  const k = Math.min(1, Math.max(0, norm));
  return { len: d * (SAT_TAIL_LEN_BASE + SAT_TAIL_LEN_SPEED * k), width: d * SAT_TAIL_WIDTH };
}

/** 꼬리 방향(각, rad) — 궤도 각 a의 위성은 각이 늘어나는 쪽으로 돈다(satOrbitPhase — 진행 접선 (−sin a, cos a) = 각 a + π/2).
 *  꼬리는 그 반대 = a − π/2. 움직임 줄이기(공전 정지)여도 같은 접선 — 정지 꼬리. */
export function satTailAngle(orbitAngle: number): number {
  return orbitAngle - Math.PI / 2;
}

// ── 공전 속도 ∝ 스타 속도(지도 연출 4묶음 A — 사용자 2026-10-23 "위성 꼬리는 높은 것은 더 빨리 공전해서 직관적이면 좋겠다") ─────────
/** 기준 공전 주기(초) — 꼬리 없는 위성. 시간 리터럴은 motion.ts에만 두므로 ORBIT_PERIOD_MS에서 읽는다(60s). */
export const SAT_ORBIT_BASE_S = ORBIT_PERIOD_MS / 1000;
/** 정규화 스타 속도 1(꼬리 집합 최댓값)에서 공전이 기준의 (1 + 이 값)배 빠르다 — 60s → 15s. */
export const SAT_ORBIT_SPEED_GAIN = 3;

/** 공전 주기(ms) = SAT_ORBIT_BASE_S / (1 + SAT_ORBIT_SPEED_GAIN × 정규화 속도). 정규화 = starVelocity / 위성 꼬리 집합의 최댓값(0..1로 자름 —
 *  선형, 꼬리 길이의 log 척도와 별개). 꼬리 없는 위성(velocity null)·최댓값이 0 이하면 기준 그대로. */
export function satOrbitPeriodMs(starVelocity: number | null | undefined, maxVelocity: number): number {
  const norm = starVelocity != null && maxVelocity > 0 ? Math.min(1, Math.max(0, starVelocity / maxVelocity)) : 0;
  return (SAT_ORBIT_BASE_S * 1000) / (1 + SAT_ORBIT_SPEED_GAIN * norm);
}

/** 공전 위상(지도 UX §4.2 위성): 한 바퀴 periodMs, 시작 위상은 호출측의 id 해시. 반환 = 더할 각(rad). */
export function satOrbitPhase(nowMs: number, periodMs: number): number {
  return ((nowMs % periodMs) / periodMs) * Math.PI * 2;
}

// ── 시안 `?stars=light` 위성: 모양·색·글린트·꼬리는 기존 그대로, 종류마다 궤도와 주기만 다르게 ─────────────
// 사용자 2026-10-23 "레포와 데이터셋이 같이 도니까 이상하다" → 1차 시안은 빛점으로 바꿨으나 3차 피드백 "위성은 기존 방식이 좋았다(반사광 깜박임 포함)" —
// 글리프로 되돌리고 갈림만 남긴다: 레포 = 안쪽 궤도(주기 = satOrbitPeriodMs 스타 속도 규칙) · 모델 = 중간 궤도(90s, 반대 방향) · 데이터셋 = 바깥 궤도(140s).
// 궤도는 서로 안 겹치는 띠(satLaneOrbits): 노드 edge + SAT_ORBIT_GAP_PX 뒤로 레포 띠 → 모델 띠 → 데이터셋 띠, 띠 사이 SAT_LIGHT_LANE_GAP_PX.
// 없는 종류도 자리를 비워 둔다(모델만 있어도 중간 궤도 — 자리 = 종류). 원경 축소 규칙은 satOrbit(farShrink)와 같다.
export type SatKind = "repo" | "model" | "dataset";
/** 모양 → 종류(SAT_SHAPE의 역). */
export const SAT_KIND_OF: Record<SatShape, SatKind> = { disc: "repo", square: "model", ring: "dataset" };
/** 종류 순서(안쪽 → 바깥) — 시작 위상 120° 간격의 번호이기도 하다. */
export const SAT_KIND_INDEX: Record<SatKind, number> = { repo: 0, model: 1, dataset: 2 };
/** 공전 방향(+1 = 각이 늘어나는 쪽 — satTailAngle과 같은 방향). 모델만 반대. */
export const SAT_LIGHT_DIR: Record<SatKind, 1 | -1> = { repo: 1, model: -1, dataset: 1 };
/** 모델·데이터셋 주기(ms — motion.ts 정본). 레포는 satOrbitPeriodMs(스타 속도 규칙). */
export const SAT_LIGHT_PERIOD_MS: Record<Exclude<SatKind, "repo">, number> = { model: SAT_ORBIT_MODEL_MS, dataset: SAT_ORBIT_DATASET_MS };
/** 궤도 띠 사이 간격(CSS px — 피벗 이상 화면 고정, 이하 별과 같이 축소). */
export const SAT_LIGHT_LANE_GAP_PX = 2;
// 4차 피드백("위성이 별과 헷갈린다") — "별 주위를 도는 작은 것"으로 읽히게:
/** 글리프 크기 배율(기준 반경 × — 궤도 띠도 같은 배율로 쌓는다). */
export const SAT_LIGHT_GLYPH_MUL = 0.8;
/** 글리프 색 = SAT_COLOR를 --muted 쪽으로 이 비율 섞은 차가운 회색(nebula mixHex — 새 색 아님). 흰 꼬리·글린트는 그대로. */
export const SAT_LIGHT_INK_MUTED = 0.3;
/** 궤도선 — 호스트 별 둘레 궤도 반지름의 점선 원: SAT_COLOR 알파 · 선폭(CSS px, 화면 고정) · 점선(CSS px — 칸, 틈). 피벗 배율(SAT_ZOOM_PIVOT) 이상에서만. */
export const SAT_LIGHT_ORBIT_LINE_ALPHA = 0.12;
export const SAT_LIGHT_ORBIT_LINE_W = 0.75;
export const SAT_LIGHT_ORBIT_DASH: readonly number[] = [2, 4];

/** 종류별 궤도 반경(그래프 단위, 중심 기준) — 안쪽부터 레포·모델·데이터셋 띠를 쌓는다. 띠 폭 = 그 모양의 실제 발자국(satOuterExtent) × 2.
 *  repoRad = 레포 기준 반경(satRepoBaseRad) · 레포가 없으면 null(자리는 SAT_BASE_RAD 폭으로 비워 둔다). */
export function satLaneOrbits(nodeRad: number, repoRad: number | null, globalScale: number, glyphMul = 1): Record<SatKind, number> {
  const unit = 1 / Math.max(globalScale, SAT_ZOOM_PIVOT);
  const lane = SAT_LIGHT_LANE_GAP_PX * unit;
  const eRepo = satOuterExtent(SAT_SHAPE.repo, (repoRad ?? SAT_BASE_RAD) * glyphMul, globalScale, true);
  const eModel = satOuterExtent(SAT_SHAPE.model, SAT_BASE_RAD * glyphMul, globalScale, true);
  const eData = satOuterExtent(SAT_SHAPE.dataset, SAT_BASE_RAD * glyphMul, globalScale, true);
  const repo = nodeRad + SAT_ORBIT_GAP_PX * unit + eRepo;
  const model = repo + eRepo + lane + eModel;
  const dataset = model + eModel + lane + eData;
  return { repo, model, dataset };
}
