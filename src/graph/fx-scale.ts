/**
 * **지도 시각 연출 수치의 정본**(지도 UX 스펙 2026-10-23 §4.2·§4.3 · §7 구현 기록 — 스펙 §4.2 별·혜성·위성·별자리·성운 행의 숫자는 여기 값이다).
 * 렌더 코드(graph3-client · star-render · satellite-render · comet-render)에 연출 리터럴을 두지 않는다 — 여기 이름만 쓴다. 값을 바꾸면
 * tests/graph/fx-scale.test.ts 핀과 스펙 §4.2를 함께 고친다.
 * 시간은 motion.ts, 색 변주는 light-color.ts, 혜성 범례 색은 comet-color.ts, 혜성 꼬리 기하는 comet-geom.ts, 위성 기하는 satellite-encoding.ts, 떨림 계산은 scintillation.ts가 맡는다.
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

// ── 구도 카메라(§9 — 시안, 켜고 끄며 비교 중) ──────────────────────────────────────
/** 손 줌 상한. 하한은 캔버스·별 범위에서 계산한다(camera-compose minZoomFor). */
export const CAM_K_MAX = 4;
/** 구도를 맞출 때의 줌 상한 — 별이 몇 개 없어도 이 이상 들이대지 않는다(주변 하늘이 함께 보이게. 1.3은 별 하나짜리 질문이 빈 하늘에 떠 있었다). */
export const CAM_COMPOSE_K_MAX = 1;
/** 이미 다 보여도 맞춘 구도의 이 비율보다 작으면 옮겨 간다(큰 별자리가 줄여 놓은 줌에 다음 별자리가 작게 갇히지 않게) · 별 구도에서 이 각도(rad, 20°)보다 어긋나면 돌린다. */
export const CAM_KEEP_RATIO = 0.7;
export const CAM_ROT_KEEP = (20 * Math.PI) / 180;
/** 줌 하한에서 원반 바깥 여백(화면 px) — 앵커 이름 자리. */
export const CAM_FIT_MARGIN_PX = 90;
/** 구도 영역 좌우 여백(화면 px) — 별 번짐이 가장자리에 잘리지 않게. */
export const CAM_PAD_PX = 48;
/** 이동 경계 — 화면 가운데가 코어에서 떨어질 수 있는 거리를 정하는 화면 짧은 변 몫(camera-compose panLimit). */
export const CAM_PAN_VIEW_SHARE = 0.6;
/** 별 크기 기준 줌(폴드 첫 화면 줌) — 이보다 확대하면 별·번짐이 더 커지지 않고 별 사이만 벌어진다. 이보다 축소하면 코어까지 지도와 같은 비율로 준다. */
export const LIGHT_SIZE_REF_ZOOM = 0.76;
/** 기준 줌 ref 위에서 별 크기를 화면에 묶는 배율(그래프 단위 반지름에 곱한다). */
export function lightSizeMul(gs: number, ref: number): number {
  return Math.min(1, ref / gs);
}

// ── 별빛 띠(§10 — 시안, 켜고 끄며 비교 중) ──────────────────────────────────────────
/** 서재 안 관계 수에 따른 띠 단계 — 1~STRIP_SPARSE_MAX편 = 드묾(낮은 띠, 선마다 이름) · STRIP_DENSE_MIN편 이상 = 빽빽
 *  (대표 선 STRIP_DENSE_TOP_K개만 굵게·이름, 연도마다 편수). 그 사이 = 보통. 실측 2026-11-14: 관계 중앙 4·p90 17·최대 72. */
export const STRIP_SPARSE_MAX = 3;
export const STRIP_DENSE_MIN = 21;
export const STRIP_DENSE_TOP_K = 8;
/** 같은 쪽 선이 이보다 가까우면(화면 px) 하나로 묶는다(겹친 선 ×n). */
export const STRIP_BLEND_DX = 4;
/** 선이 몰린 달을 넓히는 이득 — 달 폭 = 하늘 시간 자 폭 × (1 + 이득 × 그 달의 선 수). 0이면 하늘 자 그대로. */
export const STRIP_DENSITY_GAIN = 2;
/** 세로 = log10(1 + 인용) — 0 ~ 이 값(10만 위까지). 모든 논문이 같은 높이 자를 쓴다(옮겨 가도 높이가 그대로). */
export const STRIP_LOG_TOP = 5.5;
/** 별을 누를 때의 회전 — 위로 세우지 않고 최근 쪽이 화면 오른쪽 이 각도(±) 안에 들 때까지만 가장 작게 돌린다. */
export const STRIP_ALIGN_TOL = (60 * Math.PI) / 180;

// ── 출처 은하수(§13 — 2026-11-18 사용자 결정 안 ①·②: 시간 자 · 확대 단계 · 구도 카메라 · 성간 가스) ─────────────────────
//   배치 치수(띠 폭·두께·가스 두께)는 venue-sky.ts, 카메라 산식은 camera-compose.ts(상자판), 시간은 motion.ts.
/** 확대 단계 — 첫 구도(은하수 전체가 드는 줌)에 견준 배율. Z1 = 몇 해(물줄기 이름 + 밝은 별 이름) · Z2 = 가까이(별 제목). 폰(첫 줌 0.27)과
 *  데스크톱(0.67)의 첫 줌이 달라 계보의 절대 문턱(ZOOM_Z1 1.6 · ZOOM_Z2 3)은 맞지 않는다. 1440에서 Z2 ≈ 3(계보와 같은 배율). */
export const VENUE_Z1_RATIO = 2;
export const VENUE_Z2_RATIO = 4.5;
/** 줌 하한 = 은하수 전체가 드는 줌 × 이 값(조금 물러설 여유 — 그 아래로는 띠가 점이 된다). 상한은 계보와 같은 CAM_K_MAX. */
export const VENUE_K_MIN_FRAC = 0.9;
/** 구도 영역 좌우 여백(화면 px) — 계보 CAM_PAD_PX(48)는 폰(460)에서 띠를 너무 줄인다. 이름표·눈금 글자가 가장자리에 붙지 않을 만큼. */
export const VENUE_PAD_PX = 20;
/** 물줄기 구도의 줌 상한 = 은하수 전체 줌 × 이 값 — 작은 물줄기를 골라도 "몇 해"(Z1) 너머로 들이대지 않는다(주변 물줄기가 함께 보이게, 계보 CAM_COMPOSE_K_MAX와 같은 뜻). */
export const VENUE_LANE_K_MUL = 2.5;
/** 물줄기 이름은 화면에서 그 물줄기가 글자 높이의 이 배 이상 굵은 곳에만 쓴다 — 이름을 실을 만큼 굵은 물줄기. 줄이면 큰 물줄기 이름만 남고
 *  당기면 작은 물줄기 이름이 차례로 나온다(단계 문턱 없이 같은 규칙). 숨은 이름은 물줄기를 짚으면 보인다. */
export const VENUE_NAME_FIT = 1.15;
/** 별 밝기(단계별 — Z0은 은하수의 빛이 앞에 서도록 별을 흐리게, "멀리서는 넓은 흐린 빛" R10). 크기·색(정보 채널)은 그대로. */
export const VENUE_STAR_STAGE_K = [0.6, 0.88, 1] as const;
/** 가스 안 별 — 가스에 묻힌 빛(검토 §4.7 안 2 "구름 안 제 발표 시기 자리에 흐리게"). */
export const VENUE_GAS_STAR_K = 0.62;
/** 띠의 빛 = 물줄기 별의 밀도를 번진 빛(계보 성운과 같은 굽기 nebula.ts — 은하수는 낱낱이 보이지 않는 별들의 빛이다). 단계 알파는 계보 성운과 같은 [1, 0.5, 0]. */
export const VENUE_GLOW_ALPHA_MAX = 0.3;
export const VENUE_GLOW_SIGMA_FRAC = 0.016;
/** 가스 = 게재 전 별의 밀도를 더 넓게 번진 성운 — 가까이 가도 남는다(구름은 Z2에서도 구름이다). 잔여 별의 가스 색은 VENUE_GAS_INK. */
export const VENUE_GAS_ALPHA_MAX = 0.48;
export const VENUE_GAS_SIGMA_FRAC = 0.03;
export const VENUE_GAS_STAGE_ALPHA = [1, 0.9, 0.8] as const;
/** 가스의 바탕 색(잔여 별·앵커색 끔) — 옛 미게재 레인의 청회(성간 가스, 출처 스펙 v2 R3)를 한 단계 밝힌 같은 색. */
export const VENUE_GAS_INK = "#8a96b4";
/** 띠의 빛 바탕 색(잔여 별·앵커색 끔) — 범례 물줄기 견본과 같은 밝은 회청. */
export const VENUE_GLOW_INK = "#cbd2ea";
/** 물줄기 면 알파 배율(단계별 — Z0은 빛이 면을 대신하고, Z1에서 물줄기 면과 경계가 가장 또렷하고, Z2(별 제목)에서는 물줄기 안에 들어와 있어 면을
 *  한 단계 낮춘다 — 면이 화면 전체를 회색 줄무늬로 덮지 않게). */
export const VENUE_LANE_STAGE_K = [0.55, 0.9, 0.6] as const;
/** 물줄기 가운데 결 — 두께의 위아래 이 몫을 덜어 낸 가운데를 면 알파 × VENUE_LANE_CORE_ALPHA로 한 번 더 칠한다(붙은 물줄기들이 한 장의 판이 아니라
 *  나란히 흐르는 빛으로 읽히게). */
export const VENUE_LANE_CORE_INSET = 0.3;
export const VENUE_LANE_CORE_ALPHA = 0.9;
/** 띠 양끝이 옅어지는 폭(시간 자 폭 몫) — 오른쪽 끝은 벽이 아니라 지금이다. */
export const VENUE_END_FADE = 0.03;
/** 빛줄기(가스 → 물줄기): 선폭(화면 px) · 별 쪽 끝 알파(가스 쪽은 0에서 시작 — 가는 실이지 길이 아니다) · 흐르는 빛 한 알 반지름(화면 px). 흐름 주기는 motion VENUE_PATH_FLOW_MS. */
export const VENUE_PATH_W = 1;
export const VENUE_PATH_ALPHA = 0.32;
export const VENUE_PATH_BEAD_R = 2;
/** 빛실 알파 · 빽빽할 때 대표가 아닌 선의 알파 · 읽는 별 반짝 고리 반경(화면 px).
 *  (읽는 별을 지나는 시간 고리 STRIP_ARC_SPAN은 11-14 은퇴 — 사용자 "얻을 정보가 있는지 모르겠다", 띠 가로 자리와 빛실이 같은 일을 한다.) */
export const STRIP_THREAD_ALPHA = 0.85;
export const STRIP_FAINT_ALPHA = 0.45;
export const STRIP_GLINT_R = 12;
/** 선 끝 꼭지 = 작은 별 — 지도 별 세 겹과 같은 색 변주(light-color towardWhite 코어 · nebulaTint 중간 · hue 그대로 바깥 번짐).
 *  반지름(px) 코어 · 중간 · 바깥 번짐, 바깥 번짐 중심 알파, 이 논문 별의 배율. 대표가 아닌 선은 바깥 번짐 없이 코어·중간만
 *  (11-14 사용자 "꼭지는 앵커 색이 더 잘 보였으면" — 전엔 대표 선에만 8×2.6 막대). 코어 1.6 → 1.0(같은 날 "가운데 옅은 것이
 *  더 작아야 서로 구분하기 좋다" — 옅은 코어가 넓으면 앵커 색 고리가 얇아져 색끼리 헷갈린다). */
export const STRIP_STAR_CORE_R = 1.0;
export const STRIP_STAR_MID_R = 3.4;
export const STRIP_STAR_GLOW_R = 8;
export const STRIP_STAR_GLOW_ALPHA = 0.5;
export const STRIP_STAR_SELF_MUL = 1.4;
/** 앵커 별 점(AnchorStar — 서재·논문·기관·저자·태스크·앵커·스포트라이트의 작은 별 점, light-color anchorInks 정본):
 *  코어가 차지하는 반지름 비율(띠 꼭지와 같은 비) · 바깥 번짐 blur = 지름 × GLOW_MUL(11-14 "지도 별 색으로 맞춰 달라"). */
export const ANCHOR_STAR_CORE_FRAC = STRIP_STAR_CORE_R / STRIP_STAR_MID_R;
/** 중간 색이 꽉 차기 시작하는 반지름 비율 — 코어 → 중간 섞임을 짧게(길면 가운데가 넓게 옅어 보여 앵커끼리 구분이 흐려진다). */
export const ANCHOR_STAR_MID_FRAC = 0.5;
export const ANCHOR_STAR_GLOW_MUL = 0.6;
/** 앵커 막대 = 별처럼 번지는 빛(anchorBarStyle — 11-14 사용자 "막대가 이전 색과 차이가 거의 없다" → 빛줄기(가운데 옅은 줄)는
 *  "별로" → 막대 몸은 또렷한 중간 색, 둘레만 앵커 색으로 옅게 번진다): 번짐 blur(px) · 번짐 색 알파.
 *  끝이 또렷해 길이를 읽는 데 지장이 없다. 여러 앵커가 이어 붙은 분포 막대는 이웃 번짐이 섞이지 않게 번짐 없이 중간 색만.
 *  (빛줄기 상수 ANCHOR_BAR_EDGE_FRAC는 같은 날 은퇴.) */
export const ANCHOR_BAR_GLOW_PX = 4;
export const ANCHOR_BAR_GLOW_ALPHA = 0.75;
/** 잔여 = 빈 고리(11-14 사용자 "잔여와 6번째 앵커(회청색)의 차이가 애매하다" — 둘 다 회색 계열이라 색으로는 갈리지 않아 모양으로):
 *  화면의 잔여 점 고리 두께(px) · 지도 잔여 별의 코어 고리 두께(코어 반지름 대비). 잔여 막대·강조선은 번지지 않는다(빛이 없다).
 *  지도 별의 번짐(②③)은 그대로 둔다 — 번짐 크기가 뜻하는 중요도는 잔여도 같다(Attention도 잔여). */
export const ANCHOR_RESIDUAL_RING_PX = 1.5;
export const LIGHT_RESIDUAL_RING_W = 0.45;
/** 서지만 있는 별(2026-11-25 — 공개 PDF를 얻지 못해 본문이 없는 논문, src/papers/no-pdf.ts): **속이 빈 옅은 별** — "몸(본문)이 없다".
 *  코어 = 그 앵커 색의 빈 고리(잔여와 같은 그리기 — 두께 LIGHT_RESIDUAL_RING_W · 색은 앵커 코어 색이라 잔여의 회색 고리와 색으로 갈린다) ·
 *  세 겹 모두 알파 × LIGHT_BIBLIO_K(옅게 — 번짐 크기는 그대로: 피인용이 뜻하는 중요도는 본문이 없어도 같다) · 빛살 없음(밝게 빛나는 별이 아니다).
 *  화면 점(서재 목록·범례)은 같은 모양의 앵커 색 빈 고리 + 알파 ANCHOR_BIBLIO_ALPHA(anchor-star hollow). */
export const LIGHT_BIBLIO_K = 0.45;
export const ANCHOR_BIBLIO_ALPHA = 0.7;
/** 하늘의 앵커 이름(계보 칸 이름) = 별빛 글자 — 글자는 그 앵커 별의 코어 색, 둘레만 앵커 색으로 번진다(blur px · 11-14 "그래프의 앵커는 그대로"). */
export const ANCHOR_LABEL_GLOW_PX = 6;
/** 서재 밖 토대 중 이름을 붙이는 수(서재가 가장 많이 같이 인용한 순) · 같은 빛 중 이름을 붙이는 수(가장 무겁게 공유한 순). */
export const STRIP_OUT_LABELS = 5;
export const STRIP_PEER_LABELS = 3;

// ── 성운(§2) ────────────────────────────────────────────────────────────────────
// 혜성 2묶음 E(사용자 2026-10-23 "성운은 뜻은 알겠는데 시각적으로 잘 안 보인다"): 알파 상한 0.12 → 0.25 · σ 0.035 → 0.06 · Z1 단계 0.3 → 0.4,
//   색은 앵커 hue 그대로가 아니라 같은 hue의 채도를 낮추고 밝힌 변주(별과 구분 — 새 색 아님, light-color.ts nebulaTint).
// 별 빛 정식(별 = 점광원 — "성운이 빛 효과에 묻힌다"): 알파 상한 0.25 → 0.40 · σ 0.06 → 0.08 · Z1 단계 0.4 → 0.5. 층은 그대로(별 아래).
/** 성운 단계별 알파(Z0 · Z1 · Z2) — 단계 경계에서 SHORT 페이드. */
export const NEBULA_STAGE_ALPHA = [1, 0.5, 0] as const;
/** 앵커 hue 알파 상한(층을 다 겹쳐도 이하 — nebula.ts). */
export const NEBULA_ALPHA_MAX = 0.4;
/** 굽는 격자 한 변(텍스처 px). 쌍선형 확대로 그리므로 작아도 부드럽다. */
export const NEBULA_GRID = 160;
/** 가우시안 σ = 별 범위 한 변 × 이 비율 — 섹터 하나가 한 덩어리 안개로 읽히는 폭. */
export const NEBULA_SIGMA_FRAC = 0.08;
/** 성운 색 = 앵커 hue를 hsl로 바꿔 채도 × SAT_MUL · 명도 + LIGHT_ADD(0..1 절대값, 1에서 자름) — 같은 hue의 변주. */
export const NEBULA_SAT_MUL = 0.6;
export const NEBULA_LIGHT_ADD = 0.1;

// ── 별 빛의 공통 문턱(§4.2 별) ─────────────────────────────────────────────────────
/** 내 하늘(열어 본 별·하이라이트) — ③ 바깥 번짐 알파 가산. */
export const HALO_MY_SKY = 0.08;
/** 이 알파 아래면 빛 한 겹을 그리지 않는다(눌린 별의 보이지 않는 drawImage 생략). */
export const HALO_ALPHA_EPS = 0.005;
/** 밝은 별 = 보이는 논문 중 영향력 인용 상위 이 비율 — 빛살(짧은 것). 그중 상위 SPIKE_TOP_LONG은 긴 빛살. */
export const HALO_BRIGHT_TOP = 0.05;
/** 긴 빛살 몫(보이는 논문 중 영향력 인용 상위). 짧은 빛살은 HALO_BRIGHT_TOP까지. */
export const SPIKE_TOP_LONG = 0.02;
/** 빛살 스프라이트 가장자리 blur(텍스처 px — 레이아웃 치수 아님). */
export const SPIKE_BLUR_PX = 1;

export type SpikeTier = "long" | "short";
/** 상위 share 문턱 — 0보다 큰 값을 내림차순으로 놓고 ceil(total × share)번째(값이 그보다 적으면 마지막) 값. 없으면 Infinity(아무도 못 넘음).
 *  total = 분모(보이는 논문 수 — 영향력 인용 0인 논문도 센다). */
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

// ── 별 = 점광원(PSF — 별 빛 정식, 스펙 §4.2 별 · §7.1 R24. 사용자 진단 "별이 도형이라 모든 연출이 어색했다") ─────────────
// 별을 가장자리 또렷한 불투명 원이 아니라 세 겹의 빛으로(렌더 src/app/graph/star-render.ts): ① 코어(흰빛 — hue를 흰색 쪽으로) ② 중간 번짐(hue, 채도 ↓, 가우시안) ③ 바깥 번짐(hue).
// 전부 lighter · stroke 없음. 인용 수(지금 반지름 r)는 코어가 아니라 ②③의 반경·알파에 — 코어는 r × CORE_R에 화면 상한 CORE_MAX_PX.
// 세 겹은 (색별) 아틀라스 한 장(가로 3칸 × LIGHT_SPRITE_PX)에 굽고 칸마다 drawImage(스케일·알파)만 — 매 프레임 그라데이션 없음.
/** 아틀라스 한 칸 한 변(텍스처 px). */
export const LIGHT_SPRITE_PX = 96;
/** 칸 감쇠 모양 — ① 코어는 반경의 CORE_FLAT까지 평탄(알파 1) 뒤 선형으로 0 · ② 가우시안 σ = 반경 × MID_SIGMA · 그라데이션 정지점 수(해상도). */
export const LIGHT_CORE_FLAT = 0.5;
export const LIGHT_MID_SIGMA = 0.4;
export const LIGHT_STOPS = 8;
/** ① 코어 — 반지름 = r × CORE_R(화면 상한 CORE_MAX_PX CSS px) · hue를 흰색 쪽으로 CORE_WHITE(light-color towardWhite) · 알파 1.
 *  흰 쪽을 절반 아래로 둔다 — 코어가 전부 흰색이면 앵커 구분이 약하다(앵커 색이 코어에서도 읽히게). */
export const LIGHT_CORE_R = 0.45;
export const LIGHT_CORE_MAX_PX = 5;
export const LIGHT_CORE_WHITE = 0.45;
/** ② 중간 번짐 — 반지름 = r × MID_R · 채도 × MID_SAT(light-color nebulaTint) · 가우시안 알파 MID_ALPHA → 0. */
export const LIGHT_MID_R = 1.2;
export const LIGHT_MID_SAT = 0.85;
export const LIGHT_MID_ALPHA = 0.55;
/** 잔여(회색) 별 — 코어를 조금 작게·더 희게(회색은 흰 쪽을 줄여도 앵커 구분이 생기지 않는다): 코어 반지름 · 상한 · 흰 쪽 · 중간 채도. */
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
/** 배경 — 캔버스 clear 색 = --bg에 앵커 팔레트의 가장 차가운 hue(light-color coldestHue)를 이 비율로 섞은 아주 어두운 남색. */
export const LIGHT_SKY_TINT = 0.04;
/** 선택 링(가장자리가 없으니 선택만 테두리) — ② 반경에 --text · 폭(CSS px) · 알파. */
export const LIGHT_SELECT_RING_W = 1;
export const LIGHT_SELECT_RING_ALPHA = 0.8;
/** 빛살(밝은 별 — 문턱 spikeThresholds) — 중심 폭 = 코어 반지름 × SPIKE_W · 길이 = ③ 반경 × 긴 것/짧은 것(③ 밖으로 조금만 — 길면 도형으로 읽힌다) ·
 *  중심 알파 · 가로 막대 스프라이트(텍스처 px — 길이 · 높이, 세로로 한 번 더 돌려 `+`). */
export const LIGHT_SPIKE_W = 0.4;
export const LIGHT_SPIKE_LEN_LONG = 0.9;
export const LIGHT_SPIKE_LEN_SHORT = 0.6;
export const LIGHT_SPIKE_ALPHA = 0.45;
export const LIGHT_SPIKE_SPRITE_W = 128;
export const LIGHT_SPIKE_SPRITE_H = 16;
/** 방향 없는 혜성(서재 안 최근 인용자 없음)의 코마 — 별도 중심 원 없이 그 별의 ①을 × CORE_MUL · ②를 × MID_MUL · ③을 × OUTER_MUL(정원,
 *  숨은 ①② 알파). 혜성 별에는 빛살을 붙이지 않는다. 방향이 있으면 머리는 아래 COMET_CORE_*·COMET_FRONT_*(늘어난 코어·앞 점). */
export const LIGHT_COMA_CORE_MUL = 1.3;
export const LIGHT_COMA_MID_MUL = 1.3;
export const LIGHT_COMA_OUTER_MUL = 1.15;
// ── 혜성 꼬리 번짐(smear — 렌더 src/app/graph/comet-render.ts) ──────────────────────────────────────────
// 직선 가장자리의 삼각 그라데이션 띠는 원뿔("꼬깔콘")으로 읽혔다 — 띠 대신 별의 ③ 바깥 번짐 칸(같은 hue)을 꼬리 방향으로 등간격 N개 겹쳐 찍는다(lighter). 점 i(0 = 머리), t = i/N:
// 반지름 = ③ 반경 × (R0 − R_SLOPE·t) · 알파 = ALPHA × (1 − t)². 각 점은 수직으로 ③ 반경 × WOBBLE × sin(i × WOBBLE_STEP + id 해시)만큼
// 흔든다(직선 가장자리 없이 와이어리하게 — 해시 고정, 애니메이션 아님). 머리에서 겹친 알파 합이 CAP을 넘지 않게 계수를 줄인다(smearScale).
// 혜성 v3 정식: 번짐은 가늘고 옅게(③ × 0.6 → 0.2 · 알파 0.07) — 운동은 늘어난 코어·자취·매듭·스쳐 가는 먼지(아래 COMET_*)가 말한다. 먼지 꼬리(넓고 휜 번짐)는 없다.
export const LIGHT_COMET_SMEAR_N = 14;
export const LIGHT_COMET_SMEAR_R0 = 0.6;
export const LIGHT_COMET_SMEAR_R_SLOPE = 0.4;
export const LIGHT_COMET_SMEAR_ALPHA = 0.07;
export const LIGHT_COMET_SMEAR_WOBBLE = 0.12;
export const LIGHT_COMET_SMEAR_WOBBLE_STEP = 1.7;
export const LIGHT_COMET_SMEAR_CAP = 0.25;

// 흐름(어느 별의 혜성인지 읽히게 — 움직이는 착시): 점들이 머리 → 끝으로 흐른다(motion COMET_FLOW_MS 한 바퀴 —
//   점 i의 t = (i/N + 흐름 위상) mod 1, 알파·반지름은 t 기준이라 끝에서 사라지고 머리에서 새로 난다. 새로 나는 점은 점 간격 FADE_IN만큼 페이드인).
//   머리 결속: t = 0 자리 = 별 중심에서 ③ 반경 × HEAD0(별 번짐 안에서 시작해 번짐이 자연히 꼬리로 흘러나간다) · 머리 쪽 HEAD_N 점 간격 동안
//   알파 × HEAD_BOOST에서 1로(머리가 가장 밝다). 점은 정원(늘린 타원은 어긋나 보였다).
/** 꼬리 길이 배율(COMET_ION_LEN_* 길이에 곱한다). */
export const LIGHT_COMET_LEN_MUL = 0.7;
export const LIGHT_COMET_SMEAR_HEAD0 = 0.5;
export const LIGHT_COMET_SMEAR_HEAD_BOOST = 1.3;
export const LIGHT_COMET_SMEAR_HEAD_N = 2.5;
export const LIGHT_COMET_SMEAR_FADE_IN = 1;

export type SmearDot = { t: number; along: number; r: number; a: number };
/** 번짐 점들 — n개, 점 i의 t = (i/n + phase) mod 1(phase 0..1 = 흐름 위상, 움직임 줄이기면 0). 머리 = 중심에서 head0(= ③ × HEAD0),
 *  along = head0 + t × max(0, len − head0) · 반지름 = r3 × (R0 − R_SLOPE·t) ·
 *  알파 = ALPHA × (1 − t)² × 페이드인 min(1, t·n / FADE_IN) × 머리 밝힘(1 + (HEAD_BOOST − 1) × max(0, 1 − t·n / HEAD_N)). */
export function smearDots(n: number, len: number, r3: number, phase = 0): SmearDot[] {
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
      r: r3 * (LIGHT_COMET_SMEAR_R0 - LIGHT_COMET_SMEAR_R_SLOPE * t),
      a: LIGHT_COMET_SMEAR_ALPHA * (1 - t) * (1 - t) * fade * boost,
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
/** 알파 계수 — 머리 자리 at에서 합이 LIGHT_COMET_SMEAR_CAP 이하가 되게(이미 이하면 1). 흐름 위상과 무관하게 정지 배치(phase 0)로 재서
 *  프레임마다 계수가 출렁이지 않게 한다. */
export function smearScale(at: number, ...sets: readonly (readonly SmearDot[])[]): number {
  const s = sets.reduce((acc, d) => acc + smearHeadSum(d, at), 0);
  return s > LIGHT_COMET_SMEAR_CAP ? LIGHT_COMET_SMEAR_CAP / s : 1;
}
/** 별자리 — 직선 한 번 · 폭(CSS px) · --muted 알파 + 그 아래 아주 옅은 빛 한 겹(폭 GLOW_W CSS px · 알파 GLOW_ALPHA · lighter — 광택 실).
 *  별자리 별은 별 쪽이 밝아져서 읽힌다 — ② 알파 × MID_MUL · ③ × OUTER_MUL · ① 반지름 × CORE_MUL. */
export const LIGHT_CST_LINE_W = 1;
export const LIGHT_CST_LINE_ALPHA = 0.6;
export const LIGHT_CST_GLOW_W = 3;
export const LIGHT_CST_GLOW_ALPHA = 0.08;
export const LIGHT_CST_MID_MUL = 2;
export const LIGHT_CST_OUTER_MUL = 1.4;
export const LIGHT_CST_CORE_MUL = 1.3;
/** 떨림(scintillation) — 모든 별. s ∈ [−1, 1] = 사인 세 개의 평균(scintillation.ts scintOf·scintAt — 주기 motion TWINKLE_* 2.2~3.8s · 4.5~7.5s ·
 *  9~15s, 느리고 불규칙 — 전구처럼 빠르고 규칙적이면 별 같지 않다). 알파는 곱이 아니라 기준을 낮춰 흔든다(1을 넘지 않게):
 *  ① 코어 알파 = 1 − CORE_A·(1 − s)/2(0.85~1.0, 별자리 0.75~1.0) · ② 알파 = 기준(≤ 1/(1 + MID)) × (1 + MID·s).
 *  코어 반지름·③은 흔들지 않는다. 별자리 별은 _CST 값. 움직임 줄이기면 없음. */
export const LIGHT_TWINKLE_CORE_A = 0.15;
export const LIGHT_TWINKLE_MID = 0.18;
export const LIGHT_TWINKLE_CORE_A_CST = 0.25;
export const LIGHT_TWINKLE_MID_CST = 0.3;
/** 글린트(드문 반짝 — 주기 motion GLINT_*, 지속 GLINT_MS, 반파 g ∈ [0, 1]): 코어 알파 → 1 · ② 알파 × (1 + (MID_A − 1)·g) · ② 반지름 × (1 + (MID_R − 1)·g)
 *  (코어 반지름은 그대로 — 크기가 부푸는 반짝은 별 같지 않다). */
export const LIGHT_GLINT_MID_A = 1.5;
/** 글린트하는 별의 몫(id 해시 — scintillation.ts Scint.glintPick < 이 값). 별자리 별은 몫과 무관하게 모두. 214개 × 0.2 ÷ 평균 약 42s ≈ 초당 1개. */
export const LIGHT_GLINT_SHARE = 0.2;
export const LIGHT_GLINT_MID_R = 1.15;

/** 별자리 별 잡힘 반짝임(SHORT)의 ② 알파 가산. */
export const HALO_CAUGHT = 0.2;

// ── 혜성(§4.2 혜성 — 혜성 v3 정식: "그 별이 움직이는 느낌") ─────────────────────────────────────
// 별 혜성 = 인용 속도 상위(comet-heading topShareOf). 머리는 서재 안 최근 인용자 쪽, 꼬리는 그 반대(comet-heading). 인용자가 없어
// 방향이 없으면 둥근 코마만(위 LIGHT_COMA_* — 꼬리 없음). 방향이 있으면 네 가지 운동 단서가 한 방향(머리 = 인용자 쪽)을 가리킨다:
// ① 장노출 유성 — 코어가 진행 방향으로 늘어나고 앞 가장자리가 가장 밝다 · ② trail renderer — 꼬리 안 밝은 매듭이 뒤로 흘러간다 ·
// ③ 바로 뒤의 짧은 자취(wake) · ④ 워프 스타필드 — 머리 앞에서 난 먼지가 뒤로 스쳐 가며 제 궤적을 긋는다.
// 전부 lighter · hue = 앵커(같은 hue의 변주 — light-color). 렌더 comet-render(번짐 꼬리·자취·매듭·먼지) · star-render(늘어난 코어·앞 점),
// 순수 기하 src/graph/comet-geom.ts. "코어"는 그 별의 ① 코어 반지름(LIGHT_CORE_R · 화면 상한 LIGHT_CORE_MAX_PX) × CORE_MUL.
/** 숨 — 코마 알파(①②)가 주기 motion LONG × LONGS로 ±AMP(움직임 줄이기면 없음). 작게 — 머리는 달리는 것이지 숨 쉬는 것이 아니다. */
export const COMET_BREATH_AMP = 0.06;
export const COMET_BREATH_LONGS = 4;
/** 꼬리 길이 = 별 지름 × (LEN_BASE + LEN_SPEED × 정규화 속도) × LIGHT_COMET_LEN_MUL. 그래프 단위(줌에 따라 별과 같이).
 *  ALPHA = 범례 혜성 견본 알파(comet-color cometColor). */
export const COMET_ION_LEN_BASE = 6;
export const COMET_ION_LEN_SPEED = 4;
export const COMET_ION_ALPHA = 0.25;
/** 꼬리 화면 길이 상한 = 별 지름(CSS px) × 이 값 — 확대해도 무한히 길어지지 않게. */
export const COMET_LEN_MAX_DIAM = 10;
/** 꼬리 화면 길이 하한(CSS px) — 이보다 짧으면 꼬리를 그리지 않는다(원경에서 지배하지 않게 — 코마는 남는다). */
export const COMET_TAIL_MIN_PX = 6;
/** 머리(방향 있을 때) — ① 코어 확대 없음(머리가 작고 또렷해야 빠르다) · 진행 방향으로 × STRETCH(타원) · 중심을 앞쪽으로 코어 × SHIFT ·
 *  ② 중간 번짐 × MID_MUL(정원 — 코마) · ③ 바깥 × OUTER_MUL(키우지 않음). 활꼴(코마 앞 외피)은 없다 — 앞 점이 "앞이 밝다"를 말한다. */
export const COMET_CORE_MUL = 1;
export const COMET_CORE_STRETCH = 1.45;
export const COMET_CORE_SHIFT = 0.25;
export const COMET_MID_MUL = 1.2;
export const COMET_OUTER_MUL = 1;
/** 앞 가장자리 점("앞이 밝다"): 별 중심에서 앞쪽 코어 × AT(늘어난 코어의 평탄부 끝) · 반지름 코어 × R · 알파 · 흰 쪽(towardWhite). */
export const COMET_FRONT_AT = 1;
export const COMET_FRONT_R = 0.45;
export const COMET_FRONT_ALPHA = 0.9;
export const COMET_FRONT_WHITE = 0.8;
/** 바로 뒤의 또렷한 자취(wake — 유성의 짧은 자취, 고정·흐름 없음): 길이 코어 × LEN · 폭 코어 × W → 0 · 알파 ALPHA → 0 ·
 *  색 = hue를 흰 쪽으로 WHITE · 스프라이트 1장(텍스처 px — 길이 · 높이 · 가장자리 blur). 위성 꼬리도 같은 스프라이트(SAT_COLOR). */
export const COMET_WAKE_LEN = 6;
export const COMET_WAKE_W = 0.9;
export const COMET_WAKE_ALPHA = 0.5;
export const COMET_WAKE_WHITE = 0.45;
export const COMET_WAKE_SPRITE_W = 128;
export const COMET_WAKE_SPRITE_H = 16;
export const COMET_WAKE_BLUR_PX = 1;
/** 매듭(knot — 꼬리 안 밝은 번짐, ② 칸): N개 등간격, 꼬리 흐름(motion COMET_FLOW_MS)과 같은 위상으로 뒤로 흘러 끝에서 사라지고 머리에서 새로 난다 ·
 *  반지름 ③ × R · 알파 ALPHA × (1 − t) × 머리 쪽 FADE_IN 구간(t) 페이드인. 궤적 없음. 수가 많거나 밝으면 산만했다(3·0.22 → 2·0.18). */
export const COMET_KNOT_N = 2;
export const COMET_KNOT_R = 0.35;
export const COMET_KNOT_ALPHA = 0.18;
export const COMET_KNOT_FADE_IN = 0.3;
/** 스쳐 가는 먼지(워프 스타필드): 머리 앞 보이지 않는 반원(반지름 ③ × FROM, 앞 방향 기준 ±ARC_DEG) 위 한 점에서 나서 꼬리 축과 나란히
 *  꼬리 쪽 ③ × TO까지 수명 motion COMET_DUST_PASS_MS에 지나가며 사라진다(지날 때마다 반원 위 자리가 바뀐다 — 해시) · 알파 ALPHA → 0 ·
 *  혜성당 N_MIN + (N_MAX − N_MIN) × 정규화 속도(반올림) 알, 상한 N_MAX(총량 상한 없음 — 혜성당 상한이 곧 예산) · 색 = hue를 흰 쪽으로 WHITE ·
 *  궤적 = 먼지 자신이 긋는 선: 최근 위치 TRAIL_N개(그래프 좌표 링 버퍼)를 잇는 선폭 LINE_W(CSS px), 알파 최신 쪽 ALPHA → 가장 오래된 쪽 0 선형,
 *  round cap. (오프스크린 잔상 레이어는 배경과 대비돼 네모로 드러나 걷었다.) 기하 계산 comet-geom cometDust·cometDustCount. */
export const COMET_DUST_FROM = 1.2;
export const COMET_DUST_ARC_DEG = 60;
export const COMET_DUST_TO = 6;
export const COMET_DUST_ALPHA = 0.25;
export const COMET_DUST_N_MIN = 1;
export const COMET_DUST_N_MAX = 2;
export const COMET_DUST_WHITE = 0.45;
export const COMET_DUST_TRAIL_N = 5;
export const COMET_DUST_LINE_W = 1;

// ── 배경 시차(§4.2 배경 — 2층 별가루) ─────────────────────────────────────────────────
/** 별가루 타일 한 변(CSS px 텍스처) · 층당 점 수(2층 = 300). */
export const DUST_TILE = 512;
export const DUST_PER_LAYER = 150;
/** 층 — 카메라 이동 대비 움직임 비율 · --muted 알파(먼 층 → 가까운 층). */
export const PARALLAX_LAYERS = [{ rate: 0.3, alpha: 0.2 }, { rate: 0.6, alpha: 0.35 }] as const;

// ── 시야 가장자리 vignette ────────────────────────────────────────────────────────────
/** --bg 알파 0 → VIGNETTE_ALPHA(화면 가장자리). 안쪽 반경 = 화면 반대각선 × VIGNETTE_INNER(거기까지 알파 0). 별가루·성운 위, 별·간선 아래(R26). */
export const VIGNETTE_ALPHA = 0.6;
export const VIGNETTE_INNER = 0.4;

// ── 별자리(§1) ──────────────────────────────────────────────────────────────────
/** 별자리가 보이는 동안 그 밖 별을 누르는 알파(대비 — 숨기지 않는다). 그 별의 위성·라벨, 앵커·태스크 글자도 같은 비율로.
 *  0.35 → 0.25(사용자 2026-10-23 "별자리 밝기 더 눈에 띄게"). 초기 성도는 누르지 않는다(tour.ts tourLook). */
export const CONSTELLATION_DIM_ALPHA = 0.25;
/** 별 앞에서 끊김(성도 관습 — 선이 별을 관통하지 않는다): 간선 양 끝을 그 별의 화면 반지름 + GAP.inner × 이 값만큼 안쪽에서 시작·끝.
 *  선 자체(직선 한 번 + 옅은 빛 한 겹)는 위 LIGHT_CST_*. */
export const CONSTELLATION_END_GAP = 0.5;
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
