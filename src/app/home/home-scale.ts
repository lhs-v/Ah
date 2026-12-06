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
/** 본문 13px에서 SCALE배씩 올린 반올림 5단: 본문 → 제목 → · → · → 지배 숫자.
 *  FS[3]·FS[4](31·41, "지배 숫자")는 현재 홈에 소비처 없음(관측 배너가 내려감 — 표의 단계로만 남긴다). */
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

/** 별지도 띠 높이(H5) — 배경으로 후퇴한 1/3. 첫 고정점은 스포트라이트지 별밭이 아니다. */
export const BAND_VH = 33;
/** 본문 최대 폭(8pt 그리드, 현행 1100 근사). 10-07부터 앱 공통(허브·판단·훑어 고르기·견주기 — 인박스·서재·렌즈 6면·/anchors):
 *  레일 RAIL_W 240 + 간격 GAP.column 32를 빼고도 본문 1120 − 272 = 848 ≥ 640이 남는다(아래 "앱 공통 레이아웃"). */
export const CONTENT_MAX_W = 1120;
/** 우측 열 최소 폭 — 업로드 독이 접히지 않는 하한. */
export const COL_MIN_W = 300;
/** 2단 분기점 — 이 아래는 단일 열(§3.4 order 순서가 사는 구간). 10-07부터 앱의 "두 칸/한 칸" 분기 하나(홈·인박스·렌즈 레일·
 *  /anchors 2열·리더 분할 — Material의 5단 등급은 1인 도구에 과잉). */
export const TWO_COL_MIN_W = 960;

/** 이 수 이하면 정리를 칩이 아니라 카드 1장으로 편다(H1). */
export const TRIAGE_INLINE_MAX = 3;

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
/** 읽을 거리 md 본문의 행간(spotlight-card bodyStyle markdown) — 본문 13px를 여러 줄 읽는 글이라 1.3(대상·prose)보다 넉넉한 1.5(note-view READ_LINE_H 1.7과
 *  13px 한 줄 사이). SPOTLIGHT_H 식과 넘침 흐림(한 줄 높이)이 같은 값을 쓴다. */
export const PROSE_LINE_H = 1.5;
/** 고정 높이가 담는 md 본문 줄 수 — 리드 요약 최대 821자(10-07 실DB)가 2단 카드 본문 폭(≈570px)에서 차지하는 줄 수의 추정 10(브리프).
 *  더 긴 절은 이 줄 수에서 잘리고 "이어 읽기 →"가 목적지로 보낸다(사용자 결정 2 — 문장 단위로 끊지 않아도 된다). */
export const PROSE_LINES = 10;
/**
 * 스포트라이트 상자 높이 고정(요소 3) — 카드가 바뀌어도 아래(서재 소식 목록)가 움직이지 않게. 내용 영역 = 높이 − 패딩(GAP.inner×2)
 * 위아래 − 테두리 1×2 = 높이 − 34.
 * 352(10-07 2차 — 사용자 결정 1·2: 리드 요약 **전체**가 들어가는 고정 높이, 내용에 따라 왔다 갔다 하지 않는다). 실제 치수를 더한 식:
 *   머리말 ≈17(FS_BADGE 11의 normal line-height 상한) · 대상 FS[1]×1.3×2줄 = 44.2 · 본문 FS[0]×PROSE_LINE_H×PROSE_LINES = 13×1.5×10 = 195 ·
 *   메타 줄 CTRL 28(조작 버튼이 줄 높이를 정한다) · 간격 GAP.inner×3 = 24 → 308.2 · + 패딩 32 + 테두리 2 = 342.2
 *   → 8pt 격자로 올리면 344인데 여유가 1.8px뿐이라 머리말 줄 높이의 흔들림(13~17)에 본문 마지막 줄이 깎인다 → 한 칸 더 올려 352
 *   (내용 318, 여유 9.8 ≈ GAP.inner 하나 — 1차 192가 158에 여유 11을 둔 것과 같은 판단).
 * 한 값만 쓴다 — 변화 카드는 목록뿐이고(10-07 두 덱), 인용 블록 카드(quote — 17px 5줄 + 서명 줄 ≈ 128)는 이 높이 안에서 남는 자리를 비운다.
 * 이전 값 192(10-07 1차: 2줄 대상 + 2줄 본문 ≈147에 여유 한 칸) · 184(2026-10-02 R18: 변화 카드 141, 실측 8장 넘침 없음).
 */
export const SPOTLIGHT_H = 352;
/** 판단 대기 행(요소 12) — 주 버튼(BUTTON_H)과 같은 표적 높이. */
export const PENDING_ROW_H = 40;
/** 판단 대기 수 칸 폭(오른쪽 정렬) — 17px 세 자리 수가 들어가는 폭. 수가 정보라 먼저 선다. */
export const PENDING_COUNT_W = 40;
/** 카드 조작 버튼 한 변(요소 9) — WCAG 2.5.8 대상 크기 24 이상. 셋(이전·다음·⋯)이 메타 줄 오른쪽에 붙는다. */
export const CTRL = 28;
/** 경보 줄 높이(요소 2) — 전폭 한 줄. 주 버튼과 같은 표적 높이. */
export const ALERT_H = 40;
/** 왼쪽 색 막대 굵기 — 스포트라이트·목록 행·경보 줄·/spotlight 표 공용(요소 2·4·11). 색은 범주 채널이라 굵을 필요가 없다. */
export const BAR_W = 3;
// 표 밖 값(스펙 표에 없지만 부품이 필요로 하는 것 — 이름과 근거를 여기 둔다):
/** `자동` 태그 모서리 — 11px 태그가 컨트롤(RADIUS 6)만큼 둥글면 알약이 된다. RADIUS의 절반. */
export const TAG_RADIUS = 3;
/** 메타 줄 앵커 점 지름 — 13px 글자의 x-높이 근처(점이 이름보다 앞에 나서지 않게). */
export const DOT_D = 8;
/** 목록 행 앵커 막대 불투명도(요소 11) — 지금 스포트라이트에 떠 있는 행(/spotlight는 #로 가리킨 행)만 1.0. */
export const ROW_BAR_ALPHA = 0.6;

/**
 * 목록 행 높이(스포트라이트 스펙 §5 요소 11) — 두 줄 행 규격(윗줄 대상 · 아랫줄 종류 낱말 + 변화 값). 홈 "서재 소식"과
 * /spotlight 표가 같은 값을 쓴다(같은 카드를 두 화면이 다른 모양으로 보이지 않게).
 */
export const LIST_ROW_H = 48;
/** 목록 행 오른쪽 끝 시각 칸 폭 — 고정이라 시각이 한 세로줄로 선다(정렬 = 훑기). "12분 전"·"09-26"이 들어가는 폭. */
export const LIST_TIME_W = 56;

// ── 앱 공통 레이아웃(2026-10-07 목적 기반 통일 1묶음 — 홈 비율 설계 스펙 §2 표 "앱 공통" 행) ─────────────────────
// 일관성 = "같은 일 = 같은 값"(닐슨 휴리스틱 4). 폭·레일·분기는 홈 표가 정본이고 인박스(판단)·서재·렌즈 6면(/authors·/benchmarks·
// /concepts·/tasks·/venues·/institutions — 훑어 고르기)·/anchors(견주기)·리더(읽기+쓰기)가 여기서 import한다:
// 본문 CONTENT_MAX_W 1120 · 분기 TWO_COL_MIN_W 960 하나 · 레일 RAIL_W 240 + 레일-본문 간격 GAP.column 32(1:3:4의 열 간격) · 페이지 여백 PAGE_PAD.
// src/anchors/vocab.ts가 따로 적던 MAIN_W 900·RAIL_W 240·RAIL_GAP 12(렌즈 레일 분기 1200·간격 24·넓은 화면 1164)는 은퇴.
/**
 * 왼쪽 레일 폭 — Atlassian page layout LEFT_SIDEBAR 240. 인박스(흐름 레일)·렌즈(앵커 레일)는 같은 패턴(왼쪽 고정 레일 + 본문)이라 같은 값.
 * 인박스 산식(2026-10-04 스펙 §3): 흐름 줄 하나(막대 BAR_W + 여백 GAP.inner×2 + 최장 이름 "수집 복구·메타 확인" 13px×10자 ≈ 130 +
 * 간격 GAP.inner + 수 칸 PENDING_COUNT_W ≈ 197)와 최장 묶음 제목("서재에 못 들어온 논문" 11px)이 한 줄에 드는 폭 — 10-04의 224(8pt 올림)에서
 * 240으로 올려도 197 < 240이라 산식은 그대로 성립한다(여유 27 → 43). 본문은 1120 − (240 + 32) = 848이 남는다.
 */
export const RAIL_W = 240;
/** 인박스 스펙 §3·globals.css 주석이 부르는 이름 — RAIL_W의 별칭(값은 하나). */
export const INBOX_RAIL_W = RAIL_W;
/** 페이지 좌우·위 여백 — 8pt 두 칸(좁은 화면 16px 거터). 판단·훑어 고르기 화면들이 따로 적던 "1rem"의 자리. 렌즈 레일의 sticky top도 내비 + 이 값. */
export const PAGE_PAD = 16;

// ── 깊이 읽기 화면(2026-10-07 목적 기반 통일 2묶음 — 홈 비율 설계 스펙 §2 표 "깊이 읽기" 행) ─────────────────────────────
// 엔티티 상세 5면(/authors|benchmarks|concepts|tasks|institutions/[slug])·논문 페이지 노트 열(옛 /review는 2026-10-20 은퇴)은 "훑어 고르기"가 아니라
// 긴 글을 읽는 화면이라 틀·글 열·본문 글자가 따로 선다. 표·연결 목록("훑어 고르기" 재료)은 글 열 밖 틀 전폭(READ_FRAME_W).
/** 읽기 틀 폭 — Atlassian page layout fixed-narrow 864("장문용"). 8pt(864 = 8×108). 옛 860·/review의 1120 자리. */
export const READ_FRAME_W = 864;
/**
 * 글 열(measure) 폭 — 본문 문단·인용문·메모의 최대 폭. 640px / FS_READ 15px ≈ 한글 42.7자(WCAG 1.4.8 "CJK 40자" 근접,
 * https://www.w3.org/WAI/WCAG21/Understanding/visual-presentation.html) · 영문 환산 ≈ 82자(같은 조항의 80자 상한 근접 —
 * Butterick 45~90 · Baymard 50~75 · GOV.UK two-thirds 안). 논문 페이지 노트 열은 1920 화면에서도 이 폭을 넘지 않는다(60자 초과 방지).
 * 옛 760(엔티티 상세 절) 자리. globals.css `.note-view` 문단 max-width는 같은 숫자를 글자 그대로 적는다(tests/home/layout-widths.test.ts 대조).
 */
export const READ_MEASURE_W = 640;
/**
 * 읽기 본문 글자 — 홈 글자 5단(FS 13·17·23·31·41) **밖의 유일한 예외**. 스케일에서 나온 값이 아니라 읽기 폭에서 도출한다:
 * 글 열 READ_MEASURE_W 640을 WCAG 1.4.8의 CJK 40자 안팎으로 채우는 크기(640/15 ≈ 42.7자; 13이면 49자, 17이면 38자).
 * 옛 14(lens-markdown)·14.5·15.5(note-view)·12.5(절 배너) 자리.
 */
export const FS_READ = 15;
/** 읽기 본문 행간 — 1.7(WCAG 1.4.8 "문단 안 행간 1.5 이상" 위, 한글 장문 관례 1.6~1.8 안). 옛 1.6(lens-markdown)·1.65(/review)·1.75(note-view) 자리. */
export const READ_LINE_H = 1.7;

// ── 견주기(표) 화면(2026-10-07 목적 기반 통일 3묶음 — 홈 비율 설계 스펙 §2 표 "견주기(표)" 행) ─────────────────────────────
// /spotlight·/status/jobs·/recommend(옛 /gaps 흡수)는 행을 세로로 견주는 화면이라 본문 CONTENT_MAX_W 1120·여백 PAGE_PAD 안에 단일 표 하나.
// 열 순서 = 중요도(NN/g data tables https://www.nngroup.com/articles/data-tables/), 숫자 열은 우측 정렬 + tabular-nums(자릿수가 세로로 선다).
// 12행 안팎의 표에 고정 머리·얼룩무늬는 넣지 않는다(과잉).
/**
 * 표 행 높이 — 한 줄 행 규격. Carbon UI shell 링크 행 32(8pt 네 칸). 본문 FS[0] 13의 한 줄(13 × 1.4 ≈ 18)이 위아래 여유를 두고 들고,
 * 행 안의 조작(체크박스·[지금 실행] 버튼)이 CHIP_MIN_H 32와 같은 표적 높이로 선다. 두 줄 행(LIST_ROW_H 48 — 홈 목록·/spotlight 카드 행)의
 * 짝: 한 줄 32 · 두 줄 48. 펼침 행(details·요인 내역)은 예외 — 내용만큼 자란다.
 */
export const TABLE_ROW_H = 32;
/**
 * 호출 종류 표 "종류" 칸의 최소 폭 — 이름(예: "저자 신원 확인·프로필" 11자 × FS[0] 13)이 한 글자씩 꺾이지 않는 폭.
 * 좁은 폭에서는 표 틀(kt-frame)이 가로로 스크롤하고 페이지는 넘치지 않는다(실화면 확인 2026-12-06: 460에서 한 글자씩 꺾임).
 */
export const KIND_NAME_MIN_W = 144;

// ── 인박스(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §3) ───────────────────────────────────────
// 레일 폭은 RAIL_W(위 앱 공통), 레일 줄 높이·수 칸은 홈 판단 대기와 같은 값(PENDING_ROW_H·PENDING_COUNT_W — 같은 흐름 목록을 두 화면이
// 같은 모양으로). 2단 분기는 TWO_COL_MIN_W(960 — 아래면 레일이 위 가로 칩 줄). CSS(globals.css .inbox-*)가 같은 숫자를 적고
// tests/inbox/rail-render.test.tsx가 대조한다.

// ── 지도 폴드 레이아웃(2026-10-23 지도 UX 스펙 §3) ─────────────────────────────────────────────────
// 분기 셋: ≥ 960 데스크톱(지금 그대로) · 600~959 펼침(캔버스 전폭 + 위 칩 줄 + 아래 시트) · < 600 커버(칩 줄 가로 스크롤).
// 기준 뷰포트: 펼침 821×1049 @2.25(폴드 8 실측) · 커버 460×730(가정 — 미실측). 터치 기기 UA는 서버부터 터치 레이아웃이고,
// 데스크톱에서 검수할 때는 `/graph?layout=touch`가 폭과 무관하게 같은 레이아웃을 낸다.
/** 지도 오른쪽 카드 폭(데스크톱 — 계보·출처 카드 공용 CardShell). 카드가 열리면 관측 기록 줄이 이만큼 비켜 선다. */
export const GRAPH_CARD_W = 320;
/** 펼침(터치) 상한 — 이 폭 이하면 터치 레이아웃. TWO_COL_MIN_W 960의 바로 아래(앱의 "두 칸/한 칸" 분기와 같은 경계). */
export const GRAPH_TOUCH_MAX_W = 959;
/** 커버 상한 — 이 폭 이하면 칩 줄이 가로 스크롤. */
export const GRAPH_COVER_MAX_W = 599;
/** 터치 타깃 한 변 — Apple HIG 44pt(손가락 표적). 칩·시트 손잡이의 누르는 영역(보이는 칩은 TABLE_ROW_H 32, 누르는 영역이 44). */
export const TOUCH_TARGET = 44;
/** /status/jobs 시안 막대(position:fixed — 줄이 바뀌면 묶음마다 최대 두 줄 · 둘이면 네 줄)가 가리지 않게 페이지 맨 아래에 비워 둘 높이: 막대 4줄 + 막대 아래·위 여백. 시안을 걷으면 같이 지운다. */
export const VARIANT_BAR_RESERVE = TOUCH_TARGET * 4 + PAGE_PAD * 2;
/** 아래 시트 half·full 높이(지도 영역 높이의 %) — §3.3 "half 50% · full 90%"(full도 위 10%는 지도가 보인다). peek은 TABLE_ROW_H×3. */
export const SHEET_HALF_PCT = 50;
export const SHEET_FULL_PCT = 90;
/** 시트 손잡이 띠 높이(보이는 부분) — 1:3:4의 블록 간격. 누르는 영역은 위로 TOUCH_TARGET까지 지도 쪽에 늘린다(보이지 않음). */
export const SHEET_HANDLE_H = GAP.block;
/** 별빛 띠(지도 UX §10 — 시안) 치수: 그림 높이(보통 표 행 4 · 드묾 2 · 시트 full 8) · 연도 줄(누르면 그 해를 펼친다) ·
 *  왼쪽 인용 눈금 칸 · 오른쪽 여백(안드로이드 가장자리 뒤로 제스처와 다투지 않게) · 위쪽 색인 줄(빛실이 닿는 곳). */
export const STRIP_PLOT_H = TABLE_ROW_H * 4;
export const STRIP_PLOT_H_SPARSE = TABLE_ROW_H * 2;
export const STRIP_PLOT_H_FULL = TABLE_ROW_H * 8;
export const STRIP_AXIS_H = GAP.block;
export const STRIP_GUTTER_W = GAP.column;
export const STRIP_EDGE_W = GAP.column;
export const STRIP_INDEX_H = GAP.inner;
/** 같은 빛 줄(연도 줄 아래 한 줄) 높이 · 하늘 시간 자보다 오래된 서재 밖 토대를 모으는 왼쪽 띠 폭. */
export const STRIP_LANE_H = GAP.block;
export const STRIP_BAND_W = GAP.block;
