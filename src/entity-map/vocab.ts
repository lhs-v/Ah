/**
 * 엔티티 지도 어휘 정본(스펙 §2 vocab · E4·E5·E8·E14·E15 · §3 배치) — **순수 상수 모듈, import 0개**.
 *
 * 왜 여기 한 벌인가: 문턱(기관 2·저자 3)·선 선택(노드당 2 ∪ 전체 2N)은 §1 탐침으로 잰 값이고, 상자 크기·반복 횟수·
 * 전환 타이밍은 서버 배치(time-layout·force-layout·hull)와 클라 그리기(entity-map-client·entity-map-ui)가 같은 숫자를
 * 봐야 좌표와 애니메이션이 어긋나지 않는다. 다른 파일에 숫자를 다시 적지 않는다.
 * 왜 import 0인가: "use client" 파일(entity-map-ui·legend·client)이 이 모듈을 읽는다 — 서버 모듈이 끌려오면 안 된다.
 */

// ── 노드 문턱(E4) — "그 외"는 상한 없는 전체 목록이라 상수가 없다 ──
/** 기관 렌즈 노드 문턱(편수). 실측 ≥2편 22개. 프로필 편입 문턱(schema INSTITUTION_ENTITY_MIN_PAPERS = 3)과
 *  **뜻이 다른 독립 값**이다 — 지도 노드는 2편부터 보이고, 검증기 프로필은 3편부터 쓴다(같게 맞추지 않는다). */
export const INST_MIN_PAPERS = 2;
/** 저자 렌즈 노드 문턱(편수). 실측 ≥3편 113명. schema AUTHOR_ENTITY_MIN_PAPERS와 **같은 뜻의 사본**(import 0 규율) —
 *  tests/entity-map/build.test.ts가 같은 값을 핀한다. */
export const AUTHOR_MIN_PAPERS = 3;

// ── 선 선택(E5) ──
/** 노드마다 weight 상위 k(유출·유입 각각 — 무방향 공저는 맞닿은 선 전체에서 k). */
export const EDGE_TOPK_PER_NODE = 2;
/** 전체 상한 = 이 배수 × 노드 수(종류별). */
export const EDGE_GLOBAL_FACTOR = 2;
/** 응답에 싣는 숨은 선 = 노드당 weight 상위 이만큼(유출·유입 각각 — 공저는 맞닿은 선) · shown·이동은 항상 싣는다.
 *  호버 강조·카드 상위 목록(CARD_TOP)의 재료다. 저자 렌즈 후보 전부(1만여 개·근거째)는 5MB라 자른다. */
export const HOVER_EDGES_PER_NODE = 6;
/** 노드마다 싣는 `서재 안에서 오간 인용` 줄 수(EntityNode.citeRelations) — 사람 보기 카드 상위 PEOPLE_TOP_N(graph/people-lens.ts)과 **같은 뜻의 사본**
 *  (import 0 규율 — 같은 값은 tests/entity-map/build.test.ts가 지킨다). 선(하중 · 잘림)과 따로 확정 인용 전부에서 센다(2026-11-26). */
export const CITE_RELATIONS_PER_NODE = 5;
/** 엣지 굵기 상한·하한(px, 굵기 = 1 + √count). */
export const EDGE_W_MAX = 8;
export const EDGE_W_MIN = 1;
/** 비강조 엣지 굵기 상한(px) — 강조(선택·호버 이웃·ego)는 EDGE_W_MAX까지. 잉크 양을 줄여 선이 배경으로 물러나게. */
export const EDGE_W_MAX_DIM = 4;

// ── 껍질(E8) ──
/** 껍질을 그리는(그리고 관계 배치에서 자석을 거는) 최소 멤버 수. */
export const HULL_MIN_MEMBERS = 3;
/** 멤버 원을 이만큼(px) 키운 뒤 볼록 껍질을 뜬다. */
export const HULL_PAD = 18;
/** 멤버 원 하나를 대신하는 방향 점 개수(8방향). */
export const HULL_DIRS = 8;
/** 껍질 꼭짓점을 둥글리는 호의 반지름(px) — 꼭짓점마다 HULL_ARC_POINTS개 점으로 근사. */
export const HULL_ROUND = 6;
export const HULL_ARC_POINTS = 4;
/** 멤버가 원 하나뿐일 때 원을 근사하는 점 개수. */
export const HULL_CIRCLE_POINTS = 16;

// ── 라벨(E14) ──
/** 충돌 기반 라벨 배치(placeLabels) — 라벨 상자 여유(px, 상자끼리·노드 원과) · 노드 원 여유(px, 반지름에 더한다). */
export const LABEL_BOX_PAD = 3;
export const LABEL_NODE_PAD = 2;
/** 화면 반지름이 이보다 작으면 라벨·비율 링 생략(px). */
export const LABEL_MIN_R = 6;

// ── 배치 상자·반복(§3) ──
export const MAP_W = 1200;
export const MAP_H = 720;
export const MAP_PAD = 60;
/** 관계 배치 반복 횟수(고정 — 결정론). */
export const FORCE_ITER = 300;
/** 충돌 패스 반복 횟수 — 시간축 세로 밀어내기 · 관계 배치 끝의 충돌·여백 패스 공통. */
export const COLLIDE_ITER = 50;
/** 노드 여백(지도 단위 — 기준 뷰포트에서 ≈ 화면 px). 두 원의 최소 중심 거리 = NODE_OVERLAP_RATIO·(rᵢ+rⱼ) + 2·NODE_MARGIN. */
export const NODE_MARGIN = 8;
/** 반지름 합에 곱하는 겹침 비율(Gephi Noverlap ratio 1.2). */
export const NODE_OVERLAP_RATIO = 1.2;
/** 관계 배치 스프링의 쉼 길이(px). */
export const FORCE_L0 = 140;
/** 척력 상수(힘 = FORCE_REPULSE / d²) · 한 쌍이 한 회차에 내는 힘 상한(px). */
export const FORCE_REPULSE = 6000;
export const FORCE_REPULSE_MAX = 40;
/** 스프링 계수(힘 = FORCE_SPRING · norm · (d − L0)). */
export const FORCE_SPRING = 0.08;
/** 중심 중력 계수(약하게 — 발산 방지). */
export const FORCE_GRAVITY = 0.005;
/** 테두리 되밀기 계수 — 상자 [MAP_PAD, W−PAD]×[MAP_PAD, H−PAD] 밖으로 나간 거리 × 이 값(반복 중, 마지막 하드 클램프 전). */
export const FORCE_EDGE_PUSH = 0.1;
/** 그룹 무게중심 자석 계수(저자 렌즈 hullGroup). */
export const FORCE_MAGNET = 0.3;
/** 한 회차 이동 폭 상한(px) — 회차마다 선형으로 0까지 식는다. */
export const FORCE_STEP_MAX = 24;

// ── 전환·인터랙션 타이밍(ms, E15) ──
export const T_EDGE_FADE = 200;
export const T_MOVE = 700;
/** 노드당 이동 지연(정렬 순) · 지연 상한. */
export const T_STAGGER = 5;
export const T_STAGGER_MAX = 200;
export const T_CROSSFADE = 300;
export const T_SLIDER_FADE = 250;
export const T_HOVER = 150;

// ── 흐림(E9·호버) ──
export const DIM_NONNEIGHBOR = 0.3;
export const DIM_OUT_OF_RANGE = 0.15;

// ── ego 포커스 뷰(E3) — 화면용 임시 좌표(원래 배치는 그대로) ──
/** 동심원 간격(px, 지도 좌표) — 반지름 = EGO_RING_STEP × (단계 + 1). */
export const EGO_RING_STEP = 110;
/** 동심원 단계 수 — 이웃을 weight 순위로 이만큼 나눈다(강할수록 안쪽). */
export const EGO_RINGS = 3;
/** 같은 원 위 이웃 최소 간격(px, 원호 길이) — 각도 밀어내기 문턱(라디안 = EGO_MIN_GAP / 반지름). */
export const EGO_MIN_GAP = 26;

// ── 카드 ──
/** 카드의 인용·이동/공저 상위 목록 길이. */
export const CARD_TOP = 5;

// ── 클라 그리기·범례(Task 7·8 소비). 색은 EDGE_INK 하나뿐이고 새 색이 아니다. ──
/** 엣지 잉크 — src/app/graph/graph3-client.tsx paintSpiralEdge의 상시 잉크(크림, 같은 파일 LEGEND.ambient)
 *  "rgba(235,225,200,1)" 사본. 계보 인용 선과 같은 중립 톤이라 앵커 색 노드와 부딪히지 않는다(스펙 §4). */
export const EDGE_INK = "rgba(235,225,200,1)";
export const EDGE_ALPHA_BASE = 0.15;   // 비강조 엣지 알파(시인성 묶음 — 0.35는 선이 글자를 먹었다)
export const EDGE_ALPHA_HI = 0.9;      // 강조(선택·호버 이웃) 엣지 알파
export const EDGE_DASH = 4;            // 점선 dash = gap(px)
export const RING_W = 2.5;             // 앵커 비율 링·선택 링·활동 막대 두께(px)
export const SPAN_BAR_ALPHA = 0.35;    // 활동 막대 알파
export const HULL_ALPHA = 0.75;        // 껍질 윤곽선 알파
export const HULL_LINE_W = 2;          // 껍질 윤곽선 굵기(px)
export const GRID_ALPHA = 0.6;         // 연도 격자선 알파(색은 --border)
export const LABEL_FONT_PX = 12;       // 캔버스 라벨 글자 크기(12px 미만은 대부분 너무 작다 — Datawrapper)
export const LABEL_MAX_PX = 110;       // 라벨 말줄임 폭(px, measureText 기준 — 한글·라틴 공평. 전체 이름은 카드)
export const LABEL_PAD_PX = 4;         // 라벨·노드 간격
export const LABEL_HALO_W = 3;         // 라벨 후광(strokeText, 배경색 --bg) 굵기(px) — 한쪽 1.5 ≤ 글자의 ¼(Mapbox)
export const HULL_LABEL_HALO_W = 4;    // 껍질 라벨 후광 굵기(px)
export const LABEL_HALO_ALPHA = 0.85;  // 후광 알파
export const LABEL_TOP_SHARE = 0.1;    // 편수 상위 비율 — 굵은(600) 라벨(최소 1개)
export const LABEL_DIM_INK = 0.7;      // 나머지(400) 라벨 잉크 알파 — 위계 2단(Datawrapper)
export const YEAR_LABEL_GAP_PX = 40;   // 연도 라벨 최소 간격(좁으면 n년마다)
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 8;
export const ZOOM_STEP = 1.1;          // 휠 한 칸 배율
export const DRAG_PX = 3;              // 클릭/드래그 구분 문턱(px)
export const MIN_PAPERS_MAX = 10;      // 문턱 슬라이더 상한(편)
export const HIST_H = 28;              // 연도 히스토그램 높이(px)
export const FIT_INSET_LEFT = 8;       // 맞춤 상자 왼쪽 틈(px) — 컨트롤 창 오른쪽 끝(폭은 DOM에서 잰다)부터 이만큼 띄워 지도를 맞춘다

// ── 기준 뷰포트(CSS px, 사용자 결정 2026-09-25) — 모든 px 상수는 이 기준. 캔버스 ≈ 창 − 컨트롤 창 260px ──
export const REF_VIEWPORT = { w: 1440, h: 900 };  // 데스크톱 기준(지도 단위 1 ≈ 화면 1px)
export const MIN_VIEWPORT = { w: 1024, h: 700 };  // 최소 지원
