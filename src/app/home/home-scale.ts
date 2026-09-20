/**
 * Home 비율 표(2026-09-20 "Home 비율 설계" 스펙 §2) — **정본은 여기 한 벌**이다.
 *
 * 왜 상수 파일인가: 홈의 치수는 취향이 아니라 근거의 산물이다(황금비·모듈러 스케일 1.333·
 * 게슈탈트 1:3:4·Fitts·Hick/Miller). 컴포넌트가 13/17/24/32를 직접 적기 시작하면 근거는 주석으로만
 * 남고 화면은 다음 수정에서 조용히 표를 떠난다. 그래서 컴포넌트에는 매직 넘버를 두지 않고,
 * CSS가 필요로 하는 값은 globals.css `.home-scale` 변수 한 벌로 같은 숫자를 내보낸다
 * (변수 이름과 값의 대조는 tests/home/home-scale.test.ts + tests/home/home-layout-render.test.tsx).
 *
 * 값을 바꾸려면 스펙 §2 표를 먼저 고칠 것 — 표와 이 파일이 어긋나면 근거가 사라진다.
 */

/** 황금비 1:1.618(≈62:38) — 2단 주/부 열 폭. 인쇄·웹 레이아웃의 주/부 분할 관례. */
export const GOLDEN = 1.618;
/** 모듈러 스케일(완전 4도) — 글자 5단의 공비. */
export const SCALE = 1.333;
/** 본문 13px에서 SCALE배씩 올린 반올림 5단: 본문 → 제목 → · → · → 지배 숫자. */
export const FS = [13, 17, 23, 31, 41] as const;
/** 게슈탈트 근접성 1:3:4 — 요소 안 : 블록 사이 : 열 사이. */
export const GAP = { inner: 8, block: 24, column: 32 } as const;

/** 별지도 띠 높이(H5) — 배경으로 후퇴한 1/3. 첫 고정점은 배너지 별밭이 아니다. */
export const BAND_VH = 33;
/** 본문 최대 폭(8pt 그리드, 현행 1100 근사). */
export const CONTENT_MAX_W = 1120;
/** 우측 열 최소 폭 — 업로드 독이 접히지 않는 하한. */
export const COL_MIN_W = 300;
/** 2단 분기점 — 이 아래는 단일 열(§3.4 order 순서가 사는 구간). */
export const TWO_COL_MIN_W = 960;

/** 피드 카드 상한(Hick·Miller 7±2 — 고르는 비용을 5로 묶는다). */
export const FEED_MAX = 5;
/** 이 수 이하면 정리를 칩이 아니라 카드 1장으로 편다(H1). */
export const TRIAGE_INLINE_MAX = 3;
/** 배너 문장 줄 수 상한(Hick). */
export const BANNER_MAX_LINES = 3;

/** Fitts — 드롭존 최소 높이(열 전폭과 함께 "크고 가까운 표적"). */
export const DROPZONE_MIN_H = 120;
/** Fitts — 주 행동 버튼·입력 높이. */
export const BUTTON_H = 40;
/** Fitts — 칩은 작아도 되나 클릭 영역은 32px 아래로 내려가지 않는다. */
export const CHIP_MIN_H = 32;

/** 활동 격자: 26주 × 7일 = 182셀. */
export const GRID_WEEKS = 26;
/** 격자 셀 한 변 / 셀 간격 — 7행이면 10*7 + 2*6 = 82px(배너 격자 높이). */
export const GRID_CELL = 10;
export const GRID_CELL_GAP = 2;
