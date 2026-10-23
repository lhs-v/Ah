/**
 * 지도 시각 연출 수치 정본(지도 UX 스펙 2026-10-23 §4.2·§4.3 · §7 구현 기록) — 렌더 코드에 연출 리터럴을 두지 않는다. 여기 이름만 쓴다.
 * 시간은 motion.ts, 혜성 색·띠 알파는 comet-color.ts, 위성 기하는 satellite-encoding.ts, 별자리 밝기 정규화는 constellation.ts가 맡는다.
 * 순수 모듈(DB·react 무의존, `"use client"` 없음).
 *
 * 연출 채널만 다룬다 — 정보 채널(크기 = 인용, 색 = 앵커, 위성 모양 3종, 혜성 = 인용 급증 · 위성 꼬리 = 레포 스타 급증)은 불변(§4.2). 반경 배율은 "별 코어 반지름 ×",
 * 화면 고정 값은 "CSS px", 그 밖은 알파(0..1)·비율이다. 텍스처 크기(px)는 오프스크린 캔버스 해상도지 레이아웃 치수가 아니다.
 */

// ── 확대 단계(§2 — Z0 전체 보기 · Z1 · Z2) ─────────────────────────────────────────
/** Z1 문턱(줌 배율) — 성운이 걷히기 시작하고, 링·구분선·연도·코어 윤곽과 앵커 안 상위 인용 별 라벨이 나타난다. */
export const ZOOM_Z1 = 1.6;
/** Z2 문턱 — 성운 0, 별 라벨 전부. 폴드 시트 머리 `이 별로 →`도 이 배율로 간다. */
export const ZOOM_Z2 = 3;
/** 줌 배율 → 확대 단계 0·1·2. */
export function zoomStageOf(gs: number): 0 | 1 | 2 {
  return gs >= ZOOM_Z2 ? 2 : gs >= ZOOM_Z1 ? 1 : 0;
}
/** Z1에서 라벨을 다는 앵커당 상위 인용 별 수. */
export const LABEL_TOP_PER_ANCHOR = 3;
/** 첫 카메라 — 서재 밀도 중심에서 전체 반지름(R_MAX)의 이 비율이 화면 짧은 변 반에 들어오는 줌(원 끝이 화면 밖 — 경계는 vignette). */
export const HOME_VIEW_FRAC = 0.6;

// ── 성운(§2) ────────────────────────────────────────────────────────────────────
// 혜성 2묶음 E(사용자 2026-10-23 "성운은 뜻은 알겠는데 시각적으로 잘 안 보인다"): 알파 상한 0.12 → 0.25 · σ 0.035 → 0.06 · Z1 단계 0.3 → 0.4,
//   색은 앵커 hue 그대로가 아니라 같은 hue의 채도를 낮추고 밝힌 변주(별과 구분 — 새 색 아님, nebula.ts nebulaTint).
/** 성운 단계별 알파(Z0 · Z1 · Z2) — 단계 경계에서 SHORT 페이드. */
export const NEBULA_STAGE_ALPHA = [1, 0.4, 0] as const;
/** 앵커 hue 알파 상한(층을 다 겹쳐도 이하 — nebula.ts). */
export const NEBULA_ALPHA_MAX = 0.25;
/** 굽는 격자 한 변(텍스처 px). 쌍선형 확대로 그리므로 작아도 부드럽다. */
export const NEBULA_GRID = 160;
/** 가우시안 σ = 별 범위 한 변 × 이 비율 — 섹터 하나가 한 덩어리 안개로 읽히는 폭. */
export const NEBULA_SIGMA_FRAC = 0.06;
/** 성운 색 = 앵커 hue를 hsl로 바꿔 채도 × SAT_MUL · 명도 + LIGHT_ADD(0..1 절대값, 1에서 자름) — 같은 hue의 변주. */
export const NEBULA_SAT_MUL = 0.6;
export const NEBULA_LIGHT_ADD = 0.1;

// ── 별 후광(§4.2 별 — 작은 밝은 코어 + 넓고 옅은 후광, 가산 합성) ─────────────────────────
/** 후광 스프라이트 해상도(텍스처 px — 앵커 hue별 1장). */
export const HALO_SPRITE_PX = 64;
/** 후광 반경 = 코어 × 이 값. */
export const HALO_RADIUS = 3;
/** 후광 알파 = BASE + BRIGHT × 수용 밝기(0..1) + (내 하늘이면 MY_SKY) — 합 ≤ 0.25. 디밍된 별은 같은 비율로 준다. */
export const HALO_ALPHA_BASE = 0.06;
export const HALO_ALPHA_BRIGHT = 0.11;
export const HALO_MY_SKY = 0.08;
/** 이 알파 아래면 후광을 그리지 않는다(눌린 별의 보이지 않는 drawImage 생략). */
export const HALO_ALPHA_EPS = 0.005;
/** 밝은 별 = 보이는 논문 중 영향력 인용 상위 이 비율 — 후광 반경 ×BRIGHT_BOOST + 빛살(아래 SPIKE_*, 4묶음 E 재도입). */
export const HALO_BRIGHT_TOP = 0.05;
export const HALO_BRIGHT_BOOST = 1.5;
// ── 빛살(회절 스파이크 재도입 — 사용자 2026-10-23 "십자가도 표현 개선해서 넣어 달라. 아까는 너무 도형 같았다") ─────────────
// 망원경 사진의 밝은 별 빛살: 4방 `+`(허블 관습, 45° 회전·매 프레임 회전·깜빡임 없음), 빛살마다 중심에서 끝으로 선형 테이퍼되는 아주 가는 쐐기,
// 밝기는 중심 알파 → 끝 0 그라데이션(lighter), 밑동에 작은 원형 블룸. 오프스크린 스프라이트 1장(별마다 drawImage 스케일만), blur로 가장자리를 푼다.
// 대상 = 밝은 별(영향력 인용 상위 HALO_BRIGHT_TOP 5%) — 그중 상위 SPIKE_TOP_LONG 2%는 긴 빛살, 나머지는 짧은 빛살. 후광 ×BRIGHT_BOOST는 그대로.
/** 긴 빛살 몫(보이는 논문 중 영향력 인용 상위). 짧은 빛살은 HALO_BRIGHT_TOP까지. */
export const SPIKE_TOP_LONG = 0.02;
/** 빛살 길이(중심 → 끝) = 후광 반경(코어 × HALO_RADIUS) × 이 값 — 긴 것 · 짧은 것. 그래프 단위(후광과 같은 규칙 — 줌에 따라 별과 같이). */
export const SPIKE_LEN_LONG = 2.5;
export const SPIKE_LEN_SHORT = 1.5;
/** 쐐기 중심 폭 = 코어 반지름 × 이 값(끝 폭 0) · 중심 알파(→ 끝 0). */
export const SPIKE_WIDTH = 0.35;
export const SPIKE_ALPHA = 0.55;
/** 밑동 블룸 — 반경 = 코어 × 이 값 · 중심 알파(→ 가장자리 0). */
export const SPIKE_BLOOM_RADIUS = 1.2;
export const SPIKE_BLOOM_ALPHA = 0.25;
/** 스프라이트 한 변(텍스처 px — 레이아웃 치수 아님) · 가장자리 blur(텍스처 px). */
export const SPIKE_SPRITE_PX = 128;
export const SPIKE_BLUR_PX = 1;

export type SpikeTier = "long" | "short";
/** 상위 share 문턱 — 0보다 큰 값을 내림차순으로 놓고 ceil(total × share)번째(값이 그보다 적으면 마지막) 값. 없으면 Infinity(아무도 못 넘음).
 *  total = 분모(보이는 논문 수 — 영향력 인용 0인 논문도 센다). 밝은 별 문턱(후광 ×BRIGHT_BOOST)과 같은 규칙. */
export function topThreshold(values: readonly number[], total: number, share: number): number {
  const v = values.filter((x) => x > 0).sort((a, b) => b - a);
  const k = Math.ceil(total * share);
  return v.length > 0 && k > 0 ? v[Math.min(k, v.length) - 1] : Infinity;
}
/** 빛살 문턱 둘 — 긴 것(상위 SPIKE_TOP_LONG) · 짧은 것(= 밝은 별, 상위 HALO_BRIGHT_TOP). */
export function spikeThresholds(values: readonly number[], total: number): { long: number; short: number } {
  return { long: topThreshold(values, total, SPIKE_TOP_LONG), short: topThreshold(values, total, HALO_BRIGHT_TOP) };
}
/** 영향력 인용 v의 빛살 단 — 긴 것 · 짧은 것 · 없음(null). */
export function spikeTier(v: number, th: { long: number; short: number }): SpikeTier | null {
  return v >= th.long ? "long" : v >= th.short ? "short" : null;
}
/** 빛살 길이 = 코어 반지름 × 반환값(후광 반경 × 단별 배율). */
export function spikeLenMul(tier: SpikeTier): number {
  return HALO_RADIUS * (tier === "long" ? SPIKE_LEN_LONG : SPIKE_LEN_SHORT);
}

// ── 별 = 점광원(PSF) 시안 `?stars=light`(사용자 2026-10-23 "별이 PPT 원 같다 · 빛살·위성·코마가 다 어색하다") ─────────────
// 별을 가장자리 또렷한 불투명 원이 아니라 세 겹의 빛으로: ① 코어(흰빛 — hue를 흰색 쪽으로) ② 중간 번짐(hue, 채도 ↓, 가우시안) ③ 바깥 번짐(hue).
// 전부 lighter · stroke 없음. 인용 수(지금 반지름 r)는 코어가 아니라 ②③의 반경·알파에 — 코어는 r × CORE_R에 화면 상한 CORE_MAX_PX.
// 세 겹은 (색별) 아틀라스 한 장(가로 3칸 × LIGHT_SPRITE_PX)에 굽고 칸마다 drawImage(스케일·알파)만 — 매 프레임 그라데이션 없음.
/** 아틀라스 한 칸 한 변(텍스처 px). */
export const LIGHT_SPRITE_PX = 96;
/** 칸 감쇠 모양 — ① 코어는 반경의 CORE_FLAT까지 평탄(알파 1) 뒤 선형으로 0 · ② 가우시안 σ = 반경 × MID_SIGMA · 그라데이션 정지점 수(해상도). */
export const LIGHT_CORE_FLAT = 0.5;
export const LIGHT_MID_SIGMA = 0.4;
export const LIGHT_STOPS = 8;
/** ① 코어 — 반지름 = r × CORE_R(화면 상한 CORE_MAX_PX CSS px) · hue를 흰색 쪽으로 CORE_WHITE(nebula towardWhite) · 알파 1.
 *  폴드 피드백(10-23 "코어가 전부 흰색이라 앵커 구분이 약하다"): 0.35 → 0.45 · 4 → 5px · 흰 쪽 0.7 → 0.45(앵커 색이 코어에서도 읽히게). */
export const LIGHT_CORE_R = 0.45;
export const LIGHT_CORE_MAX_PX = 5;
export const LIGHT_CORE_WHITE = 0.45;
/** ② 중간 번짐 — 반지름 = r × MID_R · 채도 × MID_SAT(0.7 → 0.85, 같은 피드백) · 가우시안 알파 MID_ALPHA → 0. */
export const LIGHT_MID_R = 1.2;
export const LIGHT_MID_SAT = 0.85;
export const LIGHT_MID_ALPHA = 0.55;
/** 잔여(회색) 별은 첫 시안 값 그대로 — 코어 반지름 · 상한 · 흰 쪽 · 중간 채도(회색은 흰 쪽을 줄여도 앵커 구분이 생기지 않는다). */
export const LIGHT_RESIDUAL_CORE_R = 0.35;
export const LIGHT_RESIDUAL_CORE_MAX_PX = 4;
export const LIGHT_RESIDUAL_CORE_WHITE = 0.7;
export const LIGHT_RESIDUAL_MID_SAT = 0.7;
/** ③ 바깥 번짐 — 반지름 = r × OUTER_R · hue 그대로 · 알파 OUTER_ALPHA → 0 · 영향력 인용(수용 밝기 0..1) × INFLUENCE_ADD 가산. */
export const LIGHT_OUTER_R = 3;
export const LIGHT_OUTER_ALPHA = 0.18;
export const LIGHT_INFLUENCE_ADD = 0.1;
/** ②③ 알파의 인용 배율 = FLOOR + (1 − FLOOR) × (r − R_MIN)/(R_MAX − R_MIN) — r 범위는 force-config nodeRadiusByCitations(저점 7 · 상한 30). */
export const LIGHT_SPREAD_FLOOR = 0.6;
export const LIGHT_R_MIN = 7;
export const LIGHT_R_MAX = 30;
/** 인용 배율(0..1 범위 밖은 자름) — r이 크면 ②③이 더 밝다(반경은 r에 이미 비례). */
export function lightSpread(r: number): number {
  const k = Math.min(1, Math.max(0, (r - LIGHT_R_MIN) / (LIGHT_R_MAX - LIGHT_R_MIN)));
  return LIGHT_SPREAD_FLOOR + (1 - LIGHT_SPREAD_FLOOR) * k;
}
/** 성운 보강(3차 피드백 "성운이 빛 효과에 묻힌다") — 알파 상한 0.25 → 0.40 · σ 0.06 → 0.08 · 단계 알파 [1, 0.4, 0] → [1, 0.5, 0]. 층은 그대로(별 아래). */
export const LIGHT_NEBULA_ALPHA_MAX = 0.4;
export const LIGHT_NEBULA_SIGMA_FRAC = 0.08;
export const LIGHT_NEBULA_STAGE_ALPHA = [1, 0.5, 0] as const;
/** 배경 — 캔버스 clear 색 = --bg에 앵커 팔레트의 가장 차가운 hue(nebula coldestHue)를 이 비율로 섞은 아주 어두운 남색. */
export const LIGHT_SKY_TINT = 0.04;
/** 선택 링(가장자리가 없으니 선택만 테두리) — ② 반경에 --text · 폭(CSS px) · 알파. */
export const LIGHT_SELECT_RING_W = 1;
export const LIGHT_SELECT_RING_ALPHA = 0.8;
/** 빛살 — 중심 폭 = 코어 반지름 × SPIKE_W · 길이 = ③ 반경 × 긴 것/짧은 것 · 가로 막대 스프라이트(텍스처 px — 길이 · 높이, 세로로 한 번 더 돌려 `+`). */
//   폴드 피드백(10-23 "빛살이 너무 길다"): 길이 ×2.0/×1.3 → ×0.9/×0.6 · 폭 코어 ×0.5 → ×0.4 · 중심 알파 0.55 → 0.45(LIGHT_SPIKE_ALPHA — 기존 SPIKE_ALPHA와 별개).
export const LIGHT_SPIKE_W = 0.4;
export const LIGHT_SPIKE_LEN_LONG = 0.9;
export const LIGHT_SPIKE_LEN_SHORT = 0.6;
export const LIGHT_SPIKE_ALPHA = 0.45;
export const LIGHT_SPIKE_SPRITE_W = 128;
export const LIGHT_SPIKE_SPRITE_H = 16;
/** 코마 — 별도 중심 원 없이 ①을 × CORE_MUL · ②를 × MID_MUL · ③을 × OUTER_MUL(숨은 그대로). 혜성 별에는 빛살을 붙이지 않는다.
 *  폴드 피드백(10-23 "혜성이 안 보인다"): 1.5 → 1.8 · 1.4 → 1.6 · ③ ×1.3 추가 → 2차("과하다, 꼬깔콘 씌워 놓은 것 같다"): 1.3 · 1.3 · 1.15. */
export const LIGHT_COMA_CORE_MUL = 1.3;
export const LIGHT_COMA_MID_MUL = 1.3;
export const LIGHT_COMA_OUTER_MUL = 1.15;
/** 눈물방울 코마(5차 피드백 "코어 주변의 빛 자체가 혜성처럼 — 진짜 혜성은 앞부분부터 효과가 있다"): 꼬리 방향이 있는 혜성 별의 ②③를 비대칭으로 —
 *  정원(앞쪽 반원이 보이는 몫) + 같은 스프라이트를 꼬리 방향으로 kx·ky 늘리고 중심을 반경 × off만큼 꼬리 쪽으로 옮긴 것(알파 × alpha).
 *  ③ 정원 알파 × OUT_ROUND. 코어는 × CORE_MUL 그대로. */
export const LIGHT_COMA_OUT_ROUND = 0.8;
export const LIGHT_COMA_OUT_STRETCH = { kx: 2.8, ky: 0.8, off: 0.9, alpha: 0.6 } as const;
export const LIGHT_COMA_MID_STRETCH = { kx: 2.2, ky: 0.9, off: 0.6, alpha: 0.7 } as const;
/** 활꼴(bow — 코마 앞 외피): 꼭짓점 = 코어 앞 ② 반경 × DIST · 곡률 반지름 ② × R · ±DEG · 선폭 W(CSS px) · 알파 · hue 그대로 · lighter.
 *  숨(breath ±COMET_BREATH_AMP)과 함께 알파가 (breath − 1) × BREATH만큼(±20%). */
export const LIGHT_BOW_DIST = 1.1;
export const LIGHT_BOW_R = 1.3;
export const LIGHT_BOW_DEG = 70;
export const LIGHT_BOW_W = 1;
export const LIGHT_BOW_ALPHA = 0.18;
export const LIGHT_BOW_BREATH = 2;
/** 이온 꼬리 번짐 알파 배율(머리가 주인공이 되게 — 5차 피드백). */
export const LIGHT_COMET_ION_ALPHA_MUL = 0.8;
/** 먼지 입자가 머무는 먼지 꼬리 폭 = ③ 반경 × 이 값(입자 흩뿌림·휨의 기준 폭). */
export const LIGHT_COMET_DUST_WIDTH = 0.7;
/** 먼지 입자 수 하한(기존 COMET_DUST_MIN 4 대신 — 2차 피드백 "과하다"). */
export const LIGHT_COMET_DUST_MIN = 3;
// ── 혜성 꼬리 번짐(smear — 2차 피드백 "꼬깔콘": 직선 가장자리의 삼각 그라데이션 띠가 원뿔로 읽혔다) ───────────────────────
// 띠 스프라이트 대신 별의 ③ 바깥 번짐 스프라이트(같은 hue)를 꼬리 방향으로 등간격 N개 겹쳐 찍는다(lighter). 점 i(0 = 머리), t = i/N:
// 반지름 = ③ 반경 × (R0 − R_SLOPE·t) · 알파 = ALPHA × (1 − t)². 각 점은 수직으로 ③ 반경 × WOBBLE × sin(i × WOBBLE_STEP + id 해시)만큼
// 흔든다(직선 가장자리 없이 와이어리하게 — 해시 고정, 애니메이션 아님). 먼지 꼬리 = 같은 방식 DUST_N개 · 반지름 × DUST_R · 알파 × DUST_ALPHA ·
// 길이 × DUST_LEN, 끝으로 갈수록 배경 회전 방향으로 휜다(12° 벌어짐 유지). 머리에서 겹친 알파 합(이온 + 먼지)이 CAP을 넘지 않게 계수를 줄인다(smearScale).
export const LIGHT_COMET_SMEAR_N = 14;
export const LIGHT_COMET_SMEAR_R0 = 0.7;
export const LIGHT_COMET_SMEAR_R_SLOPE = 0.55;
export const LIGHT_COMET_SMEAR_ALPHA = 0.1;
export const LIGHT_COMET_SMEAR_WOBBLE = 0.12;
export const LIGHT_COMET_SMEAR_WOBBLE_STEP = 1.7;
export const LIGHT_COMET_SMEAR_DUST_N = 10;
export const LIGHT_COMET_SMEAR_DUST_R = 1.1;
export const LIGHT_COMET_SMEAR_DUST_ALPHA = 0.3;
export const LIGHT_COMET_SMEAR_DUST_LEN = 0.7;
export const LIGHT_COMET_SMEAR_CAP = 0.25;

// 3차 피드백("혜성이 성운 같아서 어느 별의 혜성인지 구분이 안 된다 — 움직이는 착시"): 점들이 머리 → 끝으로 흐른다(motion COMET_FLOW_MS 한 바퀴 —
//   점 i의 t = (i/N + 흐름 위상) mod 1, 알파·반지름은 t 기준이라 끝에서 사라지고 머리에서 새로 난다. 새로 나는 점은 점 간격 FADE_IN만큼 페이드인).
//   머리 결속: t = 0 자리 = 별 중심에서 ③ 반경 × HEAD0(별 번짐과 겹쳐 붙어 보이게) · 머리 쪽 HEAD_N 점 간격 동안 알파 × HEAD_BOOST에서 1로(머리가 가장 밝다).
//   먼지 축소(넓은 안개가 성운처럼 읽혔다): 알파 ×0.5 → ×0.3 · 반지름 ×1.4 → ×1.1 · 이온 반지름 계수 R0 0.9 → 0.7(더 가늘게, 길이는 그대로).
// 4차 피드백("꼬리를 조금 줄이고, 번짐 자체에 움직임 — 정원형이 아니라 날아가는 느낌"): 꼬리 길이 × LEN_MUL · 번짐 점 = 꼬리 방향으로 늘린 타원
//   (길이 방향 배율 k = STRETCH_HEAD + STRETCH_ADD·t, 먼지는 × STRETCH_DUST_MUL). 늘린 만큼 중심을 꼬리 쪽으로 (k − 1)·r 옮겨 앞 가장자리는 원일 때 자리 그대로.
export const LIGHT_COMET_LEN_MUL = 0.7;
export const LIGHT_COMET_STRETCH_HEAD = 2.5;
export const LIGHT_COMET_STRETCH_ADD = 1.5;
export const LIGHT_COMET_STRETCH_DUST_MUL = 0.8;
// 5차 피드백(눈물방울 코마): 꼬리 번짐은 코마의 늘린 ③ 끝 쪽에서 시작하도록 HEAD0 0.6 → 1.2.
export const LIGHT_COMET_SMEAR_HEAD0 = 1.2;
export const LIGHT_COMET_SMEAR_HEAD_BOOST = 1.3;
export const LIGHT_COMET_SMEAR_HEAD_N = 2.5;
export const LIGHT_COMET_SMEAR_FADE_IN = 1;

export type SmearDot = { t: number; along: number; r: number; a: number };
/** 번짐 점들 — n개, 점 i의 t = (i/n + phase) mod 1(phase 0..1 = 흐름 위상, 움직임 줄이기면 0). 머리 = 중심에서 head0(= ③ × HEAD0),
 *  along = head0 + t × max(0, len − head0) · 반지름 = r3 × rMul × (R0 − R_SLOPE·t) ·
 *  알파 = ALPHA × aMul × (1 − t)² × 페이드인 min(1, t·n / FADE_IN) × 머리 밝힘(1 + (HEAD_BOOST − 1) × max(0, 1 − t·n / HEAD_N)). */
export function smearDots(n: number, len: number, r3: number, rMul: number, aMul: number, phase = 0): SmearDot[] {
  const out: SmearDot[] = [];
  const head0 = r3 * LIGHT_COMET_SMEAR_HEAD0;
  const span = Math.max(0, len - head0);
  for (let i = 0; i < n; i++) {
    const t = (((i / n + phase) % 1) + 1) % 1;
    const tn = t * n;
    const fade = Math.min(1, tn / LIGHT_COMET_SMEAR_FADE_IN);
    const boost = 1 + (LIGHT_COMET_SMEAR_HEAD_BOOST - 1) * Math.max(0, 1 - tn / LIGHT_COMET_SMEAR_HEAD_N);
    out.push({
      t, along: head0 + t * span,
      r: r3 * rMul * (LIGHT_COMET_SMEAR_R0 - LIGHT_COMET_SMEAR_R_SLOPE * t),
      a: LIGHT_COMET_SMEAR_ALPHA * aMul * (1 - t) * (1 - t) * fade * boost,
    });
  }
  return out;
}
/** 자리 at(머리 = 중심에서 거리)에서 겹친 알파 합 — 점마다 a × (1 − d/r)²(③ 스프라이트의 감쇠 모양, d = |along − at|). */
export function smearHeadSum(dots: readonly SmearDot[], at = 0): number {
  let s = 0;
  for (const d of dots) {
    const dist = Math.abs(d.along - at);
    if (d.r > 0 && dist < d.r) { const u = 1 - dist / d.r; s += d.a * u * u; }
  }
  return s;
}
/** 알파 계수 — 머리 자리 at에서 합(이온 + 먼지)이 LIGHT_COMET_SMEAR_CAP 이하가 되게(이미 이하면 1). 흐름 위상과 무관하게 정지 배치(phase 0)로 재서
 *  프레임마다 계수가 출렁이지 않게 한다. */
export function smearScale(at: number, ...sets: readonly (readonly SmearDot[])[]): number {
  const s = sets.reduce((acc, d) => acc + smearHeadSum(d, at), 0);
  return s > LIGHT_COMET_SMEAR_CAP ? LIGHT_COMET_SMEAR_CAP / s : 1;
}
/** 별자리 — 직선 한 번 · 폭(CSS px) · --muted 알파 + 그 아래 아주 옅은 빛 한 겹(폭 GLOW_W CSS px · 알파 GLOW_ALPHA · lighter — 광택 실, 지난 굵은 후광 2패스와 다름).
 *  별자리 별 ② 알파 × MID_MUL · ③ × OUTER_MUL · ① 반지름 × CORE_MUL(밝아져서 읽힌다).
 *  폴드 피드백(10-23 "별자리 선과 별을 더 강조"): 선 0.75 → 1px · 0.45 → 0.6 · 빛 한 겹 추가 · ② ×1.6 → ×2.0 · ① ×1.0 → ×1.3. */
export const LIGHT_CST_LINE_W = 1;
export const LIGHT_CST_LINE_ALPHA = 0.6;
export const LIGHT_CST_GLOW_W = 3;
export const LIGHT_CST_GLOW_ALPHA = 0.08;
export const LIGHT_CST_MID_MUL = 2;
export const LIGHT_CST_OUTER_MUL = 1.4;
export const LIGHT_CST_CORE_MUL = 1.3;
/** 떨림(scintillation — 5차 피드백 "깜박임이 여전히 안 보인다": 사인 하나·작은 진폭은 lighter 겹침과 알파 1 클램프에 묻혔다). 모든 별.
 *  s ∈ [−1, 1] = 두 사인의 평균(motion scintOf·scintAt — 빠른 0.9~1.6s · 느린 2.5~4.5s). 알파는 곱이 아니라 기준을 낮춰 흔든다(1을 넘지 않게):
 *  ① 코어 알파 = 1 − CORE_A·(1 − s)/2(0.75~1.0) · ① 반지름 × (1 + CORE_R·s) · ② 알파 = 기준(≤ 1/(1 + MID)) × (1 + MID·s). ③은 흔들지 않는다(안정).
 *  별자리 별은 진폭 × CST_MUL(코어 0.6~1.0 · 반지름 ±19% · ② ±40%). 움직임 줄이기면 없음. */
export const LIGHT_TWINKLE_CORE_A = 0.25;
export const LIGHT_TWINKLE_CORE_R = 0.12;
export const LIGHT_TWINKLE_MID = 0.25;
export const LIGHT_TWINKLE_CST_MUL = 1.6;
/** 글린트(짧은 반짝 — 주기 motion GLINT_*, 지속 GLINT_MS, 반파 g ∈ [0, 1]): 코어 알파 → 1 · 코어 반지름 × (1 + (CORE_R − 1)·g) · ② 반지름 × (1 + (MID_R − 1)·g). */
export const LIGHT_GLINT_CORE_R = 1.6;
export const LIGHT_GLINT_MID_R = 1.8;

/** 별자리 별 후광 알파 하한(초기 성도는 없음) · 잡힘 반짝임(SHORT)의 알파 가산. */
export const HALO_CONSTELLATION_MIN = 0.12;
export const HALO_CAUGHT = 0.2;

// ── 혜성(§4.2 · 혜성 2묶음 C — 꼬리만이 아니라 "혜성": 코마 + 이온 꼬리 + 먼지 꼬리 + 먼지 입자, 헤일-밥 사진의 꼴) ─────────────
// 별 혜성 = 인용 속도 상위(comet-heading topShareOf). 머리는 서재 안 최근 인용자 쪽, 꼬리는 그 반대(comet-heading). 인용자가 없어
// 방향이 없으면 코마만(꼬리 없음 — 구 "후광 ×1.3"은 코마 후광이 대신한다).
/** 코마 — 별 코어 위 밝은 중심점(반경 = 코어 × CORE, 알파 ALPHA, lighter, 혜성색) + 후광 반경 ×HALO(앵커 hue — 별 후광 스프라이트). */
export const COMET_COMA_CORE = 0.5;
export const COMET_COMA_ALPHA = 0.9;
export const COMET_COMA_HALO = 2.5;
/** 숨 — 코마 알파(중심점·후광)가 주기 motion LONG × LONGS로 ±AMP(움직임 줄이기면 없음). */
export const COMET_BREATH_AMP = 0.1;
export const COMET_BREATH_LONGS = 4;
/** 이온 꼬리 — 가늘고 곧은 띠. 길이 = 별 지름 × (LEN_BASE + LEN_SPEED × 정규화 속도), 시작 폭 = 코어 반지름 × WIDTH(끝 0), 알파 ALPHA → 0.
 *  그래프 단위(줌에 따라 별과 같이). */
export const COMET_ION_LEN_BASE = 6;
export const COMET_ION_LEN_SPEED = 4;
export const COMET_ION_WIDTH = 0.5;
export const COMET_ION_ALPHA = 0.25;
/** 먼지 꼬리 — 넓고 옅은 띠(시작 폭 = 코어 반지름 × WIDTH, 알파 ALPHA → 0, 길이 = 이온 길이 × LEN), 끝으로 갈수록 휜다(comet-color
 *  COMET_TAIL_BEND). 이온 꼬리에서 배경 회전 방향으로 SPLIT_DEG 벌어진다(두 꼬리가 갈라지는 혜성). 먼지 입자는 이 띠 안에서 흐른다. */
export const COMET_DUST_TAIL_WIDTH = 1.2;
export const COMET_DUST_TAIL_ALPHA = 0.08;
export const COMET_DUST_TAIL_LEN = 0.7;
export const COMET_DUST_TAIL_SPLIT_DEG = 12;
/** 이온 꼬리 화면 길이 상한 = 별 지름(CSS px) × 이 값 — 확대해도 무한히 길어지지 않게. */
export const COMET_LEN_MAX_DIAM = 10;
/** 이온 꼬리 화면 길이 하한(CSS px) — 이보다 짧으면 꼬리 둘 다 그리지 않는다(원경에서 지배하지 않게 — 코마는 남는다). */
export const COMET_TAIL_MIN_PX = 6;
/** 먼지 입자(먼지 꼬리 안) — 혜성당 MIN + SPEED × 정규화 속도(반올림) · 총량 상한(§4.3 폴드 60fps 예산 400의 절반 — 브리프 상한 200). */
export const COMET_DUST_MIN = 4;
export const COMET_DUST_SPEED = 2;
export const COMET_DUST_CAP = 200;
/** 입자가 띠 안쪽에 머무는 폭(그 자리 남은 반폭 대비). */
export const COMET_DUST_SPREAD = 0.8;
/** 띠 스프라이트(오프스크린 2장 — 이온 곧은 띠·먼지 휜 띠, 알파 1 그라데이션을 globalAlpha로 낮춘다, 텍스처 px): 길이 · 캔버스 높이 ·
 *  그중 띠 머리 폭(위아래 여백 = blur·휨 자리) · 가장자리 blur. */
export const COMET_SPRITE_W = 256;
export const COMET_SPRITE_H = 32;
export const COMET_SPRITE_BAND = 16;
export const COMET_SPRITE_BLUR_PX = 2;

// ── 배경 시차(§4.2 배경 — 2층 별가루) ─────────────────────────────────────────────────
/** 별가루 타일 한 변(CSS px 텍스처) · 층당 점 수(2층 = 300). */
export const DUST_TILE = 512;
export const DUST_PER_LAYER = 150;
/** 층 — 카메라 이동 대비 움직임 비율 · --muted 알파(먼 층 → 가까운 층). */
export const PARALLAX_LAYERS = [{ rate: 0.3, alpha: 0.2 }, { rate: 0.6, alpha: 0.35 }] as const;

// ── 시야 가장자리 vignette ────────────────────────────────────────────────────────────
/** --bg 알파 0 → VIGNETTE_ALPHA(화면 가장자리). 안쪽 반경 = 화면 반대각선 × VIGNETTE_INNER(거기까지 알파 0). */
export const VIGNETTE_ALPHA = 0.6;
export const VIGNETTE_INNER = 0.4;

// ── 별자리(§1) ──────────────────────────────────────────────────────────────────
/** 별자리가 보이는 동안 그 밖 별을 누르는 알파(대비 — 숨기지 않는다). 그 별의 위성·라벨, 앵커·태스크 글자도 같은 비율로.
 *  0.35 → 0.25(사용자 2026-10-23 "별자리 밝기 더 눈에 띄게"). 초기 성도는 누르지 않는다(tour.ts tourLook). */
export const CONSTELLATION_DIM_ALPHA = 0.25;
/** 빛나는 선(사용자 2026-10-23 "단순 그은 느낌이라 별자리 같지 않다 · 점선은 인용과 겹친다" — 실선 유지, 점선 금지): 선을 두 번 그린다 —
 *  ① 넓은 빛(폭 = 선폭 × GLOW_W_MUL, 알파 = 선 알파 × GLOW_ALPHA_MUL, lighter 합성) ② 가는 선(선폭·선 알파). */
export const CONSTELLATION_GLOW_W_MUL = 4;
export const CONSTELLATION_GLOW_ALPHA_MUL = 0.25;
/** 별 앞에서 끊김(성도 관습 — 선이 별을 관통하지 않는다): 간선 양 끝을 그 별의 화면 반지름 + GAP.inner × 이 값만큼 안쪽에서 시작·끝. */
export const CONSTELLATION_END_GAP = 0.5;
/** 잇기 변형(4묶음 C — `?lines=`, 고르기용): curve = BFS 가지마다 Catmull-Rom 한 획(장력 · 구간당 샘플 수 — 샘플은 해상도지 레이아웃 치수 아님) ·
 *  hull = 볼록 껍질을 GAP.block만큼 부풀린 둥근 다각형(--text 채움 알파 · 테두리 알파 · 테두리 폭 CSS px, lighter). */
export const CONSTELLATION_CURVE_TENSION = 0.5;
export const CONSTELLATION_CURVE_SEGS = 12;
export const CONSTELLATION_HULL_FILL_ALPHA = 0.06;
export const CONSTELLATION_HULL_EDGE_ALPHA = 0.25;
export const CONSTELLATION_HULL_EDGE_W = 1;
/** 질문 간 흐름(앞 질문 중심 → 이 별자리 중심 곡선 1줄, constellation.ts lineageFlow) — 알파 · 선 폭(CSS px) · 점선 한 칸(CSS px, 흐름 주기 LONG에 두 칸).
 *  이월: 사용자 2026-10-23 "지금은 필요 없다, 나중에" — 지금은 그리지 않는다. 되살릴 때를 위해 수치는 보존. */
export const FLOW_ALPHA = 0.25;
export const FLOW_W = 1.5;
export const FLOW_DASH = 4;
/** 흐름 라벨 `← 앞 질문 · 인용 n` — 꼬리(앞 질문 중심)에서 곡선 바깥으로 FS_BADGE × 이 값만큼 띄운다. */
export const FLOW_LABEL_OFFSET = 1.5;
/** 별자리 이름(성도 글씨 — 질문 이름표) — 알파 · 자간(em) · 밑줄(--text 알파, 글자 폭만큼 1px). 글자는 FS[1](논문 제목 라벨보다 크게).
 *  4묶음 D(사용자 "질문(별자리 이름)은 논문 제목과 다르게 더 보이게"): 0.8 → 0.9 · 0.08 → 0.12em · 밑줄 추가. 초기 성도 이름도 같은 규격. */
export const CONSTELLATION_NAME_ALPHA = 0.9;
export const CONSTELLATION_NAME_TRACKING = 0.12;
export const CONSTELLATION_NAME_RULE_ALPHA = 0.5;
export const CONSTELLATION_NAME_RULE_W = 1;

// ── 점화(§4.2 점화 — 동심원 파동 1회) ──────────────────────────────────────────────────
/** 파동 반경(코어 × ) · 시작 알파(→ 0) · 선 폭(CSS px). */
export const RIPPLE_RADIUS = 6;
export const RIPPLE_ALPHA = 0.4;
export const RIPPLE_W = 1.5;

// ── 낙하 입장(§4.2 — 잔광 + 먼지 파동) ─────────────────────────────────────────────────
/** 잔광 반경(코어 × ) · 알파(→ 0) · 착지 직후 SHORT 동안 더하는 반짝임. */
export const FALL_GLOW_RADIUS = 4;
export const FALL_GLOW_ALPHA = 0.3;
export const FALL_GLOW_FLASH = 0.15;
/** 먼지 파동 — 코어에서 코어 × FALL_RING_RADIUS까지 퍼지며 알파 FALL_RING_ALPHA → 0. */
export const FALL_RING_RADIUS = 6;
export const FALL_RING_ALPHA = 0.3;

// ── 코어(§4.2 코어 — 강착 띠) ────────────────────────────────────────────────────────
/** 띠 — 알파 · 폭(코어 반경 × ) · 자리(코어 반경 × ) · 각속도(배경 회전 × ). */
export const CORE_BAND_ALPHA = 0.15;
export const CORE_BAND_WIDTH = 0.12;
export const CORE_BAND_RADIUS = 1.08;
export const CORE_BAND_SPEED = 2;

// ── 간선 흐름(§4.2 간선) ────────────────────────────────────────────────────────────
/** 흐르는 점선 한 주기(CSS px — 대시 6 + 틈 6). 주기 시간은 motion LONG. */
export const EDGE_FLOW_DASH = 12;

// ── 라벨 ────────────────────────────────────────────────────────────────────────
/** 글자 뒤 --bg 테 — 알파 · 선 폭(CSS px). */
export const LABEL_HALO_ALPHA = 0.6;
export const LABEL_HALO_W = 3;

// ── 위성(§4.2 위성 — 반사광) ─────────────────────────────────────────────────────────
/** 호스트 쪽 반사광 점 — 위성 반경 × 이 거리만큼 호스트 쪽 · 알파. 1 CSS px 점. */
export const SAT_GLINT_OFFSET = 0.55;
export const SAT_GLINT_ALPHA = 0.9;

// ── 카메라(§4.2 카메라 — 호 이동) ───────────────────────────────────────────────────
/** 현재 → 목표 직선의 중점을 거리 × 이 비율만큼 바깥(원점 반대쪽)으로 휜다. */
export const CAMERA_ARC_BEND = 0.2;
