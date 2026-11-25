"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import type { Graph2, G2Node } from "@/graph/query2";
import {
  lineageChain, fireLinkKind, fireEdges,
  tickLevels, type Pt,
} from "@/graph/view3";
import {
  makeRadialScale, coreRadius, jitterPhase, jitterAt, edgeLod, spiralPath,
  buildSectors, assignAngles, matchNodes, dockItems,
  sectorTaskKey, sectorTaskSlug, MISC_TASK,
  R_CORE, R_MAX, type Jitter, TIME_SCALES, type TimeScale,
} from "@/graph/singularity";
import { buildVenueLanes } from "@/graph/venue-lanes";
import {
  venueSky, laneLabelSpots, placeAtSpots, axisMarks, venueStageOf, venueListRows, streamEdgeYAt, hash01, gasSplitOf,
  VENUE_SKY_W, VENUE_SKY_H, VENUE_GAS_H, VENUE_GAS_GAP, type SpotAsk, type ScreenRect, type SkyBand,
} from "@/graph/venue-sky";
import { nodeRadiusByCitations } from "@/graph/force-config";
import { relaxAngles, starClearance, starsNear } from "@/graph/star-spread";
import { buildSectorsLegacy, assignAnglesLegacy } from "@/graph/sector-legacy"; // 시안 비교용 — `겹침 개선`을 끈 쪽(새 배치를 고르면 지운다)
import {
  alignRightRot, composeCamera, elasticCenter, flightOf, keepInRect, minZoomFor, panLimit, rotationMs, stayPut, uprightRot, zoomFlight,
  baseOf, boxFitZoom, boxCamera, boxPanRange, elasticInRange, clampToRange, starsFit,
  type BaseStar, type Box, type Camera, type ViewRect,
} from "@/graph/camera-compose";
import { nowT, type StripLine } from "@/graph/starlight-strip";
import { StarlightStrip, StarlightBarcode, stripBlockHeight, type StripGeom, type StripSelf, type StripPeerLine } from "./starlight-strip";
import type { StripExtras, StripFoundation } from "@/graph/strip-extras";
import { NONE_SLUG, UNPUBLISHED } from "@/insights/venue-constants"; // 클라 안전 상수(§9 — DB 계층 무의존)
import { buildVenueCard } from "@/insights/venue-card";
import { loadProgress } from "@/viewer/reading-store";
import {
  FIND_COPY, GRAPH_MODE_COPY, LAYOUT_MODES, MAP_GROUP, MAP_GROUP_HELP, OVERLAY_COPY, VENUE_COPY, type GraphMode, type LayoutMode,
} from "@/graph/mode-copy";
import { bySkyOrder, citationAnchorOrder, skyOrderNotice } from "@/graph/anchor-order";
import {
  anchorFitText, findCountText, findLeadText, foundTotalText, hiddenRelationsText, orderFound, stepFound, type FindPart,
} from "@/graph/find-context";
import type { SkyOrderView } from "@/anchors/sky-order-store";
import { fmtDayKo, fmtYmd } from "@/app/format-time";
import {
  journalHref, lensOrder, revisitsOfPaper, sessionOfPaper, type JournalLens, type LensSession,
} from "@/graph/journal-lens";
import { KIND_GLYPH, KIND_NAME } from "@/journal/glyphs";
import {
  MOTION, motionOf, REPLAY_TOTAL_MS, BG_ROT_RATE, SCENE_ROT_RATE, TOUR_STEP_MIN_MS, TOUR_TICK_MS,
  CAM_DWELL_MS, CAM_TOUR_MIN_MS, CAM_TOUR_MAX_MS, CAM_TOUR_MS_PER_SPAN, CAM_ROT_RAD_PER_MS, CAM_SNAP_MS, TOUR_ENTRY_IDLE_MS,
  STRIP_BEAM_DELAY_MS, STRIP_BEAM_MS, VENUE_PATH_FLOW_MS,
  EASE_CAMERA, EASE_STANDARD, EASE_STANDARD_CSS, LONG_PRESS, stepFade, newStepFade, type StepFade,
} from "@/graph/motion";
import { recentCiters, headingFrom, radialHeading, topShareOf } from "@/graph/comet-heading";
import { COMET_RULES, pickComets, type CometRule } from "@/graph/comet-rise"; // 혜성 기준(지도 UX §11 — 규모 대비 성장률 · 비교용 `?comets=velocity`)
import {
  constellationTitle, buildConstellation, constellationTree, constellationStep, pickNameSpot, trimSegment, placeLabels,
  type ConstellationTree, type LabelRect,
} from "@/graph/constellation";
import { tourReducer, tourInit, tourOrder, tourTimes, tourLook } from "@/graph/tour";
import {
  ZOOM_Z2, zoomStageOf, LABEL_TOP_PER_ANCHOR, HOME_VIEW_FRAC,
  CAM_K_MAX, CAM_COMPOSE_K_MAX, CAM_KEEP_RATIO, CAM_ROT_KEEP, CAM_FIT_MARGIN_PX, CAM_PAD_PX, CAM_PAN_VIEW_SHARE, LIGHT_SIZE_REF_ZOOM, lightSizeMul,
  NEBULA_STAGE_ALPHA, NEBULA_ALPHA_MAX, NEBULA_GRID, NEBULA_SIGMA_FRAC, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD,
  spikeThresholds, spikeTier,
  COMET_BREATH_AMP, COMET_BREATH_LONGS, COMET_ION_LEN_BASE, COMET_ION_LEN_SPEED, COMET_ION_ALPHA,
  COMET_LEN_MAX_DIAM, COMET_TAIL_MIN_PX,
  DUST_TILE, DUST_PER_LAYER, PARALLAX_LAYERS, VIGNETTE_ALPHA, VIGNETTE_INNER,
  CONSTELLATION_DIM_ALPHA, CONSTELLATION_NAME_ALPHA, CONSTELLATION_NAME_TRACKING, CONSTELLATION_NAME_RULE_ALPHA, CONSTELLATION_NAME_RULE_W,
  CONSTELLATION_END_GAP,
  RIPPLE_RADIUS, RIPPLE_ALPHA, RIPPLE_W, FALL_GLOW_RADIUS, FALL_GLOW_ALPHA, FALL_GLOW_FLASH, FALL_RING_RADIUS, FALL_RING_ALPHA,
  CORE_BAND_ALPHA, CORE_BAND_WIDTH, CORE_BAND_RADIUS, CORE_BAND_SPEED, EDGE_FLOW_DASH, LABEL_HALO_ALPHA, LABEL_HALO_W,
  CAMERA_ARC_BEND,
  LIGHT_OUTER_R, LIGHT_OUTER_ALPHA, LIGHT_SKY_TINT, LIGHT_CST_LINE_W, LIGHT_CST_LINE_ALPHA, LIGHT_CST_GLOW_W, LIGHT_CST_GLOW_ALPHA,
  LIGHT_COMET_LEN_MUL,
  STRIP_ALIGN_TOL, STRIP_THREAD_ALPHA, STRIP_GLINT_R, STRIP_DENSITY_GAIN, LIGHT_CORE_R, LIGHT_MID_R,
  VENUE_Z1_RATIO, VENUE_Z2_RATIO, VENUE_K_MIN_FRAC, VENUE_PAD_PX, VENUE_LANE_K_MUL, VENUE_NAME_FIT, VENUE_STAR_STAGE_K, VENUE_GAS_STAR_K,
  VENUE_GLOW_ALPHA_MAX, VENUE_GLOW_SIGMA_FRAC, VENUE_GAS_ALPHA_MAX, VENUE_GAS_SIGMA_FRAC, VENUE_GAS_STAGE_ALPHA, VENUE_GAS_INK, VENUE_GLOW_INK,
  VENUE_LANE_STAGE_K, VENUE_LANE_CORE_INSET, VENUE_LANE_CORE_ALPHA, VENUE_END_FADE, VENUE_PATH_W, VENUE_PATH_ALPHA, VENUE_PATH_BEAD_R,
} from "@/graph/fx-scale";
import { bakeNebula, type NebulaBake, type NebulaStar } from "@/graph/nebula";
import { nebulaTint, mixHex, coldestHue, anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorStarStyle, isResidualHue } from "@/app/anchor-star";
import { ANCHOR_RESIDUAL_RING_PX, ANCHOR_LABEL_GLOW_PX } from "@/graph/fx-scale";
import { BIBLIO_ONLY_LEGEND } from "@/papers/no-pdf";
import { createStarSprites, drawLight, drawStar, scintillation } from "./star-render";
import { drawSatellites, satInkOf } from "./satellite-render";
import { drawCometTail, createCometSprites, createCometDustTrails } from "./comet-render";
import { BottomSheet, sheetHeight, type SheetStage } from "./bottom-sheet";
import { authorLabel } from "@/graph/authors-format";
import { LineageCard, type CardEntry } from "./lineage-card";
import { VenueDetailCard, VenueSimpleCard, VenueList } from "./venue-card";
import { SAT_COLOR, satOrbitPeriodMs } from "./satellite-encoding";
import { cometColor } from "./comet-color";
import { topAreaLabels, showsAreaKey, areaCountsFromNodes, type AreaCount } from "@/graph/area-legend";
import { RESIDUAL_ANCHOR, ANCHOR_HUES } from "@/anchors/palette"; // 순수 상수(클라 번들 안전 — 잔여 키·이름·색 한 벌)
import { AnchorLegend } from "./anchor-legend";
import { EntityMapClient } from "./entity-map-client"; // 엔티티 지도(T9) — mode === "entity" 조기 반환에서만 렌더
import { parseEntityUrl } from "./entity-map-ui";
import type { EntityMap, Lens as PeopleLens } from "@/entity-map/types";
import { entityStars, pickEntity } from "@/graph/people-lens";
import { PeopleList, PeopleCard, MovesList, MovesCard, type PeopleLensKey } from "./people-view";
import {
  MOVES_VIEW_DEFAULT, MOVE_ARROW_ALPHA, MOVE_ARROW_HEAD_L, MOVE_ARROW_HEAD_W, MOVE_ARROW_LINE_W, MOVE_MARK_LEN,
  bowedCurve, groupKeyFor, parseMovesView, pickOf, skyOf, writeMovesView, type MovesView,
} from "./moves-lens";
import { cmpStr } from "@/lib/cmp";
import { eulreul } from "@/lib/ko-particle";
import { BTN, BTN_SM, GROUP_DIVIDER, PANEL, PANEL_INK, SEG_ON_BG, seg, toggle } from "./panel-style";
import { apiCall } from "@/app/api-call";
import { FS, FS_BADGE, GAP, ROW_BAR_ALPHA, GRAPH_TOUCH_MAX_W, GRAPH_COVER_MAX_W, GRAPH_CARD_W, TOUCH_TARGET, TABLE_ROW_H, SHEET_HANDLE_H } from "@/app/home/home-scale";

/** "내 시간"(일지 2묶음) 렌즈가 없을 때 — 세션 0(그룹 자체를 그리지 않는다). */
const EMPTY_LENS: JournalLens = { sessions: [] };
/** 관측 기록 영역(지도 UX §1) — 컨트롤 창(PANEL left·width) 오른쪽 캔버스 폭 안의 위 가운데. 새 치수 없음(창 기하 + GAP). */
const RECORD_REGION: CSSProperties = {
  position: "absolute", zIndex: 3, top: GAP.inner, right: GAP.inner,
  left: (PANEL.left as number) + (PANEL.width as number) + GAP.inner,
  display: "flex", flexDirection: "column", alignItems: "center", pointerEvents: "none",
};
/** 관측 기록 한 줄(§1) — 일지 두루마리 한 행의 활자: `[글리프] [질문] · n편(· 다시 본 n)` + `왜` 한 줄(muted), 아래 1px 괘선.
 *  배경 = --bg 알파 0.7(판독용 — 채운 배너 아님), 강조색 없음. 교체 = 현재 줄 위로 나감 · 다음 줄 아래서 들어옴(SHORT·표준 이징),
 *  움직임 줄이기면 MICRO 페이드만. `out`이면 나가는 줄(겹쳐 그린다 — 포인터 없음). */
function RecordRow({ s, onMap, out, dur, reduced, onClick, journalHref: href }: {
  s: LensSession; onMap: number; out?: boolean; dur: number; reduced: boolean; onClick?: () => void; journalHref: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.animate !== "function") return;
    const move = reduced ? [] : [out ? "translateY(-100%)" : "translateY(100%)", "translateY(0)"];
    const frames: Keyframe[] = out
      ? [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: reduced ? "none" : "translateY(-100%)" }]
      : [{ opacity: 0, transform: move[0] ?? "none" }, { opacity: 1, transform: "translateY(0)" }];
    el.animate(frames, { duration: dur, easing: EASE_STANDARD_CSS, fill: "forwards" });
  }, [out, dur, reduced]);
  return (
    <div
      ref={ref}
      onClick={out ? undefined : onClick}
      style={{
        position: out ? "absolute" : "relative", top: 0, left: 0, right: 0, pointerEvents: out ? "none" : "auto",
        cursor: "pointer", boxSizing: "border-box", padding: `${GAP.inner / 2}px ${GAP.inner}px`,
        background: "color-mix(in srgb, var(--bg) 70%, transparent)", borderBottom: "1px solid var(--border)",
        lineHeight: 1.4, whiteSpace: "nowrap", overflow: "hidden",
      }}
      title="누르면 이 질문을 고정 — 고정 중에 누르면 질문 목록"
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, fontSize: FS[0], color: "var(--text)" }}>
        <span style={{ flex: "0 0 auto" }} title={KIND_NAME[s.kind]}>{KIND_GLYPH[s.kind]}</span>
        <span style={{ flex: "0 1 auto", overflow: "hidden", textOverflow: "ellipsis" }}>{s.label}</span>
        <span style={{ flex: "0 0 auto", fontSize: FS_BADGE, color: "var(--muted)" }}>
          · {onMap}편{s.revisitIds.length > 0 ? ` · 다시 본 ${s.revisitIds.length}` : ""}
        </span>
        <a
          href={href}
          onClick={(e) => e.stopPropagation()}
          style={{ flex: "0 0 auto", marginLeft: "auto", fontSize: FS_BADGE, color: "var(--link)", textDecoration: "none" }}
          title="관측 일지에서 이 세션 행 열기"
        >
          일지 →
        </a>
      </div>
      {s.why && (
        <div style={{ fontSize: FS_BADGE, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis" }}>{s.why}</div>
      )}
    </div>
  );
}
/** 혜성 방향 계산용 인용자 좌표 버퍼 — 혜성마다 비우고 재사용. */
const cometPts: { x: number; y: number }[] = [];
/** 다시 본 별 점선 원 굵기(화면 px) = 일지 두루마리 별 획(journal-ui STROKE = FS_BADGE/8) — 일지와 같은 규약. */
const LENS_STROKE = FS_BADGE / 8;
// TODO(시연 제거): 인용 속도 실측이 생기면 삭제 — `?comets=demo` 별 혜성 시연(지도 연출 4묶음 B): 편수 · 정규화 속도 간격(1.0·0.8·…).
const COMET_DEMO_N = 6;
const COMET_DEMO_NORM_STEP = 0.2;
// 시안 비교(지도 UX §14 시간 축, 2026-11-25) — 지도 왼쪽 아래 고르기 줄의 글자. 정식이 되면 지운다.
const TIME_SCALE_COPY: Record<TimeScale, { label: string; title: string }> = {
  power: { label: "지금", title: "지금 — 해마다 같은 폭에 옛날을 조금 눌렀다(t^1.35). 최근 몇 년에 논문이 몰리면 바깥 띠가 붐빈다" },
  log: { label: "로그 나이", title: "로그 나이 — 최근일수록 넓고 옛날일수록 촘촘하다(나이의 로그). 서재가 바뀌어도 자리가 흔들리지 않는다" },
  even: { label: "편수 균등", title: "편수 균등 — 고리 넓이 = 그 사이 논문 수. 빈 띠가 없지만 링 간격이 서재를 따라 바뀐다" },
};
// 시안 비교(지도 UX §11 혜성 기준, 2026-11-18) — 지도 왼쪽 아래 고르기 줄의 글자. 정식이 되면 지운다.
const COMET_RULE_COPY: Record<CometRule, { label: string; title: string }> = {
  rise: { label: "성장률", title: "규모 대비 성장률 — 주당 새 인용 ÷ (인용 수 + 50)이 2% 이상인 논문 전부(최근 4주 안에 한 번에 크게 뛴 수 보정이 있으면 뺀다)" },
  velocity: { label: "예전 인용 속도", title: "예전 기준 — 인용 속도(주당) 상위 20%(비교용 · 11-18까지 기본)" },
};

// ── 폴드 터치 레이아웃(지도 UX 스펙 §3 — 폭 600~959·터치 UA, 데스크톱 검수는 `?layout=touch`) ─────────────────────
/** 폴드 근처 줄에 보이는 별 수 상한(겹침 개선 2026-11-07). */
const NEARBY_MAX = 5;
/** 칩 줄 높이(§3.2) — 표 행 + 요소 간격. 보이는 칩은 TABLE_ROW_H, 누르는 영역은 TOUCH_TARGET(줄 아래로 4px 넘친다 — 투명). */
const CHIP_ROW_H = TABLE_ROW_H + GAP.inner;
/** 칩 줄·검색 줄 배경 — `--bg` 알파 0.85, 블러 없음(§3.2). 지도가 비쳐 보인다. */
const CHIP_ROW_BG = "color-mix(in srgb, var(--bg) 85%, transparent)";
/** 폴드 지도 틀 — 데스크톱 틀 + 길게 누름이 글자 선택·콜아웃을 띄우지 않게. */
const TOUCH_WRAP: CSSProperties = { flex: 1, position: "relative", userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" };
/** 터치 칩(§3.2): 누르는 영역 TOUCH_TARGET(44) 투명 버튼 + 안의 보이는 칩(seg 스타일, 높이 TABLE_ROW_H). */
function TouchChip({ on, onClick, label, children }: { on: boolean; onClick: () => void; label?: string; children: React.ReactNode }) {
  return (
    <button
      type="button" onClick={onClick} aria-label={label} aria-pressed={on} title={label}
      style={{
        flex: "0 0 auto", minWidth: TOUCH_TARGET, height: TOUCH_TARGET, padding: 0, margin: 0, background: "none", border: "none",
        cursor: "pointer", pointerEvents: "auto", display: "flex", alignItems: "flex-start",
        touchAction: "manipulation", // 연속 탭이 브라우저 두 번 탭 확대로 새지 않게
      }}
    >
      <span
        style={{
          ...seg(on), flex: "1 0 auto", height: TABLE_ROW_H, minHeight: 0, marginTop: GAP.inner / 2, padding: `0 ${GAP.inner}px`,
          display: "flex", alignItems: "center", justifyContent: "center", boxSizing: "border-box", whiteSpace: "nowrap",
        }}
      >
        {children}
      </span>
    </button>
  );
}
/** 컨트롤 창 틀 — 데스크톱은 지금 창(PANEL) 그대로, 터치는 같은 내용을 아래 시트(half 고정)에 싣는다(§3.2 `필터`). */
function ControlFrame({ touch, open, onClose, reduced, children }: {
  touch: boolean; open: boolean; onClose: () => void; reduced: boolean; children: React.ReactNode;
}) {
  if (!touch) return <div style={PANEL /* 엔티티 지도 창과 같은 창 — maxHeight·스크롤로 낮은 뷰포트에서 하단이 잘리지 않는다(감사 A78) */}>{children}</div>;
  return (
    <BottomSheet open={open} stage="half" stages={["half"]} onStage={() => {}} onClose={onClose} reduced={reduced} label="필터">
      <div style={{ color: PANEL.color, fontSize: PANEL.fontSize, lineHeight: PANEL.lineHeight, padding: `0 ${GAP.inner * 2}px ${GAP.inner * 2}px` }}>
        {children}
      </div>
    </BottomSheet>
  );
}
/** 검색 아이콘(돋보기) — currentColor 선만(새 색 없음). */
const SEARCH_ICON = (
  <svg width={FS[0]} height={FS[0]} viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth={2}>
    <circle cx={7} cy={7} r={5} /><path d="M11 11l4 4" />
  </svg>
);

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

// 역할색: 조상 금(뿌리)·후손 청록(가지) — 분야 팔레트와 불겹침 유지(Multimodal은 #e07aa8로 재배정됨).
// 금은 이정표 제거(2026-07-13 동결)로 조상 전용이 됐다 — "금 = 영향의 과거 방향" 단일 의미.
const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", anc: "#ffd166", desc: "#4ececb" };
/** 코어 그라데이션 끝 = C.bg(#0b0e1a)의 알파 0(새 색 아님) — 코어는 "가장자리 없는 어두운 방사 그라데이션"(§2 눈금 없는 하늘). */
const CORE_EDGE_CLEAR = "rgba(11,14,26,0)";

// 혜성 범례 견본색(comet-color 단일 원천) — 이온 꼬리 머리 쪽과 같은 알파(fx-scale COMET_ION_ALPHA).
const COMET_HEAD = cometColor(COMET_ION_ALPHA);

// ── 범례(G-2b, V-7): 외워야 하던 인코딩을 컨트롤 창 하단 접이식으로. 키마다 원천이 다르므로 구분해 둔다:
//    · 렌더 리터럴 사본(ambient·sibling·stub) — 렌더 코드와 동일 리터럴, 이중화 시 여기만 갱신.
//    · 렌더 파생(sat·comet) — satellite-encoding·comet-color의 상수를 그대로 참조하므로 사본이 아니다.
//    · 대표 견본(lane) — 파생도 사본도 아니다. 실제 레인색은 출처별 venueLaneRGB가 만드는 회색 계단이고
//      이 값은 그 대역을 대표하는 별개 색이다(범례가 색이 아니라 "레인=출처"를 가르치는 줄이라 무해).
//    G-1: 위성 3색 키(satRepo·satModel·satDataset)를 sat 1키로 반납 — 구분은 모양(disc·square·ring)이 진다. ──
const LEGEND = {
  ambient: "rgba(235,225,200,1)",  // paintSpiralEdge 상시 잉크(크림)
  sibling: "rgba(255,255,255,1)",  // paintSpiralEdge 형제선(백)
  sat: SAT_COLOR,                  // 위성 3종 공통 무채 고명도(satellite-encoding 단일 원천)
  lane: "#cbd2ea",                 // 레인 견본 = 대표 밝은 회청(실제 레인색은 출처별 venueLaneRGB — drawVenueStreams)
  stub: "rgba(140,152,190,0.9)",   // 스텁 윤곽원(muted)
  comet: COMET_HEAD,               // 혜성 이온 꼬리 머리색 — 렌더와 같은 상수(사본 아님) · 위성 꼬리 견본은 sat(같은 SAT_COLOR)
} as const;

/** 범례 한 줄 — [견본][설명]. kind로 견본 형태(점·선·사각·윤곽원) 분기 — 위성 모양 3종과 1:1.
 *  kind="none"은 견본 없이 슬롯만 유지한다(색·모양으로 요약할 수 없는 인코딩 설명 줄 — 라벨 정렬 불변).
 *  색을 안 쓰는 줄이 무의미한 색 키를 차용하지 않도록 color를 타입에서 배제한다. */
type LegendRowProps = { label: string } & (
  | { kind: "none"; color?: never }
  | { kind?: "dot" | "line" | "ring" | "square" | "anchor" | "hollow"; color: string }
);
function LegendRow(props: LegendRowProps) {
  // 앵커 줄 = 지도 별과 같은 작은 별 점(anchorInks 정본 · 잔여는 빈 고리 — 11-14 "계보 왼쪽 앵커가 그대로") · hollow = 서지만 있는 별(속이 빈 옅은 별)
  if (props.kind === "anchor" || props.kind === "hollow") {
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ flex: "0 0 14px", display: "flex", justifyContent: "center" }}><AnchorStar hue={props.color} size={9} hollow={props.kind === "hollow"} /></span>
        <span>{props.label}</span>
      </div>
    );
  }
  const swatch: CSSProperties =
    props.kind === "none"
      ? {}
      : props.kind === "line"
        ? { width: 14, height: 0, borderTop: `2px solid ${props.color}`, alignSelf: "center" }
        : props.kind === "ring"
          // border-box: 테두리가 9×9 밖에 붙으면 외곽이 12px이 된다(전역 box-sizing 리셋 없음).
          //   점·사각 견본은 9px이라 ring 두 줄(HF 데이터셋·스텁)만 커져, 범례가 인코딩에 없는
          //   "윤곽 원 = 큰 마크"라는 크기 단서를 가르친다 — lineage-card satDotForm과 같은 처방.
          ? { width: 9, height: 9, borderRadius: "50%", border: `1.5px solid ${props.color}`, boxSizing: "border-box" }
          : props.kind === "square"
            ? { width: 9, height: 9, borderRadius: 2, background: props.color }
            : { width: 9, height: 9, borderRadius: "50%", background: props.color };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ flex: "0 0 14px", display: "flex", justifyContent: "center" }}><span style={swatch} /></span>
      <span>{props.label}</span>
    </div>
  );
}

/** 범례 패널(V-7) — 기본 접힘(<details> — secondary-row 접이식 문법 재사용). 배치별로 무의미한 항목 숨김:
 *  출처=물줄기·별·앵커색 + 점화색 / 계보=점화·엣지·노드·위성·스텁·혜성(지도 UX §4.2). 겹쳐 보기 `혜성과 빛살`을 끄면 그 줄도 뺀다.
 *  G-1: 마지막 절 = 앵커색 키(출처에서만 — 계보는 왼쪽 창 `앵커만` 칩이 이미 키다, showsAreaKey). 줄 순서 = 하늘의 앵커 순서(지도 보기 구조 2026-11-18 —
 *  areas는 layout.areaOrder 순으로 온다) · 앵커는 6개 상한이라 모두 적는다(옛 편수 상위 3 + 그 외 접기는 도넛 아래 라벨만 쓴다). */
function LegendPanel({ mode, areas, venueFieldColor, cometsDemo = false, cometRule = "rise", cometsOn = true, gasSplit = null, bibliographyOnly = 0 }: {
  mode: string; areas: AreaCount[]; venueFieldColor: boolean; cometsDemo?: boolean; cometRule?: CometRule; cometsOn?: boolean;
  /** 출처 은하수 가스 안 별의 확인 결과 수(v8.8 — 출처 없음 · 출처 못 정함 · 아직 찾아보지 않음). 가스가 없으면 null. */
  gasSplit?: { none: number; unsure: number; unchecked: number } | null;
  /** 지도 위 서지만 있는 별 수(2026-11-25) — 있을 때만 범례 줄(계보·출처 모두). */
  bibliographyOnly?: number;
}) {
  const venue = mode === "venue";
  // 칩 행과 달리 읽기 전용(클릭 없음) — 앵커만 거르기는 왼쪽 창 칩이 한다.
  const areaKey = showsAreaKey(mode, venueFieldColor) ? areas.filter((a) => a.count > 0) : null;
  return (
    <details style={{ marginTop: 6, fontSize: FS_BADGE, color: "var(--muted)" }}>
      <summary style={{ cursor: "pointer", listStyle: "revert" }}>범례</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 3, marginTop: 5, lineHeight: 1.5 }}>
        <LegendRow kind="line" color={C.anc} label="금 = 조상(과거로 · 이 논문이 인용)" />
        <LegendRow kind="line" color={C.desc} label="청록 = 후손(미래로 · 이 논문을 인용)" />
        {venue ? (
          <>
            {/* 출처 은하수(§13): 물줄기 · 가스 · 빛줄기 · 가로(시간 자) — 말은 mode-copy VENUE_COPY 정본과 같은 뜻 */}
            <LegendRow kind="line" color={LEGEND.lane} label="물줄기 = 학회·저널(두께 = 그해 편수)" />
            <LegendRow color={LEGEND.sibling} label="별 = 논문(앵커색 켜고 끄기)" />
            <LegendRow color={VENUE_GAS_INK} label="아래 가스 = 아직 게재 전(arXiv) — 가스 안 별은 흐리게" />
            {/* 가스 안 별의 확인 결과(v8.8 · 2026-11-19) — 못 정한 별을 "출처 없음"과 한 덩어리로 세지 않는다(실렸을 수 있다). */}
            {gasSplit && <LegendRow kind="none" label={VENUE_COPY.gasLegend(gasSplit)} />}
            <LegendRow kind="line" color={VENUE_GLOW_INK} label="빛줄기 = arXiv에 먼저 나오고 해를 넘겨 실린 논문(가스 → 물줄기)" />
            <LegendRow kind="none" label="가로 = 발표 시기(별이 많은 달은 넓게 — 눈금 사이가 해마다 다르다)" />
          </>
        ) : (
          <>
            <LegendRow kind="line" color={LEGEND.ambient} label="크림 선 = 상시 인용" />
            <LegendRow kind="line" color={LEGEND.sibling} label="백색 선 = 형제(점화 중 계보 내부 결속)" />
            {/* 노드 채움색은 Area hue(drawHue = n.anchorHue)라 단일 견본이 존재할 수 없다 — 이 줄은
                색이 아니라 크기·밝기 축을 가르치므로 견본을 비운다(구 구현은 형제선 백색을 차용해
                바로 아래 위성 disc 견본과 붙어 판독이 어려웠다). */}
            {/* 별 = 점광원: 크기 대신 번짐 · 위성은 모양 셋 + 종류마다 궤도가 다르다. */}
            <LegendRow kind="none" label="별 번짐(넓이·밝기) = 피인용 · 바깥 빛 = 영향력 인용" />
            {cometsOn && <LegendRow kind="none" label="빛살 = 영향력 인용 상위(길수록 위)" />}
            <LegendRow color={LEGEND.sat} label="위성 채운 원 = 공식 레포(크기=stars) · 안쪽 궤도" />
            <LegendRow kind="square" color={LEGEND.sat} label="위성 사각 = HF 모델 · 중간 궤도(반대로 돎)" />
            <LegendRow kind="ring" color={LEGEND.sat} label="위성 윤곽 원 = HF 데이터셋 · 바깥 궤도" />
            {/* 위성 ring과 형태가 겹치므로 판별자를 문구로 명시한다. **크기는 판별자가 될 수 없다** —
                스텁은 그래프 단위(sr=5 → 화면 5·globalScale)라 축소하면 줄고, 위성은 피벗 이하에서
                화면 고정(SAT_BASE_RAD 3.2)이라 안 줄어든다. gs<0.64에서 크기 관계가 뒤집히는데
                지도 전체 보기가 gs≈0.55라 일상 구간이다. 뒤집히지 않는 판별자는 **자리**다:
                스텁은 노드 자체(라벨을 달고 배치 좌표를 차지), 위성은 노드를 도는 궤도 점. */}
            <LegendRow color={LEGEND.stub} label="코어 없는 옅은 빛(노드 자리) = 코퍼스 밖(스텁)" />
            {/* 혜성 2묶음: 속도 둘을 살짝 갈라 보인다 — 인용 급증은 별 자체가 혜성(머리·꼬리), 레포 스타 급증은 레포 위성 뒤 짧은 무채 꼬리. */}
            {/* 혜성 기준(§11): 성장률 기준이면 혜성이 말하는 것이 "급증"이 아니라 "제 규모보다 빨리 는다"다. */}
            {cometsOn && <LegendRow kind="line" color={LEGEND.comet} label={`혜성(코마·꼬리) = ${cometRule === "velocity" ? "인용 급증" : "규모 대비 인용 성장"}(머리가 최근 인용 쪽)${cometsDemo ? " (시연)" : ""}`} />}
            {cometsOn && <LegendRow kind="line" color={LEGEND.sat} label="위성 꼬리 = 레포 스타 급증" />}
          </>
        )}
        {/* 서지만 있는 별(2026-11-25 — 본문 PDF가 없는 논문): 속이 빈 옅은 별. 지도에 있을 때만(계보·출처 같은 줄 — 같은 그리기). 견본은 별 색이 앵커마다라
            대표 밝은 회청(LEGEND.lane — 앵커 색이 아니다) 빈 고리 + 옅음(AnchorStar hollow). */}
        {bibliographyOnly > 0 && <LegendRow kind="hollow" color={LEGEND.lane} label={`${BIBLIO_ONLY_LEGEND} · ${bibliographyOnly}편`} />}
        {/* 앵커색 키(G-1 → 2026-11-18): 하늘의 앵커 순서로 모두(앵커는 ANCHOR_MAX 6 상한이라 범례가 자라지 않는다 — 옛 "편수 상위 3 + 그 외"는
            Area가 계속 늘던 시절의 접기였다). 줄마다 편수. */}
        {areaKey && areaKey.length > 0 && (
          <>
            <div style={{ marginTop: 3, opacity: 0.75 }}>앵커색</div>
            {areaKey.map((a) => (
              <LegendRow key={a.key ?? a.name} kind="anchor" color={a.hue} label={`${a.name} · ${a.count}편`} />
            ))}
          </>
        )}
      </div>
    </details>
  );
}
const LAST_VISIT_KEY = "g3:lastVisit";
/** 하늘의 앵커 자리 바뀜 알림을 닫은 그 바뀜(SkyOrderView.change.at) — 보는 사람의 편의(지도 보기 구조 §4.6). */
const SKY_SEEN_KEY = "g3:skyOrderSeen";
const FIRE_MS = 700; // 4악장 안무 총 길이 (스펙 §7)

// (출처 은하수의 좌표계 — 띠 폭·두께·가스 두께 — 는 venue-sky.ts가 정한다: VENUE_SKY_W·VENUE_SKY_H·VENUE_GAS_H. 배치와 렌더가 그 한 벌을 쓴다.)

// E-2 §1.2: force 상시 시뮬레이션 폐지 — 위치=정보 고정. 배치는 useMemo 1회 계산·fx/fy 고정.
// 좌표 캐시(g3:coords)도 폐지 — 결정적 배치라 재방문 안정성이 캐시 없이 보장된다.
// 앵커 묶음 §3: 상위 그룹 = 1순위 앵커(키 anchorId · 잔여 RESIDUAL_ANCHOR.key, 항상 최후미) — 키·이름·색은 palette 한 벌(순수 import, 사본 없음).
// 렌더 가시 노드 술어(F-1 §6.6 ①): 지도에 실제 보이는 것 = active 실물 논문 + 스텁.
//   renderData·검색(matchNodes 대상)·비계보 사전 배치가 공유 — "보이는 것들의 관계 공간" 단일 문법.
//   (shelved·pending_entry가 검색에 잡히면 보이지 않는 노드를 선택·점화하는 유령 상태가 생긴다 — 07-16 검토.)
const isVisibleNode = (n: G2Node) => n.kind === "stub" || (n.kind === "paper" && n.mapStatus === "active");
// 도크 점의 결정적 소요동(§6.6 ③): id 해시 → ±3px. 정렬 격자가 아닌 "흩어져 머무는" 느낌,
//   같은 논문은 항상 같은 자리(위치=정보 고정 문법의 축소판).
const driftOf = (id: string): { dx: number; dy: number } => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return { dx: ((h & 0xff) / 255 - 0.5) * 6, dy: (((h >> 8) & 0xff) / 255 - 0.5) * 6 };
};
// 라운드 사각 경로(도크 공간·티커) — ctx.roundRect 미지원 브라우저 폴백 포함.
const rrPath = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") { ctx.roundRect(x, y, w, h, r); return; }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};
// 회전 3층(§1 회전 상수표): 배경·코어 0.8°/s 상시, 장면 2°/min(8s 유휴 후 시작·포인터 진입 600ms ease-out 정지).
// 0.5°/min은 체감 불가라 2°/min 상향(사용자 07-15) — 여전히 판독 방해 없는 초저속.
// 회전 속도·유휴 판정은 시간 정본 motion.ts(§4.1)로 옮겼다 — 값 그대로(BG_ROT_RATE·SCENE_ROT_RATE import).
const SCENE_IDLE_MS = MOTION.IDLE;   // 마지막 상호작용 후 장면 회전 시작까지(관측 기록 순회와 같은 유휴 기준)
const SCENE_EASE_MS = MOTION.MEDIUM; // 포인터 진입 시 각속도 0으로 감속

// 악장별 등장 임계 + 페이드 폭 (하드 컷 금지 — 임계 후 짧은 구간 선형 알파, 추가요구 4)
// (구 T_COHORT 3악장은 동시대 면제 제거(사용자 07-15)로 폐지 — 조상·후손 2악장만.)
const T_ANC = 0.15, T_DESC = 0.35, FADE = 0.15;
// 임계 t에서 시작해 FADE 구간 선형으로 0→1
const gate = (phase: number, t: number) => Math.max(0, Math.min(1, (phase - t) / FADE));

// 세대(깊이) 감쇠 — 인덱스 = 세대-1. 점화 깊이 1 고정(07-16)이라 실사용은 인덱스 0(=1)뿐이지만,
// 렌더 소비부(깊이 맵 문법)의 안정성을 위해 테이블·클램프는 유지한다(깊이 재도입 시 재활성).
const GEN_DECAY = [1, 0.7, 0.45, 0.25] as const;
// 세대 시차 안무 — 세대 g의 노드 점등 시작 = 악장 임계 + (g-1)·STEP(움직임 줄이기 경로 — 평소엔 점화 파동 스태거가 대신). 깊이 1에선 단일 창.
const GEN_STEP = 0.06;
// 깊이 인덱스 안전 헬퍼 — GEN_DECAY 접근 단일 지점.
const genDecay = (depth: number) => GEN_DECAY[Math.max(0, Math.min(GEN_DECAY.length - 1, depth - 1))];


// L2 개별 나선 간선(E-2 §1.3): spiralPath 2차 베지어를 SPIRAL_SEG로 샘플해 꼬리→머리 알파 그라데이션으로 스트로크.
// s=citing(바깥·꼬리), t=cited(안·머리). 알파: 상시 0.06→0.40(감광 07-16)·역할/형제 0.15→0.75. 두께 0.6+0.5*grade.
// role(fire 참여)이면 역할색(금/청)·알파 승격, 아니면 상시 잉크색. progress<1이면 앞(꼬리)에서부터 노출.
const SPIRAL_SEG = 16;
const bezier2 = (p0: number, p1: number, p2: number, u: number) => {
  const m = 1 - u;
  return m * m * p0 + 2 * m * u * p1 + u * u * p2;
};
function paintSpiralEdge(
  ctx: CanvasRenderingContext2D,
  s: Pt, t: Pt, globalScale: number,
  o: { grade: number; role?: "anc" | "desc" | null; progress?: number; dashPhase?: number | null; alphaScale?: number; promoted?: boolean; sibling?: boolean },
) {
  const { c } = spiralPath(s, t);
  const grade = Math.max(1, Math.min(3, o.grade));
  const width = (0.6 + 0.5 * grade) / globalScale;
  // 색: role(점화 사슬)=금/청, 형제(점화 중 계보 내부 결속·사용자 07-15)=백색, 그 외 상시=크림.
  const color = o.role ? (o.role === "anc" ? C.anc : C.desc) : o.sibling ? "rgba(255,255,255,1)" : "rgba(235,225,200,1)";
  const upto = o.progress == null ? 1 : Math.max(0, Math.min(1, o.progress));
  if (upto <= 0) return;
  const aScale = o.alphaScale ?? 1;
  // 감광(사용자 07-16 "상세 줌 곡선이 너무 밝다"): 상시(비역할·비형제) 잉크만 0.15→0.75 에서
  //   0.06→0.40 으로. role(점화 금/청)·sibling(형제 백색)은 종전 그라데이션 유지 — 점화 가독성 불변.
  const keepBright = !!o.role || !!o.sibling;
  // 알파 범위: 상시 0.15→0.75. role(점화)은 상단 승격, 호버/드래그 승격은 0.8 상한.
  const aTail = keepBright ? 0.15 : 0.06;
  const aHeadBase = keepBright ? 0.75 : 0.4;
  const aHead = o.promoted ? 0.85 : aHeadBase;
  ctx.save();
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  if (o.dashPhase != null) {
    ctx.setLineDash([6 / globalScale, 6 / globalScale]);
    ctx.lineDashOffset = o.dashPhase / globalScale;
  }
  // 샘플 점 사전계산 후 구간별 알파 스트로크(꼬리→머리). 곡선 그라데이션을 다중 스트로크로 근사.
  let px = s.x, py = s.y;
  for (let i = 1; i <= SPIRAL_SEG; i++) {
    const u = (i / SPIRAL_SEG) * upto;
    const x = bezier2(s.x, c.x, t.x, u);
    const y = bezier2(s.y, c.y, t.y, u);
    const a = aTail + (aHead - aTail) * (i / SPIRAL_SEG);
    ctx.globalAlpha = (o.role ? Math.min(1, a + 0.2) : a) * aScale;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(x, y);
    ctx.stroke();
    px = x; py = y;
  }
  ctx.restore();
}

export default function Graph3Client({ graph, skyOrder, initialConcept, initialFocusId, arrive, journal, initialSessionId, layoutTouch = false, cometsDemo = false, cometRuleDefault = "rise", cometSwitch = false, spreadDefault = true, guidedDefault = true, stripDefault = true, peopleDefault = true, timeScaleDefault = "power", timeScaleSwitch = false }: {
  graph: Graph2; initialFocusId?: string; arrive?: boolean;
  /** 하늘의 앵커 순서(src/anchors/sky-order-store.ts — 서버가 정해 싣는다). 하늘 칸·앵커 칩·범례·사람 목록 절이 이 한 순서를 쓴다. 없으면 같은 함수로 여기서 센다. */
  skyOrder?: SkyOrderView;
  /** /graph?concept=<slug> — 개념 찾기(그 개념을 쓴 별만 켠다). 서버가 이름을 풀어 싣는다. */
  initialConcept?: { slug: string; name: string };
  /** 관측 일지 렌즈(일지 2묶음) — 서버가 loadJournal → toLens로 싣는다. 관측 기록 순회·별자리·질문 목록의 재료. */
  journal?: JournalLens;
  /** /graph?session=sN — 그 질문을 고정(pinned) 상태로 진입(별자리·기록 줄). */
  initialSessionId?: string;
  /** `?layout=touch`(지도 UX 스펙 §3 — 데스크톱 검수용) 또는 터치 기기 UA(서버 판정 §3.1) — 폭과 무관하게 터치 레이아웃으로 첫 렌더부터(SSR 포함).
   *  커버(< 600)만 마운트 후 폭으로 가른다. 없으면 폭 분기. */
  layoutTouch?: boolean;
  /** TODO(시연 제거): 인용 속도 실측이 생기면 삭제 — `?comets=demo`(지도 연출 4묶음 B) 별 혜성 시연. */
  cometsDemo?: boolean;
  /** 혜성 기준(지도 UX §11, 2026-11-18): 처음 고를 기준 — 기본 rise(규모 대비 성장률 주 2% 이상), 비교용 `?comets=velocity`(예전 인용 속도). */
  cometRuleDefault?: CometRule;
  /** 시안 비교(§11): `?comets=`가 있으면(demo 말고) 지도에 혜성 기준 고르기를 띄운다 — 재로드 없이 바로 바꾼다. 정식이 되면 지운다. */
  cometSwitch?: boolean;
  /** 시안 비교(2026-11-07 겹침 개선): 처음 켜 둘지 — `?spread=0`이면 끈 채로 연다. 화면의 `겹침 개선`으로 바로 바꾼다. 새 배치를 고르면 지운다. */
  spreadDefault?: boolean;
  /** 시안 비교(지도 UX §9 구도 카메라): 처음 켜 둘지 — `?cam=0`이면 끈 채로 연다. 화면의 `구도`로 바로 바꾼다. 정식이 되면 지운다. */
  guidedDefault?: boolean;
  /** 시안 비교(지도 UX §10 별빛 띠): 처음 켜 둘지 — `?strip=0`이면 끈 채로 연다. 화면의 `별빛 띠`로 바로 바꾼다. 정식이 되면 지운다. */
  stripDefault?: boolean;
  /** 사람 보기(엔티티 지도 스펙 §9 · 11-15 기관·저자 리뉴얼 시안) — false(?people=0)면 `기관·저자`가 옛 엔티티 지도를 연다(비교용). */
  peopleDefault?: boolean;
  /** 시안 비교(지도 UX §14 시간 축, 2026-11-25): 처음 고를 규칙 — 기본 power(지금), `?tscale=log`(로그 나이)·`?tscale=even`(편수 균등). */
  timeScaleDefault?: TimeScale;
  /** 시안 비교(§14): `?tscale=`가 있으면 지도에 시간 축 고르기를 띄운다 — 재로드 없이 바로 바꾼다. 정식이 되면 지운다. */
  timeScaleSwitch?: boolean;
}) {
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);
  const [selected, setSelected] = useState<G2Node | null>(null);
  // ── 폴드 터치 레이아웃(§3.1 분기): ?layout=touch = 강제 터치. 없으면 window.innerWidth로 판정(리사이즈 반응).
  //   SSR·첫 렌더는 데스크톱 가정(강제면 터치) → 마운트 후 교체. 커버(< 600)는 칩 줄 가로 스크롤만 다르다.
  const [layoutW, setLayoutW] = useState<"desktop" | "touch" | "cover">(layoutTouch ? "touch" : "desktop");
  useEffect(() => {
    const read = () => {
      const w = window.innerWidth;
      setLayoutW(w <= GRAPH_COVER_MAX_W ? "cover" : layoutTouch || w <= GRAPH_TOUCH_MAX_W ? "touch" : "desktop");
    };
    read();
    window.addEventListener("resize", read);
    return () => window.removeEventListener("resize", read);
  }, [layoutTouch]);
  const touchLayout = layoutW !== "desktop";
  const coverLayout = layoutW === "cover";
  const touchLayoutRef = useRef(touchLayout); // 캔버스 콜백(위성 히트 버퍼)용 최신값
  touchLayoutRef.current = touchLayout;
  const [searchOpen, setSearchOpen] = useState(false);  // 칩 줄 검색 아이콘 → 입력칸이 줄 아래로
  const [filterOpen, setFilterOpen] = useState(false);  // `필터` 칩 → 아래 시트(half)
  const [sheetStage, setSheetStage] = useState<SheetStage>("peek"); // 노드 시트 단계
  const [sheetFocus, setSheetFocus] = useState<"resources" | null>(null); // 위성 탭으로 연 peek = 자원 줄
  // 겹침 개선(2026-11-07): 켜면 칸 폭 비례·끌림은 순서로·각도 미세 완화·가장 가까운 별 고르기. 끄면 이전 방식(시안 비교).
  const [spreadOn, setSpreadOn] = useState(spreadDefault);
  // 혜성 기준(지도 UX §11): 성장률(기본) · 예전 인용 속도(비교용). `?comets=`가 있을 때만 화면에서 바꾼다.
  const [cometRule, setCometRule] = useState<CometRule>(cometRuleDefault);
  // 시간 축(지도 UX §14 — 시안): 지금 · 로그 나이 · 편수 균등. `?tscale=`가 있을 때만 화면에서 바꾼다.
  const [timeScale, setTimeScale] = useState<TimeScale>(timeScaleDefault);
  // 겹쳐 보기 `혜성과 빛살`(지도 보기 구조 2026-11-18 §4.2 — 기본 켬, 전엔 끄는 손잡이 없이 늘 켜짐): 끄면 별 혜성·위성 꼬리·빛살을 그리지 않는다.
  const [cometsOn, setCometsOn] = useState(true);
  // 구도 카메라(지도 UX §9 — 시안): 켜면 줌 범위·고무줄 경계 · 머물면 구도 · 별자리 구도 · 관심 기준 인용선 · 별 크기 고정. 끄면 지금 방식.
  const [guidedOn, setGuidedOn] = useState(guidedDefault);
  // 별빛 띠(지도 UX §10 — 시안): 별을 옮기지 않고 빛을 가져온다 — 누른 별의 서재 안 관계가 시트(폴드)·아래 독(데스크톱)의 띠로 모인다.
  //   읽는 선 = 지도의 그 별까지 빛실 + 반짝 고리 + 시간 고리. `가 보기` = 망원경이 그 별로(돌지 않고). 끄면 지금 방식(위로 세우는 구도).
  const [stripOn, setStripOn] = useState(stripDefault);
  const stripOnRef = useRef(stripOn);
  stripOnRef.current = stripOn;
  const [stripReadId, setStripReadId] = useState<string | null>(null);
  const stripReadIdRef = useRef(stripReadId);
  stripReadIdRef.current = stripReadId;
  const [cameFromId, setCameFromId] = useState<string | null>(null);
  const goingRef = useRef(false);   // 가 보기로 고른 다음 선택 — 방금 온 별을 남긴다
  const beamAtRef = useRef(0);      // 빛줄기 시작 시각(performance.now) — 0이면 없음
  const stripGeomRef = useRef<StripGeom | null>(null);   // 시트 half·full의 띠 또는 데스크톱 독
  const barcodeGeomRef = useRef<StripGeom | null>(null); // 폴드 peek 손잡이 줄무늬
  const onStripGeom = useCallback((g: StripGeom | null) => { stripGeomRef.current = g; }, []);
  const onBarcodeGeom = useCallback((g: StripGeom | null) => { barcodeGeomRef.current = g; }, []);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number } | null>(null); // 줌 하한 계산용 — post 층이 크기가 바뀔 때만 적는다
  // 폴드: 방금 탭한 자리 근처의 별 — 가까운 순. 고른 별이 이 안에 있을 때만 근처 줄을 보인다(다른 경로로 고르면 자동으로 숨는다).
  const [nearbyGroup, setNearbyGroup] = useState<string[]>([]);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null); // 마우스 호버의 가장 가까운 별 판정용
  const suppressTapRef = useRef(false); // 길게 누름 직후 따라오는 클릭(라이브러리 pointerup) 한 번 삼키기
  const pressRef = useRef<{ id: number; x: number; y: number; timer: number; moved: boolean; fired: boolean } | null>(null);
  const touchPointersRef = useRef(new Set<number>()); // 화면에 닿은 손가락(둘 이상 = 핀치 — 탭·길게 누름 아님)
  const satHitsRef = useRef<{ id: string; x: number; y: number; rad: number }[]>([]); // 이번 프레임 위성 자리(그래프 좌표, 터치만)
  const selectedRef = useRef(selected); // 키 핸들러(Esc) 클로저에서 최신 선택 참조(스테일 방지 — modeRef 동형)
  selectedRef.current = selected;
  const venueSelKeyRef = useRef<string | null>(null); // Esc 클로저용 최신 venueSelKey(레인 키) 참조(선언 위치는 §Task7, 여기서 ref만 미리 선언)
  // 클릭 안무 진행도(0→1). 캔버스 콜백에서만 읽히므로 state가 아닌 ref — 60fps setFirePhase 리렌더 제거.
  // 애니메이션 중 리페인트는 autoPauseRedraw={false}가 보장(선택 열림+비reduced일 때).
  const firePhaseRef = useRef(1);
  // 호버 0악장(§3.5): state — 리렌더→캔버스 접근자 갱신→리페인트 체인(호버는 저빈도라 리렌더 허용).
  const [hoverId, setHoverId] = useState<string | null>(null);
  // 점화 계보 깊이 = 1 고정(사용자 07-16): 깊이 2+는 내린(shelved) 논문을 "보이지 않는 다리"로 건너
  //   점화할 수 있어 정보 훼손 여지가 있었다 — 깊이 개념 자체를 제거(구 1~4 세그먼트·+/- 단축키 폐지).
  const FIRE_DEPTH = 1;
  // §3.4 외부 진입 점화 가드: 최초 1회만 점화 — 이후 사용자 조작(클릭·선택 변경)을 방해하지 않는다.
  const focusFiredRef = useRef(false);
  // E-3 §Task 10 ?task= 격리·센터링 가드: 최초 1회(렌즈 "지도에서 이 섹터" 왕복).
  const taskFiredRef = useRef(false);

  // 전역 도구 상태
  const [query, setQuery] = useState("");
  // (E-2 폐기: 연결 깊이 슬라이더·연대 브러시·레인 범례 필터 — 점화 캐스케이드·지평선 슬라이더·Area 격리가 각각 대체.)

  // reduced-motion: 안무·흐름 대시 전체 스킵 판단에 재사용 (렌더의 autoPauseRedraw에도 필요해 상태로)
  const [reducedMotion] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );
  // 시간 표(§4.1) — 움직임 줄이기면 MICRO 외 0.
  const mo = useMemo(() => motionOf(reducedMotion), [reducedMotion]);

  // 성장 칩·신생 글로우: 읽기=초기화자 / 쓰기=useEffect 1회 (strict mode 이중 호출 안전 — C-2 검증 패턴)
  const [lastVisit] = useState<number>(() =>
    typeof window === "undefined" ? 0 : Number(localStorage.getItem(LAST_VISIT_KEY) ?? 0),
  );
  useEffect(() => {
    localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
  }, []);

  // 단축키 Esc: 점화 해제(카드 닫힘, 2026-07-15) + venue 레인 카드 닫기(상호 배타, 07-19).
  //   (구 +/- 깊이는 07-16, 구 G 계보만·Shift 비교는 07-17d 사용자 결정으로 폐지 — 점화 여운이 계보 강조를 전담.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "Escape") {
        // 사람 보기(§9): 논문 카드가 없을 때 Esc = 고른 기관·사람 해제(목록으로) — 논문 카드가 있으면 그것부터 닫는다.
        if (!selectedRef.current && peopleSelRef.current) setPeopleSel(null);
        // 오간 사람(§9.6): 고른 사람 → 무리 → 목록 순으로 한 단계씩 푼다.
        if (!selectedRef.current && movesSelRef.current) setMovesView((v) => (v.who ? { ...v, who: null } : { ...v, grp: null }));
        if (selectedRef.current) setSelected(null);
        if (venueSelKeyRef.current) setVenueSelKey(null); // venue 레인 선택(named·minor·unpublished) Esc로 해제(상호 배타)
      }
    };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); };
  }, []); // setVenueSelKey는 useState 안정 참조 — deps 불필요. venueSelKeyRef는 ref라 마찬가지.
  const growth = useMemo(() => {
    if (lastVisit === 0) return null;
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.createdAtMs > lastVisit).length;
    return papers > 0 ? { papers } : null;
  }, [graph, lastVisit]);

  // 코퍼스 연도 범위(눈금·스케일 하한/상한). maxYear=최대 데이터연도+1(프런티어 동형 — 기존 교훈).
  const corpusYearRange = useMemo((): [number, number] => {
    let min = Infinity, max = -Infinity;
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.t == null) continue;
      const y = Math.floor(n.t);
      if (y < min) min = y;
      if (y > max) max = y;
    }
    if (!isFinite(min)) return [2013, 2027];
    return [min, max + 1];
  }, [graph]);
  const [minYear, maxYear] = corpusYearRange;
  // 시간 축 시안(§14)의 재료 — 코퍼스 연도 범위와 같은 노드(논문·시기 있음)의 발표 시기. 편수 균등만 읽는다.
  const scaleYears = useMemo(
    () => graph.nodes.filter((n) => n.kind === "paper" && n.t != null).map((n) => n.t as number),
    [graph],
  );
  const scaleOpts = useMemo(() => ({ mode: timeScale, years: scaleYears }), [timeScale, scaleYears]);

  // 사건의 지평선(§1.7·Task 7): 기본 minYear. 슬라이더·코어 핸들·URL(?h=)로 조정.
  //   초기값은 null(=minYear)로 두고 URL ?h=는 마운트 후 effect에서 1회 시딩 — SSR/CSR 동일 렌더 보장(하이드레이션 안전).
  const [horizon, setHorizon] = useState<number | null>(null);
  const horizonSeededRef = useRef(false);
  // horizon 유효 범위 클램프 [minYear, maxYear-1](스케일과 동일 규약). null이면 minYear.
  const clampHorizon = (h: number) => Math.min(Math.max(Math.round(h), minYear), maxYear - 1);
  const effectiveHorizon = horizon == null ? minYear : clampHorizon(horizon);

  // ?h= 최초 시딩: 마운트 후 1회 URL에서 읽어 초기 지평선 복원(?focus= 진입 패턴과 대칭, 하이드레이션 후).
  useEffect(() => {
    if (horizonSeededRef.current) return;
    horizonSeededRef.current = true;
    const h = new URLSearchParams(window.location.search).get("h");
    const n = h != null ? Number(h) : NaN;
    if (Number.isFinite(n)) setHorizon(n);
  }, []);

  // ?h= URL 동기화: horizon 변경 시 replaceState(히스토리 오염 없이 새로고침 복원 가능). minYear면 파라미터 제거.
  //   시딩 전(마운트 직후)엔 스킵 — 초기 effect가 URL을 지우는 경쟁 방지.
  useEffect(() => {
    if (!horizonSeededRef.current) return;
    const url = new URL(window.location.href);
    if (effectiveHorizon <= minYear) url.searchParams.delete("h");
    else url.searchParams.set("h", String(effectiveHorizon));
    window.history.replaceState(null, "", url.toString());
  }, [effectiveHorizon, minYear]);

  // ── 지평선 전이(§1.7 Task 7 Step 2) ──
  // radial→layout.pos는 horizon 의존 useMemo라 반지름이 스냅한다. 매끄러운 흡수/방출/재정규화를 위해
  // 프레임 루프가 그린 마지막 반지름(renderRadiusRef)을 from으로 잡고, horizon 변경 시 전이를 시작한다.
  //   • 흡수(visible→absorbed): 800ms 각도 유지·반지름→R_CORE*0.6 나선 lerp 후 비표시.
  //   • 방출(absorbed→visible): 역재생 — R_CORE*0.6에서 시작해 800ms로 제 반지름 진입.
  //   • 잔여(visible→visible): 400ms 반지름 lerp(각도 불변).
  // renderRadiusRef: 프레임 루프가 매 프레임 쓰는 마지막 렌더 반지름·흡수상태(전이 from 소스).
  // 흡수 여부를 여기 저장하는 이유 — effect는 커밋 후 실행이라 radial 클로저는 이미 새 horizon이다.
  // 마지막 페인트 상태(진짜 이전 상태)를 프레임 루프에서 보존해야 흡수/방출을 정확히 판정할 수 있다.
  const renderRadiusRef = useRef<Map<string, { r: number; absorbed: boolean }>>(new Map());
  const horizonTransitionRef = useRef<{ start: number; from: Map<string, { r: number; absorbed: boolean }> } | null>(null);
  const prevHorizonRef = useRef(effectiveHorizon);
  const ABSORB_MS = 800, RENORM_MS = 400, CORE_SINK = 0.6; // 흡수/방출 800ms·재정규화 400ms·침몰 반지름 배율
  useEffect(() => {
    if (prevHorizonRef.current === effectiveHorizon) return;
    prevHorizonRef.current = effectiveHorizon;
    // W1-D19: reduced-motion 명시 가드 — 지금까지는 "틱 미가동이라 전이가 안 그려짐"에 우연 의존했다.
    if (reducedMotion) { horizonTransitionRef.current = null; return; }
    // from = 직전 프레임의 렌더 반지름·흡수상태 스냅샷(복사). layout은 이 커밋에서 새 radial로 이미 재계산됨.
    horizonTransitionRef.current = { start: performance.now(), from: new Map(renderRadiusRef.current) };
  }, [effectiveHorizon, reducedMotion]);

  // 파워 압축 반지름 스케일(§1.1): makeRadialScale(horizon). 링·노드·간선이 공유하는 단일 반지름 원천.
  // 구 makeTimeToRadius(등면적 sqrt)를 대체 — 위치=정보 고정 문법으로 통일.
  const radial = useMemo(
    () => makeRadialScale({ minYear, maxYear, horizon: effectiveHorizon, ...scaleOpts }),
    [minYear, maxYear, effectiveHorizon, scaleOpts],
  );
  // 연→반지름(무날짜/absorbed 폴백은 호출부에서 처리). 링·눈금·시대 띠가 소비.
  const radiusOfYear = (y: number) => radial.radius(y);
  // 시간 축 시안(§14) 고르기 줄 머리 — 최근 4년(데이터 마지막 해 포함 넷)의 논문 몫과 하늘 면적 몫. 보이는(흡수 안 된) 논문만 센다.
  const recentShare = useMemo(() => {
    const cut = maxYear - 4; // maxYear = 데이터 마지막 해 + 1
    const vis = scaleYears.filter((t) => !radial.isAbsorbed(t));
    const papers = vis.length ? Math.round((100 * vis.filter((t) => t >= cut).length) / vis.length) : 0;
    const area = Math.round((100 * (R_MAX ** 2 - radial.radius(cut) ** 2)) / (R_MAX ** 2 - R_CORE ** 2));
    return { papers, area };
  }, [radial, scaleYears, maxYear]);
  // (구 radiusOfT 헬퍼는 유일 소비자였던 유령 소환 제거(07-16)와 함께 삭제 — 월값 배치는 layout이 전담.)
  // (구 코어 가장자리 드래그(§1.7 Task 7 — yearOfRadius 역산 포함)는 07-16 사용자 검수로 제거:
  //  보이지 않는 ±14px 히트 링이 코어 부근의 팬·클릭을 상시 가로채고 pointerdown 즉시 지평선을
  //  점프시키는 "정체불명 충돌"의 원인. 지평선 조절은 컨트롤 창 슬라이더로 단일화.)

  // ── 고정 배치(§1.1): 섹터(CWC Area·Task) + 바리센트릭 족보 각도. useMemo 1회 계산·불변. ──
  // horizon 변화는 반지름만 바꾸므로 각도 계산(layout)은 graph에만 의존(전이 시 각도 안정 = 멘탈맵 보존).
  const anglePlan = useMemo(() => {
    // F-1 §6.6 ①: 레이아웃(섹터 폭·seriation·족보 각도)은 active 논문만으로 계산 — 지도는 "보이는 것들의
    //   관계" 공간. 내린(shelved)·미입장(pending_entry) 논문은 공간에서 빠져 자리를 재배분한다.
    //   mapStatus 변경으로 이 useMemo가 재계산되면 프레임 루프가 남은 노드를 400ms lerp로 새 배치에 이앙.
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    // 앵커 묶음 §3: 상위 그룹 = 1순위 앵커. 그룹 **키**는 anchorId(잔여 = RESIDUAL_ANCHOR.key — 판정 R17: 이름이 같은
    //   개념·태스크 앵커가 한 섹터로 합쳐지지 않게), 화면 글자는 areaNameOf(키)·색은 areaHueOf(키)로 읽는다.
    //   소섹터 = (그룹 키, CWC Task) 쌍(sectorTaskKey) — 소속이 논문별 임베딩 계산이라 한 태스크의 논문이 여러 앵커에
    //   흩어질 수 있고, 태스크 단독 키면 "첫 노드의 앵커"가 태스크 전체를 가져가 섹터 = 앵커가 깨진다.
    // 1) task 집계: 소섹터 키 → {areaName = 그룹 키, count}. slug 없으면 가상 태스크 _misc.
    const taskMap = new Map<string, { areaName: string; count: number }>();
    const taskOfNode = new Map<string, string>(); // nodeId → 소섹터 키(가상 포함)
    const areaByNode = new Map<string, string>();  // nodeId → 그룹 키
    // 그룹 키 → 이름·색(노드가 든 anchorName·anchorHue). 잔여는 처음부터 palette 한 벌로 채운다.
    const areaMeta = new Map<string, { name: string; hue: string }>([
      [RESIDUAL_ANCHOR.key, { name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue }],
    ]);
    // 범례 Top-N 입력(G-1). 위 루프에 끼워 넣지 않고 area-legend의 공유 규칙에 맡긴다 — 통계 도넛
    //   (map-stats.areaCounts)과 같은 규칙임을 계약 테스트가 사본이 아닌 실물로 검증할 수 있게.
    //   노드 ~100개에 대한 2회차 O(n) 순회 비용으로 "두 범례가 다른 말을 하지 않게"를 산다.
    const areaCounts = areaCountsFromNodes(graph.nodes);
    for (const n of papers) {
      const area = n.anchorId ?? RESIDUAL_ANCHOR.key;
      const key = sectorTaskKey(area, n.primaryTaskSlug ?? MISC_TASK);
      taskOfNode.set(n.id, key);
      areaByNode.set(n.id, area);
      if (!areaMeta.has(area)) areaMeta.set(area, { name: n.anchorName ?? RESIDUAL_ANCHOR.name, hue: n.anchorHue });
      const t = taskMap.get(key);
      if (t) t.count += 1;
      else taskMap.set(key, { areaName: area, count: 1 });
    }
    // 2) 앵커 그룹 목록 — 하늘의 앵커 순서 한 벌(src/graph/anchor-order.ts — 지도 보기 구조 2026-11-18: 계보의 인용 기준 순서를 칩·범례·사람 목록 절이
    //    함께 쓴다). 서버가 정해 싣고(앵커 집합이 바뀔 때만 다시 — 인용이 늘어도 하늘이 돌지 않는다), 없으면 같은 함수로 센다. 잔여는 늘 맨 끝.
    //    지도에 논문이 있는 앵커만 칸을 받는다(순서에 없는 키는 이름순으로 그 뒤 — bySkyOrder).
    const areaSet = new Set<string>();
    for (const t of taskMap.values()) areaSet.add(t.areaName);
    const nameOfKey = (k: string): string => areaMeta.get(k)?.name ?? RESIDUAL_ANCHOR.name;
    const realAreas = [...areaSet]
      .filter((a) => a !== RESIDUAL_ANCHOR.key)
      .sort((a, b) => cmpStr(nameOfKey(a), nameOfKey(b)) || cmpStr(a, b));
    const skyIds = skyOrder?.ids ?? citationAnchorOrder(
      graph.anchors ?? realAreas.map((id) => ({ id, name: nameOfKey(id) })),
      papers.map((n) => ({ id: n.id, anchorId: n.anchorId })), graph.links,
    );
    const hasMisc = [...taskMap.values()].some((t) => t.areaName === RESIDUAL_ANCHOR.key);
    const ordered = bySkyOrder(realAreas, (k) => k, skyIds);
    const areaOrder = hasMisc ? [...ordered, RESIDUAL_ANCHOR.key] : ordered;
    // 4) 섹터 배치
    const { areas, tasks } = (spreadOn ? buildSectors : buildSectorsLegacy)(areaOrder, taskMap);
    // 5) 부모 맵(바리센트릭): load 인용의 조상(target 방향) — grade 가중. cites는 source=신→target=구.
    const parents = new Map<string, { id: string; grade: number }[]>();
    const paperIds = new Set(papers.map((p) => p.id));
    for (const l of graph.links) {
      if (l.type !== "cites" || l.tier !== "load" || !l.directed) continue;
      if (!paperIds.has(l.source) || !paperIds.has(l.target)) continue;
      const arr = parents.get(l.source) ?? [];
      arr.push({ id: l.target, grade: Math.max(1, l.grade ?? 1) });
      parents.set(l.source, arr);
    }
    // 6) 각도 배정
    const angleNodes = papers.map((n) => ({
      id: n.id, taskSlug: taskOfNode.get(n.id) ?? MISC_TASK, year: n.t ?? maxYear, title: n.title,
    }));
    const baseAngles = (spreadOn ? assignAngles : assignAnglesLegacy)(angleNodes, parents, tasks);
    // 6-1) 남은 겹침만 각도로 민다(star-spread). 지평선을 옮겨도 각도가 그대로이게(전이 시 각도 안정) 항상 지평선 없는 반지름으로 잰다.
    let angles = baseAngles;
    if (spreadOn) {
      const fullScale = makeRadialScale({ minYear, maxYear, horizon: minYear, ...scaleOpts });
      angles = relaxAngles(papers.flatMap((n) => {
        const angle = baseAngles.get(n.id);
        if (angle == null) return [];
        return [{
          id: n.id, angle,
          radius: n.t != null ? fullScale.radius(n.t) : R_MAX,
          clear: starClearance(nodeRadiusByCitations(n.citationCount, n.degree)),
          sector: tasks.get(taskOfNode.get(n.id) ?? MISC_TASK),
        }];
      }));
    }

    return { papers, taskOfNode, areaByNode, areas, tasks, areaOrder, areaMeta, areaCounts, angles, skyIds };
  }, [graph, minYear, maxYear, spreadOn, skyOrder, scaleOpts]);
  const layout = useMemo(() => {
    const { papers, taskOfNode, areaByNode, areas, tasks, areaOrder, areaMeta, areaCounts, angles } = anglePlan;
    const areaOf = (id: string): string => areaByNode.get(id) ?? RESIDUAL_ANCHOR.key;
    // 7) 극좌표 확정: baseAngle·baseRadius. 무날짜 논문은 R_MAX(프런티어).
    const pos = new Map<string, { baseAngle: number; baseRadius: number; area: string; absorbed: boolean }>();
    for (const n of papers) {
      const a = angles.get(n.id) ?? (tasks.get(taskOfNode.get(n.id) ?? MISC_TASK)?.start ?? -Math.PI / 2);
      const r = n.t != null ? radial.radius(n.t) : R_MAX;
      pos.set(n.id, { baseAngle: a, baseRadius: r, area: areaOf(n.id), absorbed: n.t != null && radial.isAbsorbed(n.t) });
    }
    // 8) 스텁(§1.7): 각도=연결된 코퍼스 논문 평균각(없으면 "기타" 섹터 균등), 반지름=t 있으면 스케일값·없으면 R_MAX.
    const stubs = graph.nodes.filter((n) => n.kind === "stub");
    const linkTargets = new Map<string, string[]>(); // stubId → [연결 논문 id]
    for (const l of graph.links) {
      if (l.type !== "stub") continue;
      const arr = linkTargets.get(l.target) ?? [];
      arr.push(l.source);
      linkTargets.set(l.target, arr);
    }
    const miscSector = areas.get(RESIDUAL_ANCHOR.key);
    stubs.forEach((n, i) => {
      const conn = (linkTargets.get(n.id) ?? []).map((pid) => pos.get(pid)?.baseAngle).filter((a): a is number => a != null);
      let a: number;
      if (conn.length > 0) {
        // 원형 평균(벡터 합) — 각도 랩어라운드 안전.
        const sx = conn.reduce((s, ang) => s + Math.cos(ang), 0);
        const sy = conn.reduce((s, ang) => s + Math.sin(ang), 0);
        a = Math.atan2(sy, sx);
      } else if (miscSector) {
        a = miscSector.start + ((i + 0.5) / Math.max(1, stubs.length)) * miscSector.span;
      } else {
        a = -Math.PI / 2 + (i / Math.max(1, stubs.length)) * Math.PI * 2;
      }
      const r = n.t != null ? radial.radius(n.t) : R_MAX;
      pos.set(n.id, { baseAngle: a, baseRadius: r, area: RESIDUAL_ANCHOR.key, absorbed: false });
    });

    return { pos, areas, tasks, areaOrder, areaMeta, areaCounts };
  }, [graph, radial, anglePlan]);
  // 그룹 키(anchorId | 잔여) → 색·이름 조회(노드가 들고 온 anchorHue·anchorName). 섹터·칩·라벨·도넛이 소비.
  const areaHueOf = (key: string): string => layout.areaMeta.get(key)?.hue ?? RESIDUAL_ANCHOR.hue;
  const areaNameOf = (key: string): string => layout.areaMeta.get(key)?.name ?? RESIDUAL_ANCHOR.name;
  // 범례 앵커색 절 입력(G-1) — 칩 행과 같은 원천(areaOrder = 하늘의 앵커 순서·areaHueOf)에 활성 편수만 얹는다. 0편 줄은 범례가 뺀다.
  const legendAreas: AreaCount[] = layout.areaOrder.map((key) => ({
    key, name: areaNameOf(key), hue: areaHueOf(key), count: layout.areaCounts.get(key) ?? 0,
  }));
  // 범례 서지만 있는 별 줄의 수(2026-11-25) — 지도에 그리는 별(active 논문) 중 본문 PDF가 없는 것. 0이면 줄이 없다.
  const bibliographyOnlyCount = useMemo(
    () => graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active" && n.noPdf != null).length, [graph],
  );

  // 결정적 진동 파라미터 캐시(§1): 노드별 위상·주기. graph 불변이면 고정.
  const jitters = useMemo(() => {
    const m = new Map<string, Jitter>();
    for (const n of graph.nodes) m.set(n.id, jitterPhase(n.id));
    return m;
  }, [graph]);

  // 흡수 질량(§1.7): horizon 밑으로 흡수된 논문 집합·수·대표 3편(코어 반경·광도·팝오버 소비).
  //   대표 = 흡수 논문 중 피인용(citationCount) 상위 3 제목. layout.pos.absorbed(=radial.isAbsorbed(t))가 진실원.
  const absorbedInfo = useMemo(() => {
    const totalPapers = graph.nodes.filter((n) => n.kind === "paper").length;
    const absorbedIds = new Set<string>();
    const absorbedPapers: G2Node[] = [];
    for (const n of graph.nodes) {
      if (n.kind !== "paper") continue;
      if (layout.pos.get(n.id)?.absorbed) { absorbedIds.add(n.id); absorbedPapers.push(n); }
    }
    const reps = [...absorbedPapers]
      .sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1))
      .slice(0, 3)
      .map((n) => n.title);
    return { totalPapers, absorbedIds, count: absorbedIds.size, reps };
  }, [graph, layout]);
  // 혜성 채널 둘(혜성 2묶음). 로드 시 1회(graph 의존 useMemo).
  //   별 혜성 = comet-rise pickComets(지도 UX §11) → 혜성 머리·꼬리 · 위성 꼬리 = 공식 레포 스타 속도(starVelocity) 상위 COMET_TOP_SHARE
  //   (comet-heading topShareOf) → 레포 위성 뒤 짧은 꼬리. 한 논문이 둘 다일 수 있다.
  //   별 혜성 기본(rise) = 규모 대비 성장률: 인용 속도 ÷ (인용 수 + 50) ≥ 주 2%, 창 안 보정 점프 없음 · 정규화(normById, 0..1 — 꼬리 길이·
  //   먼지 수) = 고른 혜성 전체의 점수 log 자. 비교용 `?comets=velocity` = 예전 인용 속도 상위 20% · 정규화 = 최댓값 대비 log1p.
  const comets = useMemo(() => {
    // 겹쳐 보기 `혜성과 빛살`을 끄면 혜성이 없다(꼬리·머리가 빠진다 — 카드 메타의 "인용 +n/주"는 노드 칸이라 그대로).
    if (!cometsOn) return { ids: new Set<string>(), scoreById: new Map<string, number>(), normById: new Map<string, number>() };
    const { scoreById, normById } = pickComets(graph.nodes, cometRule);
    // TODO(시연 제거): 인용 속도 실측이 생기면 삭제 — `?comets=demo`(지도 연출 4묶음 B). citationVelocity가 없는 논문 중
    //   citation_count / 나이(연, 최소 1) 상위 COMET_DEMO_N편에 가짜 정규화 속도(1.0·0.8·…)를 줘 별 혜성으로 그린다. 연출 확인용 —
    //   scoreById에는 넣지 않는다(가짜 수 금지: 카드 "인용 +n/주"는 node.citationVelocity만 읽으므로 시연 별엔 뜨지 않는다).
    if (cometsDemo) {
      const nowYear = new Date().getFullYear();
      graph.nodes
        .filter((n) => n.kind === "paper" && n.citationVelocity == null && n.t != null && (n.citationCount ?? 0) > 0)
        .map((n) => ({ id: n.id, k: (n.citationCount ?? 0) / Math.max(1, nowYear - Math.floor(n.t as number)) }))
        .sort((a, b) => b.k - a.k || cmpStr(a.id, b.id))
        .slice(0, COMET_DEMO_N)
        .forEach(({ id }, i) => normById.set(id, Math.max(0, 1 - COMET_DEMO_NORM_STEP * i)));
    }
    return { ids: new Set(normById.keys()), scoreById, normById };
  }, [graph, cometsDemo, cometRule, cometsOn]);
  const satTails = useMemo(() => {
    if (!cometsOn) return { scoreById: new Map<string, number>(), max: 1 }; // 위성 꼬리(레포 스타 급증)도 혜성 한 갈래 — 같이 끈다
    const scoreById = topShareOf(graph.nodes.filter((n) => n.kind === "paper" && n.hasOfficialRepo).map((n) => ({ id: n.id, score: n.starVelocity })));
    return { scoreById, max: Math.max(1, ...scoreById.values()) };
  }, [graph, cometsOn]);

  // 코어 호버 팝오버(§1.7): 코어 히트 시 true — "N편 흡수 — 대표: 상위 3" 표시. 흡수 0이면 표시 안 함.
  const [coreHover, setCoreHover] = useState(false);

  // 스텁 수집(§1.7 Task 8 Step 3): 스텁 클릭 시 간이 팝오버(제목·"코퍼스 밖"·[+수집]). 화면 좌표에 띄운다.
  const router = useRouter();
  const [stubPopover, setStubPopover] = useState<{ node: G2Node; sx: number; sy: number } | null>(null);
  const [collectState, setCollectState] = useState<"idle" | "queued">("idle");
  // 낙하 입장(Task 8): 수집 성공 → 재로드된 그래프의 신규 노드를 R_MAX+80에서 제 위치로 800ms 낙하.
  //   pendingArrivalRef: 수집 요청한 arxivId(재로드 후 매칭 대기). fallInRef: nodeId→시작시각(전이 진행).
  const pendingArrivalRef = useRef<Set<string>>(new Set());
  const fallInRef = useRef<Map<string, number>>(new Map());
  // 낙하 = MEDIUM(시간 정본 §4.1 "낙하 입장" — 구 리터럴 800은 표에 맞춰 600으로)·프런티어 밖 시작 오프셋(R_MAX+80)
  const FALL_IN_MS = MOTION.MEDIUM, FALL_IN_OFFSET = 80;
  // 재배분 전이(F-1 §6.6 ①): 셸브·입장·복원으로 active 집합이 바뀌면 남은 노드가 구→신 배치로 400ms lerp.
  //   from = 클릭 순간 현 좌표 스냅샷(그래프 재로드로 노드 객체가 새로 와도 id로 이앙). 프레임 루프가 소비.
  const redistributeRef = useRef<{ start: number; from: Map<string, { x: number; y: number }> } | null>(null);
  const REDISTRIBUTE_MS = 400;
  // 현 렌더 좌표 스냅샷(id→x,y) — 그래프 재로드 전에 잡아 재배분 lerp의 from으로 쓴다. 좌표 없는 노드는 제외.
  const snapshotPositions = (): Map<string, { x: number; y: number }> => {
    const m = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
      if (n.x != null && n.y != null) m.set(n.id, { x: n.x, y: n.y });
    }
    return m;
  };
  // 겹침 개선 켜고 끄기(시안 비교) — 재로드 없이 layout만 다시 계산하고, 별은 재배분 전이로 새 자리까지 움직인다.
  const toggleSpread = () => {
    redistributeRef.current = reducedMotion ? null : { start: performance.now(), from: snapshotPositions() };
    setSpreadOn((v) => !v);
  };
  // 방출 도크(F-1 §6.6 ③, 07-16 캔버스 이전): 좌하단 "지도 밖"의 조용한 공간. 셸브=노드가 도크로
  //   방출(점 비행+테두리 펄스), 복원=도크에서 자기 링 자리로 재진입(entryFrom 주입 — 재배분 lerp 재사용).
  //   DOM 오버레이가 아니라 지도 캔버스(onRenderFramePost 스크린 고정층)에 직접 그린다 — 사용자 결정:
  //   지도와 한 세계(같은 렌더러) + 브라우저 프로필별 DOM 간섭(확장 등) 원천 차단. 히트는 컨테이너
  //   포인터 캡처(코어 핸들과 같은 문법). dockGeomRef = 매 프레임 기록되는 히트 지오메트리(CSS px).
  const [ejects, setEjects] = useState<{ key: number; pid: string; x: number; y: number; hue: string }[]>([]);
  const ejectKeyRef = useRef(0);
  const dockHoverRef = useRef<string | null>(null);
  const dockGeomRef = useRef<{ region: { x: number; y: number; w: number; h: number }; dots: { id: string; x: number; y: number; r: number }[] } | null>(null);
  const dockPulseAtRef = useRef(0); // 방출 점 도착 시각 — 700ms 동안 테두리 펄스
  const EJECT_MS = 620; // 방출 점 비행 시간 — 가속 이탈(ease-in) 곡선과 짝
  // 지도 멤버십 전환 공통(F-1 §6.6): 현 좌표 스냅샷→재배분 전이 예약→POST→서버 재로드. 셸브·복원 공용.
  //   entryFrom(복원 전용): 재로드 후 이 논문의 lerp 시작점 — 도크 좌표(그래프 단위)를 주입하면
  //   "도크에서 날아 들어오는" 재진입이 된다. 스냅샷엔 shelved 노드가 없으므로(미렌더) 주입이 유일 경로.
  const changeMapStatus = async (paperId: string, next: "active" | "shelved", entryFrom?: { x: number; y: number }) => {
    const from = snapshotPositions();
    if (entryFrom) from.set(paperId, entryFrom);
    // W1-D19: reduced-motion 명시 가드(모드 전이 1185행과 동일 패턴) — 전이 없이 즉시 새 배치.
    redistributeRef.current = reducedMotion ? null : { start: performance.now(), from };
    // 네트워크 실패 시에도 전이는 무해하게 소진(400ms 후 클리어) — apiCall은 던지지 않는다.
    await apiCall(`/api/papers/${paperId}/map-status`, "POST", { status: next });
    router.refresh(); // 서버 graph 재로드 → layout 재계산 → 남은 노드 lerp
    // router.refresh는 서버 컴포넌트만 다시 실어 클라 상태(stats)는 보존한다 → 도넛이 방금 내린 논문을
    //   계속 센다. areaCounts는 G-1에서 active 기준이 됐으므로 셸브·복원 양쪽 모두 무효화 대상이다.
    //   (statsVersion 선언·소비는 아래 "통계 패널" 절.)
    setStatsVersion((v) => v + 1);
  };
  // 도크 목록(§6.6 ③): shelved 실물 논문 — 결정적 순서(dockItems 순수 함수). 0편이면 도크 미렌더.
  const dockList = useMemo(() => dockItems(graph.nodes), [graph]);
  // 프레임 콜백용 노드 조회 인덱스 — 호버 티커(§3.5 개정)가 소비.
  const nodeIndex = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  // 도크 복원(§6.6 ③): 재진입 시작점 = 도크 필 중심(화면)→그래프 좌표. 측정 실패·reduced-motion이면
  //   주입 없이 전환만(제자리 등장 — 연출은 생략돼도 상태 전환은 항상 성립).
  const restoreFromDock = (paperId: string) => {
    // 같은 논문의 진행 중 방출 점 취소 — "나가는 점 + 들어오는 노드" 동시 표시(중복 표상) 방지(07-16 검토).
    setEjects((es) => es.filter((x) => x.pid !== paperId));
    let entryFrom: { x: number; y: number } | undefined;
    const g = dockGeomRef.current;
    if (g && !reducedMotion) {
      const gp = fgRef.current?.screen2GraphCoords?.(g.region.x + g.region.w / 2, g.region.y + g.region.h / 2);
      if (gp) entryFrom = gp;
    }
    dockHoverRef.current = null; // 복원된 점은 다음 프레임에 사라짐 — 티커 잔상 방지
    changeMapStatus(paperId, "active", entryFrom);
  };

  // 도크 캔버스 렌더(§6.6 ③): onRenderFramePost에서 스크린 고정층(identity 변환)으로 그린다.
  //   줌·팬 무관, 전 모드 표시. 0편이면 무렌더 + 지오메트리 클리어(히트 소멸).
  const drawDock = (ctx: CanvasRenderingContext2D) => {
    if (dockList.length === 0) { dockGeomRef.current = null; return; }
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const H = ctx.canvas.clientHeight || ctx.canvas.height / dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // 그래프 변환 해제 — CSS px 좌표계
    // 레이아웃: 라벨 줄 + 점 격자(최대 8열). 공간은 내용에 맞게 자란다.
    const pad = 10, cell = 17, cols = Math.min(8, Math.max(4, dockList.length));
    const rows = Math.ceil(dockList.length / cols);
    const label = `지도 밖 ${dockList.length}`;
    ctx.font = "10px sans-serif";
    const labelW = ctx.measureText(label).width;
    const w = Math.max(labelW, cols * cell) + pad * 2;
    const h = pad + 13 + rows * cell + pad - 3;
    const x = 8, y = H - 8 - h;
    // 공간: 반투명 채움 + 점선 라운드 테두리("실물 아닌 자리" 문법). 방출 점 도착 700ms 동안 테두리 펄스.
    const pulseAge = performance.now() - dockPulseAtRef.current;
    const pulse = pulseAge < 700 && !reducedMotion ? 1 - pulseAge / 700 : 0;
    rrPath(ctx, x, y, w, h, 12);
    ctx.fillStyle = "rgba(11,14,26,0.55)";
    ctx.fill();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = `rgba(${Math.round(90 + 50 * pulse)},${Math.round(102 + 53 * pulse)},${Math.round(144 + 61 * pulse)},${0.35 + 0.4 * pulse})`;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "rgba(122,132,166,0.9)";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(label, x + pad, y + pad - 2);
    // 점(꺼진 별): 평소 저알파로 조용히, 호버만 원색 점등+글로우(재진입 예감). 히트 반경은 관대하게 9px.
    const dots: { id: string; x: number; y: number; r: number }[] = [];
    dockList.forEach((it, i) => {
      const d = driftOf(it.id);
      const cx = x + pad + (i % cols) * cell + cell / 2 + d.dx;
      const cy = y + pad + 13 + Math.floor(i / cols) * cell + cell / 2 - 3 + d.dy;
      const hot = dockHoverRef.current === it.id;
      // 꺼진 별도 앵커 빛 색(anchorInks 중간) · 잔여는 빈 고리(화면 전체와 같은 문법)
      const residualDot = isResidualHue(it.hue);
      ctx.beginPath();
      ctx.arc(cx, cy, hot ? 6.5 : 5, 0, Math.PI * 2);
      ctx.globalAlpha = hot ? 0.95 : 0.4;
      if (hot && !residualDot) { ctx.shadowBlur = 8; ctx.shadowColor = it.hue; }
      if (residualDot) {
        ctx.strokeStyle = anchorInks(it.hue).mid;
        ctx.lineWidth = ANCHOR_RESIDUAL_RING_PX;
        ctx.stroke();
      } else {
        ctx.fillStyle = anchorInks(it.hue).mid;
        ctx.fill();
      }
      ctx.shadowBlur = 0;
      ctx.globalAlpha = 1;
      dots.push({ id: it.id, x: cx, y: cy, r: 9 });
    });
    // 호버 티커: 공간 위 한 줄(이름·연도 — 목록 대신 점이 스스로 말한다).
    const hov = dockList.find((it) => it.id === dockHoverRef.current);
    if (hov) {
      const t = hov.title.length > 46 ? `${hov.title.slice(0, 45)}…` : hov.title;
      const text = `${t}${hov.year != null ? ` · ${hov.year}` : ""} — 클릭하면 재진입`;
      ctx.font = "11px sans-serif";
      const tw = ctx.measureText(text).width;
      rrPath(ctx, x, y - 32, tw + 16, 24, 6);
      ctx.fillStyle = "rgba(12,16,32,0.96)";
      ctx.fill();
      ctx.strokeStyle = "rgba(30,37,64,1)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#cbd2ea";
      ctx.textBaseline = "middle";
      ctx.fillText(text, x + 8, y - 32 + 12);
    }
    ctx.restore();
    dockGeomRef.current = { region: { x, y, w, h }, dots };
  };

  // 노드 호버 티커(§3.5 개정 07-16): 호버 선(구 L1 승격 직선) 대신 정보를 준다 — 제목·연도·앵커·인용.
  //   노드 좌표에 앵커(커서 추적 아님 — 리페인트 시점과 무관하게 안정, 라벨이 안 보이는 저·중 줌에서 특히 유효).
  //   도크 티커와 동시 표시 방지.
  const drawHoverTicker = (ctx: CanvasRenderingContext2D) => {
    if (!hoverId || dockHoverRef.current) return;
    const n = nodeIndex.get(hoverId) as (G2Node & { x?: number; y?: number }) | undefined;
    if (!n || n.x == null || n.y == null) return;
    const sc = fgRef.current?.graph2ScreenCoords?.(n.x, n.y);
    if (!sc) return;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const W = ctx.canvas.clientWidth || ctx.canvas.width / dpr;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const title = n.title.length > 48 ? `${n.title.slice(0, 47)}…` : n.title;
    const year = n.t != null ? Math.floor(n.t) : null;
    // 메타 줄: 실물=연도·앵커·인용수 / 스텁=코퍼스 밖(+연도)·수집 힌트. 없는 값은 조용히 생략.
    const meta = n.kind === "stub"
      ? `코퍼스 밖${year != null ? ` · ${year}` : ""} — 클릭해 수집`
      : [year != null ? String(year) : null, n.anchorName ?? RESIDUAL_ANCHOR.name, n.citationCount != null ? `인용 ${n.citationCount.toLocaleString()}` : null]
          .filter(Boolean).join(" · ");
    ctx.font = "11px sans-serif";
    const tw = Math.max(ctx.measureText(title).width, meta ? ctx.measureText(meta).width : 0);
    const bw = tw + 16, bh = meta ? 37 : 24;
    let bx = sc.x + 12, by = sc.y - bh - 12;
    bx = Math.min(Math.max(4, bx), W - bw - 4); // 화면 안 클램프(우측 카드와 겹쳐도 카드가 DOM 위층)
    by = Math.max(4, by);
    rrPath(ctx, bx, by, bw, bh, 6);
    ctx.fillStyle = "rgba(12,16,32,0.94)";
    ctx.fill();
    ctx.strokeStyle = "rgba(30,37,64,1)";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#cbd2ea";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(title, bx + 8, by + 6);
    if (meta) {
      ctx.font = "10px sans-serif";
      ctx.fillStyle = "rgba(150,160,190,0.95)";
      ctx.fillText(meta, bx + 8, by + 21);
    }
    ctx.restore();
  };
  // 재로드 감지: 대기 중 arxivId가 새 그래프에 실물 논문으로 등장하면 낙하 입장 시작(스텁→실물 전환).
  useEffect(() => {
    if (pendingArrivalRef.current.size === 0) return;
    for (const n of graph.nodes) {
      if (n.kind !== "paper") continue;
      // 실물 논문 id는 uuid — 스텁과 달리 arxivId를 직접 갖지 않으므로, 대기 집합이 비어 있지 않으면
      // 새로 등장한(직전 렌더 반지름 미기록) 논문을 낙하 대상으로 삼는다(수집 직후 유일한 신규 노드).
      if (!renderRadiusRef.current.has(n.id) && !fallInRef.current.has(n.id)) {
        fallInRef.current.set(n.id, performance.now());
      }
    }
    pendingArrivalRef.current.clear();
  }, [graph]);

  // 화면 좌표→그래프 원점 거리. 코어 호버 팝오버 판정 소비(구 코어 핸들 드래그는 07-16 제거).
  const graphRadiusAt = (clientX: number, clientY: number, rect: DOMRect): number | null => {
    const gp = fgRef.current?.screen2GraphCoords?.(clientX - rect.left, clientY - rect.top);
    if (!gp) return null;
    return Math.hypot(gp.x, gp.y);
  };

  // Area 격리(§1.5): Area 라벨 클릭 토글 — dimSet과 동일 감쇠 문법. 선택 Area 밖 노드 디밍.
  const [areaIsolate, setAreaIsolate] = useState<string | null>(null);
  // §9 출처 스포트라이트(07-18): ?venue=<slug|none> — 매치 논문만 선명, 나머지 감쇠. 전 모드 공통
  //   (venue는 공간 군집이 아닌 산재 속성 — 섹터·centerAt 없음, Area 격리와 별개 축으로 합성).
  const [venueSpotlight, setVenueSpotlight] = useState<string | null>(null);
  // 개념 찾기(지도 보기 구조 2026-11-18 — 개념 탭 대신): ?concept=<slug>로만 켠다(개념 페이지 링크). 그 개념을 쓴 별(methodSlugs)만 선명.
  const [conceptFind, setConceptFind] = useState<{ slug: string; name: string } | null>(initialConcept ?? null);
  // id→venueSlug(렌더되는 active 논문만 — 개념·스텁·shelved·pending은 부재로 구분, 렌더 기준과 동일).
  //   NONE_SLUG 매치 술어가 has/get 쌍으로 소비.
  const venueOf = useMemo(() => {
    const m = new Map<string, string | null>();
    for (const n of graph.nodes) if (n.kind === "paper" && n.mapStatus === "active") m.set(n.id, n.venueSlug);
    return m;
  }, [graph]);
  // 출처 셀렉트 옵션(07-18 사용자: 필터는 지도 안에서 직접) — 지도에 실제 보이는(active) 출처만·편수순
  //   (07-19 리뷰: 전량 집계는 shelved 편수 부풀림·전량 shelved 출처 선택 시 전 노드 디밍).
  //   노드가 venueShort를 이미 실어 추가 API 불요. 미게재는 나란한 옵션(NONE_SLUG — /venues·서재와 공유).
  const venueOptions = useMemo(() => {
    const cnt = new Map<string, { short: string; n: number }>();
    let noneN = 0;
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active") continue;
      if (n.venueSlug == null) { noneN++; continue; }
      const e = cnt.get(n.venueSlug) ?? { short: n.venueShort ?? n.venueSlug, n: 0 };
      e.n++;
      cnt.set(n.venueSlug, e);
    }
    const arr = [...cnt.entries()].map(([slug, e]) => ({ slug, short: e.short, n: e.n }));
    if (noneN > 0) arr.push({ slug: NONE_SLUG, short: UNPUBLISHED, n: noneN });
    return arr.sort((a, b) => b.n - a.n || cmpStr(a.short, b.short));
  }, [graph]);
  const venueSeededRef = useRef(false); // 마운트 1회 시딩(?h= 패턴) — 아래 동기화 effect와의 경쟁 방지 가드 겸용
  useEffect(() => {
    if (venueSeededRef.current) return;
    venueSeededRef.current = true;
    const v = new URLSearchParams(window.location.search).get("venue");
    // 옵션 존재 가드 — 미지 slug·전량 shelved 출처·미게재 0편의 "none"까지 한 술어로 차단
    //   (통과 실패 = 전 노드 디밍이므로 옵션에 있는 값만 시딩).
    if (v && venueOptions.some((o) => o.slug === v)) setVenueSpotlight(v);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // ?venue= URL 동기화(?h= 문법·07-19 리뷰): 셀렉트 변경을 URL에 반영 — 새로고침·공유가 실제 상태를
  //   복원(seed-only는 칩 시대 잔재 — 해제·변경이 URL에 안 남아 ?h= 갱신이 스테일 venue를 고착시켰다).
  useEffect(() => {
    if (!venueSeededRef.current) return; // 시딩 전 스킵 — 초기 effect가 URL을 지우는 경쟁 방지
    const url = new URL(window.location.href);
    if (venueSpotlight == null) url.searchParams.delete("venue");
    else url.searchParams.set("venue", venueSpotlight);
    window.history.replaceState(null, "", url.toString());
  }, [venueSpotlight]);
  // ?concept= 주소 동기화 — 풀면 주소에서도 지운다(새로고침이 다시 켜지 않게).
  useEffect(() => {
    if (conceptFind) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("concept")) return;
    url.searchParams.delete("concept");
    window.history.replaceState(null, "", url.toString());
  }, [conceptFind]);
  const conceptOf = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n.methodSlugs] as const)), [graph]);
  const conceptMatch = (id: string) => conceptFind === null || (conceptOf.get(id)?.includes(conceptFind.slug) ?? false);
  // 출처 매치 술어 — nodeDim·검색 카운트·Enter가 공유(07-19 리뷰: 합성 어긋남 방지 단일 지점).
  const venueMatch = (id: string) =>
    venueSpotlight === null ||
    (venueSpotlight === NONE_SLUG ? venueOf.has(id) && venueOf.get(id) == null : venueOf.get(id) === venueSpotlight);
  // 카드 호버 스포트라이트(07-17): 카드 관계 목록 행 호버 → 지도의 그 노드·(자기↔그 노드) 간선 강조.
  //   ref만 갱신 — 점화 중(카드 열림·비reduced)엔 autoPauseRedraw=false라 매 프레임 반영, setState 불필요.
  const cardHoverRef = useRef<string | null>(null);
  useEffect(() => { cardHoverRef.current = null; }, [selected?.id]); // 선택 변경·해제 시 잔상 방지
  // (구 계보만 남기기(G)·비교 모드(shift+클릭)는 07-17d 사용자 결정으로 폐지 — 점화 여운 2등급이 계보 강조를 전담.)

  // ── 배치 2개(지도 보기 구조 2026-11-18 — 사용자 결정 S1): 계보(기본) · 출처. 군집·개념은 걷었다(`?mode=cluster|concept`는 계보로 연다).
  //   출처는 사전 배치(venue-sky venueSky — 출처 은하수)로 고정 좌표를 낸다. entity는 배치가 아니다 — 옛 엔티티 지도(`?people=0` 비교용)의 값으로만 남아, 아래 return 직전
  //   조기 반환이 EntityMapClient 하나만 그린다. 전환 시 LONG lerp(modeTransitionRef)로 현 좌표→목표 좌표 보간, 진행 중 상호작용 잠금.
  const [mode, setMode] = useState<GraphMode>("geneology");
  const modeRef = useRef(mode); // 키 핸들러 등 이벤트 클로저에서 최신 모드 참조(스테일 방지)
  modeRef.current = mode;
  // 기관·저자 찾기(엔티티 지도 스펙 §9 사람 보기 — 탭 줄에서 찾기로 옮겼다): 왼쪽 창 `기관·저자로 찾기`(폴드 칩)를 누르면 하늘(계보든 출처든)은 그대로
  //   두고 오른쪽 카드 자리(폴드 = 아래 시트)에 앵커마다 이끄는 기관·저자 목록 → 고르면 그 논문 별만 켜지고(계보는 별자리 선까지, 출처는 선 없이 밝히기만)
  //   같은 자리가 그 기관·사람 카드가 된다. 배치를 바꿔도 닫지 않는다. 주소 = lens=&ent=(+ 출처면 mode=venue) · 옛 주소 ?mode=entity&lens=&ent=는
  //   계보 위 이 찾기를 연다. ent=는 id와 slug를 다 받는다(pickEntity). ?people=0이면 옛 엔티티 지도(정식이 되면 지운다).
  //   셋째 렌즈 `오간 사람`(§9.6 · 기관 스펙 §17.4 — 2단계): 기관 렌즈 응답의 moveLog를 읽는다. 주소 ?lens=moves&moves=pair(보기 전환 — 기본 옮긴 해별로)
  //   &ent=<기관>&grp=<묶음>&who=<저자>. 옛 시안 막대(moves-proto-bar)와 refs=는 걷었다.
  const [people, setPeople] = useState<{ lens: PeopleLensKey } | null>(null);
  const [peopleSel, setPeopleSel] = useState<string | null>(null);
  const peopleSelRef = useRef<string | null>(null);
  peopleSelRef.current = peopleSel;
  const [movesView, setMovesView] = useState<MovesView>(MOVES_VIEW_DEFAULT);
  const movesSelRef = useRef(false);
  movesSelRef.current = people?.lens === "moves" && movesView.grp != null;
  const [peopleMaps, setPeopleMaps] = useState<Partial<Record<PeopleLens, EntityMap>>>({});
  const [peopleSheetStage, setPeopleSheetStage] = useState<SheetStage>("half");
  const closePeople = () => { setPeople(null); setPeopleSel(null); setMovesView(MOVES_VIEW_DEFAULT); };
  /** 렌즈 바꾸기 — 고른 것을 풀고 연다(오간 사람은 기관 거르기만 받을 수 있다 — ent). */
  const openPeopleLens = (lens: PeopleLensKey, ent: string | null = null) => {
    setPeopleSel(null);
    setMovesView({ ...MOVES_VIEW_DEFAULT, by: movesView.by, ent: lens === "moves" ? ent : null });
    setPeople({ lens });
  };

  // ?mode= 딥링크 시딩(E-3 §Task 10): 렌즈 왕복 진입 시 초기 배치·찾기 복원. 마운트 후 1회(?h= 패턴 대칭).
  //   조합 순서 mode→task→focus 중 첫 단계 — task 격리는 geneology 전제라 venue만 배치로 반영한다. cluster·concept(걷은 탭)는 계보 그대로.
  //   기관·저자 찾기 = lens=(institution|author|moves) — 옛 주소 mode=entity는 lens가 없어도 기관 렌즈로 연다(계보 위).
  const modeSeededRef = useRef(false);
  useEffect(() => {
    if (modeSeededRef.current) return;
    modeSeededRef.current = true;
    const q = new URLSearchParams(window.location.search);
    const m = q.get("mode");
    const l = q.get("lens");
    if (m === "venue") setMode("venue");
    else if (m === "entity" && !peopleDefault) { setMode("entity"); return; } // 옛 엔티티 지도(?people=0 비교용)
    if (peopleDefault && (m === "entity" || l === "institution" || l === "author" || l === "moves")) {
      setPeople({ lens: l === "author" ? "author" : l === "moves" ? "moves" : "institution" });
      if (l === "moves") setMovesView(parseMovesView(q)); // ent = 기관 거르기(slug·id) · grp·who = 고른 무리·사람
      else {
        const ent = q.get("ent");
        if (ent) setPeopleSel(ent); // id 또는 slug — pickEntity가 둘 다 찾는다
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 겹쳐 보기(지도 보기 구조 2026-11-18 §4.2): 같은 자리에 다른 채널을 더한다 — 여럿 켤 수 있고 두 배치에서 같다.
  //   질문 별자리(관측 기록 순회·고정 — 기본 켬: 지금까지의 동작 그대로) · 혜성과 빛살(기본 켬 — 전엔 끄는 손잡이 없이 늘 켜짐) · 읽은 곳(아래 traceOn).
  const [questionsOn, setQuestionsOn] = useState(true);
  // 읽은 곳(옛 "내 흔적" — §1.6 Step 4): reading-store 진행률 테두리 호+highlightCount 글로우. 전 모드 공통.
  const [traceOn, setTraceOn] = useState(false);
  // 읽기 진행률 맵(paperId→ratio 0~1). traceOn 켤 때 localStorage 1회 스캔(reading-store 클라 계산).
  const [readProgress, setReadProgress] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!traceOn) return;
    const m = new Map<string, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper") continue;
      const p = loadProgress(n.id);
      if (p && p.ratio > 0) m.set(n.id, Math.min(1, p.ratio));
    }
    setReadProgress(m);
  }, [traceOn, graph]);

  // ── 통계 패널(§1.9 Task 10 Step 3): /api/graph/stats를 statsOpen ∧ statsVersion 변화 시 fetch.
  //    (G-1: mapStatus를 바꾸면 도넛이 낡으므로 "마운트당 1회"가 아니다 — 아래 statsVersion 주석 참조.)
  //    우하단 접이식 260px. ──
  type MapStatsJson = {
    yearHistogram: Record<string, number>;
    areaCounts: Record<string, number>;
    divergenceTop: { paperId: string; title: string; internalCitations: number; worldCitations: number; divergence: number; signed: number; direction: "library" | "world" }[];
    intentProfile: Record<string, number>;
    generationDepth: Record<string, number>;
    stubTop: { citedTitle: string | null; citedArxivId: string | null; citers: number }[];
    pendingCitations: number;
  };
  const [stats, setStats] = useState<MapStatsJson | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  // 통계 캐시 무효화 토큰(G-1). areaCounts가 mapStatus 의존이 된 뒤로 셸브·복원은 범례(layout.areaCounts —
  //   router.refresh가 서버 graph를 다시 실어 즉시 갱신)만 움직이고 도넛(이 fetch 결과)은 그대로 뒀다.
  //   그러면 같은 화면이 다시 서로 다른 Top3를 말한다 — 이 커밋들이 없애려는 바로 그 모순이, 이번엔
  //   페이지 로드가 아니라 평범한 사용자 조작으로 도달 가능해진다.
  //   changeMapStatus가 이 토큰을 올려 재fetch를 강제한다. "마운트당 1회"로 되돌리지 말 것.
  const [statsVersion, setStatsVersion] = useState(0);
  //   앵커 묶음 T7: 범례가 앵커를 바꾸면(올리기·내리기·순서) router.refresh로 새 graph만 오고 statsVersion은 그대로라
  //   열린 도넛이 낡은 anchorId로 남아 실제 앵커를 회색 "잔여"로 그렸다. 그래서 fetch 기준은 (statsVersion, graph)
  //   쌍이다 — 새 graph(= 서버 재로드)가 오면 도넛도 같은 서버 상태로 다시 읽는다. 재열기는 여전히 재fetch 없음.
  const statsFetchedRef = useRef<{ version: number; graph: Graph2 } | null>(null); // 마지막 fetch 기준(null=미fetch)
  useEffect(() => {
    const last = statsFetchedRef.current;
    if (!statsOpen || (last && last.version === statsVersion && last.graph === graph)) return;
    statsFetchedRef.current = { version: statsVersion, graph };
    let cancelled = false;
    // 비-200 {error}를 통계로 넣지 않는다(audit A30) — 실패면 도넛이 "불러오는 중"에 남는다(구 동작의 catch와 같다).
    void apiCall<MapStatsJson>("/api/graph/stats", "GET").then((r) => { if (!cancelled && r.ok) setStats(r.data); });
    return () => { cancelled = true; };
  }, [statsOpen, statsVersion, graph]);
  // 미읽음 %(reading-store 클라 계산): 진행률>0 논문 / 전체 논문. traceOn과 독립(패널 열 때 1회 스캔).
  const [unreadPct, setUnreadPct] = useState<number | null>(null);
  useEffect(() => {
    if (!statsOpen) return;
    const papers = graph.nodes.filter((n) => n.kind === "paper");
    let read = 0;
    for (const n of papers) { const p = loadProgress(n.id); if (p && p.ratio > 0.02) read++; }
    setUnreadPct(papers.length > 0 ? Math.round(((papers.length - read) / papers.length) * 100) : null);
  }, [statsOpen, graph]);

  // ── 리플레이(§1.9 Task 10 Step 1): 연도 오름차순 스태거 낙하(총 18s·개별 600ms). fallInRef 재사용. ──
  const [replaying, setReplaying] = useState(false);
  const replayHiddenRef = useRef<Set<string>>(new Set()); // 아직 입장 안 한 노드(렌더·간선 억제)
  const replayEnteredRef = useRef<Set<string>>(new Set()); // 입장 완료 노드(간선 페이드인 판정)
  // 리플레이 총 길이 = REPLAY_TOTAL_MS(motion.ts — 값 18s 그대로).
  // 리플레이 순서 두 벌(일지 2묶음): "year" = 발표 연도 순(계보 모드) · "mine" = 내 시간(일지 세션 at 순 → 세션 안 들어온 순, 논문 모드 전부).
  const [replayBy, setReplayBy] = useState<"year" | "mine">("year");
  const [replaySid, setReplaySid] = useState<string | null>(null); // 내가 들인 순 리플레이 중 지금 별이 떨어지는 세션(관측 기록 줄로 보인다)

  // ── 관측 기록(지도 UX 스펙 2026-10-23 §1 — 일지 스펙 §10 "내 시간" 슬라이더를 대체): 지도에서 시간 축(숨김)은 없앴다.
  //   대신 "어떤 질문이 이 별들을 담아 왔나" — 질문(세션) 하나를 고정(pinned)하면 그 별들이 별자리로 이어지고 기록 한 줄이 캔버스 위에 남는다.
  //   고정 경로: ?session=sN · 노드 카드 "이 세션 짚기" · 질문 목록(컨트롤 창 `질문` 또는 고정된 기록 줄 클릭). 별은 숨기지 않는다.
  const lens = journal ?? EMPTY_LENS;
  const lensN = lens.sessions.length;
  // 관측 기록 순회(idle tour, §1) 상태 기계 — src/graph/tour.ts reducer(유휴 → 기록 → DWELL → 다음 · 멈춤 · 고정 · 목록).
  //   tour.sid = 지금 기록(멈춤 중에도 줄은 남는다) · running = 도는 중(흐림 켜짐) · pinned = 고정한 질문 · listOpen = 질문 목록 펼침.
  //   ?session=sN은 고정 상태로 진입한다.
  const [tour, tourDispatch] = useReducer(tourReducer, null, () =>
    tourInit(initialSessionId && lens.sessions.some((s) => s.id === initialSessionId) ? initialSessionId : null),
  );
  const pinnedSid = tour.pinned, tourSid = tour.sid, tourRunning = tour.running, questionsOpen = tour.listOpen;
  const pinSession = (sid: string | null) => tourDispatch({ type: "pin", sid }); // 고정·해제는 순회를 끝낸다(다음 유휴에 다시 시작)
  const toggleQuestions = () => tourDispatch({ type: "toggleList" });
  // 질문 목록 — 최근순(일지 세션 at 내림차순). 이름 · n편(지도에 보이는 별 수가 아니라 그 세션이 담아 온 별 수 — 일지 행과 같은 수).
  const questionsRecent = useMemo(() => [...lens.sessions].reverse(), [lens]);
  const shownSid = pinnedSid ?? tourSid;
  const lensSession: LensSession | null = shownSid ? lens.sessions.find((s) => s.id === shownSid) ?? null : null;
  const lensRing = useMemo(
    () => (lensSession ? { stars: new Set(lensSession.paperIds), revisits: new Set(lensSession.revisitIds) } : null),
    [lensSession],
  );
  const lensById = useMemo(() => new Map(lens.sessions.map((s) => [s.id, s])), [lens]);
  const sessionOf = useMemo(() => sessionOfPaper(lens), [lens]);
  const revisitsOf = useMemo(() => revisitsOfPaper(lens), [lens]);
  // 지도에 보이는 별(렌더 술어 — 순회 순서·별자리 재료).
  const visibleIds = useMemo(() => new Set(graph.nodes.filter(isVisibleNode).map((n) => n.id)), [graph]);
  // 사람 보기 재료(§9): 렌즈마다 엔티티 지도 응답 한 번(GET /api/graph/entity — 기관·저자 노드·논문·관계) · 고른 엔티티의 보이는 별.
  const peopleLens = people?.lens ?? null;
  // `오간 사람`은 기관 렌즈 응답(moveLog)을 같이 쓴다 — 응답 한 벌을 두 렌즈가 나눈다.
  const dataLens: PeopleLens | null = peopleLens === "moves" ? "institution" : peopleLens;
  useEffect(() => {
    if (!dataLens || peopleMaps[dataLens]) return;
    let cancelled = false;
    apiCall<EntityMap>(`/api/graph/entity?lens=${dataLens}`, "GET").then((r) => {
      if (!cancelled && r.ok && r.data) setPeopleMaps((m) => ({ ...m, [dataLens]: r.data as EntityMap }));
    });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataLens]);
  const peopleMap = dataLens ? peopleMaps[dataLens] ?? null : null;
  // 고른 기관·사람 — 주소의 ent=는 id든 slug든 받는다(지도 보기 구조 §2.3: `ent=openai`가 조용히 무시되던 것).
  const peopleNode = peopleLens !== "moves" ? pickEntity(peopleMap, peopleSel) : null;
  // 주소 동기화(W2-3 — ?venue=·?h= 문법과 동형): 배치·찾기를 replaceState로 URL에 반영 — 북마크·새로고침·from 복귀가 실제 상태를 복원.
  //   mode = 출처일 때만(계보는 뺀다 — 걷은 cluster·concept 값도 여기서 지워진다) · 기관·저자 찾기 = lens=(+ ent= — 고른 엔티티가 지도 응답에서 찾아지면
  //   slug로 적는다: 공유 주소가 읽힌다). 시딩 전 스킵 — 초기 effect가 URL을 지우는 경쟁 방지.
  useEffect(() => {
    if (!modeSeededRef.current) return;
    const url = new URL(window.location.href);
    if (mode === "geneology") url.searchParams.delete("mode");
    else url.searchParams.set("mode", mode);
    const clearMoves = () => { for (const k of ["moves", "grp", "who", "refs"]) url.searchParams.delete(k); };
    if (people) {
      url.searchParams.set("lens", people.lens);
      if (people.lens === "moves") writeMovesView(url.searchParams, movesView); // ent = 기관 거르기
      else {
        clearMoves();
        const ent = peopleNode?.slug ?? peopleSel;
        if (ent) url.searchParams.set("ent", ent);
        else url.searchParams.delete("ent");
      }
    } else if (mode !== "entity") {
      url.searchParams.delete("ent");
      clearMoves();
      url.searchParams.delete("lens");
    }
    window.history.replaceState(null, "", url.toString());
  }, [mode, people, peopleSel, movesView, peopleNode?.slug]);
  // 오간 사람(§9.6): 고른 무리·사람 → 하늘 재료(출발 쪽 별·도착 쪽 별·사람마다 선). 별은 지도에 보이는 것만.
  const movesLog = peopleLens === "moves" ? peopleMap?.moveLog ?? null : null;
  const movesPick = useMemo(() => pickOf(movesLog, movesView), [movesLog, movesView]);
  const movesSky = useMemo(() => skyOf(movesPick.moves, visibleIds), [movesPick, visibleIds]);
  /** 오간 사람 주소·화면 상태 바꾸기 — 무리 기준을 바꾸면 고른 무리를 그 기준의 같은 쌍으로 잇는다(groupKeyFor). */
  const patchMovesView = (patch: Partial<MovesView>) => {
    markPointer();
    setMovesView((v) => {
      const next = { ...v, ...patch };
      if (patch.by && patch.by !== v.by && movesLog) {
        next.grp = groupKeyFor(movesLog, v.grp, patch.by);
        if (!next.grp) next.who = null;
      }
      return next;
    });
  };
  const peopleStars = useMemo(() => {
    if (peopleLens === "moves") return [...movesSky.fromStars, ...movesSky.toStars.filter((s) => !movesSky.fromStars.includes(s))];
    return peopleNode ? entityStars(peopleNode, visibleIds) : [];
  }, [peopleLens, movesSky, peopleNode, visibleIds]);
  const peopleStarSet = useMemo(() => new Set(peopleStars), [peopleStars]);
  const peopleOn = peopleStarSet.size > 0; // 사람 별자리가 지금 하늘에 있다(관측 기록 별자리보다 먼저 — 둘이 겹쳐 그려지지 않게)
  const nowYear = useMemo(() => new Date().getFullYear(), []);
  // 순회 순서(§1): 최신 → 과거, 초기 성도는 마지막, 지도에 보이는 별이 0인 세션(재관측·미해결만)은 건너뛴다(tour.ts).
  const tourSeq = useMemo(() => tourOrder(lens.sessions, visibleIds), [lens, visibleIds]);
  // 별자리(§1): 보이는 질문의 별을 들어온 순서대로 + 가장 굵은 cite 실 하나(constellation.ts buildConstellation).
  const constellation = useMemo(
    () => (lensSession ? buildConstellation(lensSession, lens.sessions, visibleIds, graph.links, sessionOf) : null),
    [lensSession, graph, lens, visibleIds, sessionOf],
  );
  // 별자리 시계: 지금 기록이 보이기 시작한 시각(그리기·잡힘 반짝임 기준) · 흐림 수준(0..1, 순회·고정 중 1 — SHORT 페이드, 움직임 줄이기 MICRO).
  const shownAtRef = useRef(0);
  const dimFadeRef = useRef<StepFade>({ to: 0, from: 0, at: 0 }); // at 0 — 처음 켜질 때도 페이드(첫 화면 즉시가 아니다)
  const tt = tourTimes(mo, reducedMotion);
  const dimDur = tt.swap;
  // 초기 성도(seed)는 별자리를 그리지 않는다(tour.ts tourLook — 선·별 밝힘·흐림 없이 기록 줄과 이름만).
  const starsOn = lensSession ? tourLook(lensSession.kind).drawStars : false;
  const constellationSid = constellation?.sid ?? null;
  useEffect(() => {
    if (constellationSid) shownAtRef.current = performance.now();
  // 고정이 순회 중 그 기록으로 넘어온 경우(같은 sid)는 다시 그리지 않는다 — sid가 바뀔 때만
  }, [constellationSid]);
  const dimOn = !!constellation && starsOn && (tourRunning || pinnedSid != null);
  /** 지금 흐림 수준(0..1 — 별·위성·라벨·앵커·태스크 글자가 같이 읽는다). */
  const dimLevelAt = (now: number) => stepFade(dimFadeRef.current, dimOn ? 1 : 0, now, dimDur);
  /** 별자리 밖 글자·위성 알파 배율 — 흐림 수준에 따라 1 → CONSTELLATION_DIM_ALPHA. */
  const dimMulAt = (now: number) => 1 - (1 - CONSTELLATION_DIM_ALPHA) * dimLevelAt(now);
  // 초기 성도 세션 id — 순회 머묾 절반(tour.ts tick seeds).
  const seedSids = useMemo(() => new Set(lens.sessions.filter((s) => !tourLook(s.kind).drawStars).map((s) => s.id)), [lens]);
  // ── 연출(지도 UX §4.2) 재료 ──
  // 내 하늘: 열어 본·노트 있는 별(일지 렌즈) — 하이라이트는 노드의 highlightCount로 따로 본다.
  const mySky = useMemo(() => new Set(lens.touched ?? []), [lens]);
  // 빛살 문턱: 보이는 논문의 영향력 인용 상위 HALO_BRIGHT_TOP(그 값 이상)은 짧은 빛살, 상위 SPIKE_TOP_LONG은 긴 빛살(fx-scale spikeThresholds). 0편이면 없음.
  const spikeTh = useMemo(() => {
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    return spikeThresholds(papers.map((n) => n.influentialCitationCount ?? 0), papers.length);
  }, [graph]);
  // 혜성 기준 시안(§11) 고르기 줄의 수 — 빛살이 보이는 별 = 빛살 단이 있고 혜성이 아닌 별(혜성 별엔 빛살을 붙이지 않는다 — star-render).
  const spikeShown = useMemo(() => graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active"
    && spikeTier(n.influentialCitationCount ?? 0, spikeTh) != null && !comets.ids.has(n.id)).length, [graph, spikeTh, comets]);
  // ── 별 = 점광원 스프라이트(star-render createStarSprites — 색별 아틀라스 ①②③ · 빛살 막대, 지도 인스턴스 하나에 한 벌 캐시).
  const starSprites = useMemo(() => createStarSprites(), []);
  const lightAtlas = starSprites.atlas;
  // 위성 글리프 색(satellite-render satInkOf) — --muted가 바뀔 때만 다시.
  const satInkRef = useRef<{ muted: string; ink: string } | null>(null);
  const satInk = (): string => {
    const muted = cssRef.current.muted;
    if (!satInkRef.current || satInkRef.current.muted !== muted) satInkRef.current = { muted, ink: satInkOf(muted) };
    return satInkRef.current.ink;
  };
  // 혜성 꼬리 방향(그래프 좌표 단위 벡터 — 머리 = 그 반대) — drawCometTails(pre 층)가 프레임마다 채우고, 별 렌더(혜성 머리 방향)가 읽는다.
  const cometTailDirRef = useRef(new Map<string, { x: number; y: number }>());
  /** 하늘 색 — --bg(C.bg와 같은 값)에 앵커 팔레트의 가장 차가운 hue를 LIGHT_SKY_TINT 섞은 아주 어두운 남색. */
  const skyBg = useMemo(() => {
    const cold = coldestHue(ANCHOR_HUES);
    return cold ? mixHex(C.bg, cold, LIGHT_SKY_TINT) : C.bg;
  }, []);
  // 기록 줄 교체(§1): 직전 줄을 SHORT 동안 겹쳐 두고 위로 내보낸다(움직임 줄이기 = MICRO 페이드).
  const recordDur = mo.SHORT || mo.MICRO;
  const [recordLeaving, setRecordLeaving] = useState<LensSession | null>(null);
  const prevShownRef = useRef<LensSession | null>(null);
  useEffect(() => {
    const prev = prevShownRef.current;
    prevShownRef.current = lensSession;
    if (!prev || !lensSession || prev.id === lensSession.id) return;
    setRecordLeaving(prev);
    const t = window.setTimeout(() => setRecordLeaving(null), recordDur);
    return () => window.clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lensSession?.id]);
  // CSS 변수(캔버스용) — 새 색 없이 --muted·--bg를 읽어 알파만 바꿔 쓴다. 읽기 전엔 지도에 이미 있는 같은 계열 리터럴.
  //   --text(별자리 선·이름)도 같은 식 — 읽기 전 폴백은 개념 허브 라벨의 같은 계열 리터럴.
  const cssRef = useRef<{ muted: string; bg: string; text: string }>({ muted: "rgba(140,152,190,1)", bg: C.bg, text: "rgba(200,210,235,1)" });
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement);
    const muted = cs.getPropertyValue("--muted").trim(), bg = cs.getPropertyValue("--bg").trim(), text = cs.getPropertyValue("--text").trim();
    cssRef.current = { muted: muted || cssRef.current.muted, bg: bg || cssRef.current.bg, text: text || cssRef.current.text };
  }, []);
  // 노드 카드 입장 줄(일지 2묶음 C) — 선택한 별이 선 세션 + 그 별을 다시 본 세션 수. 일지 밖(스텁 등)은 null.
  const cardEntry = useMemo<CardEntry | null>(() => {
    const sid = selected ? sessionOf.get(selected.id) : undefined;
    const s = sid ? lensById.get(sid) : undefined;
    if (!selected || !s) return null;
    return { sessionId: s.id, kind: s.kind, label: s.label, day: s.day, revisits: revisitsOf.get(selected.id)?.length ?? 0 };
  }, [selected, sessionOf, lensById, revisitsOf]);

  // (구 비교 모드(shift+클릭 2노드·공통 인용 뿌리 배너)는 07-17d 사용자 결정으로 폐지.)

  // 모드 전환 전이: {start, from} — from은 전이 시작 시 각 노드의 렌더 좌표 스냅샷. 진행 중 상호작용 잠금.
  const modeTransitionRef = useRef<{ start: number; from: Map<string, { x: number; y: number }>; delay?: Map<string, number> } | null>(null);
  const prevModeRef = useRef(mode);
  const MODE_LERP_MS = MOTION.LONG; // §4.1 모드 전환 총 시간(구 800 → LONG)
  const interactionLockedRef = useRef(false); // 전이 중 클릭·드래그·호버 잠금(프레임 루프가 갱신)

  // (구 개념 배치 — 빈도 상위 12 개념 허브 원 — 와 군집 배치(앵커 극점)는 지도 보기 구조 2026-11-18 사용자 결정으로 걷었다. 개념은 논문 개념 칩·
  //  개념 페이지·검색이, 군집만의 정보(두 앵커 사이 · 잔여 구성)는 별 카드 한 줄과 앵커 관리 페이지가 맡는다.)

  // 출처 배치(출처 스펙 07-19 · 2단계 §13): 레인 구성(buildVenueLanes — 명명 · 기타 · 미게재) + 아래 venueSky. active 논문만(§6.6 ①ㅡ 다른 모드와 동일 기준).
  const venueLanes = useMemo(() => {
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    return buildVenueLanes(papers.map((n) => ({ id: n.id, venueSlug: n.venueSlug, venueShort: n.venueShort })));
  }, [graph]);
  // 노드 id → 레인 키(버그3: 선택 레인 논문 강조 판정용 — nodeCanvasObject가 소비). 레인 키 규칙은 venue-sky venueLaneKey와 같다(named:slug · minor · unpublished).
  const venueLaneKeyOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const lane of venueLanes) {
      const key = lane.kind === "named" ? `named:${lane.slug}` : lane.kind;
      for (const id of lane.ids) m.set(id, key);
    }
    return m;
  }, [venueLanes]);
  // 가스 안 별의 확인 결과(v8.8 · 2026-11-19): 출처 없음 · 출처 못 정함 · 아직 찾아보지 않음 — 범례 줄·가스 카드가 같은 수를 읽는다(서버가 정한 venueGas.state).
  const venueGasIds = useMemo(() => venueLanes.find((l) => l.kind === "unpublished")?.ids ?? [], [venueLanes]);
  const venueGasSplit = useMemo(() => {
    const stateOf = new Map((graph.nodes as G2Node[]).map((n) => [n.id, n.venueGas?.state ?? null] as const));
    return gasSplitOf(venueGasIds, (id) => stateOf.get(id));
  }, [graph, venueGasIds]);
  // ── 출처 은하수(지도 UX §13 · 출처 스펙 v8 — venue-sky.ts 한 벌) ─────────────────────────────────────────────
  //   시간 자(별빛 띠와 같은 규칙 — 하늘 시간 자를 펴고 별이 몰린 달을 넓힌다) · 물줄기(명명·기타 — 해마다 편수를 쌓아 원점 가운데) ·
  //   성간 가스(게재 전 — 물줄기 아래, 하늘의 앵커 순서로 층을 이룬 구름) · 빛줄기(arXiv 뒤 해를 넘겨 실린 논문 — 가스에서 제 물줄기로) ·
  //   별 자리 · 테두리 상자를 한 번에 낸다. 배치와 렌더가 같은 정점·곡선을 쓴다(옛 venueLayout + venueGeom 이중 구현은 걷었다).
  const venueSkyGeo = useMemo(() => {
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.mapStatus === "active");
    return venueSky(
      papers.map((n) => ({
        id: n.id, venueSlug: n.venueSlug, t: n.t, arxivT: n.arxivT, venueYear: n.venueYear,
        anchorKey: n.anchorId ?? RESIDUAL_ANCHOR.key, r: nodeRadiusByCitations(n.citationCount, n.degree),
      })),
      venueLanes,
      {
        width: VENUE_SKY_W, height: VENUE_SKY_H, gasHeight: VENUE_GAS_H, gasGap: VENUE_GAS_GAP, gain: STRIP_DENSITY_GAIN,
        anchorOrder: layout.areaOrder, coreFrac: LIGHT_CORE_R,
      },
    );
  }, [graph, venueLanes, layout.areaOrder]);
  const venuePos = venueSkyGeo.pos;
  // 클릭·짚기 판정용 경계 곡선(렌더와 같은 정점 — streamEdgeYAt). 물줄기 위 → 아래, 그다음 가스(키 "unpublished").
  const venueHitGeo = useMemo(() => ({
    lanes: venueSkyGeo.lanes.map((l) => ({
      key: l.key,
      top: l.bands.map((b) => ({ x: b.x, y: b.yTop })),
      bot: l.bands.map((b) => ({ x: b.x, y: b.yBot })),
    })),
  }), [venueSkyGeo]);
  /** 그래프 점 → 그 자리의 물줄기 키(가스면 "unpublished") — 경계 곡선 안이면 그 물줄기, 아니면 가까운 쪽(perPaper × 0.6 안). */
  const venueLaneAt = (gx: number, gy: number): string | null => {
    let best: string | null = null, bestD = venueSkyGeo.perPaper * 0.6;
    for (const l of venueHitGeo.lanes) {
      const t = streamEdgeYAt(l.top, gx), b = streamEdgeYAt(l.bot, gx);
      if (b - t < 1e-6) continue; // 그 자리에 없는 물줄기(두께 0)는 잡지 않는다
      const d = gy < t ? t - gy : gy > b ? gy - b : 0;
      if (d < bestD || (d === 0 && bestD === 0)) { bestD = d; best = l.key; if (d === 0) break; }
    }
    if (best == null && venueSkyGeo.gasTop.length > 0) {
      const t = streamEdgeYAt(venueSkyGeo.gasTop, gx), b = streamEdgeYAt(venueSkyGeo.gasBot, gx);
      const pad = venueSkyGeo.perPaper;
      if (gy >= t - pad && gy <= Math.max(b, t + pad) + pad) best = "unpublished";
    }
    return best;
  };
  // (구 venueFlows: 출처 간 지식 흐름을 레인 쌍으로 방향 집계 — 리본 렌더 전용이었다. v5에서 리본 제거,
  //  v6에서 useMemo 자체 삭제. 클릭 카드의 오가는 출처(inflow/outflow)는 buildVenueCard가 graph.links에서
  //  독립 재집계하므로 이 집계는 소비처 0의 유령이었다.)
  // B — 분야색 토글(기본 ON): venue 모드 별을 anchorHue로 칠한다. 토글 OFF 시만 중립 청백 안정 축.
  //   (구 기본 OFF는 Area 진화 미성숙 대응이었으나, 사용자 요청으로 기본 ON — 07-20.)
  const [venueFieldColor, setVenueFieldColor] = useState(true);
  // venue 모드 동적 효과 토글(§venue-fx, v5 07-20): drift·pulse 2종(입자는 리본과 함께 제거). reducedMotion이면 스킵.
  //   pulse는 면적에 통합돼 상시 미동을 준다. drift는 별(논문 점) 미세 표류.
  const [venueFx, setVenueFx] = useState({ drift: true, pulse: true });
  // 버그2 수정(07-19): 선택을 **레인 키**로 일반화(named/minor/unpublished 모두 클릭·강조·카드 대상).
  //   레인 키: named→"named:${slug}", minor→"minor", unpublished→"unpublished"(문자열 유일 — 충돌 없음).
  //   venueCardSlug(named slug)는 이 마스터에서 파생 — buildVenueCard의 slug 계약 유지.
  const [venueSelKey, setVenueSelKey] = useState<string | null>(null); // 출처 클릭 선택(레인 키, §Task 7·버그2)
  venueSelKeyRef.current = venueSelKey; // Esc 클로저([] deps) 최신 값 동기화(selectedRef 동형 패턴)
  // 폴드·폰(§13): 이름표의 짝 = 학회·저널 목록(아래 시트). 칩 `학회·저널`로 열고, 물줄기를 고르면 같은 시트가 그 물줄기 카드가 된다(← 목록).
  const [venueListOpen, setVenueListOpen] = useState(false);
  const [venueSheetStage, setVenueSheetStage] = useState<SheetStage>("half");
  // 출처 시트가 지금 올라와 있나 — 별 카드·필터 시트가 먼저다(한 번에 한 시트).
  const venueSheetOpen = touchLayout && mode === "venue" && (venueListOpen || venueSelKey != null) && !selected && !filterOpen;
  const venueCardSlug = venueSelKey?.startsWith("named:") ? venueSelKey.slice(6) : null; // named 레인만 상세 카드 slug
  // 출처 카드 집계(§Task 7): named 레인 선택 시 buildVenueCard 재계산. graph.nodes/links에서 직접 추출.
  const venueCard = useMemo(() => {
    if (!venueCardSlug) return null;
    // D — mapStatus 필터: venueLanes·venuePos와 동일 기준(active만). 셸브 논문이 카드에 섞이는 문제 방지.
    const nodes = graph.nodes
      .filter((n) => n.kind === "paper" && n.mapStatus === "active")
      .map((n) => ({ id: n.id, title: n.title ?? "(제목 없음)", venueSlug: n.venueSlug, venueShort: n.venueShort, t: n.t, citationCount: n.citationCount, anchorId: n.anchorId, anchorName: n.anchorName, anchorHue: n.anchorHue }));
    const links = graph.links.map((l) => ({
      source: typeof l.source === "string" ? l.source : (l.source as any).id,
      target: typeof l.target === "string" ? l.target : (l.target as any).id,
      type: l.type,
      tier: l.tier,
    }));
    return buildVenueCard(venueCardSlug, nodes, links);
  }, [venueCardSlug, graph]);
  // 간이 카드(버그2): minor·unpublished 레인 선택 시 — venueLanes에서 직접 편수·기간·대표작 구성(buildVenueCard 미사용).
  //   minor="기타 N곳 개별 목록"·unpublished="미게재 arXiv 직행" 요지. named는 위 상세 카드가 담당해 null.
  const venueSimpleCard = useMemo(() => {
    if (!venueSelKey || venueSelKey.startsWith("named:")) return null; // named는 상세 카드가 담당
    const lane = venueLanes.find((l) => (l.kind === "named" ? `named:${l.slug}` : l.kind) === venueSelKey);
    if (!lane || lane.kind === "named") return null;
    const ids = new Set(lane.ids);
    const mine = (graph.nodes as G2Node[]).filter((n) => n.kind === "paper" && ids.has(n.id));
    const ts = mine.map((n) => n.t).filter((t): t is number => t != null);
    const yearMin = ts.length ? Math.floor(Math.min(...ts)) : null;
    const yearMax = ts.length ? Math.floor(Math.max(...ts)) : null;
    const topPapers = [...mine]
      .sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1))
      .slice(0, 3)
      .map((n) => ({ id: n.id, title: n.title ?? "(제목 없음)", citationCount: n.citationCount }));
    return {
      kind: lane.kind,
      title: lane.kind === "minor" ? VENUE_COPY.minorName(lane.members.length) : VENUE_COPY.gasName,
      count: lane.count,
      yearMin, yearMax,
      // minor: 개별 출처 목록(편수순 상위). unpublished: 목록 없음.
      members: lane.kind === "minor" ? lane.members.slice(0, 8) : [],
      topPapers,
      // 가스(게재 전): 해마다 수를 글로(면적은 편수를 정확히 읽게 하지 않는다 — 검토 §4.7 안 2). 늦은 해부터.
      years: lane.kind === "unpublished"
        ? [...venueSkyGeo.gasYears].sort((a, b) => b.year - a.year).map((g) => VENUE_COPY.gasYear(g.year, g.count, g.total))
        : [],
      // 가스 안 별의 확인 결과(v8.8): 나눔 한 줄 + 출처를 못 정한 별(늦게 발표된 순 — 고르면 그 별로).
      ...(lane.kind === "unpublished"
        ? {
            split: VENUE_COPY.gasSplit(venueGasSplit),
            unsure: mine.filter((n) => n.venueGas?.state === "unsure")
              .sort((a, b) => (b.t ?? -Infinity) - (a.t ?? -Infinity) || cmpStr(a.id, b.id))
              .map((n) => ({ id: n.id, title: n.title ?? "(제목 없음)", citationCount: n.citationCount })),
          }
        : {}),
    };
  }, [venueSelKey, venueLanes, graph, venueSkyGeo, venueGasSplit]);
  // 폴드·폰 학회·저널 목록(§13 — 이름표의 짝): 지도와 같은 순서 · 해마다 막대(빛줄기 별은 학회 해) · 최근 논문 둘.
  const venueRows = useMemo(() => venueListRows(
    venueLanes,
    graph.nodes
      .filter((n) => n.kind === "paper" && n.mapStatus === "active")
      .map((n) => ({ id: n.id, title: n.title ?? "(제목 없음)", t: n.t, venueSlug: n.venueSlug, arxivT: n.arxivT, venueYear: n.venueYear })),
    { recentN: 2, unpublishedName: VENUE_COPY.gasName, minorName: VENUE_COPY.minorName },
  ), [venueLanes, graph]);

  // ═══════════════════════════════════════════════════════════════════════════
  // 출처 은하수 렌더(지도 UX §13) — 전부 venueSkyGeo 한 벌. 층(아래 → 위):
  //   pre: 띠의 빛(물줄기 별의 밀도 성운 — Z0에서 은하수는 "넓은 흐린 빛") → 성간 가스(게재 전 별의 밀도 성운) → 물줄기 면(맥동 · 단계 알파) →
  //        빛줄기(가스 → 물줄기) → (별 = nodeCanvasObject, 점광원 — 계보와 같은 drawStar)
  //   post: 이름(물줄기 · 가스 · 별 — 한 번에 자리를 정해 겹치지 않는다) → 시간 눈금(띠 아래, 띠가 화면 밖이면 화면 바닥에 붙는다)
  // ═══════════════════════════════════════════════════════════════════════════

  // 물줄기 평소 색 = 저채도 중립(R3): 청회색 명도 단계만으로 구분(출처 15색 상시 금지 — 이름표가 정체성). 기타는 한 단계 어둡게.
  const venueLaneRGB = (key: string, namedIdx: number, namedCount: number): { r: number; g: number; b: number } => {
    if (key === "minor") return { r: 138, g: 150, b: 176 };
    const t = namedCount > 1 ? namedIdx / (namedCount - 1) : 0;
    const l = 196 - Math.round(t * 40); // 196→156
    return { r: Math.round(l * 0.9), g: Math.round(l * 0.95), b: l };
  };

  // 짚은 물줄기(데스크톱 포인터 — 숨은 이름은 짚으면 보인다, 검토 §4.7) · 지금 구도 영역(카메라 경계·이름 영역) · 첫 구도 줌(확대 단계의 기준).
  const venueHoverLaneRef = useRef<{ key: string; gx: number } | null>(null);
  // G-3: 점화(lit) 라벨 겹침 컬링용(계보 nodeCanvasObject) — 프레임마다 초기화되는 이미 그린 라벨 rect 목록.
  const litLabelRectsRef = useRef<Array<[number, number, number, number]>>([]);
  const venueRectRef = useRef<ViewRect | null>(null);
  const venueHomeKRef = useRef(1);

  // ① 물줄기 면(R3) + 맥동(R6) + 페이드인(R8) + 단계 알파(Z0은 빛이 면을 대신한다 — VENUE_LANE_STAGE_K).
  //    정점을 부드러운 2차 곡선으로(streamEdgeYAt과 같은 곡선 — 별이 그 사이에 놓였다). 물줄기마다 가운데 결(두께의 가운데 40%)을 한 번 더 밝혀
  //    붙어 있는 물줄기들이 한 장의 회색 판이 아니라 나란히 흐르는 빛줄기로 읽히게 한다. 띠의 양끝(시간 자 끝 VENUE_END_FADE)은 옅어진다 —
  //    오른쪽 끝은 벽이 아니라 지금이다. 고른 물줄기는 맥동을 멈추고 선명, 나머지는 감쇠.
  const traceLane = (ctx: CanvasRenderingContext2D, bands: readonly SkyBand[], inset: number) => {
    const top = (b: SkyBand) => b.yTop + (b.yBot - b.yTop) * inset;
    const bot = (b: SkyBand) => b.yBot - (b.yBot - b.yTop) * inset;
    ctx.beginPath();
    ctx.moveTo(bands[0].x, top(bands[0]));
    for (let i = 1; i < bands.length; i++) {
      ctx.quadraticCurveTo(bands[i - 1].x, top(bands[i - 1]), (bands[i - 1].x + bands[i].x) / 2, (top(bands[i - 1]) + top(bands[i])) / 2);
    }
    ctx.lineTo(bands[bands.length - 1].x, top(bands[bands.length - 1]));
    ctx.lineTo(bands[bands.length - 1].x, bot(bands[bands.length - 1]));
    for (let i = bands.length - 2; i >= 0; i--) {
      ctx.quadraticCurveTo(bands[i + 1].x, bot(bands[i + 1]), (bands[i + 1].x + bands[i].x) / 2, (bot(bands[i + 1]) + bot(bands[i])) / 2);
    }
    ctx.lineTo(bands[0].x, bot(bands[0]));
    ctx.closePath();
  };
  const drawVenueStreams = (ctx: CanvasRenderingContext2D, gs: number, now: number, fade: number, pulseOn: boolean, stageK: number) => {
    const namedCount = venueSkyGeo.lanes.filter((l) => l.lane.kind === "named").length;
    const selKey = venueSelKey;
    const hoverKey = venueHoverLaneRef.current?.key ?? null;
    const { x0, x1 } = venueSkyGeo.ruler;
    const endFrac = VENUE_END_FADE;
    ctx.save();
    ctx.lineJoin = "round";
    let namedIdx = -1;
    for (const { key, lane, bands } of venueSkyGeo.lanes) {
      if (lane.kind === "named") namedIdx++;
      if (bands.length < 2) continue;
      const rgb = venueLaneRGB(key, lane.kind === "named" ? namedIdx : 0, namedCount);
      const base = lane.kind === "named" ? 0.16 : 0.11;
      const isSel = selKey === key;
      let alpha = base;
      if (pulseOn && !isSel) {
        const weight = Math.min(0.06, lane.count / 400);
        alpha = base + weight + Math.sin(now / 1600 + namedIdx * 0.9) * 0.02;
      } else if (isSel) alpha = base + 0.12;
      if (hoverKey === key && !isSel) alpha += 0.05;
      if (selKey && !isSel) alpha *= 0.35;
      alpha = Math.max(0, Math.min(0.4, alpha)) * fade * (isSel ? 1 : stageK);
      // 양끝이 옅어지는 가로 물감(시간 자 끝에서 VENUE_END_FADE 안쪽까지)
      const ink = (a: number) => `rgba(${rgb.r},${rgb.g},${rgb.b},${a})`;
      const grad = ctx.createLinearGradient(x0, 0, x1, 0);
      grad.addColorStop(0, ink(0.2)); grad.addColorStop(endFrac, ink(1)); grad.addColorStop(1 - endFrac, ink(1)); grad.addColorStop(1, ink(0.2));
      traceLane(ctx, bands, 0);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = grad;
      ctx.lineWidth = 0.8 / gs;
      ctx.stroke();
      // 가운데 결 — 같은 물감으로 한 번 더(빛나는 물줄기)
      traceLane(ctx, bands, VENUE_LANE_CORE_INSET);
      ctx.globalAlpha = alpha * VENUE_LANE_CORE_ALPHA;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  // ② 띠의 빛 · 성간 가스 — 계보 성운과 같은 굽기(nebula.ts bakeNebula: 별 밀도를 가우시안으로 번진 한 장, 색 = 앵커 hue의 변주 nebulaTint).
  //    띠의 빛 = 물줄기 별(잔여는 밝은 회청) — 낱낱이 보이지 않는 별들의 빛(Stellarium "넓은 흐린 빛"). Z0 1 → Z1 0.5 → Z2 0(계보 성운과 같은 단계).
  //    가스 = 게재 전 별(잔여는 가스 청회) — 더 넓게 번지고 가까이 가도 남는다. 별 자리가 바뀔 때만 다시 굽고, 매 프레임은 drawImage만.
  const venueNebulaStars = useMemo(() => {
    const tints = new Map<string, string>();
    const tint = (hue: string) => {
      let t = tints.get(hue);
      if (t == null) { t = nebulaTint(hue, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD); tints.set(hue, t); }
      return t;
    };
    const glow: NebulaStar[] = [], gas: NebulaStar[] = [];
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active") continue;
      const p = venuePos.get(n.id);
      if (!p) continue;
      const plain = !venueFieldColor || n.anchorId == null;
      (p.gas ? gas : glow).push({ x: p.x, y: p.y, hue: plain ? (p.gas ? VENUE_GAS_INK : VENUE_GLOW_INK) : tint(n.anchorHue) });
    }
    return { glow, gas };
  }, [graph, venuePos, venueFieldColor]);
  const venueNebulaRef = useRef<({ src: NebulaStar[]; canvas: HTMLCanvasElement | null; bake: NebulaBake | null } | null)[]>([null, null]);
  const drawVenueNebula = (ctx: CanvasRenderingContext2D, which: 0 | 1, level: number) => {
    const src = which === 0 ? venueNebulaStars.glow : venueNebulaStars.gas;
    if (level <= 0.005 || src.length === 0) return;
    let nb = venueNebulaRef.current[which];
    if (!nb || nb.src !== src) {
      const bake = bakeNebula(src, which === 0
        ? { size: NEBULA_GRID, sigmaFrac: VENUE_GLOW_SIGMA_FRAC, alphaMax: VENUE_GLOW_ALPHA_MAX }
        : { size: NEBULA_GRID, sigmaFrac: VENUE_GAS_SIGMA_FRAC, alphaMax: VENUE_GAS_ALPHA_MAX });
      let canvas: HTMLCanvasElement | null = null;
      if (bake) {
        canvas = document.createElement("canvas");
        canvas.width = canvas.height = bake.size;
        canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(bake.data), bake.size, bake.size), 0, 0);
      }
      nb = { src, canvas, bake };
      venueNebulaRef.current[which] = nb;
    }
    if (!nb.canvas || !nb.bake) return;
    ctx.save();
    ctx.globalAlpha = level;
    ctx.globalCompositeOperation = "source-over";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(nb.canvas, nb.bake.minX, nb.bake.minY, nb.bake.span, nb.bake.span);
    ctx.restore();
  };

  // ③ 빛줄기(안 ② — 별이 가스에서 태어나 제 물줄기로 들어간다): arXiv 달의 가스 자리 → 학회 해 물줄기의 별. 가스 쪽은 0에서 시작해 별 쪽으로 밝아지는
  //    가는 선(별의 코어 색) — 수평으로 떠나 물줄기 높이로 휘어 오른다(시간은 오른쪽으로 흐른다). 빛 한 알이 가스 → 별로 흘러 방향을 말한다(움직임 줄이기면 없음).
  //    별이 흐려지면(찾기 · 점화 · 물줄기 선택) 길도 같이 흐려진다.
  const drawCondensePaths = (ctx: CanvasRenderingContext2D, gs: number, now: number, fade: number) => {
    if (venueSkyGeo.paths.length === 0) return;
    ctx.save();
    ctx.lineCap = "round";
    for (const p of venueSkyGeo.paths) {
      const n = nodeById.get(p.id) as (G2Node & { x?: number; y?: number }) | undefined;
      if (!n || n.x == null || n.y == null) continue;
      let k = 1;
      if (nodeDim(p.id)) k = 0.15;
      if (fire && fire.self !== p.id) k = Math.min(k, fire.all.has(p.id) ? 0.5 : 0.12);
      if (venueSelKey && venueSelKey !== "unpublished" && venueLaneKeyOf.get(p.id) !== venueSelKey) k = Math.min(k, 0.2);
      const a = VENUE_PATH_ALPHA * k * fade;
      if (a <= 0.01) continue;
      const fx = p.from.x, fy = p.from.y, tx = n.x, ty = n.y, mx = (fx + tx) / 2;
      const ink = anchorInks(venueFieldColor ? n.anchorHue : VENUE_GLOW_INK).mid;
      const grad = ctx.createLinearGradient(fx, fy, tx, ty);
      grad.addColorStop(0, `${ink}00`);
      grad.addColorStop(0.35, `${ink}66`);
      grad.addColorStop(1, ink);
      ctx.globalAlpha = a;
      ctx.strokeStyle = grad;
      ctx.lineWidth = VENUE_PATH_W / gs;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.bezierCurveTo(mx, fy, mx, ty, tx, ty);
      ctx.stroke();
      if (!reducedMotion) {
        const u = (now / VENUE_PATH_FLOW_MS + hash01(p.id)) % 1;
        const v = 1 - u;
        const bx = v * v * v * fx + 3 * v * v * u * mx + 3 * v * u * u * mx + u * u * u * tx;
        const by = v * v * v * fy + 3 * v * v * u * fy + 3 * v * u * u * ty + u * u * u * ty;
        ctx.globalCompositeOperation = "lighter";
        drawLight(ctx, lightAtlas(venueFieldColor ? n.anchorHue : VENUE_GLOW_INK), 1, bx, by, (VENUE_PATH_BEAD_R * 2) / gs, a * Math.sin(Math.PI * u));
        ctx.globalCompositeOperation = "source-over";
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  };

  // ④ 이름(물줄기 · 가스 · 별) — 한 번에 자리 정하기(venue-sky placeAtSpots: 우선순위가 높은 이름부터, 놓인 이름끼리 겹치지 않는다).
  //    우선순위: 고른 별 · 짚은 별 · 점화로 켜진 별 · 찾은 사람의 별 > 짚은 물줄기 > 가스 이름 > 물줄기 이름(편수 순) >
  //             Z1 가스 해마다 수 · 밝은 별 이름 > Z2 별 제목(인용 순).
  //    물줄기 이름 = 화면에서 글자 높이의 VENUE_NAME_FIT배 이상 굵은 곳에만(가장 굵은 해부터 — 줄이면 큰 물줄기 이름만, 당기면 차례로 나온다).
  //    별 이름 자리 = 아래 → 오른쪽 → 왼쪽 → 위. 글자는 화면 크기 고정(줌으로 커지지 않는다 — 옛 화면 11 "제목이 화면을 덮는다").
  const venueNotable = useMemo(() => {
    // 물줄기 · 가스 층마다 인용 상위 2 + 빛살 별(영향력 인용 상위 5%) — Z1 "몇 해" 단계의 밝은 별.
    const out = new Set<string>();
    const groups = new Map<string, G2Node[]>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active") continue;
      const p = venuePos.get(n.id);
      if (!p) continue;
      const g = p.gas ? `gas:${n.anchorId ?? RESIDUAL_ANCHOR.key}` : venueLaneKeyOf.get(n.id) ?? "";
      const a = groups.get(g) ?? [];
      a.push(n);
      groups.set(g, a);
      if (spikeTier(n.influentialCitationCount ?? 0, spikeTh) != null) out.add(n.id);
    }
    for (const xs of groups.values()) {
      xs.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1) || cmpStr(a.id, b.id));
      for (const n of xs.slice(0, 2)) out.add(n.id);
    }
    return out;
  }, [graph, venuePos, venueLaneKeyOf, spikeTh]);
  const drawVenueLabels = (ctx: CanvasRenderingContext2D, fade: number) => {
    const rect = venueRectRef.current;
    if (!rect || fade <= 0.01) return;
    const dpr = window.devicePixelRatio || 1;
    const T = ctx.getTransform();
    const k = T.a / dpr;
    const sx = (gx: number) => (T.a * gx + T.e) / dpr, sy = (gy: number) => (T.d * gy + T.f) / dpr;
    const stage = venueStageOf(k, venueHomeKRef.current, VENUE_Z1_RATIO, VENUE_Z2_RATIO);
    const laneFont = `600 ${FS[0]}px sans-serif`, gasFont = `500 ${FS[0]}px sans-serif`, starFont = `${FS_BADGE}px sans-serif`, smallFont = `${FS_BADGE}px sans-serif`;
    type Txt = { text: string; font: string; color: string; alpha: number };
    const texts = new Map<string, Txt>();
    const asks: SpotAsk[] = [];
    ctx.save();
    const widthOf = (text: string, font: string) => { ctx.font = font; return ctx.measureText(text).width; };
    const bounds: ScreenRect = { x0: rect.left - VENUE_PAD_PX / 2, y0: rect.top, x1: rect.right + VENUE_PAD_PX / 2, y1: rect.bottom };
    const ask = (key: string, priority: number, t: Txt, h: number, spots: { x: number; y: number }[]) => {
      if (spots.length === 0) return;
      texts.set(key, t);
      asks.push({ key, priority, w: widthOf(t.text, t.font) + 6, h: h + 2, spots });
    };
    const selKey = venueSelKey;
    // 별 이름 — 후보 별: 고른·짚은·점화·찾은 사람 별(늘), Z1 밝은 별, Z2 모든 별(화면 안).
    const now = performance.now();
    const starAsk = (n: G2Node & { x?: number; y?: number }, priority: number, text: string, color: string) => {
      if (n.x == null || n.y == null) return;
      const x = sx(n.x), y = sy(n.y);
      if (x < bounds.x0 || x > bounds.x1 || y < bounds.y0 || y > bounds.y1) return;
      const r = (venuePos.get(n.id)?.r ?? 7) * Math.min(k, LIGHT_SIZE_REF_ZOOM) * LIGHT_MID_R * 0.8 + 3;
      const w = widthOf(text, starFont) + 6, h = FS_BADGE + 2;
      ask(`s:${n.id}`, priority, { text, font: starFont, color, alpha: 1 }, FS_BADGE, [
        { x, y: y + r + h / 2 }, { x: x + r + w / 2, y }, { x: x - r - w / 2, y }, { x, y: y - r - h / 2 },
      ]);
    };
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
      if (n.kind !== "paper" || n.mapStatus !== "active" || !n.alias) continue;
      const cite = Math.min(99999, n.citationCount ?? 0);
      const isSel = selected?.id === n.id, isHover = hoverId === n.id;
      const role = fire ? (fire.self === n.id ? "self" : fire.anc.has(n.id) ? "anc" : fire.desc.has(n.id) ? "desc" : null) : null;
      const lit = role != null && inFindOrSelf(n.id);
      const cst = constellationOf(n.id, now);
      const year = n.t != null ? Math.floor(n.t) : null;
      if (isSel || isHover) starAsk(n, 9e6 + (isSel ? 1e5 : 0), year != null ? `${n.alias} · ${year}` : n.alias, "#ffffff");
      else if (lit) starAsk(n, 8e6 + cite, year != null ? `${n.alias} · ${year}` : n.alias, role === "anc" ? C.anc : role === "desc" ? C.desc : "#ffffff");
      else if (cst?.inside) starAsk(n, 7e6 + cite, n.alias, "#d6def6");
      else if (fire || (selKey && venueLaneKeyOf.get(n.id) !== selKey)) continue; // 점화·물줄기 선택 중에는 그 밖 별 이름을 달지 않는다
      else if (nodeDim(n.id)) continue;
      else if (stage >= 2) starAsk(n, 1e5 + cite, n.alias, "#aeb9de");
      else if (stage >= 1 && venueNotable.has(n.id)) starAsk(n, 2e5 + cite, n.alias, "#aeb9de");
    }
    // 물줄기 이름 — 짚은 물줄기는 짚은 자리(그 x에서 굵으면)부터.
    const hover = venueHoverLaneRef.current;
    for (const { key, lane, bands } of venueSkyGeo.lanes) {
      const name = lane.kind === "named" ? lane.short : VENUE_COPY.minorName(lane.members.length);
      const t: Txt = { text: VENUE_COPY.laneLabel(name.length > 20 ? `${name.slice(0, 19)}…` : name, lane.count), font: laneFont, color: selKey === key ? "#eef4ff" : "#d6e0f6", alpha: selKey && selKey !== key ? 0.4 : 1 };
      const isHover = hover?.key === key;
      // 이름을 실을 만큼 굵은 곳만(가장 굵은 해부터) — 짚은 물줄기·고른 물줄기는 가늘어도 그 물줄기 위에
      const spots = laneLabelSpots(bands, sx, sy, k, isHover || selKey === key ? 0 : FS[0] * VENUE_NAME_FIT);
      if (isHover && hover) {
        const top = streamEdgeYAt(bands.map((b) => ({ x: b.x, y: b.yTop })), hover.gx), bot = streamEdgeYAt(bands.map((b) => ({ x: b.x, y: b.yBot })), hover.gx);
        if (bot - top > 1e-6) spots.unshift({ x: sx(hover.gx), y: sy((top + bot) / 2) });
      }
      ask(`l:${key}`, (isHover ? 6e6 : selKey === key ? 5.5e6 : 4e6) + lane.count, t, FS[0], spots);
    }
    // 가스 — Z0: 한 이름(그 수) · Z1 이상: 해마다 수(그해 논문 몫) — 면적은 편수를 정확히 읽게 하지 않는다(수는 글로).
    if (venueSkyGeo.gasCount > 0) {
      const gasColor = "#c4cce6", gasAlpha = selKey && selKey !== "unpublished" ? 0.4 : 0.92;
      const gy = [...venueSkyGeo.gasYears].sort((a, b) => b.count - a.count || b.year - a.year);
      const fitH = FS[0] * VENUE_NAME_FIT;
      ask("g:all", (hover?.key === "unpublished" ? 6e6 : 5e6), { text: VENUE_COPY.gasLabel(venueSkyGeo.gasCount), font: gasFont, color: gasColor, alpha: gasAlpha }, FS[0],
        gy.filter((g) => g.thick * k >= fitH).map((g) => ({ x: sx(g.x), y: sy(g.y) })));
      if (stage >= 1) {
        for (const g of gy) {
          if (g.thick * k < FS_BADGE * VENUE_NAME_FIT) continue;
          // 그 해 가스 가운데 → 그 아래·위 한 줄(가스 이름이 가장 굵은 해 가운데를 차지하면 그 아래로)
          const gx = sx(g.x), gyy = sy(g.y), step = FS[0] * 1.6;
          ask(`g:${g.year}`, 3e6 + g.year, { text: VENUE_COPY.gasYear(g.year, g.count, g.total), font: smallFont, color: gasColor, alpha: gasAlpha * 0.9 }, FS_BADGE,
            [{ x: gx, y: gyy }, { x: gx, y: gyy + step }, { x: gx, y: gyy - step }]);
        }
      }
    }
    const placed = placeAtSpots(asks, { bounds, pad: 3 });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    for (const [key, p] of placed) {
      const t = texts.get(key)!;
      ctx.font = t.font;
      ctx.globalAlpha = LABEL_HALO_ALPHA * t.alpha * fade;
      ctx.strokeStyle = cssRef.current.bg;
      ctx.lineWidth = LABEL_HALO_W;
      ctx.strokeText(t.text, p.x, p.y);
      ctx.globalAlpha = t.alpha * fade;
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, p.x, p.y);
    }
    ctx.restore();
  };

  // ⑤ 시간 눈금(화면 고정층) — 해 경계 큰 눈금 + 해 이름은 해 칸 가운데(칸 폭이 해마다 다르다는 것을 알린다 — 별이 많은 해가 넓다), 칸이 넓은 달은
  //    작은 눈금과 달 이름(axisMarks — 자리가 모자라면 마지막 해 · 5의 배수 해 · 늦은 해 순). 띠 바로 아래, 띠가 화면 아래로 나가면 화면 바닥에 붙는다.
  const drawVenueAxis = (ctx: CanvasRenderingContext2D, fade: number) => {
    const rect = venueRectRef.current;
    if (!rect || fade <= 0.01) return;
    const dpr = window.devicePixelRatio || 1;
    const T = ctx.getTransform();
    const sx = (gx: number) => (T.a * gx + T.e) / dpr;
    const boxBottom = (T.d * venueSkyGeo.box.y1 + T.f) / dpr;
    const y = Math.min(boxBottom + GAP.inner * 2, rect.bottom + GAP.block - FS_BADGE);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = `${FS_BADGE}px sans-serif`;
    const yearW = ctx.measureText("2026").width + 4, monthW = ctx.measureText("12월").width + 2;
    const { marks, labels } = axisMarks(venueSkyGeo.ruler, sx, { left: rect.left, right: rect.right }, {
      yearW, monthW, minTickPx: 5, gap: GAP.inner, monthText: VENUE_COPY.month,
    });
    ctx.strokeStyle = "rgba(120,132,175,1)";
    for (const m of marks) {
      ctx.globalAlpha = (m.kind === "year" ? 0.55 : 0.28) * fade;
      ctx.lineWidth = m.kind === "year" ? 1.2 : 0.6;
      ctx.beginPath();
      ctx.moveTo(m.x, y - (m.kind === "year" ? 6 : 3));
      ctx.lineTo(m.x, y);
      ctx.stroke();
    }
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.lineJoin = "round";
    for (const l of labels) {
      ctx.globalAlpha = LABEL_HALO_ALPHA * fade;
      ctx.strokeStyle = cssRef.current.bg;
      ctx.lineWidth = LABEL_HALO_W;
      ctx.strokeText(l.text, l.x, y + 3);
      ctx.globalAlpha = (l.kind === "year" ? 0.75 : 0.45) * fade;
      ctx.fillStyle = "rgba(150,162,200,1)";
      ctx.fillText(l.text, l.x, y + 3);
    }
    ctx.restore();
  };

  // ④ 출처 간 흐름(inflow/outflow)은 지도 리본 렌더를 제거(v5 07-20, 사용자 "별 의미 없음").
  //    흐름은 클릭 카드(buildVenueCard)의 inflow/outflow에서만 노출 — 카드가 graph.links에서 독립 재집계한다.
  //    (구 drawVenueRibbons: 무게중심 아크 리본 + 방향 그라데이션 + 해류 입자. v6에서 venueFlows까지 삭제.)

  // 현 배치의 목표 좌표(id→{x,y}). geneology는 null(프레임 루프가 baseAngle+회전+진동 전담).
  //   출처는 사전 배치 맵. 미배치 노드(스텁 등)는 폴백으로 geneology 좌표 사용.
  const modeTargets: Map<string, { x: number; y: number }> | null = useMemo(() => {
    if (mode !== "venue") return null; // entity는 ForceGraph2D 자체가 없다(T9 조기 반환)
    // 폴백: 사전 배치에 없는 노드는 geneology 극좌표(회전 0 기준)로.
    const out = new Map<string, { x: number; y: number }>(venuePos);
    for (const n of graph.nodes) {
      if (out.has(n.id)) continue;
      const p = layout.pos.get(n.id);
      if (p) out.set(n.id, { x: Math.cos(p.baseAngle) * p.baseRadius, y: Math.sin(p.baseAngle) * p.baseRadius });
    }
    return out;
  }, [mode, venuePos, graph, layout]);

  // 모드 전환 감지 → 전이 시작(현 렌더 좌표를 from으로). reducedMotion이면 전이 없이 즉시 목표(틱 미가동 대비).
  useEffect(() => {
    if (prevModeRef.current === mode) return;
    const prevMode = prevModeRef.current;
    prevModeRef.current = mode;
    // 엔티티 지도(T9)는 논문 노드가 없다 — 들고 날 때 lerp 없이 즉시, 전환 잠금도 풀어 둔다.
    //   들어갈 때 fgReady를 내린다: ForceGraph2D가 언마운트되고, 돌아와 새 인스턴스가 마운트되면 ref 콜백이
    //   다시 true로 올려 힘 해제 effect([graph, fgReady, layout])가 새 인스턴스에 다시 돈다(기본 d3 힘 잔존 방지).
    if (mode === "entity") setFgReady(false);
    if (reducedMotion || mode === "entity" || prevMode === "entity") {
      modeTransitionRef.current = null;
      interactionLockedRef.current = false;
      return;
    }
    const from = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
      if (n.x != null && n.y != null) from.set(n.id, { x: n.x, y: n.y });
    }
    // 모드 전환 스태거(§4.2): 가까운 별(원점에서) 먼저 — 순위 비율로 시작을 늦추고 각 별은 LONG/2 동안 EASE_STANDARD. 총 LONG.
    const ids = [...from.entries()].sort((a, b) => Math.hypot(a[1].x, a[1].y) - Math.hypot(b[1].x, b[1].y)).map(([id]) => id);
    const delay = new Map(ids.map((id, i) => [id, (i / Math.max(1, ids.length)) * (MODE_LERP_MS / 2)]));
    modeTransitionRef.current = { start: performance.now(), from, delay };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, graph, reducedMotion]);

  // 카드 확장 데이터: 선택 노드의 정체·계량·자원 — 전부 G2Node에서(추가 fetch 없음).
  //   (구 구현형제·방법%·세대깊이 칩은 07-17 카드 개편에서 제거 — "한눈에" 원칙의 소음이었다.
  //    intentProfile·generationDepth stats는 통계 패널 몫으로 남는다.)
  const cardExtra = useMemo(() => {
    if (!selected) return null;
    // 태스크 라벨: primaryTaskSlug 프리티(image-classification → Image Classification). 없으면 null.
    const taskLabel = selected.primaryTaskSlug
      ? selected.primaryTaskSlug.replace(/[-_]+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase())
      : null;
    return {
      officialRepoStars: selected.hasOfficialRepo ? selected.officialRepoStars : null,
      repoKey: selected.repoKeys[0] ?? null, // 스타순 대표(공식 보유 시 사실상 공식 레포)
      starVelocity: selected.starVelocity,         // 위성 꼬리와 같은 원천 — 자원 줄 레포 "★ +n/주"
      citationVelocity: selected.citationVelocity, // 별 혜성과 같은 원천 — 메타 줄 "인용 +n/주"
      hasModel: selected.artifactKinds.includes("model"),
      hasDataset: selected.artifactKinds.includes("dataset"),
      hfModelUrl: selected.hfModelUrl,
      hfModelId: selected.hfModelId,
      hfModelCount: selected.hfModelCount,
      hfDatasetUrl: selected.hfDatasetUrl,
      hfDatasetId: selected.hfDatasetId,
      hfDatasetCount: selected.hfDatasetCount,
      degree: selected.degree,
      citationCount: selected.citationCount,
      influentialCitationCount: selected.influentialCitationCount,
      taskLabel,
      year: selected.t != null ? String(Math.floor(selected.t)) : null, // 발표연도(지도 반지름 원천 t) — 계보 fetch 대기 없이 즉시
      authorsLabel: authorLabel(selected.firstAuthorName, selected.authorCount),
      org: selected.orgs[0] ?? null,
      venueDisplay: selected.venueShort ?? null,
    };
  }, [selected]);

  // 리플레이 실행(§1.9 Task 10 Step 1): replaying 켜지면 전 노드 숨김→연도 오름차순 스태거 낙하(총 18s·개별 600ms).
  //   일지 2묶음: replayBy "mine"이면 순서만 내가 들인 순(세션 at 순 → 세션 안 들어온 순)으로 바뀌고, 세션이 바뀌는 순번마다
  //   관측 기록 줄(replaySid — 고정·순회 줄과 같은 활자, 같은 자리)을 갈아 끼운다.
  //   각 노드의 fallInRef 시작 시각을 순번×간격으로 예약. 간선은 양끝 입장 후 페이드인(replayEnteredRef 판정).
  //   종료(전체 입장)·스킵(클릭)·언마운트 시 복원. reducedMotion이면 즉시 전체 표시(연출 스킵).
  useEffect(() => {
    if (!replaying) return;
    if (reducedMotion) { setReplaying(false); return; }
    let order: G2Node[];
    const marks: { at: number; sid: string }[] = []; // 내가 들인 순: 순번 at부터 그 세션의 별이 떨어진다
    if (replayBy === "mine") {
      // 세션 at 순 → 세션 안 들어온 순. 일지 밖 노드(스텁 등)는 끝에(연도 순의 "연도 없음"과 같은 자리).
      const byId = new Map(graph.nodes.map((n) => [n.id, n]));
      order = lensOrder(lens).flatMap((id) => byId.get(id) ?? []);
      const inLens = new Set(order.map((n) => n.id));
      let prev: string | undefined;
      order.forEach((n, i) => {
        const sid = sessionOf.get(n.id);
        if (sid && sid !== prev) marks.push({ at: i, sid });
        prev = sid;
      });
      order = [...order, ...graph.nodes.filter((n) => !inLens.has(n.id))];
    } else {
      const papers = (graph.nodes.filter((n) => n.t != null) as G2Node[]).slice().sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
      const undated = graph.nodes.filter((n) => n.t == null);
      order = [...papers, ...undated];
    }
    replayHiddenRef.current = new Set(order.map((n) => n.id));
    replayEnteredRef.current = new Set();
    fallInRef.current.clear();
    const start = performance.now();
    const step = order.length > 1 ? (REPLAY_TOTAL_MS - FALL_IN_MS) / (order.length - 1) : 0;
    const timers: number[] = [];
    order.forEach((n, i) => {
      const t = window.setTimeout(() => {
        replayHiddenRef.current.delete(n.id);
        replayEnteredRef.current.add(n.id);
        fallInRef.current.set(n.id, performance.now());
      }, i * step);
      timers.push(t);
    });
    for (const c of marks) timers.push(window.setTimeout(() => setReplaySid(c.sid), c.at * step));
    // 종료: 마지막 낙하 완료 후 상태 복원.
    const done = window.setTimeout(() => setReplaying(false), (order.length - 1) * step + FALL_IN_MS + 100);
    timers.push(done);
    void start;
    return () => {
      for (const t of timers) window.clearTimeout(t);
      replayHiddenRef.current.clear();
      replayEnteredRef.current.clear();
      fallInRef.current.clear();
      setReplaySid(null);
    };
  }, [replaying, graph, reducedMotion, replayBy, lens, sessionOf]);

  // 회전 3층 상태(캔버스 콜백 전용 ref — 리렌더 없이 프레임에서 누적).
  const bgRotRef = useRef(0);          // 배경·코어 회전각(누적)
  const sceneRotRef = useRef(0);       // 장면 회전각(누적)
  const sceneVelRef = useRef(0);       // 장면 각속도(rad/ms) — 유휴 8s 후 SCENE_ROT_RATE로 램프, 포인터 진입 시 0으로 ease.
  const lastPointerMsRef = useRef(0);  // 마지막 포인터 상호작용 시각
  const lastFrameMsRef = useRef(0);    // 이전 프레임 시각(dt 산출)
  const pointerInsideRef = useRef(false); // 포인터가 캔버스 위에 있는가(장면 회전 정지 조건)

  const fire = useMemo(() => {
    if (!selected) return null;
    // 점화 사슬은 하중(load) 인용만 탄다 — 명목(nominal)은 계승 인용의 연쇄라 사슬을 태우면
    // 실질 영향 관계가 아닌 먼 노드까지 과점화된다. 명목은 계보 카드의 "명목" 뱃지로만 노출
    // (사용자 결정 2026-07-14, §3.3 개정 — 구 명목 직계 헤어라인도 함께 폐지).
    const loadLinks = fireEdges(graph.links);
    // 세대별 배열을 flat하지 않고 깊이 맵으로 — 깊이 1 고정(07-16)이지만 소비자(fireLinkKind 세대 경계 판정)가 깊이 맵 문법이라 유지.
    // level i(0-base)의 id → 깊이 i+1. anc/desc Set은 맵 키에서 파생해 기존 소비자(all·eraOf·fireLinkKind) 시멘틱 불변.
    const toDepth = (levels: string[][]) => {
      const m = new Map<string, number>();
      levels.forEach((lvl, i) => { for (const id of lvl) m.set(id, i + 1); });
      return m;
    };
    const ancDepth = toDepth(lineageChain(selected.id, loadLinks, "ancestors", FIRE_DEPTH));
    const descDepth = toDepth(lineageChain(selected.id, loadLinks, "descendants", FIRE_DEPTH));
    const anc = new Set(ancDepth.keys());
    const desc = new Set(descDepth.keys());
    const all = new Set<string>([selected.id, ...anc, ...desc]);
    // 활성 시대(§5): 잉크가 도착하는 링들 — 회랑 발광 밴드+연도 태그의 근거(Step 1).
    // nodeById는 fire 스코프 전용 지역 맵(onRenderFramePre의 동명 맵과 별개) — t로 도착 링(연) 집계.
    const nodeByIdFire = new Map(graph.nodes.map((n) => [n.id, n]));
    const eraOf = (ids: Set<string>) => {
      const eras = new Map<number, number>(); // 연도 → 도착 수
      for (const id of ids) {
        const n = nodeByIdFire.get(id);
        if (!n || n.t == null) continue;
        // 보이는(active) 도착만 — shelved가 사슬에 끼어도(유령 제거 07-16) 원인 없는 시대 띠를 만들지 않는다.
        if (n.kind === "paper" && n.mapStatus !== "active") continue;
        const y = Math.floor(n.t);
        eras.set(y, (eras.get(y) ?? 0) + 1);
      }
      return eras;
    };
    return { anc, desc, ancDepth, descDepth, all, self: selected.id, ancEras: eraOf(anc), descEras: eraOf(desc) };
  }, [selected, graph]);

  // ── 별빛 띠 재료(§10): 점화 집합(하중 1홉) = 띠의 선. 지도에 있는 실물(active)·날짜 있는 것만. ──
  const stripActive = stripOn && mode === "geneology" && !!selected && selected.kind === "paper" && selected.t != null;
  const stripSelf = useMemo((): StripSelf | null => (
    stripActive && selected && selected.t != null
      ? { id: selected.id, t: selected.t, c: selected.citationCount, label: selected.alias || selected.title, hue: selected.anchorHue, anchor: selected.anchorName }
      : null
  ), [stripActive, selected]);
  const stripLines = useMemo((): StripLine[] => {
    if (!stripActive || !fire || !selected) return [];
    const endId = (v: unknown) => (typeof v === "object" && v != null ? (v as { id: string }).id : (v as string));
    const grade = new Map<string, number>();
    for (const l of graph.links) {
      if (l.type !== "cites" || l.tier !== "load") continue;
      const s = endId(l.source), t = endId(l.target);
      if (s === selected.id) grade.set(t, l.grade ?? 0);
      else if (t === selected.id) grade.set(s, l.grade ?? 0);
    }
    const out: StripLine[] = [];
    for (const [ids, kind] of [[fire.anc, "anc"], [fire.desc, "desc"]] as const) {
      for (const id of ids) {
        const n = nodeIndex.get(id);
        if (!n || n.kind !== "paper" || n.mapStatus !== "active" || n.t == null) continue;
        out.push({ id, t: n.t, c: n.citationCount, kind, grade: grade.get(id) ?? 0, label: n.alias || n.title, hue: n.anchorHue, anchor: n.anchorName });
      }
    }
    return out;
  }, [stripActive, fire, selected, graph, nodeIndex]);
  // 가로 자의 바탕 = 하늘 시간 자(지평선 없이 — 띠는 흡수 여부와 무관하게 참 시기를 쓴다) · 오른쪽 끝 = 오늘.
  const stripRuler = useMemo(() => makeRadialScale({ minYear, maxYear, horizon: minYear, ...scaleOpts }).radius, [minYear, maxYear, scaleOpts]);
  const stripNow = useMemo(() => nowT(new Date()), []);
  // 덧붙임(서재 밖 토대·같은 빛) — 띠를 열 때 한 번(저장된 참고문헌만 센다, S2 호출 없음). 같은 빛은 지도의 서재 별로 풀어 둔다.
  const [stripExtras, setStripExtras] = useState<{ id: string; data: StripExtras } | null>(null);
  useEffect(() => {
    if (!stripActive || !selected) return;
    const id = selected.id;
    let cancelled = false;
    apiCall<StripExtras>(`/api/papers/${id}/strip-extras`, "GET").then((r) => { if (!cancelled && r.ok && r.data) setStripExtras({ id, data: r.data }); });
    return () => { cancelled = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripActive, selected?.id]);
  const extras = stripExtras && selected && stripExtras.id === selected.id ? stripExtras.data : null;
  const stripPeers = useMemo((): StripPeerLine[] | null => (extras
    ? extras.peers.flatMap((p) => {
      const n = nodeIndex.get(p.id);
      return n && n.kind === "paper" && n.mapStatus === "active" && n.t != null ? [{ id: p.id, t: n.t, label: n.alias || n.title, hue: n.anchorHue, anchor: n.anchorName, shared: p.shared }] : [];
    })
    : null), [extras, nodeIndex]);
  /** 띠의 `+ 수집` — 스텁 수집과 같은 경로(gap_collect). 지도는 지금 다시 그리지 않는다(들어오면 입장 연출로). */
  const collectFoundation = async (f: StripFoundation): Promise<boolean> => {
    const r = await apiCall<{ result?: string }>("/api/papers/collect", "POST", {
      s2Id: f.s2Id, arxivId: f.arxivId, title: f.title, openAccessPdfUrl: f.openAccessPdfUrl, entryVia: "gap_collect",
    });
    const result = (r.data as { result?: string } | null)?.result;
    return r.ok && (result === "queued" || result === "exists");
  };
  // 고른 별이 바뀌면 읽기를 비우고, 가 보기로 온 게 아니면 방금 온 별도 비운다. 빛줄기는 시트가 올라온 뒤.
  useEffect(() => {
    setStripReadId(null);
    if (!goingRef.current) setCameFromId(null);
    goingRef.current = false;
    beamAtRef.current = selected && stripOnRef.current && !reducedMotion ? performance.now() + STRIP_BEAM_DELAY_MS : 0;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id]);

  // (구 유령 소환(F-1 §6.6 ②)은 07-16 사용자 결정으로 제거 — shelved는 지도에서 렌더 완전 제외.
  //  점화 BFS는 데이터 기준 유지: 깊이 2+에서 내린 논문을 "보이지 않는 다리"로 건너 점화될 수 있다.
  //  기본 깊이 1이라 통상 비노출. 시대 띠(eraOf)는 active 도착만 집계해 보이지 않는 원인의 띠를 막는다.)

  // 클릭 안무 진행도: 700ms 동안 phase 증가(ref만 갱신, 리렌더 없음). 이 rAF는 firePhaseRef만 갱신하고,
  // 실제 캔버스 리페인트는 아래 저주기 스로틀 틱(I-1)이 점화 진행 중(조건 b) 16ms 간격으로 구동한다.
  // reduced-motion이면 rAF 없이 즉시 최종 상태(1)로 유지 — 순차·흐름 없이 최종 컷(현행 의미 보존).
  useEffect(() => {
    if (!selected) return;
    if (reducedMotion) { firePhaseRef.current = 1; return; }
    firePhaseRef.current = 0;
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / FIRE_MS);
      firePhaseRef.current = p;
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [selected?.id, reducedMotion]);

  // (구 I-1 유휴 리페인트 스로틀 — repaintTick 리렌더로 1프레임씩 리페인트하던 우회로 — 은 지도 UX 연출과 함께 걷었다:
  //   연출은 늘 켜져 있어 후광·혜성·공전·흐름이 매 프레임 움직이므로 라이브러리 연속 리페인트(autoPauseRedraw=false)가 맡는다.
  //   움직임 줄이기면 autoPauseRedraw=true — 상호작용 때만 리페인트(정적 지도).)

  // 카메라 한 번 옮기기(§4.2 카메라) — 현재 → 목표를 직선이 아니라 살짝 바깥(원점 반대쪽)으로 휜 2차 베지어로, LONG·EASE_STANDARD,
  //   줌은 로그 보간. 움직임 줄이기 = 즉시(이동 자체는 유지).
  const camAnimRef = useRef(0);
  const camBusyRef = useRef(false); // 카메라 비행 중 — onZoom이 손으로 치지 않게, 고무줄이 끼어들지 않게
  const cameraTo = (x: number, y: number, k: number) => {
    const fg = fgRef.current;
    if (!fg) return;
    cancelAnimationFrame(camAnimRef.current);
    if (reducedMotion) {
      fg.centerAt(x, y, 0);
      fg.zoom(k, 0);
      return;
    }
    const c0 = fg.centerAt() as { x: number; y: number } | undefined;
    const k0 = Number(fg.zoom()) || k;
    if (!c0) { fg.centerAt(x, y, MOTION.LONG); fg.zoom(k, MOTION.LONG); return; }
    const mx = (c0.x + x) / 2, my = (c0.y + y) / 2;
    const dist = Math.hypot(x - c0.x, y - c0.y);
    let nx = dist > 0 ? -(y - c0.y) / dist : 0, ny = dist > 0 ? (x - c0.x) / dist : 0;
    if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; } // 바깥쪽으로 휜다
    const cx = mx + nx * dist * CAMERA_ARC_BEND, cy = my + ny * dist * CAMERA_ARC_BEND;
    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / MOTION.LONG);
      const e = EASE_STANDARD(u);
      camBusyRef.current = true;
      fg.centerAt(bezier2(c0.x, cx, x, e), bezier2(c0.y, cy, y, e), 0);
      fg.zoom(k0 * Math.pow(k / k0, e), 0);
      if (u < 1) camAnimRef.current = requestAnimationFrame(step);
      else camBusyRef.current = false;
    };
    camAnimRef.current = requestAnimationFrame(step);
  };

  // ── 구도 카메라(지도 UX §9 — 시안) ──────────────────────────────────────────────────
  //   손으로 움직이는 자유는 남기고(줌 범위·고무줄 경계 안), 의미 있는 순간에는 카메라가 구도를 잡는다. 계보 모드 전용(장면각이 계보에만 있다).
  //   - 별 탭: 선택은 즉시, 이어서 누르는 동안 지도는 그대로. CAM_DWELL_MS 머물면 그 별 + 직접 인용을 시트 위에 맞춘다.
  //     그 별 방향을 위로 돌려 대개 위 = 인용한 쪽(최근) · 아래 = 인용된 쪽. 다 보이고 크기·방향도 맞으면 그대로. 닫으면 손대지 않은 경우 제자리로.
  //   - 순회·고정: 그 질문의 별자리에 맞춘다(장면각 그대로, 경로 길이에 비례한 시간). 다 보이고 충분히 크면 그대로. 초기 성도(별자리 없음)면 첫 구도로.
  //   - 손이 닿으면 비행·대기는 바로 멈춘다(손이 이긴다).
  const guided = guidedOn && mode === "geneology";
  const guidedRef = useRef(guided);
  guidedRef.current = guided;
  const dwellTimerRef = useRef<number | undefined>(undefined);
  const handMovedRef = useRef(false);    // 마지막 구도 뒤 손으로 움직였나 — 닫을 때 제자리로 돌아갈지
  const composeSnapRef = useRef<Camera | null>(null); // 별 구도를 잡기 전 카메라(닫으면 돌아갈 자리)
  const composeSoonRef = useRef(false);  // 다음 선택은 머묾 없이 바로(검색·관계 항목·딥링크처럼 일부러 고른 경우)
  const entryPendingRef = useRef(!initialFocusId && !initialSessionId); // 입장 뒤 첫 순회를 앞당길지
  const tourFlightMsRef = useRef(0);     // 지금 기록으로 옮겨 가는 비행 시간 — 그만큼 머묾을 늘린다
  // 별이 닿는 반지름(줌 하한·이동 경계의 기준).
  const rExt = useMemo(() => {
    let m = 0;
    for (const n of graph.nodes) {
      if (n.kind !== "paper") continue;
      const p = layout.pos.get(n.id);
      if (p) m = Math.max(m, p.baseRadius);
    }
    return m || R_MAX;
  }, [graph, layout]);
  const rExtRef = useRef(rExt);
  rExtRef.current = rExt;
  const kMin = canvasSize ? minZoomFor(canvasSize, rExt, CAM_FIT_MARGIN_PX) : 0.01;
  const cancelCamera = () => {
    cancelAnimationFrame(camAnimRef.current);
    camBusyRef.current = false;
  };
  const handActiveRef = useRef(false); // 손 제스처 중(누름·휠 ~ 라이브러리 zoom end) — 첫 카메라·라이브러리 초기화의 zoom 이벤트를 손으로 치지 않게
  /** 손이 닿았다 — 비행·머묾 대기를 멈춘다. */
  const handDown = () => {
    handActiveRef.current = true;
    cancelCamera();
    window.clearTimeout(dwellTimerRef.current);
    window.clearTimeout(venueDwellRef.current);
    entryPendingRef.current = false;
  };
  const currentCamera = (): Camera | null => {
    const fg = fgRef.current;
    const c = fg?.centerAt?.() as { x: number; y: number } | undefined;
    const k = Number(fg?.zoom?.());
    return c && k ? { rot: reducedMotion ? 0 : sceneRotRef.current, k, cx: c.x, cy: c.y } : null;
  };
  const applyCamera = (cam: Camera) => {
    const fg = fgRef.current;
    camBusyRef.current = true;
    if (!reducedMotion) { sceneRotRef.current = cam.rot; sceneVelRef.current = 0; }
    fg.centerAt(cam.cx, cam.cy, 0);
    fg.zoom(cam.k, 0);
  };
  const runFlight = (path: (e: number) => Camera, ms: number, to: Camera) => {
    cancelAnimationFrame(camAnimRef.current);
    const t0 = performance.now();
    const step = (now: number) => {
      const u = Math.min(1, (now - t0) / ms);
      applyCamera(path(EASE_CAMERA(u)));
      if (u < 1) camAnimRef.current = requestAnimationFrame(step);
      else { camBusyRef.current = false; limitFloorRef.current = Math.hypot(to.cx, to.cy); }
    };
    camAnimRef.current = requestAnimationFrame(step);
  };
  /** 도는 비행(별 구도·제자리·첫 구도) — 장면각·줌·중심을 함께, 도는 각도에 비례한 시간. 움직임 줄이기면 즉시(장면각은 움직임 줄이기에서 쓰지 않는다). 돌려준 값 = 걸리는 ms. */
  const flyCamera = (to: Camera, minMs: number = MOTION.LONG): number => {
    if (!fgRef.current) return 0;
    const from = currentCamera();
    if (reducedMotion || !from) { cancelAnimationFrame(camAnimRef.current); applyCamera(to); camBusyRef.current = false; return 0; }
    const ms = rotationMs(from, to, CAM_ROT_RAD_PER_MS, minMs);
    runFlight(flightOf(from, to), ms, to);
    return ms;
  };
  /** 판 이동·줌 비행(별자리) — 장면각은 그대로, 멀면 잠깐 줄였다가 다시 키운다. 경로 길이에 비례한 시간. 돌려준 값 = 걸리는 ms. */
  const flyZoom = (to: Camera): number => {
    const size = canvasCssRef.current, from = currentCamera();
    if (!fgRef.current || !size) return 0;
    if (reducedMotion || !from) { cancelAnimationFrame(camAnimRef.current); applyCamera(to); camBusyRef.current = false; return 0; }
    const f = zoomFlight(from, to, size);
    const ms = Math.max(CAM_TOUR_MIN_MS, Math.min(CAM_TOUR_MAX_MS, f.span * CAM_TOUR_MS_PER_SPAN));
    runFlight(f.at, ms, to);
    return ms;
  };
  // 고무줄 경계(§9): d3-zoom은 손 제스처를 놓친 자리와 상관없이 "손가락 밑 그래프 점" 기준으로 변환을 새로 계산해 __zoom에 쓴다.
  //   그 쓰기를 가로채 경계 밖이면 눌러 준다 — 제스처 계산은 그대로, 끌수록 덜 따라오는 저항만 생긴다. 비행 중·구도 카메라 꺼짐이면 그대로 통과.
  //   구도가 경계 밖 자리(가장자리 별 구도)에 섰으면 그 거리까지는 경계로 친다 — 손을 대는 순간 튀지 않게. 경계 안으로 돌아오면 풀린다.
  const limitFloorRef = useRef(0);
  const elasticInstalledRef = useRef(false);
  const elasticTransform = (t: { k: number; x: number; y: number; constructor: any }) => {
    const size = canvasCssRef.current;
    if (camBusyRef.current || !size) return t;
    // 출처(§13): 띠 상자 안 — 축마다 고무줄(boxPanRange · elasticInRange). 이 함수는 캔버스에 한 번 설치되니 ref만 읽는다.
    if (venueCamRef.current) {
      const rect = venueRectRef.current;
      if (!rect) return t;
      const vx = (size.w / 2 - t.x) / t.k, vy = (size.h / 2 - t.y) / t.k;
      const e = elasticInRange(vx, vy, boxPanRange(venueBoxRef.current, t.k, rect, size, CAM_PAN_VIEW_SHARE), Math.min(size.w, size.h) / 2 / t.k);
      return e ? new t.constructor(t.k, size.w / 2 - e.x * t.k, size.h / 2 - e.y * t.k) : t;
    }
    if (!guidedRef.current) return t;
    const cx = (size.w / 2 - t.x) / t.k, cy = (size.h / 2 - t.y) / t.k;
    const free = panLimit(t.k, size, rExtRef.current, CAM_PAN_VIEW_SHARE);
    if (Math.hypot(cx, cy) <= free) limitFloorRef.current = 0;
    const e = elasticCenter(cx, cy, Math.max(free, limitFloorRef.current), Math.min(size.w, size.h) / 2 / t.k);
    return e ? new t.constructor(t.k, size.w / 2 - e.x * t.k, size.h / 2 - e.y * t.k) : t;
  };
  const installElastic = (el: any) => {
    if (elasticInstalledRef.current) return;
    elasticInstalledRef.current = true;
    let cur = el.__zoom;
    Object.defineProperty(el, "__zoom", { configurable: true, get: () => cur, set: (t) => { cur = elasticTransform(t); } });
  };
  /** 첫 구도 — 장면각 0, 서재 밀도 중심, 첫 카메라와 같은 줌. */
  const homeCamera = (): Camera | null => {
    const size = canvasCssRef.current;
    if (!size) return null;
    let sx = 0, sy = 0, m = 0;
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active" || absorbedHiddenRef.current.has(n.id)) continue;
      const p = layout.pos.get(n.id);
      if (!p) continue;
      sx += Math.cos(p.baseAngle) * p.baseRadius; sy += Math.sin(p.baseAngle) * p.baseRadius; m++;
    }
    if (m === 0) return null;
    return { rot: 0, k: Math.min(size.w, size.h) / 2 / (HOME_VIEW_FRAC * R_MAX), cx: sx / m, cy: sy / m };
  };
  /** 별을 맞출 화면 영역 — 칩 줄·기록 줄·컨트롤 창·오른쪽 카드·시트를 뺀 자리. bottomReserve = 아래에서 비울 높이(시트). */
  const composeRect = (bottomReserve: number): { rect: ViewRect; visH: number } | null => {
    const size = canvasCssRef.current, el = canvasElRef.current;
    if (!size || !el) return null;
    const visH = Math.min(size.h, window.innerHeight - el.getBoundingClientRect().top);
    return {
      visH,
      rect: {
        left: touchLayout ? CAM_PAD_PX : (PANEL.left as number) + (PANEL.width as number) + CAM_PAD_PX,
        right: size.w - CAM_PAD_PX - (!touchLayout && (selected || people) ? GRAPH_CARD_W : 0), // 사람 보기 목록·카드도 오른쪽 카드 자리
        top: (touchLayout ? CHIP_ROW_H : 0) + TABLE_ROW_H * 2 + GAP.inner,
        bottom: visH - bottomReserve - GAP.block,
      },
    };
  };
  /** 구도 영역 아래에서 비울 높이 — 폴드는 시트, 데스크톱은 별빛 띠 독(켜져 있을 때). */
  const stripBottomReserve = (): number =>
    touchLayout ? sheetHeight(sheetStage, window.innerHeight) : stripActive ? stripBlockHeight(stripLines.length, false, {
      lane: !!stripPeers?.length && !stripLines.some((l) => l.kind === "desc"),
      extras: !!(extras && (extras.foundations.length || extras.peers.length)),
    }) + GAP.inner : 0;
  const baseStarsOf = (ids: Iterable<string>): BaseStar[] => {
    const out: BaseStar[] = [];
    for (const id of ids) {
      const p = layout.pos.get(id);
      if (p && visibleIds.has(id) && !absorbedHiddenRef.current.has(id)) out.push({ angle: p.baseAngle, radius: p.baseRadius });
    }
    return out;
  };
  /** 별 구도 — 그 별과 직접 인용을 시트 위에. 이미 다 보이면 움직이지 않는다. 관계 없는 별은 그대로. */
  const composeSelection = () => {
    if (!guidedRef.current || !selected || !fire || selected.kind !== "paper" || handMovedRef.current || sheetStage === "full") return;
    const size = canvasCssRef.current;
    const self = layout.pos.get(selected.id);
    // 찾기와 함께면 찾은 별 안의 관계만 담는다(숨긴 관계선 쪽으로 카메라가 물러나지 않게) — `모두 보기`면 전부.
    const fs = findSetRef.current;
    const stars = baseStarsOf(fs && !showAllRelRef.current ? [...fire.all].filter((id) => id === selected.id || fs.has(id)) : fire.all);
    if (!size || !self || stars.length < 2) return;
    const area = composeRect(stripBottomReserve());
    const cur = currentCamera();
    if (!area || !cur) return;
    // 별빛 띠(§10): 위로 세우지 않는다 — 최근 쪽이 화면 오른쪽(띠의 지금 쪽) ±60° 안에 들 때까지만 가장 작게, 그것도 고르기를 처음 시작할 때만
    //   (가 보기·이어 고르기로 옮겨 가는 동안은 하늘 방향을 지킨다). 줌 하한에 걸려도 고른 별은 영역 안에(시트 밑으로 숨지 않게).
    const chain = composeSnapRef.current != null;
    const rot = reducedMotion ? cur.rot : stripOn ? (chain ? cur.rot : alignRightRot(self.baseAngle, cur.rot, STRIP_ALIGN_TOL)) : uprightRot(self.baseAngle);
    let target = composeCamera(stars, rot, area.rect, size, kMin, CAM_COMPOSE_K_MAX);
    if (stripOn) target = keepInRect(target, { angle: self.baseAngle, radius: self.baseRadius }, area.rect, size, CAM_PAD_PX);
    if (stayPut(stars, cur, target, area.rect, size, { keepRatio: CAM_KEEP_RATIO, rotTol: CAM_ROT_KEEP })) return;
    if (!composeSnapRef.current) composeSnapRef.current = cur;
    flyCamera(target);
  };
  /** 별자리 구도 — 그 질문의 별 전부. 장면각은 그대로(순회 때 온 하늘이 도는 것이 가장 정신 사나웠다 — 별자리 사이 회전 중앙 87°·최대 163°). 초기 성도(별자리 없음)면 첫 구도로. */
  const composeSession = (session: LensSession) => {
    if (!tourLook(session.kind).drawStars) {
      const home = homeCamera();
      tourFlightMsRef.current = home ? flyCamera(home) : 0;
      return;
    }
    const size = canvasCssRef.current;
    const stars = baseStarsOf(session.paperIds);
    const area = composeRect(0);
    const cur = currentCamera();
    tourFlightMsRef.current = 0;
    if (!size || !area || !cur || stars.length === 0) return;
    const target = composeCamera(stars, cur.rot, area.rect, size, kMin, CAM_COMPOSE_K_MAX);
    if (stayPut(stars, cur, target, area.rect, size, { keepRatio: CAM_KEEP_RATIO, rotTol: Math.PI })) return;
    const ms = flyZoom(target);
    tourFlightMsRef.current = ms; // 비행만큼 머묾을 늘린다 — 도착한 뒤 보는 시간은 그대로
    if (!reducedMotion) shownAtRef.current = performance.now() + Math.max(0, ms - mo.LONG); // 도착할 때 선이 다 그려지게
  };
  /** 사람 보기(§9): 고른 기관·사람의 별 전체에 맞춘다 — 관측 기록 별자리 구도와 같은 계산. 폴드는 사람 시트 높이만큼 아래를 비운다. */
  const composePeople = (ids: readonly string[]) => {
    const size = canvasCssRef.current;
    const stars = baseStarsOf([...ids]);
    const area = composeRect(touchLayout ? sheetHeight(peopleSheetStage, window.innerHeight) : 0);
    const cur = currentCamera();
    if (!size || !area || !cur || stars.length === 0) return;
    const target = composeCamera(stars, cur.rot, area.rect, size, kMin, CAM_COMPOSE_K_MAX);
    if (stayPut(stars, cur, target, area.rect, size, { keepRatio: CAM_KEEP_RATIO, rotTol: Math.PI })) return;
    flyZoom(target);
  };
  /** 경계 밖에서 손을 떼면 경계로 돌아온다(고무줄). */
  const snapBack = () => {
    const size = canvasCssRef.current, cur = currentCamera();
    if (!size || !cur) return;
    const lim = Math.max(panLimit(cur.k, size, rExtRef.current, CAM_PAN_VIEW_SHARE), limitFloorRef.current);
    const d = Math.hypot(cur.cx, cur.cy);
    if (d <= lim) return;
    const t = d > 0 ? lim / d : 0;
    flyCamera({ ...cur, cx: cur.cx * t, cy: cur.cy * t }, CAM_SNAP_MS); // 장면각이 같으니 시간은 하한 그대로
  };
  /** `전체` — 선택·기록 줄을 거두고 첫 구도로. */
  const goHome = () => {
    markPointer();
    composeSnapRef.current = null;
    handMovedRef.current = false;
    setSelected(null);
    tourDispatch({ type: "empty" });
    const home = homeCamera();
    if (home) flyCamera(home);
  };
  const toggleGuided = () => {
    window.clearTimeout(dwellTimerRef.current);
    cancelCamera();
    composeSnapRef.current = null;
    setGuidedOn((v) => !v);
  };
  const toggleStrip = () => {
    setStripReadId(null);
    cardHoverRef.current = null;
    setStripOn((v) => !v);
  };
  /** 별빛 띠에서 읽는 별이 구도 영역 밖이면 판 이동만으로 보이게(장면각 그대로). 손으로 옮긴 것으로 치지 않는다 — 닫으면 제자리로. */
  const revealStar = (id: string) => {
    if (!guidedRef.current) return;
    const p = layout.pos.get(id), size = canvasCssRef.current, cur = currentCamera();
    if (!p || !size || !cur || absorbedHiddenRef.current.has(id)) return;
    const area = composeRect(stripBottomReserve());
    if (!area) return;
    const to = keepInRect(cur, { angle: p.baseAngle, radius: p.baseRadius }, area.rect, size, CAM_PAD_PX);
    if (to !== cur) flyCamera(to, MOTION.LONG);
  };
  /** 띠·카드 행에서 한 관계를 읽는다 — 띠 커서·카드 행·지도의 그 별(빛실·반짝 고리·시간 고리)이 같은 논문을 가리킨다. */
  const readLine = (id: string | null) => {
    setStripReadId(id);
    cardHoverRef.current = id;
    if (id) revealStar(id);
  };
  /** `가 보기` — 망원경이 그 별로 간다(점화 전환 + 돌지 않는 구도). 떠나온 별은 새 띠에 `방금 온 별`로 남는다. */
  const goLine = (id: string) => {
    if (!selected) return;
    markPointer();
    goingRef.current = true;
    setCameFromId(selected.id);
    igniteById(id);
  };
  // 타이머·폴링이 나중에 부를 때 이번 렌더의 값(레이아웃·시트 단계·줌 하한)을 읽게 — 첫 렌더의 클로저는 데스크톱 레이아웃으로 남아 있다.
  // ── 출처 구도 카메라(지도 UX §13 — 계보 §9 구도 카메라의 상자판 · 출처 2단계 안 ① "꼭 할 것"이라 시안 토글 없이 늘 켠다) ─────────────────
  //   줌 = 은하수 전체가 드는 줌 × VENUE_K_MIN_FRAC ~ CAM_K_MAX(계보와 같은 상한) · 이동 = 띠 상자 안(boxPanRange — 끌면 고무줄, 놓으면 돌아온다,
  //   Leaflet maxBounds R23) · 들어올 때 · `전체` = 은하수 전체 구도(460·폴드에서도 최근 쪽이 잘리지 않는다) · 물줄기를 누르면(목록에서 고르면)
  //   그 물줄기 구도 · 별을 누르고 머물면 안 보이는 관계가 있을 때만 판 이동·줄이기(줌을 키우지 않는다 — 07-20 사용자 "출처는 산재 조망").
  //   장면각은 건드리지 않는다(출처는 돌지 않고, 계보로 돌아갔을 때 하늘 방향이 그대로 남게).
  const venueCamRef = useRef(false);
  venueCamRef.current = mode === "venue";
  const venueBoxRef = useRef<Box>(venueSkyGeo.box);
  venueBoxRef.current = venueSkyGeo.box;
  /** 출처 구도 영역(캔버스 CSS px) — 계보 composeRect와 같은 자리(칩 줄 · 기록 줄 · 왼쪽 창 · 오른쪽 카드 · 아래 시트를 뺀다), 좌우 여백 VENUE_PAD_PX,
   *  아래는 시간 눈금 한 줄. card·sheet = 비울 오른쪽 폭 · 아래 높이. */
  const venueRectFor = (size: { w: number; h: number }, card: number, sheet: number, visH: number = size.h): ViewRect => ({
    left: touchLayout ? VENUE_PAD_PX : (PANEL.left as number) + (PANEL.width as number) + VENUE_PAD_PX,
    right: size.w - VENUE_PAD_PX - card,
    top: (touchLayout ? CHIP_ROW_H : 0) + TABLE_ROW_H * 2 + GAP.inner,
    bottom: visH - sheet - GAP.block - FS_BADGE,
  });
  /** 지금 구도 영역 — full이면 카드·시트를 비우지 않은 영역(확대 단계의 기준 줌이 카드를 열 때마다 흔들리지 않게). */
  const venueComposeRect = (full = false): ViewRect | null => {
    const size = canvasCssRef.current, el = canvasElRef.current;
    if (!size || !el) return null;
    const visH = Math.min(size.h, window.innerHeight - el.getBoundingClientRect().top);
    const H = window.innerHeight;
    const sheet = full || !touchLayout ? 0
      : selected ? sheetHeight(sheetStage, H) : venueSheetOpen ? sheetHeight(venueSheetStage, H) : people ? sheetHeight(peopleSheetStage, H) : 0;
    const card = !full && !touchLayout && (selected || people || venueCard || venueSimpleCard) ? GRAPH_CARD_W : 0;
    return venueRectFor(size, card, sheet, visH);
  };
  /** 은하수 전체 구도(첫 구도 · `전체`)와 줌 하한. home.k = 띠 상자가 영역에 드는 줌(상한 CAM_K_MAX). */
  const venueFit = (full = false): { home: Camera; kMin: number } | null => {
    const size = canvasCssRef.current, rect = venueComposeRect(full);
    if (!size || !rect) return null;
    const k = Math.min(CAM_K_MAX, boxFitZoom(venueSkyGeo.box, rect));
    return { home: boxCamera(venueSkyGeo.box, rect, size, k, reducedMotion ? 0 : sceneRotRef.current), kMin: k * VENUE_K_MIN_FRAC };
  };
  /** 줌 하한(렌더 시점 — ForceGraph minZoom): 캔버스 크기만으로. 폴드는 반 시트가 올라온 영역 기준(목록·카드를 열어도 은하수 전체가 든다). */
  const venueKMin = canvasSize
    ? Math.min(CAM_K_MAX, boxFitZoom(venueSkyGeo.box, venueRectFor(canvasSize, 0, touchLayout ? sheetHeight("half", canvasSize.h) : 0))) * VENUE_K_MIN_FRAC
    : 0.01;
  /** 판 이동·줌 비행(장면각 그대로) — 시간 ms. 움직임 줄이기면 즉시. */
  const flyVenue = (to: Camera, ms: number) => {
    const size = canvasCssRef.current, from = currentCamera();
    if (!fgRef.current || !size) return;
    if (reducedMotion || !from) { cancelAnimationFrame(camAnimRef.current); applyCamera(to); camBusyRef.current = false; return; }
    runFlight(zoomFlight(from, to, size).at, ms, to);
  };
  /** 띠 밖에서 손을 떼면 띠 안으로(고무줄). */
  const venueSnapBack = () => {
    const size = canvasCssRef.current, cur = currentCamera(), rect = venueRectRef.current;
    if (!size || !cur || !rect) return;
    const c = clampToRange(cur.cx, cur.cy, boxPanRange(venueSkyGeo.box, cur.k, rect, size, CAM_PAN_VIEW_SHARE));
    if (Math.abs(c.x - cur.cx) < 1e-3 && Math.abs(c.y - cur.cy) < 1e-3) return;
    flyVenue({ ...cur, cx: c.x, cy: c.y }, CAM_SNAP_MS);
  };
  /** `전체`(출처) — 선택·물줄기 선택·기록 줄을 거두고 은하수 전체 구도로. */
  const goVenueHome = () => {
    markPointer();
    setSelected(null);
    setVenueSelKey(null);
    tourDispatch({ type: "empty" });
    handMovedRef.current = false;
    const f = venueFit();
    if (f) flyVenue(f.home, MOTION.LONG);
  };
  /** 별 무리 구도 — 그 별들이 영역에 다 들게. 줌은 은하수 전체 ~ 그 VENUE_LANE_K_MUL배(몇 해 — Z2까지 들이대지 않는다). 이미 다 보이고 충분히 크면 그대로.
   *  물줄기(가스)를 고를 때와 기관·저자 찾기(계보 §9 사람 구도와 같은 일)가 쓴다. */
  const composeVenueStars = (ids: Iterable<string>) => {
    const size = canvasCssRef.current, rect = venueComposeRect(), cur = currentCamera(), f = venueFit();
    if (!size || !rect || !cur || !f) return;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const stars: BaseStar[] = [];
    for (const id of ids) {
      const p = venuePos.get(id);
      if (!p) continue;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
      stars.push(baseOf(p.x, p.y));
    }
    if (stars.length === 0) return;
    const pad = venueSkyGeo.perPaper;
    const box: Box = { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
    const k = Math.max(f.kMin, Math.min(f.home.k * VENUE_LANE_K_MUL, boxFitZoom(box, rect)));
    const target = boxCamera(box, rect, size, k, cur.rot);
    if (stayPut(stars, cur, target, rect, size, { keepRatio: CAM_KEEP_RATIO, rotTol: Math.PI })) return;
    flyVenue(target, MOTION.LONG);
  };
  /** 물줄기 구도 — 그 물줄기(가스면 게재 전 별 전부)의 별들. */
  const composeVenueLane = (key: string) => {
    const ids: string[] = [];
    for (const [id, p] of venuePos) if (key === "unpublished" ? p.gas : venueLaneKeyOf.get(id) === key) ids.push(id);
    composeVenueStars(ids);
  };
  /** 별 구도(출처) — 그 별과 직접 인용(찾기와 함께면 찾은 별 안의 관계) 가운데 영역 밖 별이 있을 때만. 줌은 지금보다 키우지 않는다. */
  const composeVenueSelection = () => {
    if (mode !== "venue" || !selected || !fire || selected.kind !== "paper" || handMovedRef.current) return;
    const size = canvasCssRef.current, rect = venueComposeRect(), cur = currentCamera(), f = venueFit();
    const self = venuePos.get(selected.id);
    if (!size || !rect || !cur || !f || !self) return;
    const fs = findSetRef.current;
    const ids = fs && !showAllRelRef.current ? [...fire.all].filter((id) => id === selected.id || fs.has(id)) : [...fire.all];
    const stars: BaseStar[] = [];
    for (const id of ids) { const p = venuePos.get(id); if (p) stars.push(baseOf(p.x, p.y)); }
    if (stars.length === 0 || starsFit(stars, cur, rect, size)) return;
    const target = keepInRect(composeCamera(stars, cur.rot, rect, size, f.kMin, Math.max(f.kMin, cur.k)), baseOf(self.x, self.y), rect, size, VENUE_PAD_PX);
    flyVenue(target, MOTION.LONG);
  };
  // 타이머·폴링이 나중에 부를 때 이번 렌더의 값(레이아웃·시트 단계·줌 하한)을 읽게 — 첫 렌더의 클로저는 데스크톱 레이아웃으로 남아 있다.
  const composeLatestRef = useRef({ composeSelection, composeSession, composePeople, composeVenueLane, composeVenueSelection, composeVenueStars });
  composeLatestRef.current = { composeSelection, composeSession, composePeople, composeVenueLane, composeVenueSelection, composeVenueStars };
  // 출처에 들어오면(첫 화면 포함) 은하수 전체 구도로 — 별이 제 물줄기로 흐르는 전이(LONG)와 함께. 계보로 돌아가면(구도 켬) 계보 첫 구도로.
  const venueWasRef = useRef(false);
  useEffect(() => {
    if (!fgReady) return;
    if (mode !== "venue") {
      if (!venueWasRef.current) return;
      venueWasRef.current = false;
      if (!guidedRef.current) return;
      return whenCanvas(() => { const h = homeCamera(); if (h) flyCamera(h); });
    }
    venueWasRef.current = true;
    handMovedRef.current = false;
    return whenCanvas(() => { const f = venueFit(); if (f) flyVenue(f.home, MOTION.LONG); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, fgReady]);
  // 출처 별 선택: 머문 뒤 구도(안 보이는 관계가 있을 때만). 다른 별을 누르면 대기를 새로 잡는다.
  const venueDwellRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (mode !== "venue" || !selected || replaying) return;
    handMovedRef.current = false;
    const stop = whenCanvas(() => {
      venueDwellRef.current = window.setTimeout(() => composeLatestRef.current.composeVenueSelection(), CAM_DWELL_MS);
    });
    return () => { stop?.(); window.clearTimeout(venueDwellRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selected?.id, replaying]);
  // 물줄기를 고르면(지도에서 누르거나 목록에서 고르면) 그 물줄기 구도로 — 오른쪽 카드·아래 시트가 열린 뒤의 영역으로.
  useEffect(() => {
    if (mode !== "venue" || !venueSelKey) return;
    const key = venueSelKey;
    return whenCanvas(() => composeLatestRef.current.composeVenueLane(key));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, venueSelKey]);
  // 기관·저자 찾기(출처): 고른 기관·사람의 별 전체에 맞춘다(계보 §9 사람 구도와 같은 일 — 별을 고른 동안은 별 구도가 먼저).
  useEffect(() => {
    if (mode !== "venue" || replaying || selected || peopleStars.length === 0) return;
    const ids = peopleStars;
    return whenCanvas(() => composeLatestRef.current.composeVenueStars(ids));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, peopleSel, movesView.grp, movesView.who, peopleStars.length]);
  // 폴드·폰: 학회·저널 시트가 오르내리거나 단계가 바뀌면 남은 영역에 다시 맞춘다 — 고른 물줄기가 있으면 그 물줄기, 없으면(목록만) 은하수 전체(손으로 옮겼으면 그대로).
  //   (이 효과는 시트 상태가 바뀔 때만 돈다 — 처음 그릴 때는 mode가 아직 계보라 들어올 때 구도와 겹치지 않는다.)
  useEffect(() => {
    if (mode !== "venue" || !touchLayout) return;
    return whenCanvas(() => {
      if (venueSelKey) composeLatestRef.current.composeVenueLane(venueSelKey);
      else if (!selected && !handMovedRef.current) { const f = venueFit(); if (f) flyVenue(f.home, MOTION.LONG); }
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [venueSheetOpen, venueSheetStage]);
  /** 캔버스 크기가 잡힌 뒤 한 번(딥링크 진입은 첫 프레임 전에 온다). 정리 함수를 돌려준다. */
  /** 별빛 띠의 빛(§10) — 화면 고정층(CSS px). ① 빛줄기: 고른 별 → 띠의 `이 논문` 자리(시트가 올라온 뒤 STRIP_BEAM_MS) ·
   *  ② 읽는 선: 그 별의 반짝 고리 + 그 별을 지나는 시간 고리(코어 중심 원의 짧은 호 — 띠의 가로 자리와 하늘의 반지름이 같은 시간) +
   *  빛실(별 → 띠의 그 선 자리, 별 쪽이 밝다). 띠·독은 DOM이라 캔버스 위에 있다 — 빛실은 그 가장자리에서 끝나 보인다. */
  const drawStripLight = (ctx: CanvasRenderingContext2D) => {
    if (!stripOnRef.current || mode !== "geneology") return;
    const sel = selectedRef.current as (G2Node & { x?: number; y?: number }) | null;
    const fg = fgRef.current;
    if (!sel || sel.kind !== "paper" || sel.x == null || sel.y == null || !fg?.graph2ScreenCoords) return;
    const dpr = window.devicePixelRatio || 1;
    const cr = ctx.canvas.getBoundingClientRect();
    const at = (g: StripGeom, x: number) => { const r = g.el.getBoundingClientRect(); return { x: r.left + x - cr.left, y: r.top - cr.top }; };
    const line = (a: { x: number; y: number }, b: { x: number; y: number }, a0: number, a1: number, w: number) => {
      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, `rgba(255,255,255,${a0})`);
      grad.addColorStop(1, `rgba(255,255,255,${a1})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    };
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const now = performance.now(), t0 = beamAtRef.current;
    if (t0 > 0 && now >= t0 && now <= t0 + STRIP_BEAM_MS) {
      const g = stripGeomRef.current ?? barcodeGeomRef.current;
      if (g && g.restX != null) {
        const a = fg.graph2ScreenCoords(sel.x, sel.y), b = at(g, g.restX);
        const u = (now - t0) / STRIP_BEAM_MS;
        const grow = Math.min(1, u / 0.25), env = Math.min(1, (1 - u) / 0.3);
        line(a, { x: a.x + (b.x - a.x) * grow, y: a.y + (b.y - a.y) * grow }, 0.9 * env, 0.25 * env, 1.6);
      }
    }
    const rid = stripReadIdRef.current;
    const n = rid ? (nodeIndex.get(rid) as (G2Node & { x?: number; y?: number }) | undefined) : undefined;
    if (rid && n && n.x != null && n.y != null && !absorbedHiddenRef.current.has(rid)) {
      const s = fg.graph2ScreenCoords(n.x, n.y);
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 1.6;
      ctx.shadowBlur = 8; ctx.shadowColor = "rgba(255,255,255,0.8)";
      ctx.beginPath(); ctx.arc(s.x, s.y, STRIP_GLINT_R, 0, Math.PI * 2); ctx.stroke();
      ctx.shadowBlur = 0;
      const g = stripGeomRef.current, x = g?.xs.get(rid);
      if (g && x != null) line(s, at(g, x), STRIP_THREAD_ALPHA, 0.18, 1.4);
    }
    ctx.restore();
  };
  const whenCanvas = (fn: () => void) => {
    if (canvasCssRef.current && canvasElRef.current) { fn(); return undefined; }
    const id = window.setInterval(() => {
      if (canvasCssRef.current && canvasElRef.current) { window.clearInterval(id); fn(); }
    }, 200);
    return () => window.clearInterval(id);
  };
  // 별 선택: 머문 뒤 구도. 다른 별을 누르면 대기를 새로 잡는다(이어서 누르는 동안 지도는 그대로).
  useEffect(() => {
    if (!guided || !selected || replaying) return;
    handMovedRef.current = false;
    const soon = composeSoonRef.current;
    composeSoonRef.current = false;
    const stop = whenCanvas(() => {
      dwellTimerRef.current = window.setTimeout(() => composeLatestRef.current.composeSelection(), soon ? MOTION.MICRO : CAM_DWELL_MS);
    });
    return () => { stop?.(); window.clearTimeout(dwellTimerRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided, selected?.id, replaying]);
  // 순회·고정: 그 질문의 별자리에 맞춘다. 손이 닿아 순회가 멈추면 그 자리에 둔다. 별을 고른 동안은 별 구도가 먼저다.
  useEffect(() => {
    if (!guided || replaying || selected || !lensSession || (!tourRunning && !pinnedSid)) return;
    const s = lensSession;
    return whenCanvas(() => composeLatestRef.current.composeSession(s));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided, lensSession?.id, tourRunning, pinnedSid]);
  useEffect(() => { if (tourRunning) entryPendingRef.current = false; }, [tourRunning]);
  // 사람 보기(§9): 기관·사람을 고르면 그 별자리에 맞춘다(별을 고른 동안은 별 구도가 먼저). 오간 사람은 두 기관 별자리 전체(§9.6).
  useEffect(() => {
    if (!guided || replaying || selected || peopleStars.length === 0) return;
    const ids = peopleStars;
    return whenCanvas(() => composeLatestRef.current.composePeople(ids));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [guided, peopleSel, movesView.grp, movesView.who, peopleStars.length]);
  // 시트 단계가 바뀌면 다시 맞춘다(half면 영역이 좁아진다). 손으로 움직였으면 그대로.
  useEffect(() => {
    if (guided && selected && dwellTimerRef.current != null) composeSelection();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetStage]);
  // 별 닫기: 구도를 잡았고 그 뒤 손대지 않았으면 제자리로.
  useEffect(() => {
    if (selected) return;
    const snap = composeSnapRef.current;
    composeSnapRef.current = null;
    if (guided && snap && !handMovedRef.current) flyCamera(snap);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  // 카메라 이동의 단일 출처(§단일 출처): 노드 좌표가 잡히는 순간 centerAt+zoom.
  // 시뮬 수렴 전엔 node.x/y가 미확정이라 200ms×10 폴링(focus 딥링크의 기존 관례).
  // 반환값은 정리 함수(호출측이 unmount 시 clearInterval 가능) — useEffect에서 그대로 return.
  const centerOnNode = useCallback((node: { id: string; x?: number; y?: number }) => {
    let attempts = 0;
    const poll = setInterval(() => {
      attempts++;
      if (node.x != null && node.y != null) {
        clearInterval(poll);
        // W1-D19: reduced-motion이면 카메라 애니메이션 duration 0(즉시 점프) — 이동 자체는 유지. 아니면 호 이동(LONG).
        cameraTo(node.x, node.y, 1.5);
      } else if (attempts >= 10) {
        clearInterval(poll); // 2s 초과 — 조용히 포기(centerAt 없이)
      }
    }, 200);
    return () => clearInterval(poll);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reducedMotion]);

  // 점화의 단일 진입점(§단일 출처): id로 노드를 찾아 노드 클릭과 동일 시멘틱으로 점화 + 카메라 이동.
  // 카드 행 클릭이 이걸 호출한다. 노드 미발견(예: 카드에만 있고 지도엔 없는 경우)이면 무동작.
  //   venue 모드는 산재 조망(631행 "centerAt 없음") 원칙이라 카메라를 옮기지 않는다 — 점화 전환만(07-20 사용자).
  const igniteById = useCallback((id: string) => {
    const n = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((x) => x.id === id);
    if (!n) return;
    if (guided) composeSoonRef.current = true; // 구도 카메라: 일부러 고른 별 — 곧바로 구도(§9)
    setSelected(n);
    setVenueSelKey(null); // onNodeClick(2613)·venue 레인 선택(2661)과 동일한 상호배타 불변식
    if (mode !== "venue" && !guided) centerOnNode(n); // venue는 카메라 고정 — 스트림 전체 조망 유지
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, mode, centerOnNode, guided]);

  // §3.4 외부 진입 점화: /graph?focus=<id>로 진입 시 해당 노드를 선택(setSelected)하고 화면 중앙에 위치시킨다.
  // 타이밍 전략: 시뮬레이션 수렴 전엔 노드 x/y가 미확정이므로 즉시 centerAt이 불가하다.
  // → fgReady 후 최대 2초 폴링(200ms 간격 × 10회): 노드 좌표가 잡히는 순간 점화 후 루프 종료.
  // 좌표 미확정 기간에도 setSelected를 먼저 호출해 계보 카드는 즉시 표시 — centerAt만 좌표 대기.
  // fgRef.current.centerAt(x, y, 800)·zoom(1.5, 800): 기존 씨앗 배치 useEffect의 800ms 관례 재사용.
  // 1회 가드(focusFiredRef): 마운트 후 단 1회 — 이후 사용자 조작(노드 클릭·드래그·재정렬)을 방해하지 않는다.
  useEffect(() => {
    if (!fgReady || !initialFocusId || focusFiredRef.current) return;
    const node = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((n) => n.id === initialFocusId);
    if (!node) return; // 잘못된 id — 조용히 무시
    focusFiredRef.current = true; // 가드 선점: 이후 재렌더에서 중복 점화 방지
    // 낙하 입장(F-1 §6.6): ?arrive=1이면 focus 점화에 앞서 낙하 연출 선행(프런티어 밖→제 위치 800ms).
    //   입장 직후 layout에 신규 active로 포함되며 주변 재배분도 자연 전이(§6.6 ①). 실물 논문일 때만.
    //   W1-D19: reduced-motion 명시 가드 — 낙하 연출 생략(입장·선택 자체는 그대로 성립).
    if (arrive && !reducedMotion && node.kind === "paper" && node.mapStatus === "active") {
      fallInRef.current.set(node.id, performance.now());
    }
    if (guided) composeSoonRef.current = true; // 구도 카메라: 딥링크로 고른 별 — 곧바로 구도(§9)
    setSelected(node); // 계보 카드 즉시 표시(좌표 대기 없이)
    // W1-D18: venue 카메라 고정 정책 단일화 — igniteById(1384행)와 동일 가드. 점화(카드)는 유지.
    if (mode === "venue" || guided) return;
    return centerOnNode(node); // 좌표 대기 후 centerAt+zoom(단일 출처) — 정리 함수 그대로 반환
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fgReady, initialFocusId, graph, centerOnNode, mode, arrive, reducedMotion]);

  // 질문 딥링크(일지 2묶음 → 지도 UX §1): /graph?session=sN — pinnedSid 초기값이 이미 그 세션(고정)이다. 여기서는 그 세션의 첫 별(지도에 있는 것)로
  //   센터 1회(initialFocusId와 같은 단일 출처 centerOnNode·1회 가드). venue는 카메라 고정 정책 그대로.
  const sessionFiredRef = useRef(false);
  useEffect(() => {
    if (!fgReady || !initialSessionId || sessionFiredRef.current) return;
    const s = lensById.get(initialSessionId);
    if (!s) return;
    sessionFiredRef.current = true;
    const byId = new Map((graph.nodes as (G2Node & { x?: number; y?: number })[]).map((n) => [n.id, n]));
    const first = s.paperIds.map((id) => byId.get(id)).find((n) => n != null);
    if (!first || mode === "venue" || guided) return; // 구도 카메라는 별자리 전체에 맞춘다(§9)
    return centerOnNode(first);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fgReady, initialSessionId, lensById, graph, centerOnNode, mode]);

  // §Task 10 ?task= 딥링크: /graph?task=<slug>로 진입 시 해당 Task 소섹터로 centerAt + 그 태스크의 앵커 그룹 격리 on.
  //   조합 순서 mode→task→focus: task 격리는 geneology 전제(§1.5)라, task 진입은 geneology로 되돌린다(mode 시딩 위에 얹음).
  //   센터링 = 그 태스크 소속 노드들의 실좌표 중심(회전·전이 반영). focus 폴링과 동형(좌표 대기).
  useEffect(() => {
    if (!fgReady || taskFiredRef.current) return;
    const taskSlug = new URLSearchParams(window.location.search).get("task");
    if (!taskSlug) return;
    // 소섹터가 (앵커 그룹, 태스크) 쌍이라 한 태스크가 여러 소섹터일 수 있다 — 가장 넓은(= 편수 많은) 소섹터의 그룹을 격리한다.
    const sector = [...layout.tasks].filter(([k]) => sectorTaskSlug(k) === taskSlug).map(([, s]) => s)
      .sort((a, b) => b.span - a.span)[0];
    if (!sector) { taskFiredRef.current = true; return; } // 소섹터 없음(내 논문 0) — 조용히 소진
    taskFiredRef.current = true;
    // geneology + 해당 Area 격리(섹터·격리는 계보 모드 전용).
    setMode("geneology");
    setAreaIsolate(sector.areaName);
    // 이 태스크 소속 노드(primaryTaskSlug 일치) 실좌표 중심으로 centerAt — 좌표 대기 폴(focus와 동일 관례).
    const members = (graph.nodes as (G2Node & { x?: number; y?: number })[]).filter(
      (n) => n.kind === "paper" && (n.primaryTaskSlug ?? MISC_TASK) === taskSlug,
    );
    if (members.length === 0) return;
    let attempts = 0;
    const maxAttempts = 10; // 200ms × 10 = 최대 2s
    const poll = setInterval(() => {
      attempts++;
      const placed = members.filter((n) => n.x != null && n.y != null);
      if (placed.length > 0) {
        clearInterval(poll);
        const cx = placed.reduce((s, n) => s + (n.x as number), 0) / placed.length;
        const cy = placed.reduce((s, n) => s + (n.y as number), 0) / placed.length;
        cameraTo(cx, cy, 1.6); // 호 이동(LONG) — 움직임 줄이기면 즉시
      } else if (attempts >= maxAttempts) {
        clearInterval(poll); // 2s 초과 — 조용히 포기(격리만 적용된 상태)
      }
    }, 200);
    return () => clearInterval(poll);
  }, [fgReady, layout, graph]);

  // ── 첫 카메라(§2 — 사용자 "첫 화면이 원형 그래프 같다"): ?focus=·?session=·?task= 진입이 아니면 **서재 논문 전체의 밀도 중심**을
  //   가운데로, 전체 반지름(R_MAX)의 HOME_VIEW_FRAC가 화면 짧은 변의 반에 들어오는 줌으로 시작한다(원 끝이 화면 밖 — 경계는 vignette).
  //   밀도 중심 = 앵커별 별 수 가중 무게중심 = (앵커 무게중심 × 별 수)의 합 / 전체 별 수 = 보이는 논문 별 전부의 평균 좌표(같은 값이라 한 번에 낸다).
  //   좌표·캔버스 크기가 잡힐 때까지 200ms × 10 폴링(focus 딥링크와 같은 관례). 즉시(애니메이션 없이). venue는 카메라 고정 정책 그대로.
  const canvasCssRef = useRef<{ w: number; h: number } | null>(null); // post 층이 매 프레임 적는 캔버스 CSS 크기
  const canvasElRef = useRef<HTMLCanvasElement | null>(null); // 같은 층이 적는 캔버스 요소(보이는 높이 계산용)
  const worldViewRef = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null); // 이번 프레임에 화면에 보이는 그래프 범위(간선 판정용)
  const homeFiredRef = useRef(false);
  useEffect(() => {
    if (!fgReady || homeFiredRef.current) return;
    if (initialFocusId || initialSessionId || new URLSearchParams(window.location.search).get("task") || mode === "venue") {
      homeFiredRef.current = true;
      return;
    }
    let attempts = 0;
    const poll = setInterval(() => {
      attempts++;
      const fg = fgRef.current;
      const size = canvasCssRef.current;
      let sx = 0, sy = 0, m = 0;
      for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
        if (n.kind !== "paper" || n.mapStatus !== "active" || n.x == null || n.y == null || absorbedHiddenRef.current.has(n.id)) continue;
        sx += n.x; sy += n.y; m++;
      }
      if (fg && size && size.w > 0 && size.h > 0 && m > 0) {
        clearInterval(poll);
        homeFiredRef.current = true;
        const k = Math.min(size.w, size.h) / 2 / (HOME_VIEW_FRAC * R_MAX);
        fg.centerAt(sx / m, sy / m, 0);
        fg.zoom(k, 0);
      } else if (attempts >= 10) {
        clearInterval(poll); // 2s 초과 — 라이브러리 기본 카메라 그대로
      }
    }, 200);
    return () => clearInterval(poll);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fgReady]);

  // venue 모드 전용 가시성 술어(A — 스텁·개념 숨김): 출처 배치(venueSky)는 paper만 배치하므로
  //   스텁·개념 노드는 폴백 좌표(계보 극좌표)로 은하수 띠 밖에 떠 유령이 된다.
  //   venue 모드에서는 paper active만 보이게(다른 모드는 isVisibleNode 그대로).
  //   searchMatch·renderData가 소비하므로 그 앞에 정의(const는 호이스팅 안 됨 — TDZ 방지).
  const nodeVisible = (n: G2Node) =>
    mode === "venue"
      ? n.kind === "paper" && n.mapStatus === "active"
      : isVisibleNode(n);

  // 검색 매치(§4 고도화): matchNodes 순수 함수로 직접 매치 집합(k-홉 없음). 매치 노드만 선명·나머지 dimSet 문법 감쇠.
  //   매치 대상 = 제목·별칭·org(들)·primaryTaskSlug·CWC areaName·앵커(anchorName)·methodSlugs(matchNodes가 단일 지점). 빈 질의는 null(디밍 미적용).
  const searchMatch = useMemo(() => {
    // 보이는 노드만(nodeVisible 래퍼) — shelved·pending이 잡히면 Enter가 보이지 않는 노드를 선택·점화한다(07-16 검토).
    //   venue 모드에서는 스텁·개념도 제외(A).  내린 논문은 도크·서재가 검색 아닌 복원 경로.
    const m = matchNodes(graph.nodes.filter(nodeVisible), query);
    return m.size > 0 ? m : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, mode, query]);
  // 도구 디밍 합성: 현재 검색만(연대·레인 폐기). 선택(fire) 활성 시 fire 디밍 우선 → 검색 무시.
  const toolVisible = searchMatch;

  const renderData = useMemo(
    () => {
      // F-1 §6.6: 렌더·히트는 active 논문만(+스텁). shelved·pending_entry는 렌더에서 완전히 빠진다
      //   (유령 소환은 07-16 사용자 결정으로 제거 — 복원 통로는 도크·서재). 개념 노드는 버블(제외).
      // venue 모드에서는 nodeVisible(mode 분기 래퍼)로 스텁·개념까지 제외(A).
      const nodes = graph.nodes.filter(nodeVisible);
      const visibleIds = new Set(nodes.map((n) => n.id));
      // 상시 잉크 = 하중 티어만 (§3.3). 명목은 지도에 안 그린다 — 계보 카드 "명목" 뱃지로만(§3.3 개정 2026-07-14).
      //   양 끝이 다 보이는 간선만 — 내린 논문에 닿는 간선은 그리지 않는다(유령 소환 제거 07-16).
      const links = fireEdges(graph.links)
        .filter((l) => visibleIds.has(l.source) && visibleIds.has(l.target))
        .map((l) => ({ ...l }));
      return { nodes, links };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [graph, mode],
  );

  // ── 찾기(지도 보기 구조 2026-11-18 §4.2·§4.3 · src/graph/find-context.ts): 검색 · 기관·저자 · 출처 거르기 · 앵커만 — 하늘은 그대로 두고 맞는 별만 켠다.
  //   여럿 켜면 모두 맞는 별만(교집합). 별을 누르면 카드는 언제나 논문 카드 — 찾기가 켜져 있으면 카드 맨 위 맥락 한 줄과 ‹ ›(찾은 별 사이).
  //   흐림은 지금 그대로 두 길이 나눠 진다: 검색·출처·앵커는 nodeDim(알파 0.12), 기관·저자는 별자리 흐림(constellationOf). findSet은 그 교집합이다.
  const anchorKeyOfNode = (id: string): string => layout.pos.get(id)?.area ?? RESIDUAL_ANCHOR.key;
  const findParts = useMemo((): FindPart[] => {
    const parts: FindPart[] = [];
    if (searchMatch) parts.push({ kind: "search", query: query.trim() });
    if (peopleOn) {
      if (peopleLens === "moves" && movesLog && movesPick.group) {
        const g = movesPick.group;
        parts.push({ kind: "moves", from: movesLog.institutions[g.fromId]?.name ?? "", to: movesLog.institutions[g.toId]?.name ?? "", who: movesPick.person?.authorName ?? null });
      } else if (peopleNode) parts.push(peopleNode.kind === "institution" ? { kind: "institution", name: peopleNode.name } : { kind: "author", name: peopleNode.name });
    }
    if (venueSpotlight != null) parts.push({ kind: "venue", label: venueOptions.find((o) => o.slug === venueSpotlight)?.short ?? venueSpotlight });
    if (conceptFind) parts.push({ kind: "concept", name: conceptFind.name });
    if (areaIsolate != null) parts.push({ kind: "anchor", label: areaNameOf(areaIsolate), residual: areaIsolate === RESIDUAL_ANCHOR.key });
    return parts;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchMatch, query, peopleOn, peopleLens, movesLog, movesPick, peopleNode, venueSpotlight, venueOptions, conceptFind, areaIsolate, layout]);
  const findSet = useMemo((): Set<string> | null => {
    if (findParts.length === 0) return null;
    const out = new Set<string>();
    for (const n of renderData.nodes) {
      if (n.kind !== "paper") continue;
      if (searchMatch && !searchMatch.has(n.id)) continue;
      if (!venueMatch(n.id)) continue;
      if (!conceptMatch(n.id)) continue;
      if (areaIsolate != null && anchorKeyOfNode(n.id) !== areaIsolate) continue;
      if (peopleOn && !peopleStarSet.has(n.id)) continue;
      out.add(n.id);
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [findParts, renderData, searchMatch, venueSpotlight, conceptFind, areaIsolate, peopleOn, peopleStarSet, layout]);
  const foundOrder = useMemo(() => (findSet ? orderFound(renderData.nodes, findSet) : []), [findSet, renderData]);
  const findSetRef = useRef(findSet);
  findSetRef.current = findSet;
  // 찾은 별 밖으로 이어진 인용선 — 찾기와 점화가 함께면 숨긴다(검토 §2.3 "하늘이 인용 점화로 덮인다"). 카드 맥락 줄의 `모두 보기`로 켠다(별을 바꾸거나 찾기를 바꾸면 다시 숨김).
  const [showAllRel, setShowAllRel] = useState(false);
  const showAllRelRef = useRef(showAllRel);
  showAllRelRef.current = showAllRel;
  const findKey = findParts.map((p) => JSON.stringify(p)).join("|");
  useEffect(() => { setShowAllRel(false); }, [selected?.id, findKey]);
  // 하늘의 앵커 자리 바뀜 알림을 이 브라우저에서 닫은 바뀜 — undefined = 아직 안 읽음(마운트 전 — 줄을 그리지 않는다).
  const [skySeen, setSkySeen] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let v: string | null = null;
    try { v = localStorage.getItem(SKY_SEEN_KEY); } catch { /* 막힌 저장소 — 알림은 뜬다 */ }
    setSkySeen(v);
  }, []);
  /** 찾기와 함께 켠 관계(점화) 중 이 별을 밝게 둘까 — 찾은 별 · 고른 별 · `모두 보기`. */
  const inFindOrSelf = (id: string): boolean => !findSet || showAllRel || findSet.has(id) || id === selected?.id;

  // 고정 배치(§1.2): force 전량 해제 → 위치는 프레임 루프(applyLayoutFrame)가 baseAngle+회전+진동으로 확정.
  // 노드 좌표(x/y)와 핀(fx/fy)을 함께 써 히트테스트(shadow canvas는 node.x/y 소비)와 시각을 일치시킨다.
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    // 마운트 시각을 마지막 상호작용으로 초기화 — 8s 유휴 타이머가 로드 직후부터 세도록(구 0 시작 시 즉시 회전 결함 방지).
    if (lastPointerMsRef.current === 0) lastPointerMsRef.current = performance.now();
    // 초기 좌표 즉시 확정(첫 프레임 전 히트테스트·centerAt 안전)
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number; fx?: number; fy?: number })[]) {
      const p = layout.pos.get(n.id);
      if (!p) continue;
      const x = Math.cos(p.baseAngle) * p.baseRadius, y = Math.sin(p.baseAngle) * p.baseRadius;
      n.x = x; n.y = y; n.fx = x; n.fy = y;
    }
    // force 전량 해제 — 상시 시뮬레이션 금지(§1.2). 엔진 정지로 프레임 루프가 좌표를 전담.
    fg.d3Force("charge", null);
    fg.d3Force("center", null);
    fg.d3Force("radial", null);
    fg.d3Force("collide", null);
    fg.d3Force("link", null);
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady, layout]);

  // 흡수 은닉 집합(§1.7): 이 프레임에서 코어에 완전히 흡수돼 렌더·상호작용에서 빠지는 노드 id.
  // 프레임 루프가 매 프레임 재구성 — 전이 중(흡수 애니 진행)에는 아직 보이므로 제외하지 않는다.
  const absorbedHiddenRef = useRef<Set<string>>(new Set());

  // 프레임 좌표 갱신(§1 회전 3층·진동·지평선 전이): onRenderFramePre 최초에 호출. 노드 x/y/fx/fy를 재계산.
  // 점화 노드는 진동 제외(안정된 링 표시). 장면 회전 0일 때 각도 불변. (노드 드래그 폐지 2026-07-15 — 프레임이 전 노드 좌표 전담.)
  const applyLayoutFrame = (nowMs: number) => {
    const prev = lastFrameMsRef.current || nowMs;
    const dt = Math.min(64, nowMs - prev); // 탭 비활성 후 점프 방지(≤64ms)
    lastFrameMsRef.current = nowMs;
    // 배경·코어 강착 회전은 전 모드 상시(코어는 계보 모드에서만 그려지지만 각 누적은 무해).
    if (!reducedMotion) bgRotRef.current += BG_ROT_RATE * dt;
    // 장면 회전은 계보 모드 전용(§C-1 강체 회전 = 섹터·자오선과 동기 — 비계보 모드엔 그 크롬이 없어 의미 없음).
    //   비계보 모드에선 각속도를 0으로 감속(포인터 진입 정지 문법 재사용)해 잔여 회전을 정리한다.
    if (!reducedMotion) {
      const idle = nowMs - lastPointerMsRef.current;
      // 별빛 띠(§10): 별을 고른 동안은 하늘이 돌지 않는다 — 망원경이 대상을 따라가는 동안 띠와 하늘의 방향이 어긋나지 않게.
      const wantMoving = mode === "geneology" && !pointerInsideRef.current && idle >= SCENE_IDLE_MS && !(stripOnRef.current && selectedRef.current);
      const targetVel = wantMoving ? SCENE_ROT_RATE : 0;
      const k = 1 - Math.exp(-dt / SCENE_EASE_MS); // 지수 접근(ease) — 600ms 시정수
      sceneVelRef.current += (targetVel - sceneVelRef.current) * k;
      sceneRotRef.current += sceneVelRef.current * dt;
    }
    const sceneRot = reducedMotion || mode !== "geneology" ? 0 : sceneRotRef.current;

    // ── 모드 전이(§1.6 Task 9 Step 2): 800ms cubic-out lerp로 현 좌표(from)→목표 좌표(modeTargets) 보간. ──
    //   전이 중 상호작용 잠금(interactionLockedRef). 비계보 모드는 아래 분기가 좌표를 전담(회전·흡수 미적용).
    const mt = modeTransitionRef.current;
    const cubicOut = (u: number) => 1 - Math.pow(1 - u, 3);
    if (mt || mode !== "geneology") {
      const hidden0 = absorbedHiddenRef.current;
      hidden0.clear(); // 비계보 모드는 흡수 은닉 없음(코어 미표시)
      const u = mt ? Math.min(1, (nowMs - mt.start) / MODE_LERP_MS) : 1;
      const transitioning = mt != null && u < 1;
      interactionLockedRef.current = transitioning;
      for (const n of graph.nodes as (G2Node & { x?: number; y?: number; fx?: number; fy?: number })[]) {
        // 목표: 계보 모드로 복귀 중이면 baseAngle 극좌표(현 sceneRot 반영 — 종료 후 표준 경로와 연속), 아니면 modeTargets.
        let tx: number, ty: number;
        if (mode === "geneology") {
          const p = layout.pos.get(n.id);
          if (!p) continue;
          const a = p.baseAngle + sceneRot; // sceneRot=현 장면각(전이 종료 시 표준 경로가 같은 각을 쓰므로 점프 없음)
          tx = Math.cos(a) * p.baseRadius; ty = Math.sin(a) * p.baseRadius;
        } else {
          const t = modeTargets?.get(n.id);
          if (!t) continue;
          tx = t.x; ty = t.y;
        }
        const f = mt?.from.get(n.id);
        // R8 가라앉음: venue 모드 전이는 y를 x보다 앞서 이징(점이 먼저 자기 레인 높이로 가라앉고 이후 좌우로).
        //   uY = min(1, u*1.35)로 y 진행을 선행. 다른 모드·계보 복귀는 기존 cubicOut 동일(무손상).
        // 모드 전환 스태거: 별마다 지연(거리 순) 뒤 LONG/2 동안 EASE_STANDARD — 지연표 밖(전이 뒤 새로 온 별)은 전체 동시 cubicOut.
        const dl = mt?.delay?.get(n.id);
        const uN = dl != null && mt ? Math.max(0, Math.min(1, (nowMs - mt.start - dl) / (MODE_LERP_MS / 2))) : u;
        const ease = dl != null ? EASE_STANDARD : cubicOut;
        const uY = mode === "venue" ? Math.min(1, uN * 1.35) : uN;
        let x = f && transitioning ? f.x + (tx - f.x) * ease(uN) : tx;
        let y = f && transitioning ? f.y + (ty - f.y) * ease(uY) : ty;
        // 미세 진동: 전이 완료 후에만(전이 중엔 안정). 계보 복귀 시엔 아래 표준 경로가 다음 프레임부터 담당.
        if (!reducedMotion && !transitioning && mode !== "geneology") {
          const j = jitters.get(n.id);
          if (j) { const o = jitterAt(j, nowMs); x += o.dx; y += o.dy; }
        }
        n.x = x; n.y = y; n.fx = x; n.fy = y;
        renderRadiusRef.current.set(n.id, { r: Math.hypot(x, y), absorbed: false });
      }
      // 전이 종료 처리: 계보 모드면 표준 경로로 넘겨 이후 회전·흡수·진동 재개(전이 clear 후 fall-through).
      if (mt && u >= 1) { modeTransitionRef.current = null; interactionLockedRef.current = false; }
      // 비계보 모드는 여기서 종료(표준 극좌표 경로 스킵). 계보 모드 전이 중에도 종료(위에서 극좌표 lerp 완료).
      if (mode !== "geneology" || (mt && u < 1)) return;
      // 계보 모드 & 전이 방금 종료 → 아래 표준 경로가 이 프레임부터 정상 담당(회전 0에서 재개).
    }
    // (구 계보만 남기기 "궤도 반지름 40% 수축"은 07-17 정정 — 노드들이 중심으로 몰리며 연도 링
    //  정보를 파괴했다(사용자 관찰 "어설프게 모임"). 스펙 §1.4 원문대로 "제자리 수축": 위치=불변,
    //  노드 그리기 크기만 nodeCanvasObject에서 축소(알파 0.15와 짝).)
    // 지평선 전이(Task 7 Step 2): 활성 전이가 있으면 경과 비율로 흡수/방출/재정규화 lerp.
    const tr = horizonTransitionRef.current;
    const coreSink = R_CORE * CORE_SINK;
    const easeOut = (u: number) => 1 - (1 - u) * (1 - u); // cubic-lite ease-out(반지름 전이 부드럽게)
    const hidden = absorbedHiddenRef.current;
    hidden.clear();
    let anyTransitioning = false;
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number; fx?: number; fy?: number })[]) {
      const p = layout.pos.get(n.id);
      if (!p) continue;
      const nowAbsorbed = p.absorbed; // radial=새 horizon 반영(layout useMemo가 재계산)
      const inFire = fire ? fire.all.has(n.id) : false;
      const targetRad = p.baseRadius; // 위치=정보 고정 — 어떤 도구도 궤도 반지름을 옮기지 않는다(07-17)
      let rad = targetRad;
      let visible = !nowAbsorbed; // 기본 가시성 = 흡수 안 됨
      if (tr) {
        const f = tr.from.get(n.id);
        const wasAbsorbed = f?.absorbed ?? nowAbsorbed;
        if (wasAbsorbed && nowAbsorbed) {
          // 코어에 머무름 — 계속 은닉.
          visible = false;
        } else if (!wasAbsorbed && nowAbsorbed) {
          // 흡수: from.r → coreSink 나선 lerp(각도 유지) 후 은닉.
          const u = Math.min(1, (nowMs - tr.start) / ABSORB_MS);
          if (u < 1) { rad = (f?.r ?? p.baseRadius) + (coreSink - (f?.r ?? p.baseRadius)) * easeOut(u); visible = true; anyTransitioning = true; }
          else visible = false;
        } else if (wasAbsorbed && !nowAbsorbed) {
          // 방출(역재생): coreSink → 제 반지름. 항상 가시.
          const u = Math.min(1, (nowMs - tr.start) / ABSORB_MS);
          rad = coreSink + (targetRad - coreSink) * easeOut(u);
          visible = true;
          if (u < 1) anyTransitioning = true;
        } else {
          // 잔여(재정규화): from.r → targetRad(각도 불변). 짧은 400ms.
          const u = Math.min(1, (nowMs - tr.start) / RENORM_MS);
          if (u < 1) { rad = (f?.r ?? targetRad) + (targetRad - (f?.r ?? targetRad)) * easeOut(u); anyTransitioning = true; }
          visible = true;
        }
      }
      // 낙하 입장(Task 8): 신규 수집 노드는 프런티어 밖(targetRad+80)에서 제 위치로 800ms 낙하. 흡수·전이보다 우선.
      const fallStart = fallInRef.current.get(n.id);
      if (fallStart != null) {
        const u = (nowMs - fallStart) / FALL_IN_MS;
        if (u >= 1) {
          fallInRef.current.delete(n.id);
          if (!reducedMotion) fallLandRef.current.set(n.id, nowMs); // 낙하 잔광 시작(착지 순간)
        } else {
          rad = (targetRad + FALL_IN_OFFSET) + (targetRad - (targetRad + FALL_IN_OFFSET)) * easeOut(Math.min(1, u));
          visible = true;
          anyTransitioning = true;
        }
      }
      // renderRadiusRef: 다음 전이의 from 소스로 이번 프레임 상태 기록(가시 반지름·흡수여부).
      renderRadiusRef.current.set(n.id, { r: rad, absorbed: !visible });
      if (!visible) { hidden.add(n.id); continue; } // 은닉 노드는 좌표 갱신 스킵(렌더·히트에서 제외)
      const a = p.baseAngle + sceneRot;
      let x = Math.cos(a) * rad;
      let y = Math.sin(a) * rad;
      // 재배분 전이(F-1 §6.6 ①): mapStatus 변경으로 layout이 재계산되면 남은 노드가 구→신 위치로 400ms lerp.
      //   셸브·입장·복원 순간 클릭부에서 현 좌표를 스냅샷(redistributeRef.from). 각도까지 바뀌므로 x,y 전체 보간.
      const rd = redistributeRef.current;
      if (rd) {
        const u = Math.min(1, (nowMs - rd.start) / REDISTRIBUTE_MS);
        const f = rd.from.get(n.id);
        if (f && u < 1) { x = f.x + (x - f.x) * easeOut(u); y = f.y + (y - f.y) * easeOut(u); anyTransitioning = true; }
      }
      // 미세 진동: 점화 중 해당 노드(anc/desc/self)·전이 활성 중·재배분 중은 제외 — 링·전이 표시 안정.
      if (!reducedMotion && !inFire && !tr && !rd) {
        const j = jitters.get(n.id);
        if (j) { const o = jitterAt(j, nowMs); x += o.dx; y += o.dy; }
      }
      n.x = x; n.y = y; n.fx = x; n.fy = y;
    }
    // 전이 종료: 모든 노드가 정착하면 전이 클리어(틱 조건에서 빠지도록).
    if (tr && !anyTransitioning) horizonTransitionRef.current = null;
    // 재배분 전이 종료: 400ms 경과하면 클리어(다음 프레임부터 표준 경로·진동 재개).
    if (redistributeRef.current && nowMs - redistributeRef.current.start >= REDISTRIBUTE_MS) redistributeRef.current = null;
  };
  const markPointer = () => { lastPointerMsRef.current = performance.now(); };

  // ── 관측 기록 순회 구동(§1): 200ms 판정 틱. 시작 = 유휴 IDLE + 막는 상태 없음(선택·검색·리플레이·고정·목록·스텁 팝오버).
  //   도는 중 손(포인터·터치·키·줌)이 닿으면 멈춤(줄은 남고 흐림이 풀린다) · 막는 상태가 생기면 줄까지 거둔다 · DWELL마다 다음 기록.
  //   상태 전이는 tour.ts reducer — 여기서는 판정 틱(TOUR_TICK_MS)마다 지금 시각·마지막 손 시각·막는 상태를 보낸다(같은 상태면 다시 그리지 않는다).
  const tourBlocked = !!selected || query.trim() !== "" || findParts.length > 0 || replaying || stubPopover != null || filterOpen || people != null || !questionsOn; // filterOpen = 폴드 필터 시트(§1 "시트가 열려 있으면 시작하지 않는다") · 찾기(검색·기관·저자·출처·앵커·개념)가 켜져 있으면 순회하지 않는다 · 겹쳐 보기 `질문 별자리`를 끄면 돌지 않는다
  const tourTick = useCallback(() => {
    const now = performance.now();
    if (lastPointerMsRef.current === 0) lastPointerMsRef.current = now; // 마운트 직후 — 유휴 시계를 지금부터
    // 구도 카메라(§9): 입장 뒤 첫 순회는 앞당긴다 — 최근 질문을 먼저 한 번 보이고 손에 넘긴다(Segel·Heer 마티니 글라스). 손이 닿으면 평소 유휴로.
    const idleMs = guided && entryPendingRef.current ? TOUR_ENTRY_IDLE_MS : tt.idle;
    tourDispatch({ type: "tick", now, lastInput: lastPointerMsRef.current, order: tourSeq, blocked: tourBlocked, idleMs, dwellMs: tt.dwell + (guided ? tourFlightMsRef.current : 0), seeds: seedSids });
  }, [tourSeq, tourBlocked, tt.idle, tt.dwell, seedSids, guided]);
  useEffect(() => {
    tourTick(); // 막는 상태가 바뀌면 곧바로(도는 줄 거두기)
    const id = window.setInterval(tourTick, TOUR_TICK_MS);
    return () => window.clearInterval(id);
  }, [tourTick]);
  // 키도 손이다(§1 "포인터·터치·키 → 멈춤").
  useEffect(() => {
    const onKey = () => { lastPointerMsRef.current = performance.now(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // 기록 줄 클릭(§1): 순회·멈춤 중 = 그 질문 고정(별자리·줄 유지) · 고정 중 = 질문 목록 펼침/접기.
  const onRecordClick = () => {
    markPointer();
    tourDispatch({ type: "record" });
  };

  // ── 별자리 그리기(§1): 잇는 선 = 그 질문 별들의 최소 신장 트리, 그리는 순서 = 트리 BFS(constellation.ts constellationTree).
  //   BFS j번째 별의 선(부모 → 그 별)은 [(j-1)·step, j·step]에 그려지고 그 별은 j·step에 잡힌다(별당 간격 = LONG/n, 최소 TOUR_STEP_MIN_MS).
  //   선 = --muted 가는 직선 한 번 + 옅은 빛 한 겹(fx-scale LIGHT_CST_*), 양 끝은 별 앞에서 끊긴다(trimSegment —
  //   별 반지름 + GAP.inner × CONSTELLATION_END_GAP). 별자리 별은 별 쪽 빛이 밝아진다(별 렌더). 질문 간 흐름(lineageFlow)은 이월(그리지 않음).
  //   트리는 (질문·모드·포함 별 수)가 같으면 캐시 — 모드 전이 중(좌표 lerp)엔 캐시하지 않는다.
  const nodeById = useMemo(() => new Map((graph.nodes as (G2Node & { x?: number; y?: number })[]).map((n) => [n.id, n])), [graph]);
  const cStep = (n: number) => constellationStep(n, tt.draw, TOUR_STEP_MIN_MS);
  const mstRef = useRef<(ConstellationTree & { key: string }) | null>(null);
  const treeOf = (c: NonNullable<typeof constellation>) => {
    const hidden = absorbedHiddenRef.current;
    const ids: string[] = [];
    const xs: number[] = [], ys: number[] = [];
    for (const id of c.stars) {
      const n = nodeById.get(id);
      if (!n || n.x == null || n.y == null || hidden.has(id)) continue;
      ids.push(id); xs.push(n.x); ys.push(n.y);
    }
    const key = `${c.sid}|${mode}|${ids.length}|${spreadOn}`;
    const cached = mstRef.current;
    if (cached && cached.key === key) return cached;
    const tree = { key, ...constellationTree(ids, xs, ys) };
    if (modeTransitionRef.current == null) mstRef.current = tree;
    return tree;
  };
  // 사람 보기 별자리(§9): 고른 기관·사람의 보이는 별을 최소 신장 트리로 한 번에 잇는다 — 관측 기록 별자리와 같은 선(LIGHT_CST_*)·
  //   별 앞 끊김(trimSegment). 그리는 순서 연출은 없다(고르는 즉시 전체). 트리는 (엔티티·모드·별 수)가 같으면 캐시.
  const peopleTreeRef = useRef<(ConstellationTree & { key: string }) | null>(null);
  // 오간 사람(§9.6 · sources §3-3 A): 출발 쪽·도착 쪽 별자리(각각 최소 신장 트리 — 위와 같은 선) + 사람마다 "출발 쪽 마지막 별 → 도착 쪽 첫 별"
  //   조금 휜 선 하나와 가운데 작은 화살촉(Jenny 외 — sources 32). 도착 쪽 별이 없으면 출발 별에 짧은 방향 표시(도착 별자리 쪽, 없으면 출발
  //   별자리 바깥쪽 — sources 35). 별에 꼬리를 달지 않는다(혜성 문법). 색 = --text 알파(새 색 없음), 방향은 화살 모양만.
  const movesTreeRef = useRef<Record<"from" | "to", (ConstellationTree & { key: string }) | null>>({ from: null, to: null });
  const drawMovesSky = (ctx: CanvasRenderingContext2D, gs: number) => {
    if (movesSky.fromStars.length + movesSky.toStars.length === 0) return;
    const hidden = absorbedHiddenRef.current;
    const endGap = (GAP.inner * CONSTELLATION_END_GAP) / gs;
    const rOf = (id: string) => {
      const n = nodeById.get(id);
      const r = n ? nodeRadiusByCitations(n.citationCount, n.degree) : 0;
      return (guided ? r * lightSizeMul(gs, LIGHT_SIZE_REF_ZOOM) : r) + endGap;
    };
    const ptOf = (id: string): { x: number; y: number } | null => {
      const n = nodeById.get(id);
      return n && n.x != null && n.y != null && !hidden.has(id) ? { x: n.x, y: n.y } : null;
    };
    const centroid = (stars: readonly string[]) => {
      let sx = 0, sy = 0, k = 0;
      for (const id of stars) { const p = ptOf(id); if (p) { sx += p.x; sy += p.y; k++; } }
      return k === 0 ? null : { x: sx / k, y: sy / k };
    };
    const treePath = (side: "from" | "to", stars: readonly string[]): Path2D | null => {
      const ids: string[] = [], xs: number[] = [], ys: number[] = [];
      for (const id of stars) { const p = ptOf(id); if (p) { ids.push(id); xs.push(p.x); ys.push(p.y); } }
      if (ids.length < 2) return null;
      const key = `${movesView.grp}|${movesView.who}|${side}|${mode}|${ids.join(",")}|${spreadOn}`;
      let tree = movesTreeRef.current[side];
      if (!tree || tree.key !== key) {
        tree = { key, ...constellationTree(ids, xs, ys) };
        if (modeTransitionRef.current == null) movesTreeRef.current[side] = tree;
      }
      const path = new Path2D();
      for (let j = 1; j < tree.seq.length; j++) {
        const pid = tree.parent.get(tree.seq[j]) ?? "";
        const a = ptOf(pid), b = ptOf(tree.seq[j]);
        if (!a || !b) continue;
        const s = trimSegment(a, b, rOf(pid), rOf(tree.seq[j]));
        if (!s) continue;
        path.moveTo(s.x0, s.y0);
        path.lineTo(s.x1, s.y1);
      }
      return path;
    };
    ctx.save();
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.strokeStyle = cssRef.current.muted;
    for (const path of [treePath("from", movesSky.fromStars), treePath("to", movesSky.toStars)]) {
      if (!path) continue;
      ctx.globalCompositeOperation = "lighter";
      ctx.lineWidth = LIGHT_CST_GLOW_W / gs;
      ctx.globalAlpha = LIGHT_CST_GLOW_ALPHA;
      ctx.stroke(path);
      ctx.globalCompositeOperation = "source-over";
      ctx.lineWidth = LIGHT_CST_LINE_W / gs;
      ctx.globalAlpha = LIGHT_CST_LINE_ALPHA;
      ctx.stroke(path);
    }
    // 사람마다 건넌 선 — 가운데 화살촉(진행 방향 dir, 끝이 도착 쪽)
    ctx.globalCompositeOperation = "source-over";
    ctx.strokeStyle = cssRef.current.text;
    ctx.fillStyle = cssRef.current.text;
    ctx.globalAlpha = MOVE_ARROW_ALPHA;
    ctx.lineWidth = MOVE_ARROW_LINE_W / gs;
    const headL = MOVE_ARROW_HEAD_L / gs, headW = MOVE_ARROW_HEAD_W / gs;
    /** 화살촉 — "mid"면 at이 촉의 가운데(선 가운데), "end"면 at이 촉 끝(짧은 방향 표시의 끝). */
    const head = (at: { x: number; y: number }, dir: { x: number; y: number }, tipAt: "mid" | "end") => {
      const ahead = tipAt === "mid" ? headL / 2 : 0;
      const tip = { x: at.x + dir.x * ahead, y: at.y + dir.y * ahead };
      const base = { x: tip.x - dir.x * headL, y: tip.y - dir.y * headL };
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(base.x - dir.y * headW, base.y + dir.x * headW);
      ctx.lineTo(base.x + dir.y * headW, base.y - dir.x * headW);
      ctx.closePath();
      ctx.fill();
    };
    const toC = centroid(movesSky.toStars), fromC = centroid(movesSky.fromStars);
    for (const a of movesSky.arrows) {
      const pa = ptOf(a.from);
      if (!pa) continue;
      const pb = a.to ? ptOf(a.to) : null;
      if (a.to && pb) {
        const s = trimSegment(pa, pb, rOf(a.from), rOf(a.to));
        if (!s) continue;
        const p0 = { x: s.x0, y: s.y0 }, p2 = { x: s.x1, y: s.y1 };
        const { c, mid, dir } = bowedCurve(p0, p2);
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.quadraticCurveTo(c.x, c.y, p2.x, p2.y);
        ctx.stroke();
        head(mid, dir, "mid");
        continue;
      }
      // 도착 쪽 서재 논문 없음 — 짧은 방향 표시(도착 별자리 쪽 · 없으면 출발 별자리 바깥쪽 · 그것도 없으면 오른쪽)
      const toward = toC ? { x: toC.x - pa.x, y: toC.y - pa.y } : fromC ? { x: pa.x - fromC.x, y: pa.y - fromC.y } : { x: 1, y: 0 };
      const len = Math.hypot(toward.x, toward.y);
      const dir = len > 1e-9 ? { x: toward.x / len, y: toward.y / len } : { x: 1, y: 0 };
      const r0 = rOf(a.from);
      const start = { x: pa.x + dir.x * r0, y: pa.y + dir.y * r0 };
      const end = { x: start.x + dir.x * (MOVE_MARK_LEN / gs), y: start.y + dir.y * (MOVE_MARK_LEN / gs) };
      ctx.beginPath();
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      head(end, dir, "end");
    }
    ctx.restore();
  };
  const drawPeopleConstellation = (ctx: CanvasRenderingContext2D, gs: number) => {
    // 출처(은하수)에서는 선 없이 밝히기만 한다(검토 §4.8 S1 — 띠 위 별자리 선은 물줄기를 가로질러 읽히지 않는다). 흐림은 constellationOf가 진다.
    if (mode !== "geneology") return;
    if (peopleLens === "moves") { drawMovesSky(ctx, gs); return; }
    if (peopleStars.length < 2) return;
    const hidden = absorbedHiddenRef.current;
    const ids: string[] = [], xs: number[] = [], ys: number[] = [];
    for (const id of peopleStars) {
      const n = nodeById.get(id);
      if (!n || n.x == null || n.y == null || hidden.has(id)) continue;
      ids.push(id); xs.push(n.x); ys.push(n.y);
    }
    const key = `${peopleSel}|${mode}|${ids.length}|${spreadOn}`;
    let tree = peopleTreeRef.current;
    if (!tree || tree.key !== key) {
      tree = { key, ...constellationTree(ids, xs, ys) };
      if (modeTransitionRef.current == null) peopleTreeRef.current = tree;
    }
    const endGap = (GAP.inner * CONSTELLATION_END_GAP) / gs;
    const rOf = (id: string) => {
      const n = nodeById.get(id);
      const r = n ? nodeRadiusByCitations(n.citationCount, n.degree) : 0;
      return (guided ? r * lightSizeMul(gs, LIGHT_SIZE_REF_ZOOM) : r) + endGap;
    };
    const path = new Path2D();
    for (let j = 1; j < tree.seq.length; j++) {
      const pid = tree.parent.get(tree.seq[j]) ?? "";
      const a = nodeById.get(pid), b = nodeById.get(tree.seq[j]);
      if (!a || !b || a.x == null || a.y == null || b.x == null || b.y == null) continue;
      const s = trimSegment({ x: a.x, y: a.y }, { x: b.x, y: b.y }, rOf(pid), rOf(tree.seq[j]));
      if (!s) continue;
      path.moveTo(s.x0, s.y0);
      path.lineTo(s.x1, s.y1);
    }
    ctx.save();
    ctx.strokeStyle = cssRef.current.muted;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.globalCompositeOperation = "lighter";
    ctx.lineWidth = LIGHT_CST_GLOW_W / gs;
    ctx.globalAlpha = LIGHT_CST_GLOW_ALPHA;
    ctx.stroke(path);
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = LIGHT_CST_LINE_W / gs;
    ctx.globalAlpha = LIGHT_CST_LINE_ALPHA;
    ctx.stroke(path);
    ctx.restore();
  };
  const drawConstellation = (ctx: CanvasRenderingContext2D, gs: number) => {
    const c = constellation;
    if (!c || c.stars.length === 0 || peopleOn) return; // 사람 별자리가 떠 있으면 관측 기록 별자리는 쉰다
    const now = performance.now();
    const tree = treeOf(c);
    if (!starsOn) return; // 초기 성도: 선 없이 이름만(트리는 이름 자리의 무게중심용으로 위에서 채웠다)
    const step = cStep(tree.seq.length);
    const el = reducedMotion ? Infinity : now - shownAtRef.current;
    const hidden = absorbedHiddenRef.current;
    const pt = (id: string) => {
      const n = nodeById.get(id);
      return n && n.x != null && n.y != null && !hidden.has(id) ? { x: n.x, y: n.y } : null;
    };
    // 별 앞에서 끊김: 끝 여유 = 별 반지름(그래프 단위 — 별 렌더와 같은 값) + 화면 GAP.inner × CONSTELLATION_END_GAP(그래프 단위로 / gs).
    const endGap = (GAP.inner * CONSTELLATION_END_GAP) / gs;
    const rOf = (id: string) => {
      const n = nodeById.get(id);
      const r = n ? (mode === "venue" ? venuePos.get(id)?.r : undefined) ?? nodeRadiusByCitations(n.citationCount, n.degree) : 0;
      return (guided ? r * lightSizeMul(gs, LIGHT_SIZE_REF_ZOOM) : r) + endGap;
    };
    const path = new Path2D();
    for (let j = 1; j < tree.seq.length; j++) {
      const f = Math.max(0, Math.min(1, (el - (j - 1) * step) / step));
      if (f <= 0) break;
      const pid = tree.parent.get(tree.seq[j]) ?? "";
      const a = pt(pid), b = pt(tree.seq[j]);
      if (!a || !b) continue;
      const s = trimSegment(a, b, rOf(pid), rOf(tree.seq[j]));
      if (!s) continue; // 여유보다 짧은 간선은 그리지 않는다
      path.moveTo(s.x0, s.y0);
      path.lineTo(s.x0 + (s.x1 - s.x0) * f, s.y0 + (s.y1 - s.y0) * f);
    }
    // 아주 옅은 빛 한 겹(LIGHT_CST_GLOW_W·알파 LIGHT_CST_GLOW_ALPHA·lighter — 광택 실) 위에 직선 한 번(--muted, 화면 고정 폭 LIGHT_CST_LINE_W).
    //   점선은 인용 간선 문법이라 쓰지 않는다. 둘 다 둥근 끝.
    ctx.save();
    ctx.strokeStyle = cssRef.current.muted;
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.globalCompositeOperation = "lighter";
    ctx.lineWidth = LIGHT_CST_GLOW_W / gs;
    ctx.globalAlpha = LIGHT_CST_GLOW_ALPHA;
    ctx.stroke(path);
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = LIGHT_CST_LINE_W / gs;
    ctx.globalAlpha = LIGHT_CST_LINE_ALPHA;
    ctx.stroke(path);
    // (질문 간 흐름 — 앞 질문 중심 → 이 별자리 중심 곡선·라벨 — 은 그리지 않는다. 이월: 사용자 2026-10-23 "지금은 필요 없다, 나중에".
    //  계산 함수 constellation.ts lineageFlow·테스트·fx-scale FLOW_* 수치는 보존 — 되살릴 때 여기서 부른다.)
    ctx.restore();
  };
  // ── 별자리 별 라벨 겹침(지도 연출 4묶음 D — 사용자 "이을 때 논문 제목이 너무 겹친다"): 별자리 별(순회·고정 모두)의 라벨 사각형을 화면 좌표
  //   (CSS px)로 재서 constellation.ts placeLabels(greedy — 인용 수 내림차순, 겹치면 숨김, 패딩 GAP.inner/2). 선택·호버 별은 맨 앞(늘 보임).
  //   pre 층에서 프레임마다 한 번 계산해 cstLabelShownRef에 두고, nodeCanvasObject 라벨이 읽는다(점화 lit 라벨·다른 모드의 일반 라벨 규칙은 그대로).
  //   기하는 라벨 렌더와 같다: 글자 max(10, 12/gs)(그래프 단위), 가운데 정렬, 위 = 별 아래 r + 2.
  const cstLabelShownRef = useRef<Set<string> | null>(null);
  const placeConstellationLabels = (ctx: CanvasRenderingContext2D, gs: number) => {
    cstLabelShownRef.current = null;
    const c = constellation;
    if (!c || !starsOn || c.stars.length === 0) return;
    const hidden = absorbedHiddenRef.current;
    const T = ctx.getTransform();
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const fontPx = Math.max(10, 12 / gs);
    ctx.save();
    ctx.font = `${fontPx}px sans-serif`;
    const ids: string[] = [], rects: LabelRect[] = [], prio: number[] = [];
    for (const id of [...c.stars, ...c.revisits]) {
      const n = nodeById.get(id);
      if (!n || !n.alias || n.x == null || n.y == null || hidden.has(id)) continue;
      let r = (mode === "venue" ? venuePos.get(id)?.r : undefined) ?? nodeRadiusByCitations(n.citationCount, n.degree);
      if (id === hoverId) r *= 1.06; // 라벨 렌더와 같은 호버 확대
      const w = ctx.measureText(n.alias).width;
      // 그래프 단위 사각형 → 화면 CSS px(회전 없는 변환)
      const gx0 = n.x - w / 2, gx1 = n.x + w / 2, gy0 = n.y + r + 2, gy1 = gy0 + fontPx;
      rects.push({
        x0: (T.a * gx0 + T.e) / dpr, x1: (T.a * gx1 + T.e) / dpr,
        y0: (T.d * gy0 + T.f) / dpr, y1: (T.d * gy1 + T.f) / dpr,
      });
      ids.push(id);
      prio.push(id === selected?.id || id === hoverId ? Infinity : n.citationCount ?? -1);
    }
    ctx.restore();
    const shown = placeLabels(rects, prio, GAP.inner / 2);
    cstLabelShownRef.current = new Set(ids.filter((_, i) => shown[i]));
  };
  // ── 점화 파동(§4.2 점화): 선택한 별에서 동심원 파동 1회(MEDIUM, 반경 코어×RIPPLE_RADIUS, 알파 RIPPLE_ALPHA→0) → 조상·후손이 거리 순 스태거(홉당 SHORT/2).
  //   지연표는 선택 순간의 별 좌표로 1회 계산(파동이 먼저 떠난 뒤 MEDIUM/2부터 켜진다).
  const rippleRef = useRef<{ self: string; start: number; delay: Map<string, number> } | null>(null);
  useEffect(() => {
    if (!fire || reducedMotion) { rippleRef.current = null; return; }
    const me = nodeById.get(fire.self);
    const sx = me?.x ?? 0, sy = me?.y ?? 0;
    const byDepth = new Map<number, string[]>();
    for (const [id, d] of [...fire.ancDepth, ...fire.descDepth]) byDepth.set(d, [...(byDepth.get(d) ?? []), id]);
    const delay = new Map<string, number>();
    const hop = MOTION.SHORT / 2;
    for (const [d, ids] of byDepth) {
      const dist = (id: string) => { const n = nodeById.get(id); return n?.x != null && n?.y != null ? Math.hypot(n.x - sx, n.y - sy) : Infinity; };
      const sorted = ids.map((id) => ({ id, k: dist(id) })).sort((a, b) => a.k - b.k);
      sorted.forEach(({ id }, i) => delay.set(id, MOTION.MEDIUM / 2 + (d - 1) * hop + (i / Math.max(1, sorted.length)) * hop));
    }
    rippleRef.current = { self: fire.self, start: performance.now(), delay };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fire, reducedMotion]);
  /** 별 id의 스태거 점등 진행(0..1, SHORT·표준 이징). 지연표 밖이면 1(이미 켜짐). */
  const rippleGate = (id: string, now: number) => {
    const rp = rippleRef.current;
    const d = rp?.delay.get(id);
    if (!rp || d == null) return 1;
    return EASE_STANDARD(Math.max(0, Math.min(1, (now - rp.start - d) / MOTION.SHORT)));
  };
  // 파동 그리기(onRenderFramePost, 월드 좌표 — 별 위 층). 색 = 선택 링의 흰(기존 역할 링 색).
  const drawRipple = (ctx: CanvasRenderingContext2D, gs: number) => {
    const rp = rippleRef.current;
    if (!rp) return;
    const u = (performance.now() - rp.start) / MOTION.MEDIUM;
    if (u >= 1) return;
    const n = nodeById.get(rp.self);
    if (!n || n.x == null || n.y == null) return;
    const r0 = nodeRadiusByCitations(n.citationCount, n.degree);
    const e = EASE_STANDARD(u);
    ctx.save();
    ctx.globalAlpha = RIPPLE_ALPHA * (1 - u);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = RIPPLE_W / gs;
    ctx.beginPath();
    ctx.arc(n.x, n.y, r0 + (r0 * RIPPLE_RADIUS - r0) * e, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  };
  // ── 낙하 잔광(§4.2 낙하 입장): 떨어진 자리에 잔광(코어×FALL_GLOW_RADIUS, MEDIUM) + 먼지 파동 한 번. 착지 시각은 프레임 루프가 적는다.
  const fallLandRef = useRef<Map<string, number>>(new Map());
  const drawFallGlow = (ctx: CanvasRenderingContext2D, gs: number) => {
    const m = fallLandRef.current;
    if (m.size === 0) return;
    const now = performance.now();
    ctx.save();
    for (const [id, at] of m) {
      const u = (now - at) / MOTION.MEDIUM;
      if (u >= 1) { m.delete(id); continue; }
      const n = nodeById.get(id);
      if (!n || n.x == null || n.y == null) continue;
      const r0 = nodeRadiusByCitations(n.citationCount, n.degree);
      const k = 1 - u;
      // 잔광: 별 빛 ③ 바깥 번짐 칸(별 색) — 사건 반짝임(착지 뒤 SHORT 동안 더 밝게)
      const R = r0 * FALL_GLOW_RADIUS;
      ctx.globalCompositeOperation = "lighter";
      drawLight(ctx, lightAtlas(n.anchorHue), 2, n.x, n.y, R,
        FALL_GLOW_ALPHA * k + (u * MOTION.MEDIUM < MOTION.SHORT ? FALL_GLOW_FLASH * (1 - (u * MOTION.MEDIUM) / MOTION.SHORT) : 0));
      // 먼지 파동: --muted 1px 원이 코어×FALL_RING_RADIUS까지 퍼지며 사라진다
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = FALL_RING_ALPHA * k;
      ctx.strokeStyle = cssRef.current.muted;
      ctx.lineWidth = 1 / gs;
      ctx.beginPath();
      ctx.arc(n.x, n.y, r0 * (1 + (FALL_RING_RADIUS - 1) * EASE_STANDARD(u)), 0, 2 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  };
  // ── 별 혜성(§4.2 혜성 · §7 "끌어올리는 쪽" · 혜성 v3 정식 "그 별이 움직이는 느낌"): 인용 속도 상위 별.
  //   머리 = 숨(LONG × COMET_BREATH_LONGS 주기 ±COMET_BREATH_AMP) + 방향 있으면 늘어난 코어·앞 점, 없으면 둥근 코마(star-render drawStar — nodeCanvasObject).
  //   꼬리(여기 — 노드 뒤 pre 층): 머리는 서재 안 최근 인용자(연도 ≥ 올해−2)의 무게중심 쪽, 꼬리는 그 반대. 길이 = 지름 × (COMET_ION_LEN_BASE +
  //   COMET_ION_LEN_SPEED × 정규화 속도) × LIGHT_COMET_LEN_MUL, 그래프 단위(줌에 따라 별과 같이). 화면 길이 상한 = 별 지름 × COMET_LEN_MAX_DIAM,
  //   하한 COMET_TAIL_MIN_PX(그 아래는 꼬리 없음 — 머리는 남는다). 인용자가 없으면(방향 null) 둥근 코마만.
  //   인용자 목록은 그래프·혜성 집합이 바뀔 때만(recentCiters), 방향은 매 프레임 그 모드의 좌표로(headingFrom) — 전 모드.
  //   그리기(번짐 꼬리·자취·매듭·스쳐 가는 먼지)는 comet-render drawCometTail. 먼지는 혜성당 ≤ COMET_DUST_N_MAX, 움직임 줄이기면 먼지·흐름·숨 없음.
  const cometCiters = useMemo(() => {
    const nowYear = new Date().getFullYear();
    const m = new Map<string, string[]>();
    for (const id of comets.ids) m.set(id, recentCiters(id, graph.links, graph.nodes, nowYear));
    return m;
  }, [graph, comets]);
  // 혜성 스프라이트(앞 점·자취 — hue별 캐시, 위성 꼬리 자취도 SAT_COLOR로 같이)와 스쳐 가는 먼지 궤적 버퍼(그래프 좌표) — 각각 지도 인스턴스 하나에 하나.
  const cometArt = useMemo(() => createCometSprites(), []);
  const cometDustTrails = useMemo(() => createCometDustTrails(), []);
  // 코마 숨(±COMET_BREATH_AMP, 주기 LONG × COMET_BREATH_LONGS, 위상 = id 해시) — 움직임 줄이기면 1.
  const cometBreath = (id: string, now: number): number => {
    if (reducedMotion) return 1;
    const phase = ((jitters.get(id)?.phase ?? 0));
    return 1 + COMET_BREATH_AMP * Math.sin((2 * Math.PI * now) / (MOTION.LONG * COMET_BREATH_LONGS) + phase);
  };
  const drawCometTails = (ctx: CanvasRenderingContext2D) => {
    cometTailDirRef.current.clear(); // 이 프레임 꼬리 방향(별 렌더의 머리 방향이 읽는다) — 아래에서 다시 채운다
    if (comets.ids.size === 0) return;
    const T = ctx.getTransform();
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const cw = ctx.canvas.width, ch = ctx.canvas.height;
    const now = performance.now();
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
      if (!comets.ids.has(n.id) || absorbedHiddenRef.current.has(n.id) || !nodeVisible(n)) continue;
      if (replaying && replayHiddenRef.current.has(n.id)) continue;
      const x = n.x, y = n.y;
      if (x == null || y == null) continue;
      // 방향: 보이는 최근 인용자들의 무게중심 쪽(머리) — 꼬리는 그 반대. 인용자가 없으면 하늘 바깥(새 연도) 쪽(radialHeading — 11-18).
      cometPts.length = 0;
      for (const cid of cometCiters.get(n.id) ?? []) {
        const c = nodeById.get(cid);
        if (!c || c.x == null || c.y == null || absorbedHiddenRef.current.has(cid) || !nodeVisible(c)) continue;
        if (replaying && replayHiddenRef.current.has(cid)) continue;
        cometPts.push({ x: c.x, y: c.y });
      }
      const head = headingFrom({ x, y }, cometPts) ?? radialHeading({ x, y });
      if (head) cometTailDirRef.current.set(n.id, { x: -head.x, y: -head.y }); // 단위 벡터(headingFrom) — 꼬리 쪽
      if (!head) continue; // 방향 없음 → 코마만(nodeCanvasObject)
      const norm = comets.normById.get(n.id) ?? 0;
      // 띠는 그래프 단위 — 길이·시작 폭이 줌에 따라 별과 같이 줄고 는다. 화면 길이 상한 = 별 지름(2r, 줌 전 CSS px) × COMET_LEN_MAX_DIAM
      //   (확대해도 무한히 길어지지 않게 — 폭은 그대로라 확대하면 별보다 가늘다) · 하한 COMET_TAIL_MIN_PX(원경에서 지배하지 않게).
      const rW = nodeRadiusByCitations(n.citationCount, n.degree); // 그래프 단위 반지름
      const toDev = T.a; // 그래프 단위 → device px(회전 없는 변환)
      const rWs = guided || mode === "venue" ? rW * lightSizeMul(toDev / dpr, LIGHT_SIZE_REF_ZOOM) : rW; // 구도 카메라·출처: 별과 같은 크기 규칙(§9 · §13)
      const L = Math.min(2 * rWs * (COMET_ION_LEN_BASE + COMET_ION_LEN_SPEED * norm) * toDev, 2 * rW * COMET_LEN_MAX_DIAM * dpr)
        * LIGHT_COMET_LEN_MUL;
      if (L < COMET_TAIL_MIN_PX * dpr) continue;
      // 머리 화면 좌표(device px) · 꼬리 방향 = 머리 방향의 반대(변환을 거친 화면 방향).
      const sx = T.a * x + T.c * y + T.e, sy = T.b * x + T.d * y + T.f;
      if (sx < -L || sy < -L || sx > cw + L || sy > ch + L) continue; // 화면 밖
      const ux = -head.x, uy = -head.y;
      const ang = Math.atan2(T.b * ux + T.d * uy, T.a * ux + T.c * uy);
      // 꼬리 한 벌(comet-render drawCometTail — 번짐 꼬리·자취·매듭 + 스쳐 가는 먼지(자기 궤적 선)). 움직임 줄이기면 먼지 없음.
      drawCometTail(ctx, cometDustTrails, lightAtlas(n.anchorHue), cometArt, {
        sx, sy, ang, len: L, rW, toDev, norm, now, reduced: reducedMotion,
        seed: jitters.get(n.id)?.phase ?? 0, drift: driftOf(n.id), dpr, id: n.id, hue: n.anchorHue,
        sizeRef: guided || mode === "venue" ? LIGHT_SIZE_REF_ZOOM : null,
      });
    }
  };
  // ── 확대 단계 페이드(§2): 줌이 Z1·Z2 문턱을 넘나들 때 수준을 SHORT·표준 이징으로(움직임 줄이기 = MICRO). 프레임 머리(pre)에서 한 번 —
  //   z1 = 눈금 크롬(섹터·링·연도·코어 윤곽)·태스크 라벨·앵커 안 상위 인용 별 라벨, z2 = 그 밖 별 라벨, nebula = 성운 알파(NEBULA_STAGE_ALPHA — Z0 1 · Z1 0.5 · Z2 0,
  //   모드 전이·리플레이 중 0). 처음(at = −∞)은 즉시 목표값 — 첫 화면이 Z1 이상이면 링이 이미 있고, 아니면 없다.
  //   출처(§13)는 확대 단계를 첫 구도 줌에 견준 배율로 정하고(venueStageOf), 띠의 빛(glow — 계보 성운과 같은 [1, 0.5, 0]) · 가스(gas) ·
  //   별 밝기(star) · 물줄기 면(lane)의 단계 수준을 같은 페이드로 낸다.
  const stageFadeRef = useRef({ z1: newStepFade(), z2: newStepFade(), nebula: newStepFade(), glow: newStepFade(), gas: newStepFade(), star: newStepFade(1), lane: newStepFade(1) });
  const stageKRef = useRef({ z1: 0, z2: 0, nebula: 0, glow: 0, gas: 0, star: 1, lane: 1 });
  const venueFadeRef = useRef(1); // 출처 모드 전이 진행도(pre → post 같은 프레임)
  const updateStageFades = (gs: number, now: number) => {
    const f = stageFadeRef.current, k = stageKRef.current;
    const dur = mo.SHORT || mo.MICRO;
    const venue = mode === "venue";
    const stage = venue ? venueStageOf(gs, venueHomeKRef.current, VENUE_Z1_RATIO, VENUE_Z2_RATIO) : zoomStageOf(gs);
    k.z1 = stepFade(f.z1, stage >= 1 ? 1 : 0, now, dur);
    k.z2 = stepFade(f.z2, stage >= 2 ? 1 : 0, now, dur);
    const quiet = modeTransitionRef.current != null || replaying || venue;
    k.nebula = stepFade(f.nebula, quiet ? 0 : NEBULA_STAGE_ALPHA[stage], now, dur);
    k.glow = stepFade(f.glow, venue && !replaying ? NEBULA_STAGE_ALPHA[stage] : 0, now, dur);
    k.gas = stepFade(f.gas, venue ? VENUE_GAS_STAGE_ALPHA[stage] : 0, now, dur);
    k.star = stepFade(f.star, venue ? VENUE_STAR_STAGE_K[stage] : 1, now, dur);
    k.lane = stepFade(f.lane, venue ? VENUE_LANE_STAGE_K[stage] : 1, now, dur);
  };
  // Z1에서 라벨을 다는 별 — 앵커 그룹마다 피인용 상위 LABEL_TOP_PER_ANCHOR(같으면 id 순 — 결정적).
  const topLabelIds = useMemo(() => {
    const byGroup = new Map<string, G2Node[]>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active") continue;
      const g = n.anchorId ?? RESIDUAL_ANCHOR.key;
      byGroup.set(g, [...(byGroup.get(g) ?? []), n]);
    }
    const out = new Set<string>();
    for (const xs of byGroup.values()) {
      xs.sort((a, b) => (b.citationCount ?? -1) - (a.citationCount ?? -1) || cmpStr(a.id, b.id));
      for (const n of xs.slice(0, LABEL_TOP_PER_ANCHOR)) out.add(n.id);
    }
    return out;
  }, [graph]);
  // ── 성운(§2): 앵커별 별 밀도를 가우시안으로 번진 옅은 안개(nebula.ts) — 오프스크린 캔버스 1장(그래프 좌표계). 재료(별 자리)가 바뀔 때만
  //   다시 굽고, 매 프레임은 카메라 변환(+ 계보 장면 회전)으로 drawImage만. 자리 = 그 모드의 목표 좌표(계보는 회전 0 극좌표 — 그리며 sceneRot만큼 돌린다).
  //   잔여(앵커 미달)·흡수(코어 안) 별은 넣지 않는다. 출처 모드(사각 스트림 축)는 성운 없음.
  const nebulaStars = useMemo((): NebulaStar[] => {
    if (mode === "venue" || mode === "entity") return [];
    const out: NebulaStar[] = [];
    // 성운 색 = 앵커 hue의 채도 ↓·명도 ↑ 변주(혜성 2묶음 E — 별과 구분, 새 색 아님). hue 몇 개뿐이라 한 번씩만 바꾼다.
    const tints = new Map<string, string>();
    const tint = (hue: string) => {
      let t = tints.get(hue);
      if (t == null) { t = nebulaTint(hue, NEBULA_SAT_MUL, NEBULA_LIGHT_ADD); tints.set(hue, t); }
      return t;
    };
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.mapStatus !== "active" || n.anchorId == null) continue;
      if (mode === "geneology") {
        const p = layout.pos.get(n.id);
        if (!p || p.absorbed) continue;
        out.push({ x: Math.cos(p.baseAngle) * p.baseRadius, y: Math.sin(p.baseAngle) * p.baseRadius, hue: tint(n.anchorHue) });
      } else {
        const t = modeTargets?.get(n.id);
        if (t) out.push({ x: t.x, y: t.y, hue: tint(n.anchorHue) });
      }
    }
    return out;
  }, [mode, graph, layout, modeTargets]);
  const nebulaRef = useRef<{ src: NebulaStar[]; canvas: HTMLCanvasElement | null; bake: NebulaBake | null } | null>(null);
  const drawNebula = (ctx: CanvasRenderingContext2D, level: number, rot: number) => {
    if (level <= 0.005 || nebulaStars.length === 0) return;
    let nb = nebulaRef.current;
    if (!nb || nb.src !== nebulaStars) {
      const bake = bakeNebula(nebulaStars, { size: NEBULA_GRID, sigmaFrac: NEBULA_SIGMA_FRAC, alphaMax: NEBULA_ALPHA_MAX });
      let canvas: HTMLCanvasElement | null = null;
      if (bake) {
        canvas = document.createElement("canvas");
        canvas.width = canvas.height = bake.size;
        canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(bake.data), bake.size, bake.size), 0, 0);
      }
      nb = { src: nebulaStars, canvas, bake };
      nebulaRef.current = nb;
    }
    if (!nb.canvas || !nb.bake) return;
    ctx.save();
    if (rot !== 0) ctx.rotate(rot);
    ctx.globalAlpha = level;
    ctx.globalCompositeOperation = "source-over";
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(nb.canvas, nb.bake.minX, nb.bake.minY, nb.bake.span, nb.bake.span);
    ctx.restore();
  };
  // ── 시야 가장자리 vignette(§2): --bg를 알파 0 → VIGNETTE_ALPHA 방사 그라데이션으로 화면 가장자리에 — 하늘이 가장자리로 저문다.
  //   오프스크린 1장(캔버스 크기·--bg가 바뀔 때만 다시 굽는다): --bg로 채우고 흰→투명 방사 마스크를 destination-in(마스크 색은 화면에 안 나온다).
  //   줌과 무관하게 화면 고정. 별가루·성운 바로 위, 별·간선 아래(R26 — 별 위에 덮으면 같은 별이 화면 자리에 따라 회색으로 바래
  //   축소할 때 코어가 커지는 것처럼 보였다). venue(사각 스트림 축)는 제외.
  const vignetteRef = useRef<{ w: number; h: number; bg: string; c: HTMLCanvasElement } | null>(null);
  const drawVignette = (ctx: CanvasRenderingContext2D) => {
    const w = ctx.canvas.width, h = ctx.canvas.height;
    if (w === 0 || h === 0) return;
    const bg = skyBg; // 가장자리도 같은 남색 하늘로 저문다
    let v = vignetteRef.current;
    if (!v || v.w !== w || v.h !== h || v.bg !== bg) {
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const g = c.getContext("2d")!;
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = "destination-in";
      const R = Math.hypot(w, h) / 2;
      const gr = g.createRadialGradient(w / 2, h / 2, R * VIGNETTE_INNER, w / 2, h / 2, R);
      gr.addColorStop(0, "rgba(255,255,255,0)");
      gr.addColorStop(1, `rgba(255,255,255,${VIGNETTE_ALPHA})`);
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
      v = { w, h, bg, c };
      vignetteRef.current = v;
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(v.c, 0, 0);
    ctx.restore();
  };
  // ── 배경 시차(§4.2 배경): 2층 별가루 — PARALLAX_LAYERS(먼 층 → 가까운 층: 카메라 이동 대비 비율 · --muted 알파), 층마다 점 DUST_PER_LAYER.
  //   타일 캔버스 2장을 1회 그려 두고 매 프레임 오프셋만 바꿔 깐다(점을 다시 그리지 않음).
  const dustRef = useRef<{ S: number; tiles: HTMLCanvasElement[] } | null>(null);
  const drawParallax = (ctx: CanvasRenderingContext2D) => {
    const cv = ctx.canvas;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const S = Math.round(DUST_TILE * dpr);
    let d = dustRef.current;
    if (!d || d.S !== S) {
      let seed = 0x2f6b; // 결정적(LCG) — 같은 하늘
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      const tiles = PARALLAX_LAYERS.map(({ alpha }) => {
        const t = document.createElement("canvas");
        t.width = t.height = S;
        const g = t.getContext("2d")!;
        g.fillStyle = cssRef.current.muted;
        g.globalAlpha = alpha;
        for (let i = 0; i < DUST_PER_LAYER; i++) {
          g.beginPath();
          g.arc(rnd() * S, rnd() * S, (0.5 + rnd() * 0.6) * dpr, 0, 2 * Math.PI);
          g.fill();
        }
        return t;
      });
      d = { S, tiles };
      dustRef.current = d;
    }
    const T = ctx.getTransform();
    const mod = (v: number) => ((v % S) + S) % S;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    PARALLAX_LAYERS.forEach(({ rate }, li) => {
      const ox = mod(T.e * rate), oy = mod(T.f * rate);
      for (let tx = ox - S; tx < cv.width; tx += S) for (let ty = oy - S; ty < cv.height; ty += S) ctx.drawImage(d!.tiles[li], tx, ty);
    });
    ctx.restore();
  };
  // 별 하나의 관측 기록 상태(nodeCanvasObject가 매 별마다 묻는다): 별자리 안인가 · 잡힘 반짝임(0..1, SHORT) ·
  //   흐림 수준(0..1). 흐림은 별자리 밖 별을 알파 CONSTELLATION_DIM_ALPHA까지 누른다(호출측 — 대비). 잡힘 시각 = 트리 BFS 순서(mstRef).
  //   초기 성도(starsOn false)는 별자리 별이 없다 — 안·잡힘 0, 흐림만 이전 질문에서 풀려 나간다.
  const constellationOf = (id: string, now: number) => {
    // 사람 보기(§9): 고른 기관·사람의 별은 별자리 별처럼 밝히고 나머지는 별자리 흐림 알파까지 누른다(관측 기록 별자리보다 먼저).
    if (peopleOn) {
      const inside = peopleStarSet.has(id);
      return { inside, dim: inside ? 0 : 1, caught: 0 };
    }
    const c = constellation;
    if (!c) return null;
    const dimLevel = dimLevelAt(now);
    if (!starsOn) return { inside: false, dim: dimLevel, caught: 0 };
    const inside = c.starSet.has(id) || c.revisits.has(id);
    const dim = inside ? 0 : dimLevel;
    let caught = 0;
    const tree = mstRef.current;
    const oi = tree && tree.key.startsWith(`${c.sid}|`) ? tree.order.get(id) : c.order.get(id);
    if (oi != null && !reducedMotion && mo.SHORT > 0) {
      const n = tree && tree.key.startsWith(`${c.sid}|`) ? tree.seq.length : c.stars.length;
      const age = now - (shownAtRef.current + oi * cStep(n));
      if (age >= 0 && age < mo.SHORT) caught = 1 - age / mo.SHORT;
    }
    return { inside: c.starSet.has(id), dim, caught };
  };
  // ── 별자리 이름(성도 글씨): 트리 무게중심에서 가장 가까운 빈 자리(별 없는 쪽)에 질문 라벨을
  //   FS[1]·자간 CONSTELLATION_NAME_TRACKING em·--text 알파 CONSTELLATION_NAME_ALPHA + 밑줄로(4묶음 D). 자리 =constellation.ts pickNameSpot(무게중심에서
  //   FS_BADGE×2 간격 고리 × 12방, 가까운 고리부터 — 라벨 상자가 어느 별(반지름 + GAP.inner/2 여유)과도 겹치지 않는 첫 자리, 지난 자리가 비었으면 그대로).
  //   초기 성도는 `초기 성도 · n편`(constellationTitle — 선이 없으니 곧바로). 트리를 다 그린 뒤 SHORT에 나타난다. 화면 좌표(post 층 — 별·간선 위).
  const nameSpotRef = useRef<{ sid: string; ring: number; dir: number } | null>(null);
  const drawConstellationName = (ctx: CanvasRenderingContext2D) => {
    const c = constellation;
    const tree = mstRef.current;
    if (!c || !lensSession || !tree || !tree.key.startsWith(`${c.sid}|`) || tree.seq.length === 0 || replaying || peopleOn) return;
    const step = cStep(tree.seq.length);
    const el = reducedMotion ? Infinity : performance.now() - shownAtRef.current;
    const drawn = starsOn ? (tree.seq.length - 1) * step : 0; // 초기 성도는 그릴 선이 없어 곧바로 나타난다
    const k = reducedMotion ? 1 : Math.max(0, Math.min(1, (el - drawn) / (mo.SHORT || mo.MICRO)));
    if (k <= 0) return;
    const T = ctx.getTransform();
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const gs = T.a / dpr; // 월드 → CSS px 배율(회전 없는 변환)
    const toScreen = (x: number, y: number) => ({ x: (T.a * x + T.c * y + T.e) / dpr, y: (T.b * x + T.d * y + T.f) / dpr });
    // 무게중심(트리 별, CSS px)
    let cx = 0, cy = 0, m = 0;
    for (const id of tree.seq) {
      const n = nodeById.get(id);
      if (!n || n.x == null || n.y == null) continue;
      const p = toScreen(n.x, n.y); cx += p.x; cy += p.y; m++;
    }
    if (m === 0) return;
    cx /= m; cy /= m;
    // 막는 별(화면에 그려진 별 전부, CSS px)
    const hidden = absorbedHiddenRef.current;
    const blockers: { x: number; y: number; r: number }[] = [];
    for (const n of renderData.nodes as (G2Node & { x?: number; y?: number })[]) {
      if (n.x == null || n.y == null || hidden.has(n.id)) continue;
      const p = toScreen(n.x, n.y);
      blockers.push({ x: p.x, y: p.y, r: nodeRadiusByCitations(n.citationCount, n.degree) * gs + GAP.inner / 2 });
    }
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 질문 이름표(4묶음 D): 글자 FS[1](논문 제목 라벨보다 크게) · 자간 CONSTELLATION_NAME_TRACKING em · 알파 CONSTELLATION_NAME_ALPHA ·
    //   아래 1px 밑줄(--text 알파 CONSTELLATION_NAME_RULE_ALPHA, 글자 폭만큼). 자리 탐색(고리 간격 FS_BADGE×2)은 그대로, 상자 높이만 글자를 따른다.
    const nameFs = FS[1];
    ctx.font = `${nameFs}px sans-serif`;
    (ctx as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${CONSTELLATION_NAME_TRACKING * nameFs}px`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const h = nameFs * 1.4, gap = FS_BADGE * 2;
    const text = constellationTitle(lensSession, c.stars.length); // 초기 성도 = `초기 성도 · n편`(기록 줄과 같은 n)
    const tw = ctx.measureText(text).width;
    const prev = nameSpotRef.current;
    const p = pickNameSpot(cx, cy, tw, h, gap, blockers, prev && prev.sid === c.sid ? prev : null);
    nameSpotRef.current = { sid: c.sid, ring: p.ring, dir: p.dir };
    ctx.globalAlpha = CONSTELLATION_NAME_ALPHA * k;
    ctx.fillStyle = cssRef.current.text;
    ctx.fillText(text, p.x, p.y);
    ctx.globalAlpha = CONSTELLATION_NAME_RULE_ALPHA * k;
    ctx.fillRect(p.x - tw / 2, p.y + nameFs * 0.6, tw, CONSTELLATION_NAME_RULE_W);
    // (질문 간 흐름 라벨 `← 앞 질문 · 인용 n`은 이월 — 사용자 2026-10-23 "지금은 필요 없다, 나중에". lineageFlow 보존.)
    ctx.restore();
  };

  const nodeDim = (id: string) => {
    if (fire) return false; // 점화 중엔 도구·Area 격리 무시(점화 디밍 우선)
    if (toolVisible !== null && !toolVisible.has(id)) return true;
    // §9 출처 필터: 매치 논문만 선명 — NONE_SLUG는 라벨 없는 논문(개념·스텁은 venueOf 부재로 감쇠).
    if (!venueMatch(id)) return true;
    if (!conceptMatch(id)) return true; // 개념 찾기(?concept=)
    if (areaIsolate !== null && anchorKeyOfNode(id) !== areaIsolate) return true; // 앵커만(찾기 — 두 배치 모두, 자리는 노드의 앵커 소속)
    return false;
  };

  // 컨트롤 창 버튼(BTN)·그룹 구분선(GROUP_DIVIDER, §6 그룹 사이 1px var(--border))·세그먼트·토글은 panel-style.ts 한 벌
  //   (엔티티 지도 범례 창과 공유 — 감사 A78). 기존 패널 문법 — 새 색 금지.

  // ── 폴드 터치 문법(지도 UX §3.4). 데스크톱(touchLayout false)에서는 아무것도 하지 않는다. ──────────
  //   탭 = 선택·점화(+ 호버 티커를 탭으로 연다) · 길게 누름(LONG_PRESS) = 시트 full · 핀치·끌기 = 라이브러리(d3-zoom).
  //   두 번 탭은 없다(§7.1 R5 — 첫 탭에 묻힌다): 센터+Z2는 시트 머리 `이 별로 →`, 관계 항목 센터는 항목 끝 `→`.
  //   코어 팝오버는 탭으로 열고 다른 곳 탭으로 닫는다 · 위성 탭 = 그 별의 레포·HF 링크 peek 시트.
  // 시트가 닫히면(선택 해제) 단계·초점을 처음으로 — 다음 선택은 peek에서 열린다.
  useEffect(() => { if (!selected) { setSheetStage("peek"); setSheetFocus(null); } }, [selected]);
  // 폴드: 시트를 ×·끌기로 닫아도 탭이 켠 호버 표시(티커·간선)가 남지 않게.
  useEffect(() => { if (touchLayout && !selected) setHoverId(null); }, [selected, touchLayout]);
  // 겹침 개선: 칸 폭이 편수를 따르면 1편 칸이 좁아져 태스크 이름이 겹친다 — 겹치면 넓은(편수 많은) 칸의 이름을 남긴다(placeLabels).
  //   글자 폭·칸 자리가 그대로면 결과도 그대로라 장면 회전이 1° 넘게 움직일 때만 다시 잰다(회전은 분당 2° — 이름이 깜박이지 않게).
  const taskLabelCacheRef = useRef<{ tasks: unknown; font: number; rot: number; shown: Set<string> } | null>(null);
  const taskLabelsShown = (ctx: CanvasRenderingContext2D, font: number, rot: number): Set<string> => {
    const c = taskLabelCacheRef.current;
    if (c && c.tasks === layout.tasks && c.font === font && Math.abs(c.rot - rot) < Math.PI / 180) return c.shown;
    const keys = [...layout.tasks.keys()];
    const rects = keys.map((k) => {
      const s = layout.tasks.get(k)!;
      const mid = s.start + s.span / 2 + rot;
      const x = Math.cos(mid) * R_MAX * 0.5, y = Math.sin(mid) * R_MAX * 0.5;
      const w = ctx.measureText(sectorTaskSlug(k)).width;
      return { x0: x - w / 2, x1: x + w / 2, y0: y - font / 2, y1: y + font / 2 };
    });
    const vis = placeLabels(rects, keys.map((k) => layout.tasks.get(k)!.span));
    const shown = new Set(keys.filter((_, i) => vis[i]));
    taskLabelCacheRef.current = { tasks: layout.tasks, font, rot, shown };
    return shown;
  };
  // 통계는 우하단 창이라 필터 시트에 가린다 — 통계를 켜면 필터 시트를 내린다.
  useEffect(() => { if (touchLayout && statsOpen) setFilterOpen(false); }, [touchLayout, statsOpen]);
  // 폭이 데스크톱으로 돌아가면 터치 상태를 거둔다(창은 다시 왼쪽 컨트롤 창).
  useEffect(() => { if (!touchLayout) { setFilterOpen(false); setSearchOpen(false); } }, [touchLayout]);
  /** 화면 좌표(캔버스 기준) 근처의 별 — 가까운 순. 닿는 거리 = 히트 반경(nodePointerAreaPaint와 같은 max(12, 반지름))과 minReachPx(화면 px) 중 큰 쪽. */
  const starsAtScreen = (px: number, py: number, minReachPx = 0): (G2Node & { x?: number; y?: number })[] => {
    const fg = fgRef.current;
    const gp = fg?.screen2GraphCoords?.(px, py);
    if (!gp) return [];
    const k = Number(fg.zoom()) || 1;
    return starsNear((renderData.nodes as (G2Node & { x?: number; y?: number })[]).flatMap((n) => {
      if (n.x == null || n.y == null || absorbedHiddenRef.current.has(n.id)) return [];
      const r = (mode === "venue" ? venuePos.get(n.id)?.r : undefined) ?? nodeRadiusByCitations(n.citationCount, n.degree);
      return [{ id: n.id, x: n.x, y: n.y, reach: Math.max(12, r, minReachPx / k), node: n }];
    }), gp.x, gp.y).map((s) => s.node);
  };
  const nodeAtScreen = (px: number, py: number): (G2Node & { x?: number; y?: number }) | null => starsAtScreen(px, py)[0] ?? null;
  /** 화면 좌표 아래 위성(이번 프레임 satHitsRef) — 손가락 여유 TOUCH_TARGET/4(화면 px). 호스트 별 id. */
  const satAtScreen = (px: number, py: number): string | null => {
    const fg = fgRef.current;
    const gp = fg?.screen2GraphCoords?.(px, py);
    if (!gp) return null;
    const tol = TOUCH_TARGET / 4 / (Number(fg.zoom()) || 1);
    let best: string | null = null;
    let bestD = Infinity;
    for (const s of satHitsRef.current) {
      const d = Math.hypot(s.x - gp.x, s.y - gp.y);
      if (d <= s.rad + tol && d < bestD) { best = s.id; bestD = d; }
    }
    return best;
  };
  /** 위성 탭 → 그 별을 고르고 자원 줄 peek(§3.4). */
  const openSatSheet = (hostId: string) => {
    const host = graph.nodes.find((x) => x.id === hostId);
    if (!host) return;
    setSelected(host); setVenueSelKey(null); setHoverId(hostId);
    setSheetFocus("resources"); setSheetStage("peek"); setFilterOpen(false);
  };
  /** 시트 관계 항목 끝 `→` → 그 별로 센터(줌·선택 유지). venue는 카메라 고정(igniteById와 같은 원칙). */
  const centerOnId = (id: string) => {
    const n = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((x) => x.id === id);
    if (!n || n.x == null || n.y == null || mode === "venue") return;
    composeSnapRef.current = null; handMovedRef.current = true; // 일부러 옮겼다 — 닫아도 제자리로 돌아가지 않는다
    cameraTo(n.x, n.y, Number(fgRef.current?.zoom?.()) || ZOOM_Z2);
  };
  /** 시트 머리 `이 별로 →`(두 번 탭 대신): 선택한 별로 센터 + Z2 줌(이미 더 깊으면 그 줌), 호 이동. */
  const centerOnSelected = () => {
    const n = selected as (G2Node & { x?: number; y?: number }) | null;
    if (!n || n.x == null || n.y == null || mode === "venue") return;
    markPointer();
    composeSnapRef.current = null; handMovedRef.current = true; // 일부러 옮겼다 — 닫아도 제자리로 돌아가지 않는다
    cameraTo(n.x, n.y, Math.max(ZOOM_Z2, Number(fgRef.current?.zoom?.()) || 0));
  };
  const onLongPress = (px: number, py: number) => {
    suppressTapRef.current = true; // 손을 떼면 라이브러리가 클릭을 낸다 — 그 한 번은 삼킨다
    markPointer();
    const n = nodeAtScreen(px, py);
    if (n && n.kind !== "stub") {
      setSelected(n); setVenueSelKey(null); setHoverId(n.id);
      setSheetFocus(null); setSheetStage("full"); setFilterOpen(false);
      return;
    }
    if (selected) { setSheetStage("full"); setFilterOpen(false); }
  };
  /** 별 클릭·탭 공통 — 라이브러리 onNodeClick과 폴드 빈 곳 탭의 손가락 여유가 같이 쓴다. */
  const tapStar = (hit: G2Node & { x?: number; y?: number }, ev?: MouseEvent) => {
    // 겹침 개선: 라이브러리는 나중에 칠한 별을 준다 — 누른 자리에서 가장 가까운 별로 바꾼다(겹친 작은 별도 고를 수 있게).
    const near = spreadOn && ev ? starsAtScreen(ev.offsetX, ev.offsetY, touchLayout ? TOUCH_TARGET / 2 : 0) : [];
    const n = near[0] ?? hit;
    if (absorbedHiddenRef.current.has(n.id)) return;
    if (interactionLockedRef.current) return; // 모드 전이 중 상호작용 잠금(§1.6)
    if (replaying) { setReplaying(false); return; } // 리플레이 중 클릭 = 스킵(§1.9)
    markPointer();
    // 폴드 터치 문법(§3.4): 길게 누름 뒤 클릭 삼킴 · 위성 탭(별 원 밖) · 탭 = 선택·점화·시트(+ 호버 티커) · 선택된 별 재탭은 닫지 않음.
    //   두 번 탭(센터+확대)은 없앴다 — 첫 탭이 이미 선택·점화·시트라 묻혔다. 센터+Z2는 시트 머리 `이 별로 →`.
    if (touchLayout) {
      if (suppressTapRef.current) { suppressTapRef.current = false; return; }
      if (ev && n.x != null && n.y != null) {
        const sat = satAtScreen(ev.offsetX, ev.offsetY);
        const gp = fgRef.current?.screen2GraphCoords?.(ev.offsetX, ev.offsetY);
        if (sat && gp && Math.hypot(gp.x - n.x, gp.y - n.y) > nodeRadiusByCitations(n.citationCount, n.degree)) { openSatSheet(sat); return; }
      }
      setNearbyGroup(near.filter((s) => s.kind === "paper").map((s) => s.id));
      setHoverId(n.id);
      if (n.kind !== "stub") {
        if (selected?.id === n.id) return; // 닫기 = 빈 곳 탭·아래로 끌기
        setSheetFocus(null); setFilterOpen(false);
      }
    }
    // (구 shift+클릭 비교는 07-17d 폐지.)
    // 스텁(§1.7 Task 8): 카드 대신 간이 팝오버(제목·"코퍼스 밖"·[+수집]). 화면 좌표에 앵커.
    if (n.kind === "stub") {
      const sc = fgRef.current?.graph2ScreenCoords?.(n.x ?? 0, n.y ?? 0);
      setStubPopover({ node: n, sx: sc?.x ?? 0, sy: sc?.y ?? 0 });
      setCollectState("idle");
      return;
    }
    // 점화 해제 UX(2026-07-15): 선택된 노드 재클릭 = 토글 해제(카드 닫힘). 다른 노드 클릭은 그 노드로 점화 전환.
    if (selected?.id === n.id) { setSelected(null); return; }
    setSelected(n);
    setVenueSelKey(null); // 노드 카드 열면 레인 선택 해제(상호 배타, 07-19)
  };
  /** 근처 줄에서 고르기 — 이미 가까이 있는 별이라 카메라는 그대로다. */
  const pickNearby = (id: string) => {
    const n = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((x) => x.id === id);
    if (!n) return;
    markPointer();
    setSelected(n); setVenueSelKey(null); setHoverId(id); setSheetFocus(null);
  };
  const onTouchDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // 터치 레이아웃이면 마우스도 받는다(데스크톱 pane에서 ?layout=touch 검수 — 왼쪽 버튼 길게 누름 = 길게 누름).
    if (!touchLayout || (e.pointerType === "mouse" && e.button !== 0)) return;
    suppressTapRef.current = false; // 지난 길게 누름의 삼킴이 남아 있으면(끌기로 끝나 클릭이 안 났으면) 여기서 거둔다
    touchPointersRef.current.add(e.pointerId);
    if (pressRef.current) window.clearTimeout(pressRef.current.timer);
    pressRef.current = null;
    // 지도(캔버스) 위 한 손가락만 — 시트·칩 줄 위의 누름, 핀치(둘째 손가락)는 탭·길게 누름이 아니다.
    if (touchPointersRef.current.size > 1 || (e.target as HTMLElement).tagName !== "CANVAS") return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const timer = window.setTimeout(() => {
      const q = pressRef.current;
      if (!q || q.moved) return;
      q.fired = true;
      onLongPress(q.x, q.y);
    }, LONG_PRESS);
    pressRef.current = { id: e.pointerId, x, y, timer, moved: false, fired: false };
  };
  const onTouchMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pressRef.current;
    if (!p || p.id !== e.pointerId || p.moved) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (Math.hypot(e.clientX - rect.left - p.x, e.clientY - rect.top - p.y) > GAP.inner) { p.moved = true; window.clearTimeout(p.timer); }
  };
  const onTouchEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    touchPointersRef.current.delete(e.pointerId);
    const p = pressRef.current;
    if (!p || p.id !== e.pointerId) return;
    window.clearTimeout(p.timer);
    pressRef.current = null;
    if (e.type !== "pointerup" || p.moved || p.fired) return;
    // 탭: 코어 팝오버(호버 전용)는 탭으로 연다 — 코어 밖 탭이면 닫는다.
    const rr = graphRadiusAt(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect());
    setCoreHover(rr != null && absorbedInfo.count > 0 && rr <= coreRadius(absorbedInfo.count, absorbedInfo.totalPapers));
  };
  /** 폴드: 칩 줄(·펼친 검색 줄) 아래 첫 자리 — 관측 기록 줄·리플레이 캡션이 여기서 시작한다. */
  const touchTop = CHIP_ROW_H + (searchOpen ? TOUCH_TARGET + GAP.inner : 0) + GAP.inner;

  // 검색 Enter(§4): 첫 매치 노드로 centerAt + 선택(점화). 결정적 순서 = graph.nodes 순회 첫 매치.
  //   좌표 미확정(비계보 전이 등)일 수 있으나 계보 모드 배치는 마운트 시 즉시 확정(x/y 존재) — 안전.
  const centerFirstMatch = () => {
    if (!searchMatch) return;
    // 찾기 합성(07-19 리뷰 → 지도 보기 구조 2026-11-18): 흐린 별로 센터링·점화하지 않게 — 다른 찾기와 함께면 찾은 별(교집합) 중 첫 별.
    const first = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((n) => searchMatch.has(n.id) && (!findSet || findSet.has(n.id)));
    if (!first) return;
    if (first.kind === "paper") {
      setSelected(first); // 점화(스텁·개념은 카드 없음 — centerAt만)
      setVenueSelKey(null); // igniteById(1388행)·onNodeClick과 동일한 상호배타 불변식 — 노드 카드 열면 레인 선택 해제
    }
    // W1-D18: venue 카메라 고정 정책 단일화 — igniteById(1384행)와 동일 가드(산재 조망 유지).
    if (mode !== "venue" && first.x != null && first.y != null) cameraTo(first.x, first.y, 1.6);
    markPointer();
  };

  // ── 왼쪽 창(지도 보기 구조 2026-11-18 §4.2 · 사용자 결정 S1): 배치 · 찾기 · 겹쳐 보기 · 시간 · 시안 비교. 묶음마다 머리 한 줄(이름 + 무엇을 하는
  //   묶음인가). 배치만 별의 자리를 바꾼다(하나만 고른다) · 찾기는 별만 켠다 · 겹쳐 보기는 같은 자리에 층을 더한다(Google 지도 "지도 유형 / 세부 정보",
  //   Stellarium 하늘 하나 + 표시선). 말의 정본은 기관 스펙 §17.1 용어집 "지도 구조" 절(src/graph/mode-copy.ts).
  const layoutMode: LayoutMode = mode === "venue" ? "venue" : "geneology";
  const groupHead = (key: keyof typeof MAP_GROUP) => (
    <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginBottom: 4, lineHeight: 1.35 }}>
      <span style={{ fontWeight: 600, color: PANEL_INK, letterSpacing: ".03em", marginRight: 6 }}>{MAP_GROUP[key]}</span>
      {MAP_GROUP_HELP[key] && <span>{MAP_GROUP_HELP[key]}</span>}
    </div>
  );
  // 배치 세그먼트(2칸) + 설명 — 논문 지도 왼쪽 창과 옛 엔티티 지도(?people=0) 범례 창 머리가 같은 JSX를 쓴다. 배치를 바꿔도 찾기(기관·저자 등)는 닫지 않는다.
  const modeSegment = (
    <>
      <div role="radiogroup" aria-label={MAP_GROUP.layout} style={{ display: "flex", gap: 4 }}>
        {LAYOUT_MODES.map((m) => {
          const on = layoutMode === m && mode !== "entity";
          return (
            <button
              key={m} role="radio" aria-checked={on}
              onClick={() => { if (on) return; markPointer(); setMode(m); }}
              style={seg(on)}
            >
              {GRAPH_MODE_COPY[m].label}
            </button>
          );
        })}
      </div>
      <div style={{ marginTop: 5, fontSize: FS_BADGE, lineHeight: 1.35, color: "var(--muted)" }}>{GRAPH_MODE_COPY[layoutMode].description}</div>
    </>
  );
  // 하늘의 앵커 자리가 바뀐 날 한 줄(검토 §4.6 안정 장치 2) — 앵커 집합이 바뀌어 서버가 순서를 다시 정했을 때. 닫으면 이 브라우저에서 그 바뀜은 다시 안 보인다
  //   (보는 사람의 편의라 localStorage — 기록이 0이어도·막혀도 줄은 그대로 뜬다). 마운트 전(undefined)에는 그리지 않는다(첫 화면 깜박임 방지).
  const skyChange = skyOrder?.change ?? null;
  const skyNotice = skyChange && skySeen !== undefined && skySeen !== skyChange.at ? skyOrderNotice(skyChange, fmtDayKo(new Date(skyChange.at))) : null;
  const dismissSkyNotice = () => {
    if (!skyChange) return;
    try { localStorage.setItem(SKY_SEEN_KEY, skyChange.at); } catch { /* 저장이 막혀도 이번 화면에서는 닫는다 */ }
    setSkySeen(skyChange.at);
  };
  // 찾기: 기관·저자(사람 목록 — 오른쪽 카드 자리 · 폴드는 아래 시트)를 열고 닫는다. ?people=0이면 옛 엔티티 지도(비교용).
  const togglePeopleFind = () => {
    markPointer();
    if (!peopleDefault) { setMode("entity"); return; }
    if (touchLayout) { setFilterOpen(false); setVenueListOpen(false); setVenueSelKey(null); } // 폴드: 목록은 아래 시트 — 필터·학회·저널 시트를 내려야 보인다
    if (people) closePeople(); else setPeople({ lens: "institution" });
  };
  const clearFinds = () => { markPointer(); setQuery(""); closePeople(); setVenueSpotlight(null); setConceptFind(null); setAreaIsolate(null); };
  // 겹쳐 보기 `질문 별자리`를 끄면 고정을 풀고 목록을 접는다(순회는 tourBlocked가 막는다).
  const toggleQuestionsLayer = () => {
    markPointer();
    if (questionsOn) { pinSession(null); if (questionsOpen) toggleQuestions(); }
    setQuestionsOn(!questionsOn);
  };
  /** 시안 비교 단추 — 사용자 기능과 모양이 섞이지 않게 작은 글(두 칸 격자). */
  const trialBtn = (on: boolean): CSSProperties => ({ ...toggle(on), fontSize: FS_BADGE, padding: "4px 6px", whiteSpace: "nowrap", minHeight: touchLayout ? TOUCH_TARGET : 28 });
  /** 겹쳐 보기 한 줄 — 체크 상자(여럿 켤 수 있는 층) + 이름 + 무엇을 그리는지(덧말, 호버 전용 아님). 폴드 시트는 누르는 높이 TOUCH_TARGET. */
  const overlayRow = (key: keyof typeof OVERLAY_COPY, on: boolean, onToggle: () => void) => (
    <label
      key={key}
      style={{ display: "flex", alignItems: "flex-start", gap: 6, cursor: "pointer", padding: "2px 0", minHeight: touchLayout ? TOUCH_TARGET : undefined }}
    >
      <input type="checkbox" checked={on} onChange={onToggle} style={{ marginTop: 4, accentColor: "var(--accent-teal)", flex: "0 0 auto" }} />
      <span style={{ minWidth: 0, lineHeight: 1.35 }}>
        <span style={{ color: on ? "var(--text)" : PANEL_INK }}>{OVERLAY_COPY[key].label}</span>
        <span style={{ display: "block", fontSize: FS_BADGE, color: "var(--muted)" }}>{OVERLAY_COPY[key].help}</span>
      </span>
    </label>
  );
  // 별 카드 맨 위 맥락 한 줄(검토 §4.3) — 찾기가 켜져 있고 논문 별을 골랐을 때. ‹ ›는 찾은 별 사이(발표 시기 순)를 옮겨 다닌다.
  const findLead = (() => {
    if (!selected || !findSet || !findSet.has(selected.id)) return null;
    const part = findParts.find((p) => p.kind === "institution" || p.kind === "moves");
    if (!part) return null;
    if (part.kind === "institution") return findLeadText(part, peopleNode?.leads?.[selected.id] ?? null);
    const names = [...new Set(movesPick.moves.filter((m) => m.from.stars.includes(selected.id) || m.to.stars.includes(selected.id)).map((m) => m.authorName))];
    return findLeadText(part, names.length > 0 ? { first: names[0], more: names.length - 1 } : null);
  })();
  const hiddenRelations = fire && findSet
    ? [...fire.anc, ...fire.desc].filter((id) => visibleIds.has(id) && !findSet.has(id) && id !== fire.self).length
    : 0;
  const stepFind = (dir: -1 | 1) => {
    markPointer();
    const next = stepFound(foundOrder, selected?.id ?? null, dir);
    if (next) igniteById(next);
  };
  const cardContext = selected && selected.kind === "paper" && findSet ? {
    lead: findLead,
    count: findCountText(findParts, foundOrder.length, foundOrder.includes(selected.id) ? foundOrder.indexOf(selected.id) : null),
    onPrev: () => stepFind(-1), onNext: () => stepFind(1),
    hidden: hiddenRelations > 0 ? { text: hiddenRelationsText(hiddenRelations, showAllRel), shown: showAllRel, onToggle: () => { markPointer(); setShowAllRel((v) => !v); } } : null,
  } : null;
  const cardFitLine = selected && selected.kind === "paper" ? anchorFitText(selected.anchorFit, selected.anchorName) : null;
  // 가스 별 카드 한 줄(출처 은하수 v8.8 · 2026-11-19): 출처 배치에서 가스 안 별이면 확인 결과 · 확인한 날 · 다음 재확인 날짜 또는 멈춘 까닭.
  const cardVenueLine = mode === "venue" && selected && selected.kind === "paper" && selected.venueGas
    ? VENUE_COPY.gasStar(selected.venueGas.state, selected.venueGas.checkedAt ? fmtYmd(new Date(selected.venueGas.checkedAt)) : null, selected.venueGas.note)
    : null;
  // 서지만 있는 별의 한 줄(2026-11-25 — 계보·출처 모두): 본문이 없다는 것과 까닭 · `PDF 올리기 →`는 카드가 논문 페이지로 잇는다.
  const cardNoPdf = selected && selected.kind === "paper" ? selected.noPdf : null;

  // 리플레이 시작·중지(일지 2묶음 — 버튼 둘이 한 기계): 같은 순서로 도는 중이면 중지, 아니면 그 순서로(도는 중이면 갈아탄다).
  const toggleReplay = (by: "year" | "mine") => {
    markPointer();
    if (replaying && replayBy === by) { setReplaying(false); return; }
    setReplayBy(by);
    setReplaying(true);
  };
  // `▶ 내가 들인 순`(세션 순 리플레이) — 논문 노드가 있는 모드 전부. 계보에서는 "발표 연도" 옆, 그 밖 모드에서는 질문 그룹 머리.
  const mineReplayBtn = (
    <button
      onClick={() => toggleReplay("mine")}
      style={toggle(replaying && replayBy === "mine")}
      title="내가 들인 순(일지 세션 순 → 세션 안 들어온 순)으로 별이 떨어진다"
    >
      {replaying && replayBy === "mine" ? "■ 리플레이 중지" : "▶ 내가 들인 순"}
    </button>
  );
  // 내가 들인 순 리플레이 중 지금 떨어지는 질문(관측 기록 줄 자리에 — 고정·순회 줄 대신).
  const replaySession = replaying && replayBy === "mine" && replaySid ? lensById.get(replaySid) ?? null : null;
  // 데스크톱 오른쪽 카드(계보·출처)가 열려 있나 — 관측 기록 줄이 그 폭만큼 비켜 선다.
  const sideCardOpen = !touchLayout && (!!selected || people != null || (mode === "venue" && (venueCard != null || venueSimpleCard != null)));

  // 엔티티 지도(스펙 §5): 기관|저자가 노드인 별개 지도 — ForceGraph2D·논문 컨트롤·카드·통계·도크 대신 EntityMapClient 하나.
  //   훅은 전부 이 위에서 이미 불렸다(조기 반환은 이 자리여야 한다 — 훅 순서 불변, 이 아래 JSX에는 훅이 없다).
  //   lens·layout 초기값은 URL(?lens=&layout=)에서. SSR 첫 렌더는 mode가 geneology라 이 분기에 오지 않는다.
  if (mode === "entity") {
    const init = parseEntityUrl(typeof window === "undefined" ? "" : window.location.search);
    return (
      <div style={{ flex: 1, position: "relative" }}>
        <EntityMapClient initialLens={init.lens} initialLayout={init.layout} modeSegment={modeSegment} />
      </div>
    );
  }

  return (
    <div
      style={touchLayout ? TOUCH_WRAP : { flex: 1, position: "relative" }}
      // 장면 회전 정지 조건(§1): 포인터가 지도 위에 있으면 회전 감속(600ms ease). 진입/이동/이탈 추적.
      onPointerEnter={() => { pointerInsideRef.current = true; markPointer(); }}
      // 폴드 터치(§3.4): 길게 누름·탭 판정 — 데스크톱·마우스는 즉시 반환.
      onPointerDown={onTouchDown}
      onPointerCancel={onTouchEnd}
      onContextMenu={touchLayout ? (e) => e.preventDefault() : undefined /* 길게 누름이 문맥 메뉴를 띄우지 않게 */}
      onWheelCapture={handDown}
      onPointerDownCapture={(e) => {
        if ((e.target as HTMLElement).tagName === "CANVAS") handDown(); // 구도 카메라(§9): 지도에 손이 닿으면 비행·머묾 대기를 멈춘다
        // (구 코어 핸들 그랩(§1.7)은 07-16 제거 — 보이지 않는 히트 링의 팬·클릭 가로채기 충돌. 지평선=슬라이더 단일.)
        // 폴드: 시트·칩 줄이 도크 자리를 덮을 수 있다 — 지도(캔버스) 위 누름만 도크 판정(시트 누름을 도크가 삼키지 않게).
        if (touchLayout && (e.target as HTMLElement).tagName !== "CANVAS") return;
        const rect = e.currentTarget.getBoundingClientRect();
        // 도크 히트(§6.6 ③, 전 모드): 점=재진입, 공간 빈 곳=삼킴(팬·배경클릭 오발 방지).
        const g = dockGeomRef.current;
        if (g) {
          const px = e.clientX - rect.left, py = e.clientY - rect.top;
          const dot = g.dots.find((d) => Math.hypot(d.x - px, d.y - py) <= d.r);
          if (dot) { e.stopPropagation(); markPointer(); restoreFromDock(dot.id); return; }
          const inR = px >= g.region.x && px <= g.region.x + g.region.w && py >= g.region.y - 34 && py <= g.region.y + g.region.h;
          if (inR) { e.stopPropagation(); markPointer(); return; }
        }
      }}
      onPointerMove={(e) => {
        pointerInsideRef.current = true; markPointer();
        const rect = e.currentTarget.getBoundingClientRect();
        // 도크 점 호버(§6.6 ③) + 노드 호버 티커 앵커: ref 갱신 — 리페인트는 라이브러리 호버 렌더가 담당.
        const g = dockGeomRef.current;
        const px = e.clientX - rect.left, py = e.clientY - rect.top;
        const dot = g ? g.dots.find((d) => Math.hypot(d.x - px, d.y - py) <= d.r) : undefined;
        dockHoverRef.current = dot ? dot.id : null;
        // 출처(§13): 짚은 물줄기·가스 — 숨은 이름이 짚은 자리에 서고 물줄기가 살짝 밝아진다(검토 §4.7 "숨은 이름은 물줄기를 짚으면 보인다"). 누를 수 있다는 표시로 손가락 커서.
        let overLane = false;
        if (mode === "venue" && !touchLayout && !dot && (e.target as HTMLElement).tagName === "CANVAS") {
          const gp = fgRef.current?.screen2GraphCoords?.(px, py);
          const key = gp ? venueLaneAt(gp.x, gp.y) : null;
          venueHoverLaneRef.current = key && gp ? { key, gx: gp.x } : null;
          overLane = key != null;
        } else venueHoverLaneRef.current = null;
        (e.currentTarget as HTMLElement).style.cursor = dot || overLane ? "pointer" : "";
        // 폴드 터치: 손가락 끌기는 호버가 아니다 — 길게 누름 취소 판정만(코어 팝오버는 탭으로 연다, onTouchEnd).
        if (touchLayout) onTouchMove(e);
        if (touchLayout && e.pointerType === "touch") return;
        // 겹침 개선: 겹친 별 위를 지나갈 때도 포인터에 가장 가까운 별을 비춘다(라이브러리는 같은 별 위라 호버를 다시 내지 않는다).
        lastPointerRef.current = { x: px, y: py };
        if (spreadOn && !touchLayout && hoverId != null) {
          const nearest = nodeAtScreen(px, py);
          if (nearest && nearest.id !== hoverId) setHoverId(nearest.id);
        }
        // 코어 호버 팝오버 판정: 코어 반경 내이고 흡수>0이면 표시.
        const rr = graphRadiusAt(e.clientX, e.clientY, rect);
        if (rr != null) {
          const coreR = coreRadius(absorbedInfo.count, absorbedInfo.totalPapers);
          const over = rr <= coreR && absorbedInfo.count > 0;
          if (over !== coreHover) setCoreHover(over);
        }
      }}
      onPointerUp={(e) => { markPointer(); onTouchEnd(e); }}
      onPointerLeave={(e) => {
        // 폴드 터치: 손가락은 떼는 순간 leave가 온다 — 탭으로 연 코어 팝오버를 여기서 닫지 않는다.
        pointerInsideRef.current = false; if (!(touchLayout && e.pointerType === "touch")) setCoreHover(false); markPointer();
        dockHoverRef.current = null; (e.currentTarget as HTMLElement).style.cursor = ""; // 도크 티커·커서 잔상 방지
      }}
    >
      {/* 왼쪽 창(지도 보기 구조 2026-11-18 §4.2) — 위→아래 묶음: 배치 → 찾기 → 겹쳐 보기 → 시간 → 시안 비교 → 통계·앵커·범례. 묶음 사이 1px 구분선.
          기존 패널 다크 토큰·btn 문법만(새 색·새 버튼 금지). 폴드 터치(§3.2): 같은 내용이 `필터` 칩의 아래 시트(half)로 — 배치 세그먼트·검색 입력·
          질문 목록은 칩 줄이 맡아 시트에서 뺀다. 데스크톱은 PANEL 창 그대로. */}
      <ControlFrame touch={touchLayout} open={filterOpen} onClose={() => setFilterOpen(false)} reduced={reducedMotion}>
        {/* [배치] 계보 · 출처 — 별의 자리를 바꾸는 것은 이것뿐(하나만 고른다, 전환 LONG lerp·상호작용 잠금). */}
        {groupHead("layout")}
        {touchLayout ? (
          <div style={{ fontSize: FS_BADGE, lineHeight: 1.35, color: "var(--muted)" }}>{GRAPH_MODE_COPY[layoutMode].description}</div>
        ) : modeSegment}
        {/* 출처: 물줄기를 누르면 그 출처 카드(v2 흐름은 "누를 때만" — §R5). */}
        {mode === "venue" && venueSelKey == null && (
          <div style={{ marginTop: 4, fontSize: FS_BADGE, color: "var(--muted)", lineHeight: 1.4 }}>
            {VENUE_COPY.laneHint}
          </div>
        )}
        {skyNotice && (
          <div role="status" style={{ marginTop: 6, fontSize: FS_BADGE, lineHeight: 1.4, color: "var(--text)", display: "flex", gap: 6, alignItems: "flex-start" }}>
            <span style={{ flex: 1, minWidth: 0 }}>{skyNotice}</span>
            <button onClick={dismissSkyNotice} style={{ ...BTN_SM, flex: "0 0 auto" }}>닫기</button>
          </div>
        )}

        <div style={GROUP_DIVIDER} />

        {/* [찾기] 검색 · 기관·저자 · 출처 거르기 · 앵커만 — 하늘은 그대로 두고 맞는 별만 켠다(나머지는 흐리게). 여럿 켜면 모두 맞는 별만(교집합).
            별을 누르면 논문 카드 맨 위에 맥락 한 줄 + ‹ ›(찾은 별 사이). 폴드는 검색 입력이 칩 줄에 있다. */}
        {groupHead("find")}
        {!touchLayout && <>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); centerFirstMatch(); } }}
          placeholder={FIND_COPY.searchPlaceholder}
          aria-label={FIND_COPY.searchPlaceholder}
          style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 6, border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)", minHeight: 40 }}
        />
        {searchMatch && (
          <div style={{ marginTop: 3, fontSize: FS_BADGE, color: "var(--muted)" }}>
            {/* 검색 하나의 수 — 다른 찾기와 함께 켠 교집합은 아래 "찾은 별 N개"가 말한다(Enter는 그 교집합의 첫 별). */}
            검색과 맞는 별 {searchMatch.size}개 · Enter로 첫 별로
          </div>
        )}
        </>}
        <button
          onClick={togglePeopleFind} aria-pressed={people != null} title={FIND_COPY.peopleTitle}
          style={{ ...toggle(people != null), width: "100%", marginTop: touchLayout ? 0 : 6, minHeight: touchLayout ? TOUCH_TARGET : 32 }}
        >
          {FIND_COPY.people}{people ? " ·켜짐" : ""}
        </button>
        <select
          value={venueSpotlight ?? ""}
          onChange={(e) => { markPointer(); setVenueSpotlight(e.target.value || null); }}
          aria-label="출처로 거르기"
          style={{
            width: "100%", boxSizing: "border-box", padding: "6px 8px", borderRadius: 6, fontSize: FS[0], marginTop: 6,
            minHeight: touchLayout ? TOUCH_TARGET : 32, cursor: "pointer",
            border: `1px solid ${venueSpotlight ? "var(--accent-teal)" : "var(--border)"}`,
            background: venueSpotlight ? SEG_ON_BG : "var(--surface)",
            color: venueSpotlight ? "var(--accent-teal)" : PANEL_INK,
          }}
        >
          <option value="">{FIND_COPY.venueAll}</option>
          {venueOptions.map((o) => (
            <option key={o.slug} value={o.slug}>
              {o.short} · {o.n}편
            </option>
          ))}
        </select>
        {/* 개념 찾기(?concept= — 개념 페이지에서 들어옴): 켜져 있을 때만 한 줄 · ×로 푼다. */}
        {conceptFind && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: FS_BADGE }}>
            <span style={{ flex: 1, minWidth: 0, color: "var(--accent-teal)" }}>개념 {conceptFind.name}{eulreul(conceptFind.name)} 쓴 별만</span>
            <button onClick={() => { markPointer(); setConceptFind(null); }} aria-label={`개념 ${conceptFind.name} 찾기 풀기`} style={{ ...BTN_SM, minHeight: touchLayout ? TOUCH_TARGET : undefined }}>×</button>
          </div>
        )}
        {/* 앵커만 — 칩 순서 = 하늘의 앵커 순서(layout.areaOrder · src/graph/anchor-order.ts). 누르면 그 앵커 별만(두 배치 모두). 계보 칸 이름을 눌러도 같다. */}
        {layout.areaOrder.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 6, alignItems: "center" }} role="group" aria-label={FIND_COPY.anchors}>
            <span style={{ fontSize: FS_BADGE, color: "var(--muted)", marginRight: 2 }}>{FIND_COPY.anchors}</span>
            {layout.areaOrder.map((area) => {
              const active = areaIsolate === area;
              return (
                <button
                  key={area}
                  onClick={() => { markPointer(); setAreaIsolate((cur) => (cur === area ? null : area)); }}
                  aria-pressed={active}
                  style={{
                    display: "flex", alignItems: "center", gap: 4, fontSize: FS_BADGE, cursor: "pointer",
                    background: active ? SEG_ON_BG : "transparent",
                    border: `1px solid ${active ? "var(--accent-teal)" : "var(--border)"}`,
                    borderRadius: 12, padding: "3px 8px", color: PANEL_INK, minHeight: touchLayout ? TOUCH_TARGET : 32,
                  }}
                >
                  <AnchorStar hue={areaHueOf(area)} size={8} />
                  {areaNameOf(area)}
                </button>
              );
            })}
          </div>
        )}
        {findSet && (
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, fontSize: FS_BADGE, color: "var(--text)" }}>
            <span style={{ flex: 1 }}>{foundTotalText(findSet.size)}</span>
            <button onClick={clearFinds} style={{ ...BTN_SM, minHeight: touchLayout ? TOUCH_TARGET : undefined }}>{FIND_COPY.clear}</button>
          </div>
        )}

        <div style={GROUP_DIVIDER} />

        {/* [겹쳐 보기] 질문 별자리 · 혜성과 빛살 · 읽은 곳 — 같은 자리에 다른 채널(선 · 꼬리와 빛 · 호)을 더한다. 여럿 켤 수 있고 두 배치에서 같다. */}
        {groupHead("overlay")}
        {lensN > 0 && overlayRow("questions", questionsOn, toggleQuestionsLayer)}
        {lensN > 0 && questionsOn && (
          <div style={{ display: "flex", gap: 4, margin: "2px 0 4px 20px" }}>
            {!touchLayout && (
              <button
                onClick={() => { markPointer(); toggleQuestions(); }}
                style={toggle(questionsOpen)}
                title="질문 목록 — 고르면 그 질문의 별들을 별자리로 고정합니다"
              >
                질문 목록{lensSession ? ` · ${KIND_GLYPH[lensSession.kind]}` : ""}
              </button>
            )}
            <a
              href={journalHref(lensSession?.id ?? null, "/graph")}
              title="관측 일지 — 서재가 언제·어떤 질문으로 자랐나(세션 두루마리)"
              style={{ ...BTN, flex: 1, textDecoration: "none", textAlign: "center" }}
            >
              일지 →
            </a>
          </div>
        )}
        {overlayRow("comets", cometsOn, () => { markPointer(); setCometsOn((v) => !v); })}
        {overlayRow("trace", traceOn, () => { markPointer(); setTraceOn((v) => !v); })}
        {/* 출처만: 별을 앵커색으로(끄면 중립 청백 — B, 07-20 기본 켬). */}
        {mode === "venue" && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", padding: "2px 0", minHeight: touchLayout ? TOUCH_TARGET : undefined }}>
            <input type="checkbox" checked={venueFieldColor} onChange={() => setVenueFieldColor((v) => !v)} style={{ accentColor: "var(--accent-teal)" }} />
            <span style={{ color: venueFieldColor ? "var(--text)" : PANEL_INK }}>앵커색 <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>— 별을 앵커 색으로</span></span>
          </label>
        )}

        {/* [시간] 계보: 지평선 슬라이더 + 리플레이 ▶ 발표 연도 · ▶ 내가 들인 순. 출처: ▶ 내가 들인 순만(시간 링이 없다). */}
        {(mode === "geneology" || lensN > 0) && (
          <>
            <div style={GROUP_DIVIDER} />
            {groupHead("time")}
            {mode === "geneology" && (
              <label style={{ display: "block" }}>
                지평선 {effectiveHorizon}{effectiveHorizon > minYear ? ` · ${absorbedInfo.count}편 흡수` : ""}
                <input
                  type="range" min={minYear} max={maxYear - 1} value={effectiveHorizon}
                  onChange={(e) => { markPointer(); setHorizon(Number(e.target.value)); }}
                  style={{ width: "100%" }}
                />
              </label>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
              {mode === "geneology" && (
                <button
                  onClick={() => toggleReplay("year")}
                  style={toggle(replaying && replayBy === "year")}
                  title="발표 연도 순으로 별이 떨어진다 — 짝: 옆 '내가 들인 순'"
                >
                  {replaying && replayBy === "year" ? "■ 리플레이 중지" : "▶ 발표 연도"}
                </button>
              )}
              {lensN > 0 && mineReplayBtn}
              {mode === "geneology" && effectiveHorizon > minYear && (
                <button onClick={() => { markPointer(); setHorizon(minYear); }} style={{ ...BTN, flex: 1 }}>
                  지평선 초기화
                </button>
              )}
            </div>
          </>
        )}

        <div style={GROUP_DIVIDER} />

        {/* [시안 비교] 정식이 되면 지울 켜고 끄기(겹침 개선 · 구도 카메라 · 별빛 띠 · 출처의 표류·맥동) — 사용자 기능과 모양이 섞이지 않게 따로 묶는다.
            `전체`는 구도 카메라의 첫 구도로(구도 옆). 폴드는 칩 줄에도 있다. */}
        {groupHead("trial")}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 4 }}>
          <button onClick={toggleSpread} style={trialBtn(spreadOn)} title="별 배치와 고르기 — 끄면 이전 방식과 비교">
            겹침 개선{spreadOn ? " ·켜짐" : " ·꺼짐"}
          </button>
          {mode === "geneology" && (
            <button onClick={toggleStrip} style={trialBtn(stripOn)} title="별빛 띠 — 누른 별의 관계를 아래 띠(가로 발표 시기 × 세로 인용 수)로 읽는다. 끄면 지금 방식과 비교">
              별빛 띠{stripOn ? " ·켜짐" : " ·꺼짐"}
            </button>
          )}
          {mode === "geneology" && (
            <button onClick={toggleGuided} style={trialBtn(guidedOn)} title="구도 카메라 — 끄면 지금 방식과 비교">
              구도{guidedOn ? " ·켜짐" : " ·꺼짐"}
            </button>
          )}
          {guided && <button onClick={goHome} style={trialBtn(false)} title="선택·기록 줄을 거두고 첫 구도로">전체</button>}
          {mode === "venue" && <button onClick={goVenueHome} style={trialBtn(false)} title={VENUE_COPY.homeTitle}>{VENUE_COPY.home}</button>}
          {/* 출처: 동적 효과(§venue-fx v5 — 입자·스윕 제거) — 움직임 줄이기면 그리지 않으므로 손잡이도 없다. */}
          {mode === "venue" && !reducedMotion && (["drift", "pulse"] as const).map((k) => {
            const labels = { drift: "표류", pulse: "맥동" } as const;
            const on = venueFx[k];
            return (
              <button key={k} onClick={() => setVenueFx((f) => ({ ...f, [k]: !f[k] }))} style={trialBtn(on)}>
                {labels[k]}{on ? " ·켜짐" : " ·꺼짐"}
              </button>
            );
          })}
        </div>

        <div style={GROUP_DIVIDER} />

        <div style={{ display: "flex", gap: 4 }}>
          <button onClick={() => setStatsOpen((v) => !v)} style={toggle(statsOpen, SEG_ON_BG)}>
            통계
          </button>
        </div>
        {growth && (
          <div style={{ marginTop: 6, color: "var(--text)", fontSize: FS[0] }}>지난 방문 이후 +논문 {growth.papers}</div>
        )}
        {/* 앵커 범례(앵커 묶음 A6) — 작은 조종 칸: 색 순서 ▲▼ · 내리기 · 거의 같은 앵커 · 승격 제안 · "앵커 관리 →"(점검 목록은 그 페이지에만). */}
        <AnchorLegend />
        <LegendPanel
          mode={mode} areas={legendAreas} venueFieldColor={venueFieldColor} cometsDemo={cometsDemo} cometRule={cometRule} cometsOn={cometsOn}
          gasSplit={venueSkyGeo.gasCount > 0 ? venueGasSplit : null} bibliographyOnly={bibliographyOnlyCount}
        />
        {/* 하단 힌트(§6): muted 11px, 패널 폭에서 **2줄 이내**. */}
        <div style={{ marginTop: 6, fontSize: FS_BADGE, color: "var(--muted)", lineHeight: 1.4 }}>
          {touchLayout ? (
            // 폴드 터치 문법(§3.4) 요약 — 같은 2줄 규칙.
            <><span style={{ color: C.anc }}>점화</span> 탭 · 길게=카드 전부 · 빈 곳=닫기 · 이 별로 →=확대</>
          ) : (
            <><span style={{ color: C.anc }}>점화</span> 클릭 · Esc/배경 해제 · 카드 호버=강조 · 허브=읽기</>
          )}
        </div>
      </ControlFrame>

      {/* 폴드 칩 줄(§3.2 · 지도 보기 구조 2026-11-18): 배치 2(계보 · 출처) · 검색 아이콘 · `기관·저자`(찾기 — 아래 시트) · `필터`(시트 — 나머지 찾기·겹쳐 보기·
          시간·시안 비교) · `질문`(목록 — 겹쳐 보기 `질문 별자리`가 켜져 있을 때). 높이 CHIP_ROW_H, 배경 --bg 0.85, 칩 누르는 영역 TOUCH_TARGET.
          커버(< 600)는 가로 스크롤(스크롤바 숨김). 검색 아이콘을 누르면 입력칸이 줄 아래로 펼쳐진다. */}
      {touchLayout && (
        <>
          <div style={{ position: "absolute", zIndex: 4, top: 0, left: 0, right: 0, height: CHIP_ROW_H, background: CHIP_ROW_BG, pointerEvents: "none" }} />
          <div
            role="toolbar"
            aria-label="지도 도구"
            style={{
              position: "absolute", zIndex: 4, top: 0, left: 0, right: 0, height: TOUCH_TARGET, boxSizing: "border-box",
              display: "flex", alignItems: "flex-start", gap: GAP.inner, padding: `0 ${GAP.inner}px`,
              overflowX: coverLayout ? "auto" : "visible", overflowY: coverLayout ? "hidden" : "visible", scrollbarWidth: "none",
              pointerEvents: coverLayout ? "auto" : "none", // 펼침은 칩만 누른다(칩 사이 틈은 지도) · 커버는 줄 전체가 스크롤 손잡이
            }}
          >
            {LAYOUT_MODES.map((m) => {
              const on = layoutMode === m; // 여기서 mode는 entity가 아니다(위 조기 반환)
              return (
                <TouchChip key={m} on={on} label={`${MAP_GROUP.layout}: ${GRAPH_MODE_COPY[m].label}`} onClick={() => { if (on) return; markPointer(); setMode(m); }}>
                  {GRAPH_MODE_COPY[m].label}
                </TouchChip>
              );
            })}
            <TouchChip
              on={searchOpen || query.trim() !== ""} label={FIND_COPY.searchPlaceholder}
              onClick={() => { markPointer(); setSearchOpen((v) => !v); }}
            >
              {SEARCH_ICON}
            </TouchChip>
            <TouchChip on={people != null} label={FIND_COPY.peopleTitle} onClick={() => { setFilterOpen(false); togglePeopleFind(); }}>
              기관·저자
            </TouchChip>
            {mode === "venue" && (
              <TouchChip
                on={venueListOpen} label={VENUE_COPY.listChipTitle}
                onClick={() => { markPointer(); setFilterOpen(false); setSelected(null); closePeople(); setVenueListOpen((v) => !v); }}
              >
                {VENUE_COPY.listChip}
              </TouchChip>
            )}
            <TouchChip on={filterOpen} label="필터 — 찾기(출처·앵커)·겹쳐 보기·시간·시안 비교·범례·통계" onClick={() => { markPointer(); setFilterOpen((v) => !v); }}>
              필터
            </TouchChip>
            {lensN > 0 && questionsOn && (
              <TouchChip on={questionsOpen} label="질문 목록 — 어떤 질문이 이 별들을 담아 왔나" onClick={() => { markPointer(); toggleQuestions(); }}>
                질문{lensSession ? ` · ${KIND_GLYPH[lensSession.kind]}` : ""}
              </TouchChip>
            )}
            <TouchChip on={spreadOn} label="겹침 개선 — 끄면 이전 방식과 비교" onClick={() => { markPointer(); toggleSpread(); }}>
              겹침 개선
            </TouchChip>
            {mode === "geneology" && (
              <TouchChip on={guidedOn} label="구도 카메라 — 끄면 지금 방식과 비교" onClick={() => { markPointer(); toggleGuided(); }}>
                구도
              </TouchChip>
            )}
            {mode === "geneology" && (
              <TouchChip on={stripOn} label="별빛 띠 — 누른 별의 관계를 시트의 띠로 읽는다. 끄면 지금 방식과 비교" onClick={() => { markPointer(); toggleStrip(); }}>
                별빛 띠
              </TouchChip>
            )}
            {guided && <TouchChip on={false} label="전체 — 선택·기록 줄을 거두고 첫 구도로" onClick={goHome}>전체</TouchChip>}
            {mode === "venue" && <TouchChip on={false} label={VENUE_COPY.homeTitle} onClick={goVenueHome}>{VENUE_COPY.home}</TouchChip>}
          </div>
          {searchOpen && (
            <div
              style={{
                position: "absolute", zIndex: 4, top: CHIP_ROW_H, left: 0, right: 0, boxSizing: "border-box",
                display: "flex", alignItems: "center", gap: GAP.inner, padding: `0 ${GAP.inner}px ${GAP.inner}px`, background: CHIP_ROW_BG,
              }}
            >
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); centerFirstMatch(); } }}
                placeholder={FIND_COPY.searchPlaceholder}
                aria-label={FIND_COPY.searchPlaceholder}
                enterKeyHint="search"
                style={{
                  flex: 1, minWidth: 0, boxSizing: "border-box", padding: `0 ${GAP.inner}px`, borderRadius: 6, border: "1px solid var(--border)",
                  background: "var(--bg)", color: "var(--text)", height: TOUCH_TARGET, fontSize: FS[0],
                }}
              />
              {searchMatch && (
                <span style={{ flex: "0 0 auto", fontSize: FS_BADGE, color: "var(--muted)" }}>{findSet ? foundTotalText(findSet.size) : `검색과 맞는 별 ${searchMatch.size}개`}</span>
              )}
            </div>
          )}
        </>
      )}

      <ForceGraph2D
        // 폴드 실측(빈 캔버스): 레이아웃(데스크톱 ↔ 터치)이 바뀌어도 캔버스는 언마운트하지 않는다 — 같은 틀 div 안 고정 key.
        //   앞 형제(ControlFrame — 창 ↔ 시트를 안에서 갈아 끼움 · 칩 줄 조건부 슬롯)는 자리 수가 그대로라 위치 매칭도 안 깨지지만,
        //   key로 못 박아 앞 형제 구성이 바뀌어도 이 캔버스(와 d3-zoom 카메라·연출 캐시)는 같은 인스턴스로 남게 한다.
        key="map-canvas"
        ref={(el: any) => { fgRef.current = el; if (el) setFgReady(true); }}
        graphData={renderData}
        backgroundColor={skyBg /* 남색 하늘 */}
        // I-1: 라이브러리 기본 오토포즈 복원. 상호작용(줌·팬·호버·드래그) 리페인트는 라이브러리에 위임하고,
        // 회전 3층·점화·미세 진동은 위 저주기 스로틀 틱이 조건부로 구동(유휴 상시 60fps 리페인트 제거).
        autoPauseRedraw={reducedMotion /* 연출 늘 켜짐 = 연속 리페인트 · 움직임 줄이기면 정지 문법 그대로 */}
        // 엔진 정지: 좌표는 결정적 배치라 캐시 불요(구 onEngineStop 좌표 저장 폐지 — 재방문 안정성이 배치로 보장).
        // G-3(07-22 사용자 "팝업이 2개"): 라이브러리 내장 HTML 툴팁이 커스텀 호버 티커(drawHoverTicker)와
        //   중복 표시 → 내장 툴팁 억제(빈 문자열), 호버 정보는 티커로 일원화(연결·영향력 상세는 클릭 카드가 담당).
        nodeLabel={() => ""}
        onRenderFramePre={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          // §1.2·회전 3층·진동: 프레임 최초에 노드 좌표 재계산(장면 회전·미세 진동 반영). 히트테스트(node.x/y) 일치.
          applyLayoutFrame(performance.now());
          { // 이번 프레임에 화면에 보이는 그래프 범위 — 구도 카메라의 간선 판정(§9, 양 끝이 다 보이는 인용만)
            const T0 = ctx.getTransform();
            worldViewRef.current = { x0: -T0.e / T0.a, y0: -T0.f / T0.d, x1: (ctx.canvas.width - T0.e) / T0.a, y1: (ctx.canvas.height - T0.f) / T0.d };
          }
          if (touchLayoutRef.current) satHitsRef.current.length = 0; // 폴드: 위성 히트 버퍼는 이번 프레임 것만(⑦에서 채움)
          ctx.globalAlpha = 1; // 이전 프레임 상태 방어적 리셋
          drawParallax(ctx); // 배경 시차 2층(맨 아래 층)
          updateStageFades(globalScale, performance.now()); // 확대 단계(§2) 수준 — 이 프레임의 크롬·라벨·성운이 읽는다
          drawNebula(ctx, stageKRef.current.nebula, mode === "geneology" && !reducedMotion ? sceneRotRef.current : 0); // 성운(별가루 위·섹터 아래)
          if (mode !== "venue") drawVignette(ctx); // 시야 가장자리 — 하늘(별가루·성운)만 저문다. 별·간선은 이 위에 그려 화면 자리와 무관하게 같은 밝기다
          litLabelRectsRef.current = []; // G-3: 점화 라벨 겹침 컬링 — 프레임마다 초기화(nodeCanvasObject가 채움)
          const levels = tickLevels(globalScale);
          const bgRot = reducedMotion ? 0 : bgRotRef.current;
          // 장면 회전각(§1 C-1): 노드·번들과 동일 각을 쐐기·라벨에 태워 시각적 강체 회전 완성.
          // 코어 강착(bgRot)은 별개 층 — 여기에 섞지 않는다. 라벨은 위치만 회전, 텍스트는 수평 유지.
          const sceneRot = reducedMotion || mode !== "geneology" ? 0 : sceneRotRef.current;
          const [minYear, maxYear] = corpusYearRange;

          // ── 시대 크롬(섹터·눈금·코어·번들·라벨)은 계보 모드 전용(§1.6): 비계보 모드는 사전 배치라 시간 링·섹터가 무의미. ──
          if (mode === "geneology") {
          // ⓪ 섹터 배경(§1.5): Area 쐐기(알파 0.03 채움+경계선). horizon 밖(코어)~R_MAX. 라벨은 줌 LOD.
          //   Area 라벨은 히트존이 없어 클릭 격리는 nodePointerAreaPaint 밖 — onBackgroundClick 좌표로 판정(아래 핸들러).
          // 눈금 없는 하늘(§2): Z0(기본 줌)에서는 섹터·연도 링·연도 글자·코어 윤곽을 그리지 않는다 — 확대 Z1(fx-scale ZOOM_Z1)부터
          //   SHORT 페이드로 나타난다(chromeK 0..1). 코어는 가장자리 없는 어두운 방사 그라데이션만 늘 남는다.
          const chromeK = stageKRef.current.z1;
          if (chromeK > 0) for (const [name, sec] of layout.areas) {
            const hue = areaHueOf(name);
            const rIn = R_CORE, rOut = R_MAX;
            const secStart = sec.start + sceneRot; // C-1: 노드와 동기 회전(섹터 밖 이탈 방지)
            const secEnd = secStart + sec.span;
            ctx.beginPath();
            ctx.moveTo(Math.cos(secStart) * rIn, Math.sin(secStart) * rIn);
            ctx.arc(0, 0, rOut, secStart, secEnd);
            ctx.arc(0, 0, rIn, secEnd, secStart, true);
            ctx.closePath();
            ctx.globalAlpha = (areaIsolate && areaIsolate !== name ? 0.012 : 0.03) * chromeK;
            ctx.fillStyle = hue;
            ctx.fill();
            // 경계선(섹터 시작 자오선)
            ctx.globalAlpha = 0.06 * chromeK;
            ctx.strokeStyle = hue;
            ctx.lineWidth = 1 / globalScale;
            ctx.beginPath();
            ctx.moveTo(Math.cos(secStart) * rIn, Math.sin(secStart) * rIn);
            ctx.lineTo(Math.cos(secStart) * rOut, Math.sin(secStart) * rOut);
            ctx.stroke();
          }
          ctx.globalAlpha = chromeK; // ①~③(지브라·링·자오선·연도 글자)은 Z1 페이드 수준으로
          // ① 지브라: 짝수 연 대역 1.2% 명도 채움 — 링 폭=그 해 논문 수가 면으로 읽힌다(원형=회전 불변).
          if (chromeK > 0) for (let y = minYear - (minYear % 2); y <= maxYear; y += 2) {
            if (radial.isAbsorbed(y)) continue; // 흡수 연대는 코어 안 — 링 생략
            const r0 = radiusOfYear(y), r1 = radiusOfYear(y + 1);
            ctx.beginPath();
            ctx.arc(0, 0, r1, 0, 2 * Math.PI);
            ctx.arc(0, 0, r0, 0, 2 * Math.PI, true);
            ctx.fillStyle = "rgba(255,255,255,0.012)";
            ctx.fill();
          }
          // ② 위계 링: 5년 굵게 · 연 옅게 · 분기(확대 시)
          if (chromeK > 0) for (let y = minYear; y <= maxYear; y++) {
            if (radial.isAbsorbed(y)) continue;
            const r = radiusOfYear(y);
            const isFive = y % 5 === 0;
            if (!isFive && !levels.yearly) continue;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.strokeStyle = isFive ? "rgba(120,132,175,0.30)" : C.ring;
            ctx.lineWidth = (isFive ? 1.8 : 1) / globalScale;
            ctx.stroke();
            if (levels.quarterly) {
              for (const q of [0.25, 0.5, 0.75]) {
                const rq = radiusOfYear(y + q);
                ctx.beginPath();
                ctx.arc(0, 0, rq, 0, 2 * Math.PI);
                ctx.strokeStyle = "rgba(90,102,144,0.07)";
                ctx.lineWidth = 0.6 / globalScale;
                ctx.stroke();
              }
            }
          }
          // ③ 눈금 자오선(12시): 가는 안내선 + 연도 숫자 — 어느 줌에서든 "이 링=몇 년" 즉독.
          //   측정 격자는 회전하지 않는다(§1: 라벨 항상 수평·판독 기준 고정). 배경 회전은 코어 강착점만.
          ctx.beginPath();
          ctx.moveTo(0, -radiusOfYear(minYear));
          ctx.lineTo(0, -radiusOfYear(maxYear));
          ctx.strokeStyle = "rgba(120,132,175,0.10)";
          ctx.lineWidth = 0.8 / globalScale;
          ctx.stroke();
          ctx.font = `${Math.max(9, 10 / globalScale)}px sans-serif`;
          ctx.textAlign = "left";
          ctx.textBaseline = "bottom"; // 링 위 라벨 = bottom. 미설정 시 이전 draw 상태 상속으로 프레임 간 비결정.
          ctx.fillStyle = "rgba(140,152,190,0.55)";
          // 링 글자 솎기(§14 시간 축 시안): 링이 촘촘해지는 규칙(로그 나이·편수 균등의 옛 연대)에서 글자가 겹치지 않게 바깥(최근)부터 그리고,
          //   앞 글자와 화면 12px 안이면 건너뛴다. 지금 규칙은 글자가 보이는 줌(Z1~)에서 5년 링이 늘 그보다 멀어 달라지지 않는다.
          let lastLabelR = Infinity;
          if (chromeK > 0) for (let y = maxYear; y >= minYear; y--) {
            if (radial.isAbsorbed(y)) continue;
            if (!(y % 5 === 0 || levels.yearly)) continue;
            const r = radiusOfYear(y);
            if ((lastLabelR - r) * globalScale < 12) continue;
            lastLabelR = r;
            ctx.fillText(String(y), 3 / globalScale, -r - 2 / globalScale);
          }
          ctx.globalAlpha = 1;
          // ④ 특이점 코어(§1.7): 방사 그라데이션(중심 흑→가장자리 배경색)+가장자리 링+강착 노이즈점 12개(저속 회전).
          //   반경·광도 = coreRadius(absorbed, total)(Task 7): 흡수 질량이 클수록 코어가 커지고 가장자리가 밝아진다.
          {
            const { count: absorbed, totalPapers: total } = absorbedInfo;
            const coreR = coreRadius(absorbed, total);
            const massRatio = total > 0 ? absorbed / total : 0; // 광도 비례(0~1)
            const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR);
            grad.addColorStop(0, "#000000");
            grad.addColorStop(1, CORE_EDGE_CLEAR); // 끝을 배경색 알파 0으로 — 아래 별가루와도 경계가 없게
            ctx.beginPath();
            ctx.arc(0, 0, coreR, 0, 2 * Math.PI);
            ctx.fillStyle = grad;
            ctx.fill();
            // 강착 노이즈점: 배경층 회전(bgRot). 코어 가장자리 근처 12점 — id 없는 장식이라 회전 허용(위치≠정보).
            //   흡수 질량이 크면 점이 늘고 밝아진다(강착원반 활성화 암시).
            // 강착점·가장자리 링·강착 띠는 코어 윤곽이라 Z1 페이드(chromeK)를 따른다 — Z0엔 그라데이션만.
            const noiseCount = chromeK > 0 ? 12 + Math.round(massRatio * 12) : 0;
            ctx.globalAlpha = (0.5 + massRatio * 0.35) * chromeK;
            ctx.fillStyle = "rgba(150,162,200,0.5)";
            for (let i = 0; i < noiseCount; i++) {
              const a = bgRot + (i / noiseCount) * Math.PI * 2;
              const rr = coreR * (0.62 + 0.3 * ((i * 2654435761) % 100) / 100);
              ctx.beginPath();
              ctx.arc(Math.cos(a) * rr, Math.sin(a) * rr, 0.8 / globalScale, 0, 2 * Math.PI);
              ctx.fill();
            }
            // 가장자리 링: 광도 = 0.25 기본 + 흡수 비례 발광(가장자리 글로우).
            if (chromeK > 0) {
              ctx.globalAlpha = (0.25 + massRatio * 0.5) * chromeK;
              ctx.strokeStyle = "rgba(150,162,200,1)";
              ctx.lineWidth = 1 / globalScale;
              if (massRatio > 0) { ctx.shadowBlur = 8 * massRatio; ctx.shadowColor = "rgba(180,192,230,1)"; }
              ctx.beginPath();
              ctx.arc(0, 0, coreR, 0, 2 * Math.PI);
              ctx.stroke();
              ctx.shadowBlur = 0;
            }
            // 강착 띠(§4.2 코어): 가장자리에 천천히 흐르는 띠 3조각 — 배경 회전의 CORE_BAND_SPEED× 각속도, 같은 코어 잉크색.
            if (chromeK > 0) {
              ctx.globalAlpha = CORE_BAND_ALPHA * chromeK;
              ctx.strokeStyle = "rgba(150,162,200,1)";
              ctx.lineWidth = coreR * CORE_BAND_WIDTH;
              ctx.lineCap = "round";
              for (let k = 0; k < 3; k++) {
                const a0 = bgRot * CORE_BAND_SPEED + (k * 2 * Math.PI) / 3;
                ctx.beginPath();
                ctx.arc(0, 0, coreR * CORE_BAND_RADIUS, a0, a0 + 1.2 - k * 0.25); // 조각 길이 1.2·0.95·0.7 rad(서로 다르게)
                ctx.stroke();
              }
            }
            ctx.globalAlpha = 1;
          }
          // (구 ④' L0 Area 번들: 줌<0.5의 앵커 쌍 강줄기는 R27에서 걷었다 — 어느 별에도 닿지 않는 굵은 띠라 읽을 것 없이 감상만 가렸다.)
          // ⑤ Area 라벨(§1.5 줌 LOD · 지도 UX §2 라벨 층): Z0 → 앵커명만(호 바깥), Z1부터 Task명 추가(소섹터 중앙·수평, SHORT 페이드).
          //   라벨은 항상 수평(회전 무관). 라벨색=앵커 hue(노드 소유) · 글자=areaNameOf(키). Area 격리 시 선택 밖은 흐리게.
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          const cDimMul = dimMulAt(performance.now()); // 관측 기록 별자리 중엔 앵커·태스크 글자도 별과 같이 눌린다(§1 대비)
          for (const [name, sec] of layout.areas) {
            if (sec.span < 1e-3) continue;
            const mid = sec.start + sec.span / 2 + sceneRot; // C-1: 위치만 회전(텍스트는 수평 유지)
            const rLabel = R_MAX * 1.02;
            const dim = areaIsolate && areaIsolate !== name;
            ctx.globalAlpha = (dim ? 0.25 : 0.7) * cDimMul;
            // 앵커 이름 = 별빛 글자(그 앵커 별의 코어 색 + 앵커 색 번짐 — 화면 곳곳의 앵커 점·막대와 같은 정본 anchorInks)
            const areaInk = anchorInks(areaHueOf(name));
            ctx.fillStyle = areaInk.core;
            ctx.shadowBlur = ANCHOR_LABEL_GLOW_PX;
            ctx.shadowColor = areaInk.glow;
            ctx.font = `${Math.max(11, 15 / globalScale)}px sans-serif`;
            ctx.fillText(areaNameOf(name), Math.cos(mid) * rLabel, Math.sin(mid) * rLabel);
            ctx.shadowBlur = 0;
            // 태스크 라벨은 Z1부터(§2 "Z0 앵커 라벨만") — 크롬과 같은 페이드.
            if (chromeK > 0) {
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.globalAlpha = (dim ? 0.18 : 0.42) * chromeK * cDimMul;
              const shownTasks = spreadOn ? taskLabelsShown(ctx, Math.max(9, 11 / globalScale), sceneRot) : null;
              for (const [key, tsec] of layout.tasks) {
                if (tsec.areaName !== name || tsec.span < 1e-3) continue;
                if (shownTasks && !shownTasks.has(key)) continue;
                const tmid = tsec.start + tsec.span / 2 + sceneRot; // C-1: 위치만 회전
                const tr = R_MAX * 0.5;
                ctx.fillText(sectorTaskSlug(key), Math.cos(tmid) * tr, Math.sin(tmid) * tr);
              }
            }
          }
          ctx.globalAlpha = 1;
          } // end geneology chrome

          // ── 출처 은하수(§13): 띠의 빛 → 가스 → 물줄기 면(맥동·페이드) → 빛줄기. 이름·시간 눈금은 post(별 위 층). ──
          //   전부 venueSkyGeo 한 벌(§13). 별(논문 점)은 이 아래 nodeCanvasObject가 면적 위 층에 그린다.
          //   R8 페이드인: 모드 전이 진행도(fade 0→1)를 크롬 알파에 곱해 점 이동과 함께 면적·라벨이 응결.
          //   출처 간 흐름 리본은 지도에서 제거(v5·v6). 흐름(inflow/outflow)은 클릭 카드에서만 노출.
          if (mode === "venue") {
            const fxNow = performance.now();
            const mtv = modeTransitionRef.current;
            const fade = mtv ? Math.min(1, (fxNow - mtv.start) / MODE_LERP_MS) : 1; // 전이 진행도(cubic 없이 선형 램프)
            const pulseOn = !reducedMotion && venueFx.pulse;
            const sk = stageKRef.current;
            // 출처 은하수(§13): 띠의 빛 → 가스 → 물줄기 면 → 빛줄기 → (별). 이름·눈금은 post(별 위 층)에서 — fade만 ref로 넘긴다.
            drawVenueNebula(ctx, 0, sk.glow * fade);
            drawVenueNebula(ctx, 1, sk.gas * fade);
            drawVenueStreams(ctx, globalScale, fxNow, fade, pulseOn, sk.lane);
            drawCondensePaths(ctx, globalScale, fxNow, fade);
            venueFadeRef.current = fade;
          }
          // ⑥ 혜성 채널(§1.7 Task 8 · 지도 UX §4.2 · 혜성 2묶음): 인용 속도 상위 20% 별의 꼬리(전 모드) — 노드 뒤(여기=pre-frame).
          //   방향 = 서재 안 최근 인용자 쪽의 반대(drawCometTails). (구 계보 전용 접선 꼬리 그라데이션은 걷었다.)
          drawCometTails(ctx);
          // 시대 띠·드래그 피드백은 계보 모드 전용(시간 링 전제). (구 wiki 개념 버블(convex hull)은 감사 B4(A13)에서, 개념 탭(허브 배치)은
          //  지도 보기 구조 2026-11-18에서 걷었다.)
          if (mode === "geneology") {
          // 시대 띠 통일 문법(§5, Step 2): 조상 금·후손 청록 잉크가 도착한 링에 옅은 밴드 + 연도 태그.
          // (구 코호트 흰 특수형 밴드는 동시대 면제 제거(사용자 07-15)와 함께 폐지 — 두 변주가 한 함수를 공유한다.)
          // 선폭·태그는 globalScale로 정규화 — 줌 확대 시 화면상 두께·글자 일정(Task 13 이월).
          const drawEraBand = (year: number, color: string, g: number, label = true) => {
            if (g <= 0) return;
            const r = radiusOfYear(year + 0.5); // 연 중앙 링
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.strokeStyle = color;
            ctx.globalAlpha = 0.06 * g;
            ctx.lineWidth = 12 / globalScale;
            ctx.stroke();
            if (label) {
              ctx.globalAlpha = 0.75 * g;
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "bottom"; // 링 위 태그 = bottom 정렬. 미설정 시 직전 draw 상태를 상속해 프레임 간 비결정(리뷰 Minor).
              ctx.fillStyle = color;
              ctx.fillText(String(year), 0, -r - 4 / globalScale); // 12시 자오선 위 태그(§5 눈금과 정렬)
            }
            ctx.globalAlpha = 1;
          };
          if (fire) {
            // 같은 연도가 anc/desc 양쪽이면 두 색이 저α(0.06)로 겹쳐 자연 혼합 — 의도된 동작(별도 처리 없음).
            for (const [y] of fire.ancEras) drawEraBand(y, C.anc, gate(firePhaseRef.current, T_ANC));
            for (const [y] of fire.descEras) drawEraBand(y, C.desc, gate(firePhaseRef.current, T_DESC));
          }
          // (구 유령 소환 오버레이(F-1 §6.6 ②)는 07-16 사용자 결정으로 제거 — shelved는 렌더 완전 제외.)
          // (구 명목 직계 헤어라인 오버레이는 §3.3 개정으로 폐지 — 명목은 점화에 참여하지 않고 계보 카드 뱃지로만 노출)
          // (구 §5 드래그 시각 피드백(시대 띠+연도 태그)은 노드 드래그 폐지(2026-07-15)와 함께 제거 — 위치=정보 고정.)
          } // end geneology-only bubbles/era
          ctx.globalAlpha = 1;
          drawConstellation(ctx, globalScale); // 관측 기록 별자리(§1) — 전 모드, 별 아래 층
          drawPeopleConstellation(ctx, globalScale); // 사람 보기 별자리(엔티티 스펙 §9) — 고른 기관·사람의 별을 잇는다
          placeConstellationLabels(ctx, globalScale); // 별자리 별 라벨 겹침 판정(4묶음 D) — 이 프레임 nodeCanvasObject 라벨이 읽는다
        }}
        // 스크린 고정층(모든 노드·간선 위): 방출 도크(§6.6 ③) + 노드 호버 티커(§3.5 개정) — 지도와 같은 렌더러.
        onRenderFramePost={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          // G-3: 출처 라벨은 노드 위 층(post 초입 — 월드 변환 유지 상태)에서 그린다. 도크·티커는 그 뒤(스크린 고정층).
          canvasCssRef.current = { w: ctx.canvas.clientWidth, h: ctx.canvas.clientHeight }; // 첫 카메라 줌 계산용
          canvasElRef.current = ctx.canvas;
          if (mode === "venue") {
            // 출처 은하수(§13): 지금 구도 영역(카메라 경계 · 이름 영역)과 첫 구도 줌(확대 단계 기준)을 이 프레임 값으로 — 이름 → 시간 눈금.
            venueRectRef.current = venueComposeRect();
            const fit = venueFit(true); // 확대 단계의 기준 = 카드·시트를 비우지 않은 은하수 전체 줌(카드를 열 때마다 단계가 흔들리지 않게)
            if (fit) venueHomeKRef.current = fit.home.k;
            drawVenueLabels(ctx, venueFadeRef.current);
            drawVenueAxis(ctx, venueFadeRef.current);
          }
          installElastic(ctx.canvas); // 구도 카메라 고무줄 경계(§9) — 캔버스당 한 번
          if (!canvasSize || canvasSize.w !== ctx.canvas.clientWidth || canvasSize.h !== ctx.canvas.clientHeight) setCanvasSize({ w: ctx.canvas.clientWidth, h: ctx.canvas.clientHeight });
          drawRipple(ctx, globalScale); drawFallGlow(ctx, globalScale); // fx 점화 파동·낙하 잔광(월드 좌표, 별 위 층)
          drawConstellationName(ctx); // 별자리 이름(성도 글씨, 화면 좌표)
          drawDock(ctx); drawHoverTicker(ctx); drawStripLight(ctx);
        }}
        // 상시화(§3.1): renderData가 하중 cites뿐이라 링크를 무조건 커스텀 렌더(상시 잉크 = tier==="load").
        // 줌별 LOD(E-2 §1.3 · R27): L1 간선 없음 · L2 나선을 여기서 개별 렌더.
        linkCanvasObjectMode={() => "replace"}
        // 간선 히트 전면 제거(07-16 사용자 "코어에서 커서가 클릭 표시로"): 라이브러리 히트테스트는 시각(나선)이
        //   아닌 양끝 직선으로 하는데, 횡단 간선의 직선 경로가 코어를 지나 투명한 포인터 커서 유발. 이 지도에서
        //   간선은 조작 대상이 아니므로(승격도 노드 호버 기준) 섀도 캔버스에 아무것도 안 그린다 = 호버·클릭 불가.
        linkPointerAreaPaint={() => { /* 간선은 히트 대상 아님 */ }}
        linkCanvasObject={(l: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
          // venue(출처) 모드: 평소엔 계보용 간선(나선·직선·번들)을 전부 숨겨 면적 스트림만 깨끗이 보인다.
          //   단 v5(07-20 사용자 "점화 시엔 엣지 보여야"): 논문을 점화(클릭)하면 그 논문에 직접 얽힌 하중(load)
          //   인용만 별(venue 좌표) 사이 직선으로 그린다 — 이 논문이 무엇을 인용/피인용하는지 지도 위에서 확인.
          //   방향·색은 계보(anc/desc)와 통일. venue 좌표는 노드 n.x/n.y(고정 배치)라 별 위치에 정확히 걸린다.
          if (mode === "venue") {
            if (!fire) return; // 미점화 = 간선 없음(면적만)
            if (l.type !== "cites" || l.tier !== "load") return; // 하중 인용만(점화 사슬과 동일 기준)
            const s = l.source, t = l.target;
            if (!s || !t || s.x == null || s.y == null || t.x == null || t.y == null) return;
            // 선택 논문에 직접 연결된 간선만(사슬 전체가 아니라 1홉 — 지도 가독성). self가 양끝 중 하나.
            if (s.id !== fire.self && t.id !== fire.self) return;
            if (!(inFindOrSelf(s.id) && inFindOrSelf(t.id))) return; // 찾기와 함께면 찾은 별 밖 관계선은 숨긴다(§4.3)
            // 방향 색: query2 규약 cites source=인용자(citing)·target=피인용(cited). self가 인용자면
            //   상대는 선조(anc=피인용, C.anc), self가 피인용이면 상대는 후손(desc=인용자, C.desc).
            const col = s.id === fire.self ? C.anc : C.desc;
            ctx.save();
            ctx.globalAlpha = 0.6;
            ctx.strokeStyle = col;
            ctx.lineWidth = 1.4 / globalScale;
            ctx.beginPath();
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(t.x, t.y);
            ctx.stroke();
            ctx.restore();
            return;
          }
          const src = l.source, tgt = l.target;
          if (!src || !tgt || src.x == null || src.y == null || tgt.x == null || tgt.y == null) return;
          // 리플레이(§1.9): 간선은 양끝 노드가 모두 입장한 뒤에만 그린다(입장 순서대로 그물이 자란다).
          if (replaying && (replayHiddenRef.current.has(src.id) || replayHiddenRef.current.has(tgt.id))) return;
          // 간선 접점(§1.7 Task 7 Step 4): target이 코어에 흡수(은닉)됐으면 코어 표면까지만 그리고 접점 글로우.
          //   source도 은닉이면 간선 자체 생략(양끝 코어 안). t 좌표를 코어 표면점으로 대체해 아래 LOD 렌더에 태운다.
          const hidden = absorbedHiddenRef.current;
          const srcHidden = hidden.has(src.id), tgtHidden = hidden.has(tgt.id);
          if (srcHidden) return; // 인용자가 흡수됨 — 간선 없음
          let coreTerminus: Pt | null = null;
          if (tgtHidden) {
            const coreR = coreRadius(absorbedInfo.count, absorbedInfo.totalPapers);
            const p = layout.pos.get(tgt.id);
            const a = (p?.baseAngle ?? Math.atan2(tgt.y, tgt.x)) + (reducedMotion ? 0 : sceneRotRef.current);
            coreTerminus = { x: Math.cos(a) * coreR, y: Math.sin(a) * coreR };
            // 접점 2px 글로우 점 — "이 인용은 코어(흡수 선대)로 들어간다"의 시각 단서.
            ctx.save();
            ctx.globalAlpha = 0.85;
            ctx.fillStyle = "rgba(200,210,240,1)";
            ctx.shadowBlur = 6; ctx.shadowColor = "rgba(200,210,240,1)";
            ctx.beginPath();
            ctx.arc(coreTerminus.x, coreTerminus.y, 2 / globalScale, 0, 2 * Math.PI);
            ctx.fill();
            ctx.restore();
            // 점화 시 접점 옆 11px 이름 태그(흡수된 선대의 별칭 — 코어에 묻혔어도 계보에서 호명).
            if (fire && (fire.all.has(tgt.id) || fire.anc.has(tgt.id))) {
              const tn = graph.nodes.find((nn) => nn.id === tgt.id);
              if (tn?.alias) {
                ctx.save();
                ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
                ctx.fillStyle = C.anc;
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                ctx.globalAlpha = 0.9;
                ctx.fillText(tn.alias, coreTerminus.x + 4 / globalScale, coreTerminus.y);
                ctx.restore();
              }
            }
          }
          // 방향: query2가 directed cites를 source=인용자(신·바깥·큰 r)→target=피인용(구·안)으로 정렬.
          // s=citing(꼬리·바깥), t=cited(머리·안) — spiralPath·그라데이션이 이 방향을 존중.
          const s: Pt = { x: src.x, y: src.y };
          const t: Pt = coreTerminus ?? { x: tgt.x, y: tgt.y };
          const grade = l.grade ?? 1;
          // fire 참여 링크(L2 강제): 역할색(상류 금·하류 청)·흐름 대시·악장 게이트 progress를 나선 경로에 얹는다(캐스케이드 로직 보존).
          const kind = fire ? fireLinkKind(src.id, tgt.id, fire.ancDepth, fire.descDepth, fire.self) : null;
          // 찾기와 함께(§4.3): 찾은 별 밖으로 가는 관계선은 그리지 않는다 — 하늘이 인용 점화로 덮이지 않게(카드 맥락 줄 `모두 보기`로 켠다).
          if (fire && kind && !(inFindOrSelf(src.id) && inFindOrSelf(tgt.id))) return;
          if (fire && kind) {
            // §4 세대 시차 캐스케이드: 링크 세대 = 두 끝점 깊이의 max(선택 노드 자신은 깊이 0). GEN_* 상수·전파 방향 불변.
            const depthMap = kind === "anc" ? fire.ancDepth : fire.descDepth;
            const gen = Math.max(depthMap.get(src.id) ?? 0, depthMap.get(tgt.id) ?? 0); // self=0이라 최소 1(다른 끝이 깊이≥1)
            // 점화 파동: 잉크는 먼 쪽 끝 별이 켜지는 스태거 시각에 맞춰 SHORT 동안 뻗는다(파동 → 홉 스태거). 움직임 줄이기 = 즉시.
            const farEnd = (depthMap.get(src.id) ?? 0) >= (depthMap.get(tgt.id) ?? 0) ? src.id : tgt.id;
            const progress = reducedMotion ? 1 : rippleGate(farEnd, performance.now());
            if (progress <= 0) return; // 악장 창 이전엔 미표시(기존 `g<=0 return` 시멘틱 보존)
            const alphaScale = genDecay(gen); // §4 세대 감쇠: 먼 세대 잉크 여운
            // 잉크 = 지식의 흐름(07-17f 사용자 확정): 방향은 인용 화살표가 아니라 영향의 전달 —
            //   항상 피인용(구·원천)→인용(신·수용), 즉 시간 순방향. 금(Cites)=조상→나(그들의 것이
            //   나에게 모여든다), 청(Cited by)=나→후손(내 것이 그들에게 나아간다). 두 역할 다
            //   tail→head(원천→수용)로 흘러야 하므로 대시 위상은 음수 증가 — 캔버스 lineDashOffset은
            //   증가 시 대시가 경로 역방향으로 밀린다(MDN marching ants가 음수를 쓰는 이유·07-17 사용자
            //   "반대로 보임" 정정). 간선 원본이 citing→cited라 항상 (t,s) 스왑.
            // 흐르는 간선(§4.2 간선): 주기 = LONG(대시 한 주기 EDGE_FLOW_DASH를 LONG에 한 번) — 피인용 → 인용자 방향은 위 스왑 그대로.
            const flowPhase = reducedMotion ? null : -(((performance.now() % MOTION.LONG) / MOTION.LONG) * EDGE_FLOW_DASH);
            // 색온 분리(Task 6 §1.4): role=kind → paintSpiralEdge가 상류 gold·하류 teal 적용.
            paintSpiralEdge(ctx, t, s, globalScale, { grade, role: kind, progress, dashPhase: flowPhase, alphaScale });
            return;
          }
          // 비점화(또는 점화 중 비계보) 간선: 줌별 LOD(§1.3). L1=간선 없음 · L2=개별 나선.
          const lod = edgeLod(globalScale, false); // 점화 계보 간선은 위 분기에서 처리 완료 — 여기선 항상 비점화 문법
          // §3.5 호버 승격: 링크 양 끝 중 하나가 hover면 강조.
          //   + 카드 호버 스포트라이트(07-17): 카드 행 호버 중이면 자기(self)↔그 노드 간선을 승격.
          const spot = cardHoverRef.current;
          const isSpotPair = spot != null && !!fire &&
            ((src.id === fire.self && tgt.id === spot) || (tgt.id === fire.self && src.id === spot));
          const promoted = isSpotPair || (hoverId != null && (src.id === hoverId || tgt.id === hoverId));
          // 여운 2등급(사용자 07-15: 점화 화면의 선=혈통 관련만, 형제 결속은 백색 구분):
          //   ① 형제선 — 양 끝 모두 fire.all(self 포함)에 있는 비사슬(role null) 간선 = 계보 내부의 결속.
          //      백색 계열 중간 밝기(L2 alphaScale 0.3 — 점화 중엔 항상 L2). 계보만(G) 모드에선 0.15.
          //   ② 배경선 — 그 외 비계보 간선. ambientDim 0.08로 소등(비계보 노드 감쇠와 동급). G 모드에선 0.
          const sibling = !!fire && fire.all.has(src.id) && fire.all.has(tgt.id) && inFindOrSelf(src.id) && inFindOrSelf(tgt.id);
          const ambientDim = fire ? (sibling ? 0.3 : 0.08) : 1; // (G 모드 변주는 07-17d 폐지)
          // L1(먼·중간 줌): 간선 잉크 전무(사용자 07-16 — 호버 승격 선까지 제거). 구조(섹터·라벨)만 읽히고,
          //   호버 정보는 선 대신 노드 티커(onRenderFramePost)가 준다. 점화 중엔 항상 L2.
          if (lod === "L1") return;
          // 구도 카메라(§9): 확대해도 전부 그리지 않는다 — 양 끝이 다 보이는 인용만(줌 1.5 화면의 선 391개 중 54개). 끝이 안 보이는 선은 읽을 수 없다.
          if (guided && !promoted) {
            const v = worldViewRef.current;
            if (v && !(s.x >= v.x0 && s.x <= v.x1 && s.y >= v.y0 && s.y <= v.y1 && t.x >= v.x0 && t.x <= v.x1 && t.y >= v.y0 && t.y <= v.y1)) return;
          }
          // L2: 개별 나선 베지어 + 꼬리→머리 그라데이션(citing 0.15→cited 0.75), 두께 0.6+0.5*grade.
          // 비선택 상시 잉크는 한 단계(ROW_BAR_ALPHA) 낮춘다 — 흐르는 선택 간선이 앞에 서게(§4.2 간선).
          const inkStep = !promoted && !sibling ? ROW_BAR_ALPHA : 1;
          paintSpiralEdge(ctx, s, t, globalScale, { grade, role: null, promoted, alphaScale: (promoted ? 1 : ambientDim) * inkStep, sibling: sibling && !promoted });
        }}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          if (absorbedHiddenRef.current.has(n.id)) return; // 흡수(코어 안) 노드는 비표시(§1.7)
          if (replaying && replayHiddenRef.current.has(n.id)) return; // 리플레이: 아직 입장 안 한 노드 비표시(§1.9)
          const nx = n.x ?? 0, ny = n.y ?? 0;
          // venue drift(§venue-fx, 07-19): venue 모드 + drift 켜짐 + !reducedMotion이면 draw 좌표에 미세 표류 오프셋.
          //   히트테스트 좌표(n.x/n.y)는 불변 — ctx 위치만 흔든다(sin 위상 2~4px 상당).
          let driftX = 0, driftY = 0;
          if (mode === "venue" && venueFx.drift && !reducedMotion) {
            const driftNow = performance.now();
            // id 해시 → 결정적 위상(같은 논문은 항상 같은 리듬)
            let dh = 0;
            for (let ci = 0; ci < n.id.length; ci++) dh = (dh * 31 + n.id.charCodeAt(ci)) | 0;
            const phaseX = ((dh & 0xff) / 255) * Math.PI * 2;
            const phaseY = (((dh >> 8) & 0xff) / 255) * Math.PI * 2;
            const periodX = 3000 + ((dh & 0xf) / 15) * 2000; // 3~5s
            const periodY = 3500 + (((dh >> 4) & 0xf) / 15) * 2000; // 3.5~5.5s
            driftX = Math.sin(driftNow / periodX + phaseX) * 3;  // ±3px
            driftY = Math.sin(driftNow / periodY + phaseY) * 2.5; // ±2.5px
          }
          const x = nx + driftX, y = ny + driftY;
          // 스텁(§1.7 Task 8 Step 3): ③ 바깥 번짐만(--muted) — 코어 없는 "켜지지 않은 별"·muted 라벨. 배치는 Task 5의 스텁 배치(layout.pos) 유지.
          if (n.kind === "stub") {
            const sr = 5; // 스텁 표시 반경(고정 — 인용수 없음)
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            drawLight(ctx, lightAtlas(cssRef.current.muted), 2, x, y, sr * LIGHT_OUTER_R, LIGHT_OUTER_ALPHA);
            ctx.globalCompositeOperation = "source-over";
            ctx.globalAlpha = 0.7; // 라벨 알파
            if (globalScale > 1.2 && n.alias) { // muted 라벨(과밀 방지 — 고배율에서만)
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "top";
              ctx.fillStyle = "rgba(140,152,190,0.7)";
              ctx.fillText(n.alias, x, y + sr + 2);
            }
            ctx.restore();
            return;
          }
          // v7: venue 모드는 배치가 반지름을 곡선 두께 안에 물려 유효 반지름(venuePos.r)을 확정한다 — 렌더도 그 값을
          //   써야 별 원이 면적 안에 정확히 든다(얇은 밴드의 큰 별은 rEff로 소폭 축소됨). 없으면 표준 반지름 폴백.
          let r = (mode === "venue" ? venuePos.get(n.id)?.r : undefined) ?? nodeRadiusByCitations(n.citationCount, n.degree);
          if (n.id === hoverId) r *= 1.06; // §9-E 호버 어포던스: 커서 밑 노드 미세 확대(커서 스타일 변경은 범위 밖)
          // W1-D20: 아래 "B — venue 분야색" 주석의 토글 기본값은 ON(07-20 사용자 요청) — OFF는 수동 해제 시.
          // 표본 30 상한 가짜 스케일 → 실제 영향력 인용 log(§2.1). influential 미수확(null)은 발광 0.
          const glow = Math.min(1, Math.log10(1 + (n.influentialCitationCount ?? 0)) / 4);
          const bright = Math.round(glow * 5) / 5;
          // 채움은 항상 앵커색(노드가 든 anchorHue) — 점화 역할은 링이 말한다(채움 덮기 폐지: 점화 중에도 Area·수용 밝기 식별 유지)
          // B — venue 모드는 분야색 토글 OFF 시 안정 중립색(청백 #8aa0c8). Area 진화 미성숙 대응(스펙 §97~104).
          const drawHue = (mode === "venue" && !venueFieldColor) ? "#8aa0c8" : n.anchorHue;
          const natural = 0.55 + bright * 0.45; // 밝기 = reception (이중 인코딩, 스펙 §3)
          let alpha = natural;
          let ringColor: string | null = null; // 역할 링: 선택 흰·조상 금·후손 청록
          let ringAlpha = 0;
          let ringDecay = 1; // §4 세대 감쇠 배율(발광에도 곱) — 선택은 1
          let nodeDepth = 0; // §4 세대(선택=0, anc/desc는 깊이) — 라벨 깊이 제한에 소비
          if (nodeDim(n.id)) alpha = 0.12; // 도구 디밍(fire 아닐 때만)
          // 버그3(07-19): venue 레인 선택 시 그 레인 논문 별만 선명·나머지 감쇠(0.25). 레인 소속 = 노드 레인 키 == 선택 키.
          //   레인 선택은 setSelected(null)을 동반해 fire와 상호 배타 — 아래 fire 분기가 이 값을 덮지 않는다.
          if (mode === "venue" && venueSelKey && venueLaneKeyOf.get(n.id) !== venueSelKey) alpha *= 0.25;
          // (구 비교 모드 채색 분기는 07-17d 폐지.)
          if (fire) {
            // 1악장: 비관련 먼저 디밍, 선택 노드 살짝 커짐. 2~4악장: 조상·후손·동시대 순차 등장.
            // §4 세대 시차: 각 노드의 링 점등을 자기 세대 창에 동기 — start_g = T + (깊이-1)·GEN_STEP.
            // 잉크(링크 progress)와 같은 시점에 켜져 "번지는" 서사. drawEraBand(집계)만 기존 T_ANC/T_DESC 게이트 유지.
            const isSelf = n.id === fire.self;
            const ad = fire.ancDepth.get(n.id) ?? 0;
            const dd = fire.descDepth.get(n.id) ?? 0;
            // 점화 파동: 조상·후손은 파동 뒤 거리 순 스태거(홉당 SHORT/2)로 켜진다. 움직임 줄이기면 악장 게이트(진행도 1 = 최종 컷).
            const rg = !reducedMotion ? rippleGate(n.id, performance.now()) : -1;
            const gAnc = ad > 0 ? (rg >= 0 ? rg : gate(firePhaseRef.current, T_ANC + (ad - 1) * GEN_STEP)) : 0;
            const gDesc = dd > 0 ? (rg >= 0 ? rg : gate(firePhaseRef.current, T_DESC + (dd - 1) * GEN_STEP)) : 0;
            // 찾기와 함께(지도 보기 구조 §4.3): 찾은 별 밖의 관계는 한 단계(ROW_BAR_ALPHA) 흐리게 — 카드 맥락 줄 `모두 보기`면 그대로. 찾은 별(관계가 아닌)은
            //   한 단계 낮춰 남긴다(0.08로 지우면 찾은 별자리가 사라진다).
            const step = inFindOrSelf(n.id) ? 1 : ROW_BAR_ALPHA;
            if (isSelf) { alpha = 1; ringColor = "#ffffff"; ringAlpha = 1; r *= 1 + 0.25 * firePhaseRef.current; }
            else if (gAnc > 0) { alpha = 0.08 + (natural - 0.08) * gAnc * step; ringColor = C.anc; ringAlpha = gAnc * step; ringDecay = genDecay(ad); nodeDepth = ad; }
            else if (gDesc > 0) { alpha = 0.08 + (natural - 0.08) * gDesc * step; ringColor = C.desc; ringAlpha = gDesc * step; ringDecay = genDecay(dd); nodeDepth = dd; }
            else alpha = findSet?.has(n.id) ? natural * ROW_BAR_ALPHA : 0.08; // 비관련(동시대 포함 — 면제 제거, 사용자 07-15) · 찾은 별은 한 단계 낮춰 남긴다
            // (구 계보만 남기기(G) 수축 분기는 07-17d 폐지 — 위 0.08 여운이 계보 강조를 전담.)
          }
          // 카드 호버 스포트라이트(07-17 사용자): 카드 목록 행 호버 = 지도의 그 노드 강조(카드↔지도 연동).
          if (cardHoverRef.current === n.id) {
            r *= 1.3;
            alpha = 1;
            if (!ringColor) { ringColor = "#ffffff"; }
            ringAlpha = Math.max(ringAlpha, 0.95);
            ringDecay = 1;
          }
          // 관측 기록(§1): 별자리 밖 별은 알파 CONSTELLATION_DIM_ALPHA까지 눌러 대비(숨기지 않음) · 별자리 별은 선이 닿으면 코어가 켜지고
          //   (아래 코어 밝힘), 잡히는 별은 코어가 SHORT 동안 더 밝아진다.
          const cst = constellationOf(n.id, performance.now());
          if (cst) {
            // 기관·저자 찾기 중 `모두 보기`로 켠 관계 별은 별자리 흐림에서 뺀다(카드 맥락 줄이 켠 것을 하늘이 다시 끄지 않게).
            const keepLit = showAllRel && !!fire && fire.all.has(n.id);
            if (cst.dim > 0 && !keepLit) alpha += (Math.min(alpha, CONSTELLATION_DIM_ALPHA) - alpha) * cst.dim;
            if (cst.caught > 0) alpha += (1 - alpha) * cst.caught;
          }
          // ── 별 = 점광원(PSF) 세 겹(star-render drawStar): 흐림·점화 비율 k = 지금 알파 / 본래 알파. 별 혜성은 머리(늘어난 코어·앞 점 + 숨, 방향 없으면 둥근 코마).
          //   점화 색(금·청)은 채움이 아니라 ②③ 빛의 hue를 역할색으로 — 켜지는 정도(ringAlpha × 세대 감쇠)만큼 앵커 hue와 교차.
          //   선택(·카드 호버)만 ② 반경에 --text 테두리(가장자리가 없으니).
          const isComet = comets.ids.has(n.id);
          const inside = !!cst?.inside;
          const role = ringColor === C.anc || ringColor === C.desc ? ringColor : null;
          const nowMs = performance.now();
          // 출처 은하수(§13): 확대 단계마다 별 밝기(Z0은 은하수의 빛이 앞에 선다) · 가스 안 별은 한 단계 흐리게(가스에 묻힌 빛). 크기·색은 그대로.
          const venueK = mode === "venue" ? stageKRef.current.star * (venuePos.get(n.id)?.gas ? VENUE_GAS_STAR_K : 1) : 1;
          drawStar(ctx, starSprites, {
            x, y, r, gs: globalScale, hue: drawHue,
            k: Math.min(1, alpha / natural) * venueK, bright, mine: mySky.has(n.id) || n.highlightCount > 0,
            inside, caught: cst?.caught ?? 0,
            comet: isComet ? {
              breath: cometBreath(n.id, nowMs), tail: cometTailDirRef.current.get(n.id),
              front: cometArt.front(drawHue), // 머리 앞 점 — 방향 있을 때만 star-render가 쓴다
            } : null,
            spike: cometsOn ? spikeTier(n.influentialCitationCount ?? 0, spikeTh) : null, // 겹쳐 보기 `혜성과 빛살`
            role: role ? { hue: role, m: Math.min(1, ringAlpha * ringDecay) } : null,
            tw: scintillation(nowMs, n.id, inside, reducedMotion),
            ring: ringColor && !role ? { color: cssRef.current.text, alpha: ringAlpha } : null,
            sizeRef: guided || mode === "venue" ? LIGHT_SIZE_REF_ZOOM : null, // 구도 카메라(§9)와 출처(§13)는 확대해도 별이 커지지 않는다 — 별 사이만 벌어진다
            bodiless: n.noPdf != null, // 서지만 있는 별(2026-11-25 — 본문 PDF 없음): 속이 빈 옅은 별(계보·출처 같은 한 벌)
          });
          if (guided || mode === "venue") r *= lightSizeMul(globalScale, LIGHT_SIZE_REF_ZOOM); // 구도 카메라(§9 · 출처 §13): 위성·링·라벨도 화면에 묶인 별 크기를 따른다
          // 내 시간(일지 2묶음): 짚은 세션의 별 = 실선 링 · 그 세션이 다시 본 별 = 점선 링(일지 두루마리와 같은 규약). 색은 그 별의 색
          //   그대로(새 색 없음), 굵기 LENS_STROKE(화면 px), 역할 링 바깥에 한 획 띄워 둘이 겹치지 않게. 리플레이 중엔 그리지 않는다.
          if (lensRing && !replaying) {
            const dashed = lensRing.revisits.has(n.id);
            // 고정(pinned) 때의 실선 링은 두지 않는다(사용자가 점선과 구분을 못 읽음) — 고정은 별자리 선·이름이 남는 것으로 충분.
            //   다시 본 별 점선 원만 늘(§1).
            if (dashed) {
              const w = LENS_STROKE / globalScale;
              ctx.save();
              ctx.globalAlpha = 1;
              ctx.strokeStyle = drawHue;
              ctx.lineWidth = w;
              if (dashed) ctx.setLineDash([w * 2, w]);
              ctx.beginPath();
              ctx.arc(x, y, r + w * 3, 0, 2 * Math.PI);
              ctx.stroke();
              ctx.restore();
            }
          }
          ctx.globalAlpha = 1;
          // 라벨: 점화 멤버는 줌 LOD 면제(별칭·연도 — 파동이 닿으면 이름이 붙는다).
          // §4 라벨 밀도 제어: lit 라벨(LOD 면제·역할색)은 깊이 ≤2만 — 선택 노드(깊이 0)는 항상.
          // 깊이 ≥3 노드는 링만 여운으로 남고 라벨은 일반 LOD(고배율에서만)로 폴백해 원경 텍스트 과밀 방지.
          const lit = ringColor != null && ringAlpha > 0 && nodeDepth <= 2 && inFindOrSelf(n.id); // 찾기와 함께면 찾은 별 밖 관계는 이름을 달지 않는다
          // 라벨 층(지도 UX §2): 선택·점화·호버·별자리 별은 늘 · 앵커 안 상위 인용 별(앵커당 LABEL_TOP_PER_ANCHOR)은 Z1부터 · 그 밖은 Z2부터 —
          //   단계 경계는 SHORT 페이드(stageKRef).
          const labelK = lit || n.id === hoverId || n.id === selected?.id || cst?.inside ? 1
            : topLabelIds.has(n.id) ? stageKRef.current.z1 : stageKRef.current.z2;
          const labelDim = cst ? 1 - (1 - CONSTELLATION_DIM_ALPHA) * cst.dim : 1; // 별자리 밖 별의 라벨도 별과 같이 눌린다
          // 별자리 별 라벨 겹침(4묶음 D): placeConstellationLabels(pre 층)가 겹쳐 숨긴 별자리 별은 라벨 없음 — 점화 lit 라벨은 제 규칙대로.
          const cstLabelCut = !!cst?.inside && !lit && cstLabelShownRef.current != null && !cstLabelShownRef.current.has(n.id);
          // 출처(§13)는 이름을 별마다 그리지 않는다 — post 층 drawVenueLabels가 물줄기·가스·별 이름을 한 번에 자리 정해(겹치지 않게) 그린다.
          if (mode !== "venue" && labelK > 0.01 && n.alias && !cstLabelCut) {
            const year = n.t != null ? Math.floor(n.t) : null;
            const fontPx = Math.max(10, 12 / globalScale);
            ctx.font = `${fontPx}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            const label = lit && year != null ? `${n.alias} · ${year}` : n.alias;
            // G-3(07-22 사용자): 점화 시 인접 노드 라벨이 서로 겹쳐 해독 불가 → 프레임 단위 겹침 회피.
            //   v2(07-22 사용자 "Switch Transformers 라벨이 안 보임"): 즉시 숨김이 아니라 후보 위치
            //   4방향(아래→위→오른쪽→왼쪽)을 순서대로 시도하고, 전부 막혔을 때만 숨긴다(링 여운은 유지).
            //   선택 노드(깊이 0)는 무조건 아래 고정. 일반 LOD 라벨(비점화)은 대상 아님.
            let labelPos: { cx: number; top: number } | null = { cx: x, top: y + r + 2 };
            if (lit) {
              const tw = ctx.measureText(label).width;
              const pad = 2 / globalScale;
              const gap = 2 / globalScale;
              const candidates: Array<{ cx: number; top: number }> = [
                { cx: x, top: y + r + gap },                          // 아래(기본)
                { cx: x, top: y - r - gap - fontPx },                 // 위
                { cx: x + r + gap + tw / 2, top: y - fontPx / 2 },    // 오른쪽(세로 중앙)
                { cx: x - r - gap - tw / 2, top: y - fontPx / 2 },    // 왼쪽(세로 중앙)
              ];
              const rects = litLabelRectsRef.current;
              const overlaps = (rc: [number, number, number, number]) =>
                rects.some((o) => rc[0] < o[2] && rc[2] > o[0] && rc[1] < o[3] && rc[3] > o[1]);
              labelPos = null;
              for (const c of candidates) {
                const rc: [number, number, number, number] = [c.cx - tw / 2 - pad, c.top - pad, c.cx + tw / 2 + pad, c.top + fontPx + pad];
                if (nodeDepth === 0 || !overlaps(rc)) {
                  rects.push(rc);
                  labelPos = c;
                  break;
                }
              }
            }
            if (labelPos) {
              // 라벨 후광(§4.2 라벨): 글자 뒤 --bg 테 — 별·간선 위에서 판독.
              ctx.save();
              ctx.globalAlpha = LABEL_HALO_ALPHA * (lit ? ringAlpha * ringDecay : labelK) * labelDim;
              ctx.strokeStyle = cssRef.current.bg;
              ctx.lineWidth = LABEL_HALO_W / globalScale;
              ctx.lineJoin = "round";
              ctx.strokeText(label, labelPos.cx, labelPos.top);
              ctx.restore();
            }
            if (labelPos) {
              ctx.globalAlpha = (lit ? ringAlpha * ringDecay : labelK) * labelDim;
              ctx.fillStyle = lit ? (ringColor as string) : "#aeb9de";
              ctx.fillText(label, labelPos.cx, labelPos.top);
              ctx.globalAlpha = 1;
            }
          }
          // ⑦ 위성(§1.7 Task 8 Step 1): zoom≥0.5에서 노드별 최대 3점(공식 레포·모델·데이터셋).
          //   120° 간격(id 해시 위상), 장식 회전 없음 — 노드 좌표(x,y) 기준이라 진동만 동행.
          //   G-1: 색은 SAT_COLOR 단일(Area 팔레트에서 반납) — 3종 구분은 모양(채운 원·사각·윤곽 원)이 진다.
          //   크기·궤도 기하는 satellite-encoding 단일 원천(여기에 크기 리터럴을 두지 않는다):
          //   구 `sat.rad / globalScale`은 화면 반경 1.5px 상수라 확대해도 위성이 커지지 않았고,
          //   그 크기에서는 disc·square가 사실상 같은 실루엣이었다 — 모양 인코딩이 성립하지 않았다.
          if (globalScale >= 0.5 && (n.hasOfficialRepo || n.artifactKinds.includes("model") || n.artifactKinds.includes("dataset"))) {
            // 공전 속도 ∝ 스타 속도(4묶음 A): 꼬리 있는 레포의 정규화 속도(선형, 꼬리 집합 최댓값 대비)로 주기 60s → 15s. 꼬리 없으면 기준 주기.
            //   위성 꼬리(혜성 2묶음 D): 스타 속도 상위 공식 레포 위성만 — 정규화 속도는 혜성과 같은 log 척도.
            const tailV = satTails.scoreById.get(n.id);
            const hits = drawSatellites(ctx, {
              x, y, r, gs: globalScale,
              repoStars: n.hasOfficialRepo ? n.officialRepoStars : null,
              model: n.artifactKinds.includes("model"), dataset: n.artifactKinds.includes("dataset"),
              phase0: jitters.get(n.id)?.phase ?? 0, repoPeriodMs: satOrbitPeriodMs(tailV, satTails.max),
              now: performance.now(), reduced: reducedMotion,
              tailNorm: tailV != null ? Math.log1p(tailV) / Math.log1p(satTails.max) : null,
              tail: { wake: cometArt.wake(SAT_COLOR), atlas: lightAtlas(SAT_COLOR) }, // 별 혜성과 같은 문법의 축소판(자취 + 매듭)
              ink: satInk(), hostHue: drawHue,
              dim: cst ? 1 - (1 - CONSTELLATION_DIM_ALPHA) * cst.dim : 1, // 별자리 밖 별의 위성도 같이 눌린다
            });
            if (touchLayoutRef.current) for (const h of hits) satHitsRef.current.push({ id: n.id, ...h }); // 폴드: 위성 탭(§3.4) 히트 자리
          }
          // 겹쳐 보기 `읽은 곳`(옛 내 흔적 — §1.6 Step 4): 읽기 진행률=테두리 호(0~360°, 12시 시작 시계방향), 하이라이트 수=글로우 강도.
          //   전 모드 공통(노드 좌표 기준). reading-store에서 진행률>0인 논문만, highlightCount로 청록 글로우 발광.
          if (traceOn) {
            const ratio = readProgress.get(n.id) ?? 0;
            const hl = n.highlightCount;
            if (ratio > 0 || hl > 0) {
              const ringR = r + 2.4 / globalScale;
              const glow = Math.min(1, Math.log10(1 + hl) / 1.5); // 하이라이트 수 → 글로우 강도(0~1)
              ctx.save();
              // 진행 호: 12시(-π/2)에서 시계방향으로 ratio 비례.
              if (ratio > 0) {
                ctx.beginPath();
                ctx.arc(x, y, ringR, -Math.PI / 2, -Math.PI / 2 + ratio * 2 * Math.PI);
                ctx.strokeStyle = C.desc;
                ctx.globalAlpha = 0.9;
                ctx.lineWidth = 2 / globalScale;
                ctx.lineCap = "round";
                if (glow > 0) { ctx.shadowBlur = 6 * glow; ctx.shadowColor = C.desc; }
                ctx.stroke();
              } else if (hl > 0) {
                // 진행 기록 없이 하이라이트만 있으면 은은한 전체 링(읽은 흔적).
                ctx.beginPath();
                ctx.arc(x, y, ringR, 0, 2 * Math.PI);
                ctx.strokeStyle = C.desc;
                ctx.globalAlpha = 0.3 + glow * 0.5;
                ctx.lineWidth = 1.5 / globalScale;
                ctx.shadowBlur = 6 * glow; ctx.shadowColor = C.desc;
                ctx.stroke();
              }
              ctx.restore();
            }
          }
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          if (absorbedHiddenRef.current.has(n.id)) return; // 흡수 노드는 히트영역 없음(호버·클릭·드래그 제외, §1.7)
          // v7: venue 모드는 유효 반지름(venuePos.r)을 히트 기준으로 — 렌더 원 크기와 일치. 최소 12는 클릭 편의 유지.
          const baseR = (mode === "venue" ? venuePos.get(n.id)?.r : undefined) ?? nodeRadiusByCitations(n.citationCount, n.degree);
          const r = Math.max(12, baseR);
          // (구 코어 배제 클립(evenodd)은 07-16 당일 재검토로 철회 — "코어 안 커서 변화"의 진범은 간선
          //  직선 히트(linkPointerAreaPaint no-op으로 해결)였고, 클립은 코어 링에 걸친 최고(最古) 노드의
          //  안쪽 절반을 호버·클릭 불능으로 만드는 비용이 더 컸다. 패드의 코어 미세 침범은 수용.)
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={tapStar}
        onNodeHover={(n: G2Node | null) => {
          markPointer();
          if (touchLayout) return; // 폴드: 호버 = 탭(onNodeClick·빈 곳 탭이 연다·닫는다)
          // 겹침 개선: 겹친 별 위에서는 포인터에 가장 가까운 별을 비춘다(라이브러리는 나중에 칠한 별을 준다).
          const p = lastPointerRef.current;
          const h = (spreadOn && n && p ? nodeAtScreen(p.x, p.y) : null) ?? n;
          setHoverId(h && !absorbedHiddenRef.current.has(h.id) ? h.id : null); // §3.5 호버 0악장 — 흡수 노드 제외
        }}
        // 노드 드래그 폐지(2026-07-15): 각도=바리센트릭 족보 정보(§1)라 드래그(구 링 슬라이드·baseAngle 영속)는
        //   정보를 파괴한다. 라이브러리 드래그 자체를 끈다 — 위치=정보 고정, 움직임=전이만.
        enableNodeDrag={false}
        // 구도 카메라(§9): 줌 범위 — 하한 = 원반 전체가 드는 줌, 상한 CAM_K_MAX. 끄면 라이브러리 기본값 그대로(비교용).
        // 출처(§13): 하한 = 은하수 전체가 드는 줌 × VENUE_K_MIN_FRAC(폴드는 반 시트가 올라온 영역 기준), 상한 = 계보와 같은 CAM_K_MAX.
        minZoom={mode === "venue" ? venueKMin : guided ? kMin : 0.01}
        maxZoom={mode === "venue" || guided ? CAM_K_MAX : 1000}
        onZoom={() => {
          if (camBusyRef.current) return; // 카메라 비행은 손이 아니다
          markPointer();
          if (!handActiveRef.current) return;
          // 손으로 움직였다 — 머묾 대기를 거두고, 닫아도 제자리로 돌아가지 않는다.
          handMovedRef.current = true;
          composeSnapRef.current = null;
          window.clearTimeout(dwellTimerRef.current);
        }}
        onZoomEnd={() => {
          if (!handActiveRef.current) return;
          handActiveRef.current = false;
          if (venueCamRef.current && !camBusyRef.current) venueSnapBack(); // 출처: 띠 밖에서 놓으면 띠 안으로
          else if (guidedRef.current && !camBusyRef.current) snapBack();
        }}
        onBackgroundClick={(ev: any) => {
          // Area 라벨 클릭 격리(§1.5): 배경 클릭 좌표의 각도로 Area 판정 → 토글. dimSet과 동일 감쇠 문법(nodeDim에서 적용).
          markPointer();
          // 폴드 터치(§3.3·§3.4): 길게 누름 뒤 클릭 삼킴 · 호버 티커 닫기 · 위성 탭 · 필터 시트가 열려 있으면 그것만 닫는다(한 번의 탭 = 한 가지 해제).
          if (touchLayout) {
            if (suppressTapRef.current) { suppressTapRef.current = false; return; }
            setHoverId(null);
            const sat = satAtScreen(ev.offsetX, ev.offsetY);
            if (sat) { openSatSheet(sat); return; }
            if (filterOpen) { setFilterOpen(false); return; }
            // 겹침 개선: 손가락 여유(TOUCH_TARGET/2) 안에 별이 있으면 빈 곳이 아니라 그 별을 누른 것이다.
            if (spreadOn) {
              const near = starsAtScreen(ev.offsetX, ev.offsetY, TOUCH_TARGET / 2)[0];
              if (near) { tapStar(near, ev); return; }
            }
          }
          if (stubPopover) setStubPopover(null); // 배경 클릭 = 스텁 팝오버 닫기
          // 점화 해제 UX(2026-07-15): 점화 중이면 배경 클릭 = 해제(카드 닫힘). 이때 Area 격리 판정은 스킵
          //   — "한 번의 배경 클릭 = 한 가지 해제"로 점화 해제와 섹터 격리 토글이 겹치지 않게.
          if (selected) { setSelected(null); return; }
          // 관측 기록(지도 UX §1): 고정된 질문·펼친 목록이 있으면 빈 곳 클릭 = 그것만 해제(한 번의 클릭 = 한 가지 해제).
          // 순회가 멈춰 둔(또는 도는) 기록 줄만 있으면 그것을 거둔다(tour.ts "empty").
          if (pinnedSid || questionsOpen || tourSid) { tourDispatch({ type: "empty" }); return; }
          // 출처(§13): 누른 자리의 물줄기(경계 곡선 안 — 렌더와 같은 정점 streamEdgeYAt) 또는 가스(키 "unpublished") → 그 카드 + 그 물줄기 별 강조 +
          //   그 물줄기 구도(아래 effect). 띠 밖 빈 하늘이면 선택을 거둔다. 폴드는 같은 카드가 아래 시트로(목록에서 고른 것과 같다).
          if (mode === "venue") {
            const gp = fgRef.current?.screen2GraphCoords?.(ev.offsetX, ev.offsetY);
            const hitKey = gp ? venueLaneAt(gp.x, gp.y) : null;
            setVenueSelKey(hitKey);
            if (hitKey) setSelected(null); // 물줄기 카드와 별 카드는 한 번에 하나(07-19)
            return;
          }
          if (mode !== "geneology") { setAreaIsolate(null); return; } // 섹터는 계보 모드 전용 — 격리 판정 스킵
          const gp = fgRef.current?.screen2GraphCoords?.(ev.offsetX, ev.offsetY);
          if (!gp) return;
          const rr = Math.hypot(gp.x, gp.y);
          if (rr < R_CORE || rr > R_MAX * 1.08) { setAreaIsolate(null); return; } // 코어 안·프런티어 밖 클릭 = 해제
          const sceneRot = reducedMotion ? 0 : sceneRotRef.current;
          let ang = Math.atan2(gp.y, gp.x) - sceneRot;
          const twoPi = Math.PI * 2;
          const norm = (a: number) => ((a % twoPi) + twoPi) % twoPi;
          const at = norm(ang);
          let hit: string | null = null;
          for (const [name, sec] of layout.areas) {
            const s = norm(sec.start);
            const e = norm(sec.start + sec.span);
            const inside = s <= e ? at >= s && at <= e : at >= s || at <= e;
            if (inside) { hit = name; break; }
          }
          setAreaIsolate((cur) => (hit && cur === hit ? null : hit));
        }}
      />
      {/* (지평선 슬라이더는 좌상단 컨트롤 창 시간 그룹으로 이동 — §6 통합 정비. 코어 핸들 드래그와 horizon 상태 공유는 유지.) */}
      {/* 관측 기록 영역(지도 UX §1): 컨트롤 창 오른쪽 캔버스 위 가운데 — 기록 한 줄(순회·고정)과 질문 목록. 배너 아님(채운 배경·강조색 금지). */}
      {lensN > 0 && (lensSession || questionsOpen || replaySession) && (
        <div
          style={
            touchLayout ? { ...RECORD_REGION, top: touchTop, left: GAP.inner } // 폴드: 컨트롤 창이 없으니 칩 줄(·검색 줄) 아래 전폭
              : sideCardOpen ? { ...RECORD_REGION, right: GAP.inner + GRAPH_CARD_W } // 오른쪽 카드가 열리면 그 폭만큼 비켜 선다(카드가 줄을 덮지 않게)
              : RECORD_REGION
          }
        >
          {/* 내가 들인 순 리플레이 중: 지금 별이 떨어지는 질문을 같은 기록 줄 활자로(포인터 없음) — 고정·순회 줄 대신. */}
          {replaySession && (
            <div style={{ position: "relative", maxWidth: "100%", overflow: "hidden", pointerEvents: "none" }}>
              <RecordRow
                key={`replay:${replaySession.id}`} s={replaySession} onMap={replaySession.paperIds.filter((id) => visibleIds.has(id)).length}
                dur={recordDur} reduced={reducedMotion} journalHref={journalHref(replaySession.id, "/graph")}
              />
            </div>
          )}
          {lensSession && !replaySession && (
            <div style={{ position: "relative", maxWidth: "100%", overflow: "hidden" }}>
              {recordLeaving && recordLeaving.id !== lensSession.id && (
                <RecordRow
                  key={`out:${recordLeaving.id}`} s={recordLeaving} out onMap={0} dur={recordDur} reduced={reducedMotion}
                  journalHref={journalHref(recordLeaving.id, "/graph")}
                />
              )}
              <RecordRow
                key={lensSession.id} s={lensSession} onMap={constellation?.stars.length ?? 0} dur={recordDur} reduced={reducedMotion}
                onClick={onRecordClick} journalHref={journalHref(lensSession.id, "/graph")}
              />
            </div>
          )}
          {questionsOpen && <div
            style={{
              pointerEvents: "auto", maxWidth: "100%", maxHeight: "50vh", overflowY: "auto", boxSizing: "border-box",
              background: "color-mix(in srgb, var(--bg) 70%, transparent)", borderBottom: "1px solid var(--border)",
              padding: `0 ${GAP.inner}px`,
            }}
          >
            {questionsRecent.map((s) => (
              <button
                key={s.id}
                onClick={() => { markPointer(); pinSession(pinnedSid === s.id ? null : s.id); }}
                title={`${s.day} · ${s.label}${pinnedSid === s.id ? " — 다시 누르면 고정 해제" : ""}`}
                style={{
                  display: "block", width: "100%", textAlign: "left", background: "none", border: "none", cursor: "pointer",
                  padding: `${GAP.inner / 2}px 0`, fontSize: FS[0], lineHeight: 1.4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                  color: pinnedSid === s.id ? "var(--text)" : "var(--muted)", fontWeight: pinnedSid === s.id ? 600 : 400,
                }}
              >
                <span style={{ display: "inline-block", width: FS[0], textAlign: "center" }}>{KIND_GLYPH[s.kind]}</span> {s.label}
                <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}> · {s.paperIds.length}편{s.revisitIds.length > 0 ? ` · 다시 본 ${s.revisitIds.length}` : ""}</span>
              </button>
            ))}
          </div>}
        </div>
      )}
      {/* 코어 호버 팝오버(§1.7): 흡수 논문 수 + 대표(피인용 상위 3). 기존 패널 부품 문법(다크 토큰·저투명). */}
      {coreHover && absorbedInfo.count > 0 && (
        <div
          style={{
            position: "absolute", zIndex: 4, left: "50%", top: "50%", transform: "translate(-50%, -50%)",
            pointerEvents: "none", background: "rgba(12,16,32,0.96)", color: "var(--text)",
            padding: "8px 12px", borderRadius: 8, border: "1px solid var(--border)", fontSize: FS[0],
            maxWidth: 280, textAlign: "center",
          }}
        >
          <strong style={{ color: "var(--accent-gold)" }}>{absorbedInfo.count}편 흡수</strong>
          {absorbedInfo.reps.length > 0 && (
            <div style={{ marginTop: 4, fontSize: FS_BADGE, color: "var(--muted)", lineHeight: 1.5 }}>
              대표: {absorbedInfo.reps.join(" · ")}
            </div>
          )}
        </div>
      )}
      {/* 스텁 간이 팝오버(§1.7 Task 8): 제목·"코퍼스 밖"·[+수집]. D-2b CollectButton과 동일 API 계약(/api/papers/collect)
          을 직접 호출(그래프 캔버스 위 앵커라 컴포넌트 대신 인라인). 성공 → 낙하 입장 예약 + 그래프 재로드. */}
      {stubPopover && (() => {
        const arxivId = stubPopover.node.id.replace(/^stub:/, "");
        return (
          <div
            style={{
              position: "absolute", zIndex: 4, left: Math.max(8, stubPopover.sx + 8), top: Math.max(8, stubPopover.sy + 8),
              background: "rgba(12,16,32,0.98)", color: "var(--text)", padding: "10px 12px",
              borderRadius: 8, border: "1px solid var(--border)", fontSize: FS[0], maxWidth: 260,
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 2, lineHeight: 1.4 }}>{stubPopover.node.title}</div>
            <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginBottom: 8 }}>코퍼스 밖 · arXiv {arxivId}</div>
            {collectState === "queued" ? (
              <span style={{ fontSize: FS[0], color: "var(--muted)" }}>수집 중…</span>
            ) : (
              <button
                onClick={async () => {
                  setCollectState("queued");
                  // 실패 본문도 본다(400 {result:"not_collectable"}) — 네트워크 실패면 data null → idle.
                  const r = await apiCall<{ result?: string }>("/api/papers/collect", "POST", { arxivId, title: stubPopover.node.title });
                  const result = (r.data as { result?: string } | null)?.result;
                  if (result === "queued" || result === "exists") {
                    pendingArrivalRef.current.add(arxivId); // 재로드 후 낙하 입장 대상
                    setStubPopover(null);
                    router.refresh(); // 서버 컴포넌트 재실행 → 새 graph prop(수집 논문 포함)
                  } else {
                    setCollectState("idle"); // not_collectable·네트워크 실패 등 — 재시도 허용
                  }
                }}
                style={{ ...BTN, background: "var(--ok-bg)", border: "1px solid var(--ok-border)", color: "var(--ok)" }}
              >
                + 수집
              </button>
            )}
            <button onClick={() => setStubPopover(null)} style={{ ...BTN, marginLeft: 6 }}>닫기</button>
          </div>
        );
      })()}
      {/* (구 비교 요약 배너는 07-17d 비교 모드 폐지와 함께 제거.) */}
      {/* 통계 패널(§1.9 Task 10 Step 3): 우하단 접이식 260px. 기존 패널 다크 토큰 문법. */}
      {statsOpen && (
        <StatsPanel
          stats={stats}
          order={anglePlan.skyIds}
          unreadPct={unreadPct}
          areaHueOf={areaHueOf}
          areaNameOf={areaNameOf}
          onClose={() => setStatsOpen(false)}
          onStubClick={(arxivId) => {
            // 스텁 Top5 클릭 → 해당 스텁 노드로 centerAt(있으면). 스텁 id = "stub:{arxivId}".
            const node = (graph.nodes as (G2Node & { x?: number; y?: number })[]).find((n) => n.id === `stub:${arxivId}`);
            if (node && node.x != null && node.y != null) cameraTo(node.x, node.y, 1.8);
          }}
        />
      )}
      {/* 시안 비교(지도 UX §14 시간 축, 2026-11-25): `?tscale=`가 있을 때만 — 지금 · 로그 나이 · 편수 균등을 재로드 없이 바꾼다. 머리 줄 = 최근 4년의
          논문 몫과 하늘 면적 몫(같은 지평선) — 두 수가 가까울수록 별이 고르게 퍼진다. 자리·모양은 혜성 기준 고르기와 같고, 둘 다 켜지면 그 위에 선다. 정식이 되면 지운다. */}
      {timeScaleSwitch && mode === "geneology" && !selected && !(touchLayout && filterOpen) && (
        <div
          role="group"
          aria-label="시간 축(시안)"
          style={{
            position: "absolute", zIndex: 4, bottom: cometSwitch ? GAP.inner * 5 + TABLE_ROW_H + FS_BADGE * 2 : GAP.inner,
            left: touchLayout ? GAP.inner : (PANEL.left as number) + (PANEL.width as number) + GAP.inner,
            background: PANEL.background, border: PANEL.border, borderRadius: PANEL.borderRadius, color: PANEL_INK,
            padding: GAP.inner, boxSizing: "border-box", maxWidth: `calc(100% - ${GAP.inner * 2}px)`,
          }}
        >
          <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginBottom: GAP.inner / 2 }}>
            시간 축(시안) · 최근 4년 논문 {recentShare.papers}% · 하늘 면적 {recentShare.area}%
          </div>
          <div style={{ display: "flex", gap: GAP.inner / 2 }}>
            {TIME_SCALES.map((k) => (
              <button
                key={k}
                onClick={() => { markPointer(); setTimeScale(k); }}
                title={TIME_SCALE_COPY[k].title}
                aria-pressed={timeScale === k}
                style={{ ...seg(timeScale === k), padding: `0 ${GAP.inner}px`, whiteSpace: "nowrap", minHeight: touchLayout ? TOUCH_TARGET : TABLE_ROW_H }}
              >
                {TIME_SCALE_COPY[k].label}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 시안 비교(지도 UX §11 혜성 기준, 2026-11-18): `?comets=`가 있을 때만 — 성장률(기본) · 예전 인용 속도를 재로드 없이 바꾼다.
          자리 = 지도 왼쪽 아래(데스크톱은 컨트롤 창 오른쪽) · 별을 고르면(시트·독·카드) 비킨다. 정식이 되면 지운다. */}
      {cometSwitch && !selected && !(touchLayout && filterOpen) && (
        <div
          role="group"
          aria-label="혜성 기준(시안)"
          style={{
            position: "absolute", zIndex: 4, bottom: GAP.inner,
            left: touchLayout ? GAP.inner : (PANEL.left as number) + (PANEL.width as number) + GAP.inner,
            background: PANEL.background, border: PANEL.border, borderRadius: PANEL.borderRadius, color: PANEL_INK,
            padding: GAP.inner, boxSizing: "border-box", maxWidth: `calc(100% - ${GAP.inner * 2}px)`,
          }}
        >
          <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginBottom: GAP.inner / 2 }}>
            혜성 기준(시안) · 혜성 {comets.ids.size}편 · 빛살 {spikeShown}편
          </div>
          <div style={{ display: "flex", gap: GAP.inner / 2 }}>
            {COMET_RULES.map((r) => (
              <button
                key={r}
                onClick={() => { markPointer(); setCometRule(r); }}
                title={COMET_RULE_COPY[r].title}
                aria-pressed={cometRule === r}
                style={{ ...seg(cometRule === r), padding: `0 ${GAP.inner}px`, whiteSpace: "nowrap", minHeight: touchLayout ? TOUCH_TARGET : TABLE_ROW_H }}
              >
                {COMET_RULE_COPY[r].label}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* 방출 점(§6.6 ③): 셸브 순간 노드 화면좌표→도크 공간으로 가속 비행(WAAPI 1회, DOM 점 — 캔버스 위를 난다).
          도착 시 점 제거+도크 테두리 펄스(dockPulseAtRef). dataset.run 가드 — 리렌더로 ref 콜백이 재호출돼도 1회만. */}
      {ejects.map((e) => (
        <div
          key={e.key}
          ref={(el) => {
            if (!el || el.dataset.run) return;
            el.dataset.run = "1";
            const c = el.parentElement!.getBoundingClientRect();
            const g = dockGeomRef.current;
            const tx = (g ? g.region.x + g.region.w / 2 : 24) - e.x;
            const ty = (g ? g.region.y + g.region.h / 2 : c.height - 24) - e.y;
            const anim = el.animate(
              [
                { transform: "translate(0px, 0px) scale(1)", opacity: 0.95 },
                { transform: `translate(${tx}px, ${ty}px) scale(0.3)`, opacity: 0.75 },
              ],
              // 가속 이탈(ease-in)=방출감. fill:forwards — onfinish 후 상태 제거 리렌더까지 마지막 프레임 유지(원위치 플래시 방지).
              { duration: EJECT_MS, easing: "cubic-bezier(0.45, 0, 1, 1)", fill: "forwards" },
            );
            anim.onfinish = () => { setEjects((es) => es.filter((x) => x.key !== e.key)); dockPulseAtRef.current = performance.now(); };
          }}
          style={{
            position: "absolute", zIndex: 4, left: e.x - 5, top: e.y - 5, ...anchorStarStyle(e.hue, 10), pointerEvents: "none",
          }}
        />
      ))}
      {/* 계보 카드(미니 허브): 확장 데이터는 cardExtra prop 주입(카드 fetch 금지). 행동 줄 = 허브·수집·내리기.
          폴드(§3.3): 같은 카드를 아래 시트에 variant="sheet"로 — peek·half·full 단계는 카드가 고른다. 필터 시트가 열리면 내려간다. */}
      {(() => { const card = (
      <LineageCard
        variant={touchLayout ? "sheet" : "side"}
        sheetStage={sheetStage}
        sheetFocus={sheetFocus}
        onCenterItem={centerOnId}
        onCenterSelf={touchLayout && mode !== "venue" ? centerOnSelected : undefined}
        node={!selected ? null : { id: selected.id, title: selected.title, hue: selected.anchorHue, isStub: selected.kind === "stub" }}
        extra={cardExtra}
        onClose={() => setSelected(null)}
        // 카드 호버 스포트라이트(07-17, 07-20 전 모드 개방): 행 호버 → 지도 그 노드 강조(확대+흰 링).
        //   소비처(nodeCanvasObject·linkCanvasObject)는 모드-무관. 비계보 모드는 노드 강조만 —
        //   간선 승격은 self↔spot 사이 cites/load 간선이 있을 때만 자연 발동(별도 게이팅 불요).
        // 별빛 띠(§10)가 켜져 있으면 행 = 읽기(띠 커서·지도의 빛실이 함께) — 마우스가 떠나도 읽기는 남는다(별 확대만 걷힌다).
        onHoverItem={(id) => { if (stripActive && id && stripLines.some((l) => l.id === id)) readLine(id); else cardHoverRef.current = id; }}
        activeId={stripActive ? stripReadId : null}
        stripMode={stripActive}
        // 카드 행 클릭(07-20): 그 논문으로 점화 전환 + 카메라 이동(단일 진입점 igniteById).
        onSelectItem={igniteById}
        // 입장 줄(일지 2묶음): 들어온 때·세션 + [이 세션 짚기] → 그 질문 고정(별자리·관측 기록 줄 — tour.ts "pin").
        entry={cardEntry}
        // 찾기 맥락 줄(지도 보기 구조 §4.3): 찾기가 켜져 있으면 카드 맨 위 한 줄 + ‹ ›(찾은 별 사이) + 숨긴 관계선 `모두 보기`.
        context={cardContext}
        // 앵커 맞춤 한 줄(군집 탭에서 옮겨 옴 — §4.4): 두 앵커 사이 · 잔여의 가장 가까운 앵커.
        fitLine={cardFitLine}
        venueLine={cardVenueLine}
        noPdf={cardNoPdf}
        onPickSession={(sid) => { markPointer(); pinSession(sid); }}
        // (구 onCompare·onLineageOnly는 07-17d 기능 폐지와 함께 제거.)
        // 지도에서 내리기(F-1 §6.6): active 실물 논문만. shelved 전환 → 재배분 전이 + 선택 해제(카드 닫힘).
        //   방출 연출(§6.6 ③): 노드 화면좌표에서 도크로 비행하는 점 — reduced-motion이면 생략(재배분 lerp만).
        onShelve={selected && selected.kind === "paper" && selected.mapStatus === "active"
          ? () => {
              const sn = selected as G2Node & { x?: number; y?: number };
              const sc = sn.x != null && sn.y != null ? fgRef.current?.graph2ScreenCoords?.(sn.x, sn.y) : null;
              if (sc && !reducedMotion) setEjects((es) => [...es, { key: ejectKeyRef.current++, pid: selected.id, x: sc.x, y: sc.y, hue: selected.anchorHue }]);
              changeMapStatus(selected.id, "shelved");
              setSelected(null);
            }
          : undefined}
        onCollect={selected?.kind === "stub" ? async () => {
          const arxivId = selected.id.replace(/^stub:/, "");
          setCollectState("queued");
          const r = await apiCall<{ result?: string }>("/api/papers/collect", "POST", { arxivId, title: selected.title });
          const result = (r.data as { result?: string } | null)?.result;
          if (result === "queued" || result === "exists") {
            pendingArrivalRef.current.add(arxivId);
            setSelected(null);
            router.refresh();
          } else {
            setCollectState("idle");
          }
        } : undefined}
      />);
      // 별빛 띠(§10): 폴드 peek = 손잡이 띠의 줄무늬, half·full = 스크롤되지 않는 머리. 데스크톱 = 지도 아래 독(아래 블록).
      const strip = stripSelf ? (
        <StarlightStrip
          key={stripSelf.id}
          variant={touchLayout ? "sheet" : "dock"}
          tall={touchLayout && sheetStage === "full"}
          self={stripSelf} lines={stripLines} now={stripNow} rOf={stripRuler} rulerFrom={minYear} cohort={graph.cohort ?? null}
          readId={stripReadId} cameFromId={cameFromId} onRead={(id) => { markPointer(); readLine(id); }} onGo={goLine}
          reduced={reducedMotion} onGeom={onStripGeom}
          foundations={extras?.foundations ?? null} foundationTotal={extras?.foundationTotal ?? 0}
          peers={stripPeers} peerTotal={stripPeers?.length ?? 0} onCollect={collectFoundation}
        />
      ) : null;
      return touchLayout ? (
        <BottomSheet
          open={!!selected && !filterOpen} stage={sheetStage} onStage={setSheetStage}
          onClose={() => setSelected(null)} reduced={reducedMotion} label="논문 카드"
          header={strip && sheetStage !== "peek" ? strip : undefined}
          handleDecor={stripSelf && sheetStage === "peek" ? (
            <StarlightBarcode key={stripSelf.id} self={stripSelf} lines={stripLines} now={stripNow} rOf={stripRuler} height={SHEET_HANDLE_H} onGeom={onBarcodeGeom} />
          ) : undefined}
        >
          {card}
        </BottomSheet>
      ) : (
        <>
          {card}
          {strip && (
            <div
              role="region"
              aria-label="별빛 띠"
              style={{
                position: "absolute", zIndex: 4, bottom: GAP.inner,
                left: (PANEL.left as number) + (PANEL.width as number) + GAP.inner, right: GRAPH_CARD_W + GAP.inner,
                background: PANEL.background, border: PANEL.border, borderRadius: PANEL.borderRadius, boxSizing: "border-box",
              }}
            >
              {strip}
            </div>
          )}
        </>
      ); })()}
      {/* 사람 보기(엔티티 지도 스펙 §9 · 11-15 리뉴얼 시안): 데스크톱 = 오른쪽 카드 자리, 폴드 = 아래 시트(half·full). 목록 → 고르면 같은 자리가
          그 기관·사람 카드. 별을 고르면 그 논문 카드가 먼저 서고, 닫으면 사람 카드로 돌아온다(사람 선택·별자리는 그대로). */}
      {people && (() => {
        const variant = touchLayout ? "sheet" : "side";
        // 출처 물줄기 카드가 열려 있으면 그 카드가 먼저다(오른쪽 카드 자리는 한 번에 하나) — 닫으면 기관·저자 목록·카드로 돌아온다.
        const laneCard = mode === "venue" && (venueCard != null || venueSimpleCard != null);
        const onLens = (l: PeopleLensKey) => { markPointer(); openPeopleLens(l); };
        const body = people.lens === "moves" ? (
          movesLog && movesPick.group ? (
            <MovesCard variant={variant} log={movesLog} pick={movesPick} view={movesView} onView={patchMovesView} onClose={closePeople} />
          ) : (
            <MovesList
              variant={variant} log={movesLog} view={movesView} onView={patchMovesView} onLens={onLens} loading={!peopleMap}
              onPickPaper={(pid) => { markPointer(); igniteById(pid); }} onClose={closePeople}
            />
          )
        ) : peopleNode && peopleMap ? (
          <PeopleCard
            variant={variant} map={peopleMap} node={peopleNode} nowYear={nowYear} onsky={peopleStars.length}
            onBack={() => setPeopleSel(null)} onClose={closePeople}
            onSelect={(id) => { markPointer(); setPeopleSel(id); }}
            onPickPaper={(pid) => { markPointer(); igniteById(pid); }}
            onMoves={(slug) => { markPointer(); openPeopleLens("moves", slug); }}
          />
        ) : (
          <PeopleList
            variant={variant} map={peopleMap} lens={people.lens} nowYear={nowYear} loading={!peopleMap} order={anglePlan.skyIds}
            onLens={onLens}
            onSelect={(id) => { markPointer(); setPeopleSel(id); }}
            onClose={closePeople}
          />
        );
        return touchLayout ? (
          <BottomSheet
            open={!selected && !filterOpen && !laneCard} stage={peopleSheetStage} stages={["half", "full"]} onStage={setPeopleSheetStage}
            onClose={closePeople} reduced={reducedMotion} label={FIND_COPY.people}
          >
            {body}
          </BottomSheet>
        ) : (selected || laneCard ? null : body);
      })()}
      {/* 폴드 근처 줄(2026-11-07 겹침 개선): 첫 화면에서는 손가락 안에 별이 여럿 들 수 있다 — 탭한 자리 근처의 다른 별을 시트 바로 위에서 고른다.
          시트 손잡이의 투명 누름 띠 위에 놓는다. peek에서만(시트가 올라오면 지도가 가려져 뜻이 없다). */}
      {touchLayout && selected && !filterOpen && sheetStage === "peek" && nearbyGroup.includes(selected.id) && nearbyGroup.length > 1 && (
        <div
          role="toolbar"
          aria-label="탭한 자리 근처의 별"
          style={{
            position: "absolute", zIndex: 4, left: 0, right: 0, bottom: sheetHeight("peek", 0) + TOUCH_TARGET - SHEET_HANDLE_H, height: TOUCH_TARGET,
            boxSizing: "border-box", display: "flex", alignItems: "flex-start", gap: GAP.inner, padding: `0 ${GAP.inner}px`,
            overflowX: "auto", overflowY: "hidden", scrollbarWidth: "none", pointerEvents: "none",
          }}
        >
          <span
            style={{
              flex: "0 0 auto", height: TABLE_ROW_H, marginTop: GAP.inner / 2, padding: `0 ${GAP.inner}px`, display: "flex", alignItems: "center",
              fontSize: FS_BADGE, color: "var(--muted)", background: CHIP_ROW_BG, borderRadius: 6, whiteSpace: "nowrap",
            }}
          >
            근처
          </span>
          {nearbyGroup.filter((id) => id !== selected.id).slice(0, NEARBY_MAX).map((id) => {
            const n = graph.nodes.find((x) => x.id === id);
            return n ? <TouchChip key={id} on={false} label={n.title} onClick={() => pickNearby(id)}>{n.alias || n.title}</TouchChip> : null;
          })}
        </div>
      )}
      {/* 출처 인사이트 카드(§Task 6 재작성): venue 모드에서 레인 클릭 → 출처 집계 셸(venue-card.tsx). 데스크톱 = 오른쪽 카드 자리. */}
      {mode === "venue" && !touchLayout && venueCard && (
        <VenueDetailCard card={venueCard} onClose={() => setVenueSelKey(null)}
          onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }} />
      )}
      {/* 버그2: minor·unpublished 레인 간이 카드 — 동일 셸(대표작 클릭=점화). */}
      {mode === "venue" && !touchLayout && venueSimpleCard && (
        <VenueSimpleCard card={venueSimpleCard} onClose={() => setVenueSelKey(null)}
          onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }} />
      )}
      {/* 폴드·폰(§13): 학회·저널 목록(이름표의 짝) ↔ 물줄기 카드 — 아래 시트 하나(half·full). 칩 `학회·저널`로 열고, 행을 고르거나 지도의 물줄기를 누르면
          같은 시트가 그 물줄기 카드가 된다(목록에서 왔으면 ← 학회·저널 목록). 별을 고르면 논문 카드 시트가 먼저 서고, 닫으면 이 시트로 돌아온다. */}
      {mode === "venue" && touchLayout && (
        <BottomSheet
          open={venueSheetOpen} stage={venueSheetStage} stages={["half", "full"]} onStage={setVenueSheetStage}
          onClose={() => { setVenueSelKey(null); setVenueListOpen(false); }} reduced={reducedMotion} label={VENUE_COPY.listChip}
        >
          {venueCard ? (
            <VenueDetailCard
              variant="sheet" card={venueCard} onClose={() => { setVenueSelKey(null); setVenueListOpen(false); }}
              onBack={venueListOpen ? () => { markPointer(); setVenueSelKey(null); } : undefined}
              onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }}
            />
          ) : venueSimpleCard ? (
            <VenueSimpleCard
              variant="sheet" card={venueSimpleCard} onClose={() => { setVenueSelKey(null); setVenueListOpen(false); }}
              onBack={venueListOpen ? () => { markPointer(); setVenueSelKey(null); } : undefined}
              onSelectPaper={igniteById} onHoverPaper={(id) => { cardHoverRef.current = id; }}
            />
          ) : (
            <VenueList
              rows={venueRows} gasCount={venueSkyGeo.gasCount} recentWhen={VENUE_COPY.when}
              onPick={(key) => { markPointer(); setVenueSelKey(key); }}
              onSelectPaper={igniteById} onClose={() => setVenueListOpen(false)}
            />
          )}
        </BottomSheet>
      )}
    </div>
  );
}

// ── 통계 패널 컴포넌트(§1.9 Task 10 Step 3): 미니 캔버스 히스토그램·도넛을 자체 ref로 그린다. ──
function StatsPanel({
  stats, unreadPct, areaHueOf, areaNameOf, onClose, onStubClick, order = [],
}: {
  stats: {
    yearHistogram: Record<string, number>;
    areaCounts: Record<string, number>;
    divergenceTop: { paperId: string; title: string; internalCitations: number; worldCitations: number; divergence: number; signed: number; direction: "library" | "world" }[];
    stubTop: { citedTitle: string | null; citedArxivId: string | null; citers: number }[];
    pendingCitations: number;
  } | null;
  unreadPct: number | null;
  areaHueOf: (key: string) => string;
  areaNameOf: (key: string) => string;
  onClose: () => void;
  onStubClick: (arxivId: string) => void;
  /** 하늘의 앵커 순서 — 도넛 조각이 12시부터 시계 방향으로 하늘 칸과 같은 순서(잔여는 끝). */
  order?: readonly string[];
}) {
  const histRef = useRef<HTMLCanvasElement | null>(null);
  const donutRef = useRef<HTMLCanvasElement | null>(null);
  // 도넛 판독용 Top3 라벨(G-1): 72px 아크는 색 단독 채널이라 조각을 판독할 수 없다. 캔버스에 글자를
  //   얹지 않고 아래 DOM 줄로 내려 적는다 — 아크는 stats 변경 시 useEffect 1회만 그리므로 텍스트가
  //   프레임 루프에 얹히지 않는다(범례 절과 동일 함수 = 도넛과 범례가 같은 순서·같은 접기 규칙).
  const areaTop = useMemo(
    () => (stats ? topAreaLabels(Object.entries(stats.areaCounts).map(([key, count]) => ({ key, name: areaNameOf(key), hue: areaHueOf(key), count }))) : null),
    [stats, areaHueOf, areaNameOf],
  );
  useEffect(() => {
    if (!stats) return;
    // 연도 미니 히스토그램(24px 높이): 연도별 카운트 막대.
    const hc = histRef.current;
    if (hc) {
      const ctx = hc.getContext("2d");
      if (ctx) {
        const W = hc.width, H = hc.height;
        ctx.clearRect(0, 0, W, H);
        const years = Object.keys(stats.yearHistogram).map(Number).sort((a, b) => a - b);
        const max = Math.max(1, ...years.map((y) => stats.yearHistogram[y]));
        const bw = years.length > 0 ? W / years.length : W;
        years.forEach((y, i) => {
          const h = (stats.yearHistogram[y] / max) * (H - 2);
          // W1-D21: 청록 과적 해소 1단계 — 히스토그램 막대는 역할색(후손 청록)이 아니라 중립(CARD.neutral 계열).
          ctx.fillStyle = "#c4ccea";
          ctx.globalAlpha = 0.75;
          ctx.fillRect(i * bw, H - h, Math.max(1, bw - 1), h);
        });
        ctx.globalAlpha = 1;
      }
    }
    // Area 도넛: areaCounts 비례 아크.
    const dc = donutRef.current;
    if (dc) {
      const ctx = dc.getContext("2d");
      if (ctx) {
        const W = dc.width, H = dc.height, cx = W / 2, cy = H / 2, rOut = Math.min(W, H) / 2 - 2, rIn = rOut * 0.58;
        ctx.clearRect(0, 0, W, H);
        const entries = bySkyOrder(Object.entries(stats.areaCounts), ([k]) => k, order);
        const total = entries.reduce((s, [, n]) => s + n, 0) || 1;
        // 도넛 색은 항목(앵커 키)의 hue(areaHueOf) — 섹터·칩과 동일 색 원천(위치 팔레트 폐기).
        let a0 = -Math.PI / 2;
        entries.forEach(([name, n]) => {
          const a1 = a0 + (n / total) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.arc(cx, cy, rOut, a0, a1);
          ctx.closePath();
          // 앵커 빛 색(anchorInks 중간) · 잔여는 빛이 없게 옅게(화면 전체와 같은 문법)
          const wedgeHue = areaHueOf(name);
          ctx.fillStyle = anchorInks(wedgeHue).mid;
          ctx.globalAlpha = isResidualHue(wedgeHue) ? 0.4 : 0.85;
          ctx.fill();
          a0 = a1;
        });
        // 도넛 구멍
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.arc(cx, cy, rIn, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = 1;
      }
    }
  }, [stats, areaHueOf, order]);

  return (
    <div
      style={{
        position: "absolute", zIndex: 5, right: 8, bottom: 8, width: 260, maxWidth: "calc(100vw - 32px)",
        maxHeight: "70vh", overflowY: "auto", background: "rgba(12,16,32,0.96)", color: "var(--text)",
        padding: 12, borderRadius: 8, border: "1px solid var(--border)", fontSize: FS[0],
      }}
    >
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "var(--muted)", fontSize: FS[1], cursor: "pointer", lineHeight: 1 }}>×</button>
      <strong style={{ fontSize: FS[0] }}>지도 통계</strong>
      {!stats ? (
        <p style={{ opacity: 0.5, marginTop: 8 }}>불러오는 중…</p>
      ) : (
        <>
          <div style={{ marginTop: 10, color: "var(--muted)", fontSize: FS_BADGE }}>연도 분포</div>
          <canvas ref={histRef} width={236} height={24} style={{ width: "100%", height: 24, display: "block", marginTop: 2 }} />
          <div style={{ display: "flex", gap: 12, marginTop: 10, alignItems: "center" }}>
            <div>
              {/* G-1: 이 패널에서 앵커 구성만 모집단이 다르다 — 연도 분포·미읽음%는 서재 전량,
                  앵커 구성은 지도에 떠 있는 논문(active)뿐이다(범례와 같은 답을 내야 하므로).
                  내린 논문이 도넛만 움직이고 히스토그램은 안 움직이는 이유를 캡션으로 밝힌다. */}
              <div style={{ color: "var(--muted)", fontSize: FS_BADGE }}>앵커 구성 <span style={{ opacity: 0.65 }}>· 지도 기준</span></div>
              <canvas ref={donutRef} width={72} height={72} style={{ width: 72, height: 72, marginTop: 2 }} />
            </div>
            <div style={{ flex: 1 }}>
              {unreadPct != null && (
                <div style={{ marginBottom: 6 }}>
                  <span style={{ fontSize: FS[1], fontWeight: 700 }}>{unreadPct}%</span>
                  <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}> 미읽음</span>
                </div>
              )}
              <div>
                <span style={{ fontSize: FS[1], fontWeight: 700, color: "var(--accent-gold)" }}>{stats.pendingCitations}</span>
                <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}> 인용 확인 대기</span>
              </div>
            </div>
          </div>
          {/* 도넛 Top3 텍스트(G-1 — 색 단독 채널 해소): [색점][분야명][편수]. 나머지는 "그 외 N"으로 접는다
              ("잔여"는 실제 그룹명(RESIDUAL_ANCHOR.name)이라 접기 라벨로 쓰면 같은 줄 문법이 두 뜻을 갖는다).
              도넛 아래 전폭 배치 — 72px 열 안에 넣으면 한글 분야명이 대부분 말줄임된다. */}
          {areaTop && areaTop.rows.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 6 }}>
              {areaTop.rows.map((a) => (
                <div key={a.key ?? a.name} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: FS_BADGE }}>
                  <AnchorStar hue={a.hue} size={8} />
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.name}>{a.name}</span>
                  <span style={{ color: "var(--muted)", flexShrink: 0 }}>{a.count}</span>
                </div>
              ))}
              {areaTop.restCount > 0 && (
                <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: FS_BADGE, color: "var(--muted)" }}>
                  <span style={{ flex: "0 0 8px" }} />
                  <span style={{ flex: 1, minWidth: 0 }}>그 외</span>
                  <span style={{ flexShrink: 0 }}>{areaTop.restCount}</span>
                </div>
              )}
            </div>
          )}
          {/* 스텁 Top5(클릭 → centerAt) */}
          {stats.stubTop.length > 0 && (
            <>
              <div style={{ marginTop: 10, color: "var(--muted)", fontSize: FS_BADGE }}>미보유 상위(스텁)</div>
              {stats.stubTop.slice(0, 5).map((s, i) => (
                <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 6, marginTop: 3 }}>
                  <button
                    onClick={() => s.citedArxivId && onStubClick(s.citedArxivId)}
                    disabled={!s.citedArxivId}
                    style={{ ...BTN_SM, flex: 1, textAlign: "left", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", cursor: s.citedArxivId ? "pointer" : "default" }}
                    title={s.citedTitle ?? s.citedArxivId ?? ""}
                  >
                    {s.citedTitle ?? s.citedArxivId ?? "?"}
                  </button>
                  <span style={{ color: "var(--muted)", fontSize: FS_BADGE, alignSelf: "center" }}>{s.citers}</span>
                </div>
              ))}
            </>
          )}
          {/* 괴리 Top3: 중립 헤더 + 방향 표기 */}
          {stats.divergenceTop.length > 0 && (
            <>
              <div style={{ marginTop: 10, color: "var(--muted)", fontSize: FS_BADGE }}>중심성 괴리 Top3</div>
              {stats.divergenceTop.slice(0, 3).map((d, i) => {
                const n = Math.round(Math.abs(d.signed));
                const isLib = d.direction === "library";
                const dirLabel = isLib ? "↑서재" : "↑세계";
                const dirColor = isLib ? "var(--accent-gold)" : "var(--muted)";
                const tooltip = `서재 내 피인용 순위가 세계 인용수 순위보다 ${n}계단 ${isLib ? "위" : "아래"}`;
                return (
                  <div key={i} style={{ marginTop: 3, fontSize: FS_BADGE, display: "flex", gap: 4, alignItems: "center" }} title={tooltip}>
                    <span style={{ color: dirColor, fontWeight: 600, flexShrink: 0 }}>{dirLabel}</span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }} title={d.title}>{d.title}</span>
                    <span style={{ color: "var(--muted)", flexShrink: 0 }}>{n}</span>
                  </div>
                );
              })}
            </>
          )}
        </>
      )}
    </div>
  );
}
