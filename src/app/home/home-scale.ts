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
/**
 * 배지·섹션 라벨 한 칸(11px). **FS에 넣지 않는다**(리뷰 라운드 1 I4): FS는 13에서 1.333배씩 오르는
 * 모듈러 스케일이고 11은 그 아래 칸이 아니다(13/1.333 ≈ 9.75). 대문자·자간 0.8의 라벨은 본문
 * 흐름 밖에 있어 같은 스케일을 따를 이유도 없다 — 그래서 별도 상수로 두고 표에 그렇게 적는다.
 * 본문 보조 문구는 12가 아니라 13(FS[0])으로 통일한다(표 밖 크기를 만들지 않는다).
 */
export const FS_BADGE = 11;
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
/** 컨트롤(버튼·입력·드롭존) 모서리. 한 값만 쓴다 — 6과 8이 섞이면 같은 줄의 두 표적이 달라 보인다. */
export const RADIUS = 6;
/** 버튼·칩 좌우 여백. 높이(40)의 절반보다 넉넉해야 글자가 표적 가운데 선다. */
export const BUTTON_PAD_X = 16;

// ── 시안 D(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5) ───────────────────────────────
// (목록 행 LIST_ROW_H·시각 칸 LIST_TIME_W는 파일 끝 — /spotlight 표와 같이 쓰는 값이라 먼저 들어왔다.)
/**
 * 스포트라이트 상자 높이 고정(요소 3) — 카드가 바뀌어도 아래(서재 소식 목록)가 움직이지 않게.
 * 184 = 스펙 초안 168에서 8pt 한 칸(R18 확정): 내용 영역 = 높이 − 패딩(GAP.inner×2) 위아래 − 테두리 1×2.
 * 168이면 134인데 대상이 2줄인 카드(머리말 11 · 대상 17×2줄 · 변화 값 23 · 메타 13 + 간격 8×3)는 약 142가 필요해
 * 메타 줄이 잘렸다(Task 11 계산) → 184면 150. 최종 확인은 1440×900 실측.
 */
export const SPOTLIGHT_H = 184;
/** 판단 대기 행(요소 12) — 주 버튼(BUTTON_H)과 같은 표적 높이. */
export const PENDING_ROW_H = 40;
/** 판단 대기 수 칸 폭(오른쪽 정렬) — 17px 세 자리 수가 들어가는 폭. 수가 정보라 먼저 선다. */
export const PENDING_COUNT_W = 40;
/** 카드 조작 버튼 한 변(요소 9) — WCAG 2.5.8 대상 크기 24 이상. 넷이 메타 줄 오른쪽에 붙는다. */
export const CTRL = 28;
/** 경보 줄 높이(요소 2) — 전폭 한 줄. 주 버튼과 같은 표적 높이. */
export const ALERT_H = 40;
/** 왼쪽 색 막대 굵기 — 스포트라이트·목록 행·경보 줄·/spotlight 표 공용(요소 2·4·11). 색은 범주 채널이라 굵을 필요가 없다. */
export const BAR_W = 3;
/** 진행 막대 높이(요소 9) — 상자 맨 아래 가장자리 한 줄. 화면에서 움직이는 유일한 것이라 가늘게. */
export const PROGRESS_H = 2;
// 표 밖 값(스펙 표에 없지만 부품이 필요로 하는 것 — 이름과 근거를 여기 둔다):
/** `자동` 태그 모서리 — 11px 태그가 컨트롤(RADIUS 6)만큼 둥글면 알약이 된다. RADIUS의 절반. */
export const TAG_RADIUS = 3;
/** 메타 줄 앵커 점 지름 — 13px 글자의 x-높이 근처(점이 이름보다 앞에 나서지 않게). */
export const DOT_D = 8;
/** 목록 행 앵커 막대 불투명도(요소 11) — 지금 스포트라이트에 떠 있는 행(/spotlight는 #로 가리킨 행)만 1.0. */
export const ROW_BAR_ALPHA = 0.6;
/** 진행 막대 불투명도 — 새 색 없이 --muted를 더 낮춰 막대가 글자보다 앞에 나서지 않게. */
export const PROGRESS_ALPHA = 0.4;

/** 활동 격자: 26주 × 7일 = 182셀. */
export const GRID_WEEKS = 26;
/** 격자 셀 한 변 / 셀 간격 — 7행이면 10*7 + 2*6 = 82px(배너 격자 높이). */
export const GRID_CELL = 10;
export const GRID_CELL_GAP = 2;
/** 셀 모서리 — 10px 칸이 원이 되지 않을 만큼만. 컨트롤 RADIUS와 다른 값이라 따로 적는다. */
export const GRID_CELL_RADIUS = 2;

/**
 * 목록 행 높이(스포트라이트 스펙 §5 요소 11) — 두 줄 행 규격(윗줄 대상 · 아랫줄 종류 낱말 + 변화 값). 홈 "서재 소식"과
 * /spotlight 표가 같은 값을 쓴다(같은 카드를 두 화면이 다른 모양으로 보이지 않게).
 */
export const LIST_ROW_H = 48;
/** 목록 행 오른쪽 끝 시각 칸 폭 — 고정이라 시각이 한 세로줄로 선다(정렬 = 훑기). "12분 전"·"09-26"이 들어가는 폭. */
export const LIST_TIME_W = 56;
