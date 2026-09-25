"use client";

// 엔티티 지도 canvas(엔티티 지도 T7 · 스펙 §4) — 기관|저자가 노드인 지도. 서버(GET /api/graph/entity)가 두 배치·엣지·
// 껍질까지 조립해 보내고, 이 컴포넌트는 보간·그리기·상호작용만 한다. react-force-graph-2d는 쓰지 않는다 — 배치가 이미 있고
// 가늘어지는 선·비율 링·둥근 껍질을 직접 그린다.
//   · 그리기: 상태가 바뀌면 한 프레임, 전환(배치 이동·크로스페이드·호버 페이드·연도 흐림)이 도는 동안만 rAF를 잇는다.
//     유휴 상태에서 60fps로 도는 루프는 두지 않는다(drawRef가 "아직 움직이는 중"을 돌려줄 때만 다음 프레임 예약).
//   · 좌표계: 월드 = MAP_W×MAP_H 상자(서버 배치 그대로) → 화면 맞춤 배율 s0·가운데 정렬 → 사용자 줌·팬 {k, tx, ty}.
//     맞춤 상자는 캔버스에서 왼쪽 컨트롤 창(실제 offsetWidth) + FIT_INSET_LEFT를 뺀 보이는 영역이다(fitBox).
//     열린 카드(오른쪽)는 맞춤에서 빼지 않는다(카드를 열 때 지도가 튀지 않게) — 포커스 뷰 중심과 라벨 bounds에서만 뺀다.
//   · 순수 계산(라벨 배치·전환 시각·히트·사다리꼴·링·범위 재계산·이웃·URL)은 entity-map-ui.ts가 하고 테스트한다.
//   · import는 순수 모듈·타입뿐(클라 번들 규율). graph3-client에서는 아무것도 가져오지 않는다(3천 줄 클라 파일).
//   · 색: 앵커 hue(서버가 palette로 준 값)·RESIDUAL_HUE·EDGE_INK(계보 인용 선 잉크 사본)·기존 CSS 변수만. 새 색 없음.
//     연도 범위가 전체가 아니면 채움·링·활동 막대 색을 범위 안 논문의 앵커 비율(rangeStats.shareByNode)로 다시 센다(E9).
//   · 포커스 뷰(E3, 상태 ego): 카드 버튼으로 진입. 중심·이웃만 egoLayout 동심원 좌표로 옮기고(원래 배치 불변) 나머지는
//     DIM_OUT_OF_RANGE로 흐린다. 진입·이동·해제 모두 배치 토글과 같은 animRef 2단 전환. URL에 남기지 않는다.

import type React from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { EntityEdge, EntityMap, LayoutKind, Lens, XY } from "@/entity-map/types";
import {
  AUTHOR_MIN_PAPERS, DIM_NONNEIGHBOR, DIM_OUT_OF_RANGE, DRAG_PX, EDGE_ALPHA_BASE, EDGE_ALPHA_HI, EDGE_DASH, EDGE_INK,
  EDGE_W_MAX_DIM, EDGE_W_MIN, FIT_INSET_LEFT, GRID_ALPHA, HULL_ALPHA, HULL_LABEL_HALO_W, HULL_LINE_W, INST_MIN_PAPERS, LABEL_DIM_INK,
  LABEL_FONT_PX, LABEL_HALO_ALPHA, LABEL_HALO_W, LABEL_MAX_PX, LABEL_MIN_R, LABEL_PAD_PX, LABEL_TOP_SHARE,
  MAP_H, MAP_PAD, MAP_W, RING_W, SPAN_BAR_ALPHA, T_CROSSFADE, T_HOVER, T_SLIDER_FADE, YEAR_LABEL_GAP_PX,
  ZOOM_MAX, ZOOM_MIN, ZOOM_STEP,
} from "@/entity-map/vocab";
import { poleY, yearX } from "@/entity-map/time-layout";
import { hullLabelAnchor } from "@/entity-map/hull";
import { nodeRadius } from "@/graph/force-config";
import { RESIDUAL_ANCHOR, RESIDUAL_HUE } from "@/anchors/palette";
import {
  dominantOf, edgeKey, edgeWidth, egoLayout, egoNeighbors, ellipsizePx, emptyState, entityUrl, hitTest, neighborsOf, placeLabels,
  rangeStats, ringArcs, taperedQuad, topLabelIds, transitionAt, type LabelBox, type ScreenNode,
} from "./entity-map-ui";
import { EntityMapLegend } from "./entity-map-legend";
import { EntityMapCard, OthersCard } from "./entity-map-card";

export type EntityMapClientProps = { initialLens: Lens; initialLayout: LayoutKind; modeSegment?: React.ReactNode };

type View = { k: number; tx: number; ty: number };
type LayoutAnim = { start: number; from: Map<string, XY> };      // 배치 토글 2단 전환(from = 시작 순간의 월드 좌표)
// 렌즈·접기·문턱 크로스페이드(옛 지도를 1−p로). pos = 새 지도가 도착한 순간 화면에 있던 옛 지도 월드 좌표(ego 복귀 이동
// 도중이어도 그 자리에서 사라진다 — 원래 배치로 튀지 않게).
type Cross = { prev: EntityMap; layout: LayoutKind; start: number; pos: Map<string, XY> };
type Fade = { from: number; to: number; t0: number };
type Ink = { text: string; teal: string; border: string; bg: string }; // 캔버스용 CSS 변수 값(마운트 때 1회 읽기) — bg = 라벨 후광
// 노드 라벨 배치 캐시(placeLabels 결과 · 화면 px 왼쪽 위). key·m이 같으면 팬 이동량(tx·ty 차이)만 더해 재사용한다.
type LabelCache = { key: string; m: EntityMap | null; tx: number; ty: number; pos: Map<string, XY> };

type Scene = {
  m: EntityMap;
  layout: LayoutKind;
  pos: Map<string, XY>;                   // 월드 좌표(전환 중이면 보간값)
  chromeAlpha: number;                    // 엣지·격자·활동 막대 알파 — 배치 전환 2단 페이드(이동 중 0)
  settled: boolean;                       // 배치 이동이 끝났나(껍질은 이동 뒤에만 — 스펙 §4)
  toScreen: (p: XY) => XY;
  scale: number;                          // 월드 → 화면 배율(s0·k) — 노드 반지름에 곱한다
  papersOf: (id: string) => number;       // 범위 안 편수(전체 범위면 node.papers)
  edgeCount: (e: EntityEdge) => number;   // 범위 안 근거 수(전체 범위면 e.count)
  shareOf: (id: string) => number[];      // 범위 안 앵커 비율(전체 범위면 node.anchorShare) — 채움·링·활동 막대 색
  rangeAlpha: (id: string) => number;     // 범위 흐림(1 ↔ DIM_OUT_OF_RANGE, T_SLIDER_FADE 보간)
  layers: { cite: boolean; dotted: boolean };
  hull: boolean;
  focus: string | null;                   // 선택 ?? 호버(이웃 강조 기준)
  focusAmt: number;                       // 0~1 — 호버 페이드 진행(선택이면 1)
  neighbors: Set<string>;
  selected: string | null;
  hover: string | null;
  ego: string | null;                     // 포커스 뷰 중심(E3) — 있으면 egoSet 밖 노드·엣지를 DIM_OUT_OF_RANGE로, 껍질 끔
  egoSet: Set<string>;                    // 중심 + 이웃(egoLayout 결과 키)
  ink: Ink;
  alpha: number;                          // 장면 전체 알파(크로스페이드)
  bounds: { w: number; h: number };       // 캔버스 CSS 크기 − 열린 카드 — 라벨 후보가 밖으로 나가면 버린다
  // 라벨 배치 캐시 — key = 줌 배율·캔버스 크기·배치·ego·연도 범위(노드 사이 상대 위치·반지름·글꼴이 바뀌는 것 전부. drawScene이
  // 껍질 표시·priority 서명을 덧붙인다), tx·ty = 현재 팬. null = 매 프레임 새로 배치(배치 전환·크로스페이드 중 — 노드가 움직인다).
  labels: { cache: LabelCache; key: string; tx: number; ty: number } | null;
};

const defaultMin = (l: Lens) => (l === "institution" ? INST_MIN_PAPERS : AUTHOR_MIN_PAPERS);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** 페이드 현재값. 끝나면 정확히 f.to를 돌려준다 — lerp(1, 0.15, 1)은 0.15000000000000002라서, 호출부의
 *  `값 !== f.to` 판정이 영원히 참이 되어 rAF가 멈추지 않는다(유휴 루프 금지). */
function fadeAt(f: Fade, now: number, dur: number, reduced: boolean): number {
  if (reduced || dur <= 0) return f.to;
  const u = (now - f.t0) / dur;
  return u >= 1 ? f.to : lerp(f.from, f.to, clamp(u, 0, 1));
}

// 라벨 글꼴(12px 고정 — 위계 2단: 굵은 600·잉크 100% / 보통 400·잉크 LABEL_DIM_INK) · 껍질 라벨은 한 단 크게.
const FONT_TOP = `600 ${LABEL_FONT_PX}px sans-serif`;
const FONT_DIM = `400 ${LABEL_FONT_PX}px sans-serif`;
const FONT_HULL = `600 ${LABEL_FONT_PX + 1}px sans-serif`;

/** px 말줄임 결과 캐시(글꼴·원문 → 말줄임 뒤 글자·폭) — 이름 수 × 글꼴 수로 유한. 매 프레임 measureText 반복을 피한다. */
const fitCache = new Map<string, { text: string; w: number }>();
/** ctx의 **현재 글꼴**로 LABEL_MAX_PX 말줄임(ellipsizePx)과 그 폭. */
function fitLabel(ctx: CanvasRenderingContext2D, text: string): { text: string; w: number } {
  const key = `${ctx.font}|${text}`;
  const hit = fitCache.get(key);
  if (hit) return hit;
  const measure = (t: string) => ctx.measureText(t).width;
  const out = ellipsizePx(text, measure, LABEL_MAX_PX);
  const v = { text: out, w: measure(out) };
  fitCache.set(key, v);
  return v;
}

// 캔버스 CSS px · left = 컨트롤 창이 가리는 왼쪽 폭(+ 틈) · right = 열린 카드가 가리는 오른쪽 폭(+ 틈, 카드 없으면 0)
type Size = { w: number; h: number; dpr: number; left: number; right: number };

/** 맞춤 상자 — 캔버스의 [left, w]×[0, h](컨트롤 창 오른쪽)에 MAP_W×MAP_H를 맞추고 가운데 정렬(right는 보지 않는다).
 *  toScreen·포커스 중심(screenCenterWorld)이 같은 식을 본다. 히트 테스트는 그린 화면 좌표를 쓰므로 자동으로 같다. */
function fitBox(z: Size): { s0: number; ox: number; oy: number } {
  const fw = Math.max(1, z.w - z.left);
  const s0 = Math.min(fw / MAP_W, z.h / MAP_H);
  return { s0, ox: z.left + (fw - MAP_W * s0) / 2, oy: (z.h - MAP_H * s0) / 2 };
}

/** 기존 CSS 변수 값(캔버스는 var()를 못 읽는다). 비면 엣지 잉크로 대신한다(새 색 없음). */
function cssVar(name: string): string {
  if (typeof document === "undefined") return EDGE_INK;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || EDGE_INK;
}

/** 앵커 비율 → 주 앵커 hue(동률 앞 position · [] = 잔여). 범위 재계산 비율과 전체 기간 비율에 같은 규칙. */
function nodeHue(m: EntityMap, share: number[]): string {
  const d = dominantOf(share);
  return d == null ? RESIDUAL_HUE : (m.anchors[d]?.hue ?? RESIDUAL_HUE);
}

/** 월드 좌표 — 배치 전환 중이면 노드별 지연(transitionAt, 정렬 순 T_STAGGER)으로 from → to 보간.
 *  ego(포커스 뷰 egoLayout 결과)가 있으면 중심·이웃의 목표 좌표를 그것으로 덮는다(나머지는 현재 배치 그대로). */
function worldPositions(
  m: EntityMap, layout: LayoutKind, anim: LayoutAnim | null, now: number, reduced: boolean, ego: Map<string, XY> | null = null,
): { pos: Map<string, XY>; edgeAlpha: number; done: boolean } {
  const base = m.layouts[layout];
  const target = (id: string): XY | undefined => ego?.get(id) ?? base[id];
  const pos = new Map<string, XY>();
  if (!anim) {
    for (const n of m.nodes) {
      const p = target(n.id);
      if (p) pos.set(n.id, p);
    }
    return { pos, edgeAlpha: 1, done: true };
  }
  const el = now - anim.start;
  m.nodes.forEach((n, i) => {
    const p = target(n.id);
    if (!p) return;
    const f = anim.from.get(n.id) ?? p;
    const { move } = transitionAt(el, i, reduced);
    pos.set(n.id, { x: lerp(f.x, p.x, move), y: lerp(f.y, p.y, move) });
  });
  // 엣지 페이드와 종료 판정은 마지막 노드(지연 최대) 기준 — 모든 노드가 도착한 뒤에 선이 다시 나타난다.
  const last = transitionAt(el, Math.max(0, m.nodes.length - 1), reduced);
  return { pos, edgeAlpha: last.edgeAlpha, done: last.done };
}

function fillQuad(ctx: CanvasRenderingContext2D, q: [XY, XY, XY, XY]): void {
  ctx.beginPath();
  ctx.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(q[i].x, q[i].y);
  ctx.closePath();
  ctx.fill();
}

/** 엣지 한 줄(화면 좌표). cite = 사다리꼴(출발 굵고 도착 EDGE_W_MIN, E13) · move = 같은 사다리꼴을 dash 조각으로 잘라 채움
 *  (setLineDash는 채움에 안 먹는다) · coauthor = 균일 점선. */
function drawEdge(ctx: CanvasRenderingContext2D, kind: EntityEdge["kind"], a: XY, b: XY, w: number): void {
  if (kind === "coauthor") {
    ctx.lineWidth = w;
    ctx.setLineDash([EDGE_DASH, EDGE_DASH]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    return;
  }
  if (kind === "cite") {
    fillQuad(ctx, taperedQuad(a, b, w, EDGE_W_MIN));
    return;
  }
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  for (let d = 0; d < len; d += 2 * EDGE_DASH) {
    const u0 = d / len;
    const u1 = Math.min(1, (d + EDGE_DASH) / len);
    fillQuad(ctx, taperedQuad(
      { x: lerp(a.x, b.x, u0), y: lerp(a.y, b.y, u0) },
      { x: lerp(a.x, b.x, u1), y: lerp(a.y, b.y, u1) },
      lerp(w, EDGE_W_MIN, u0),
      lerp(w, EDGE_W_MIN, u1),
    ));
  }
}

const NO_EGO: ReadonlySet<string> = new Set<string>(); // 포커스 뷰 없음(drawScene 방어 기본값)

/** 한 장면을 그리고, 히트 테스트용 화면 노드(그린 순서 = 큰 노드 먼저)를 돌려준다. 순서는 스펙 §4 그대로. */
function drawScene(ctx: CanvasRenderingContext2D, s: Scene): ScreenNode[] {
  // egoSet은 두 호출부가 항상 Set으로 넘긴다. 그래도 필드가 없는 장면(예: Fast Refresh가 편집 도중 옛 호출부와 새 drawScene을
  // 섞은 경우)이 한 프레임이라도 오면 "not iterable"로 그리기 전체가 죽으므로 빈 집합으로 읽는다.
  const egoSet: ReadonlySet<string> = s.egoSet ?? NO_EGO;
  const { m, pos, toScreen } = s;
  const setA = (a: number) => { ctx.globalAlpha = clamp(s.alpha * a, 0, 1); };
  const at = (id: string): XY | null => {
    const p = pos.get(id);
    return p ? toScreen(p) : null;
  };
  /** 후광 라벨 — 배경색(--bg) strokeText(LABEL_HALO_ALPHA · 둥근 이음) 위에 fillText. 선·껍질 윤곽이 글자를 관통해도 읽힌다.
   *  a = 노드·장면 알파(후광·글자 공통), ink = 글자 잉크(위계 2단). fillStyle·font·정렬은 호출자가 정한다.
   *  strokeStyle·lineWidth·lineJoin은 되돌린다(연도 격자처럼 같은 루프에서 선을 긋는 호출부 보호). */
  const drawLabel = (text: string, x: number, y: number, a: number, ink = 1, haloW = LABEL_HALO_W) => {
    const prev = { stroke: ctx.strokeStyle, w: ctx.lineWidth, join: ctx.lineJoin };
    ctx.strokeStyle = s.ink.bg;
    ctx.lineWidth = haloW;
    ctx.lineJoin = "round";
    setA(a * LABEL_HALO_ALPHA);
    ctx.strokeText(text, x, y);
    setA(a * ink);
    ctx.fillText(text, x, y);
    ctx.strokeStyle = prev.stroke;
    ctx.lineWidth = prev.w;
    ctx.lineJoin = prev.join;
  };
  ctx.save();
  ctx.font = FONT_DIM;

  // ① 연도 격자·극점 라벨(시간축). 축은 서재 전체 연도로 고정(슬라이더 무관 — 스펙 §3).
  if (s.layout === "time" && s.chromeAlpha > 0) {
    const { min, max } = m.years;
    const top = toScreen({ x: 0, y: MAP_PAD / 2 }).y;
    const bottom = toScreen({ x: 0, y: MAP_H - MAP_PAD / 2 }).y;
    const pxPerYear = max > min ? ((MAP_W - 2 * MAP_PAD) / (max - min)) * s.scale : Infinity;
    const every = Number.isFinite(pxPerYear) ? Math.max(1, Math.ceil(YEAR_LABEL_GAP_PX / pxPerYear)) : 1;
    ctx.lineWidth = EDGE_W_MIN;
    ctx.strokeStyle = s.ink.border;
    ctx.fillStyle = s.ink.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (let y = min; y <= max; y++) {
      const x = toScreen({ x: yearX(y, m.years), y: 0 }).x;
      setA(GRID_ALPHA * s.chromeAlpha);
      ctx.beginPath();
      ctx.moveTo(x, top);
      ctx.lineTo(x, bottom);
      ctx.stroke();
      if ((y - min) % every === 0) drawLabel(String(y), x, top - LABEL_PAD_PX, GRID_ALPHA * s.chromeAlpha);
    }
    // 극점 라벨: 앵커 k개를 position 순으로 위→아래(앵커 0이면 없음 — 범례 안내가 대신)
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const k = m.anchors.length;
    m.anchors.forEach((a, i) => {
      const p = toScreen({ x: 0, y: poleY(i, k) });
      ctx.fillStyle = a.hue;
      drawLabel(fitLabel(ctx, a.name).text, p.x + LABEL_PAD_PX, p.y, s.chromeAlpha);
    });
    if (k > 0) {
      const p = toScreen({ x: 0, y: MAP_H - MAP_PAD / 2 });
      ctx.fillStyle = RESIDUAL_HUE;
      drawLabel(RESIDUAL_ANCHOR.name, p.x + LABEL_PAD_PX, p.y, s.chromeAlpha);
    }
  }

  // ② 껍질 — 저자 렌즈·관계 배치·토글 켬·이동이 끝난 뒤·포커스 뷰 아님(이웃이 옮겨져 서버 껍질과 안 맞는다).
  //   윤곽선만(채움 없음, E8). 서버가 준 둥근 폴리라인을 그대로.
  const hullDrawn = s.hull && s.layout === "force" && s.settled && s.ego == null && m.hulls.length > 0;
  // 포커스 뷰 흐림 — 중심·이웃 밖 노드와 그런 노드에 닿는 엣지는 DIM_OUT_OF_RANGE(ego 없으면 1)
  const inEgo = (id: string) => s.ego == null || egoSet.has(id);
  const egoDim = (e: EntityEdge) => (inEgo(e.source) && inEgo(e.target) ? 1 : DIM_OUT_OF_RANGE);
  if (hullDrawn) {
    ctx.strokeStyle = s.ink.text;
    ctx.lineWidth = HULL_LINE_W;
    setA(HULL_ALPHA);
    for (const h of m.hulls) {
      if (h.path.length < 2) continue;
      ctx.beginPath();
      h.path.forEach((p, i) => {
        const q = toScreen(p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.closePath();
      ctx.stroke();
    }
  }

  // ③ 활동 막대(시간축) — 첫~마지막 연도, 한 해면 없음(E12). 노드 색·얇게.
  if (s.layout === "time" && s.chromeAlpha > 0) {
    ctx.lineWidth = RING_W;
    ctx.lineCap = "round";
    for (const n of m.nodes) {
      if (!n.span || n.span[0] === n.span[1]) continue;
      if (s.ego != null && egoSet.has(n.id)) continue; // 동심원으로 옮긴 노드는 세로 위치가 연도축과 무관 — 막대 생략
      const c = at(n.id);
      if (!c) continue;
      const x0 = toScreen({ x: yearX(n.span[0], m.years), y: 0 }).x;
      const x1 = toScreen({ x: yearX(n.span[1], m.years), y: 0 }).x;
      ctx.strokeStyle = nodeHue(m, s.shareOf(n.id));
      setA(SPAN_BAR_ALPHA * s.chromeAlpha * s.rangeAlpha(n.id) * (inEgo(n.id) ? 1 : DIM_OUT_OF_RANGE));
      ctx.beginPath();
      ctx.moveTo(x0, c.y);
      ctx.lineTo(x1, c.y);
      ctx.stroke();
    }
    ctx.lineCap = "butt";
  }

  // ④⑤ 엣지 — 비강조(shown) 먼저, 강조(초점에 닿는 선 — 숨은 선 포함) 나중. 범위 안 근거 0이면 숨김(스펙 §4 슬라이더).
  //   포커스 뷰: 중심–이웃 선(숨은 선 포함)은 맨 위에 EDGE_ALPHA_HI, 나머지는 egoDim. 초점 흐림(DIM_NONNEIGHBOR)은 ego 흐림이 대신한다.
  const layerOn = (e: EntityEdge) => (e.kind === "cite" ? s.layers.cite : s.layers.dotted);
  const dimOthers = s.focus != null && s.ego == null ? lerp(1, DIM_NONNEIGHBOR, s.focusAmt) : 1;
  if (s.chromeAlpha > 0) {
    const hi: EntityEdge[] = [];
    const egoHi: EntityEdge[] = [];
    ctx.fillStyle = EDGE_INK;
    ctx.strokeStyle = EDGE_INK;
    for (const e of m.edges) {
      if (!layerOn(e)) continue;
      const n = s.edgeCount(e);
      if (n <= 0) continue;
      if (s.ego != null && (e.source === s.ego || e.target === s.ego)) {
        egoHi.push(e);
        continue;
      }
      if (s.focus != null && (e.source === s.focus || e.target === s.focus)) {
        hi.push(e);
        continue;
      }
      if (!e.shown) continue;
      const a = at(e.source);
      const b = at(e.target);
      if (!a || !b) continue;
      setA(EDGE_ALPHA_BASE * dimOthers * egoDim(e) * s.chromeAlpha);
      drawEdge(ctx, e.kind, a, b, Math.min(edgeWidth(n), EDGE_W_MAX_DIM)); // 비강조 굵기 상한(잉크 감소)
    }
    for (const e of hi) {
      const a = at(e.source);
      const b = at(e.target);
      if (!a || !b) continue;
      const w = edgeWidth(s.edgeCount(e));
      setA(lerp(e.shown ? EDGE_ALPHA_BASE : 0, EDGE_ALPHA_HI, s.focusAmt) * egoDim(e) * s.chromeAlpha);
      drawEdge(ctx, e.kind, a, b, lerp(Math.min(w, EDGE_W_MAX_DIM), w, s.focusAmt)); // 호버 페이드와 함께 굵기도 상한 → 원래
    }
    for (const e of egoHi) {
      const a = at(e.source);
      const b = at(e.target);
      if (!a || !b) continue;
      setA(EDGE_ALPHA_HI * s.chromeAlpha);
      drawEdge(ctx, e.kind, a, b, edgeWidth(s.edgeCount(e)));
    }
  }

  // ⑥ 노드 — 주 앵커 채움 + 바깥 링(앵커 비율 분할, RGB 혼합 금지 E11). 화면 반지름 < LABEL_MIN_R이거나 범위 밖이면 링 생략.
  //   비율은 s.shareOf — 연도 범위가 좁혀지면 범위 안 논문만으로 다시 센 값(E9), 범위 안 앵커 논문이 없으면 잔여색.
  //   m.nodes 순서(편수 desc)대로 그린다 → 작은 노드가 위. 히트 테스트도 같은 배열(마지막 그린 것 우선).
  const screen: ScreenNode[] = [];
  const alphaOf = new Map<string, number>();
  for (const n of m.nodes) {
    const c = at(n.id);
    if (!c) continue;
    const inR = s.papersOf(n.id);
    const r = nodeRadius(inR > 0 ? inR : n.papers) * s.scale;
    const focusDim = s.ego != null
      ? (egoSet.has(n.id) ? 1 : DIM_OUT_OF_RANGE)
      : s.focus != null && n.id !== s.focus && !s.neighbors.has(n.id) ? dimOthers : 1;
    const a = s.rangeAlpha(n.id) * focusDim;
    alphaOf.set(n.id, a);
    setA(a);
    const share = s.shareOf(n.id);
    ctx.fillStyle = nodeHue(m, share);
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();
    if (r >= LABEL_MIN_R && inR > 0 && share.length > 0) {
      ctx.lineWidth = RING_W;
      for (const arc of ringArcs(share)) {
        ctx.strokeStyle = m.anchors[arc.idx]?.hue ?? RESIDUAL_HUE;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r + RING_W, arc.start, arc.end);
        ctx.stroke();
      }
    }
    screen.push({ id: n.id, x: c.x, y: c.y, r: r + RING_W, papers: inR });
  }

  // ⑦ 선택 링(청록 — 컨트롤 창 선택 토큰) · 호버 링(글자색, 얇게)
  const ringOf = (id: string | null, color: string, w: number) => {
    if (!id) return;
    const sn = screen.find((x) => x.id === id);
    if (!sn) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    setA(1);
    ctx.beginPath();
    ctx.arc(sn.x, sn.y, sn.r + RING_W, 0, Math.PI * 2);
    ctx.stroke();
  };
  ringOf(s.selected, s.ink.teal, RING_W);
  if (s.hover !== s.selected) ringOf(s.hover, s.ink.text, EDGE_W_MIN);

  // ⑧ 껍질 라벨 — 최상단 점(동률 x 최소) 위에 "기관명 · N명"(E8 상단 고정 라벨). 상자는 ⑨ 배치가 먼저 점유하는 자리다.
  const hullBoxes: LabelBox[] = [];
  if (hullDrawn) {
    ctx.fillStyle = s.ink.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "bottom";
    ctx.font = FONT_HULL;
    const hh = LABEL_FONT_PX + 1 + 2; // 껍질 라벨 글자 크기 + 2
    for (const h of m.hulls) {
      if (h.path.length === 0) continue;
      const q = toScreen(hullLabelAnchor(h.path)); // Task 2 — 최상단(동률 x 최소)
      const text = `${fitLabel(ctx, h.name).text} · ${h.members.length}명`;
      const y = q.y - LABEL_PAD_PX;
      hullBoxes.push({ x: q.x, y: y - hh, w: ctx.measureText(text).width, h: hh });
      drawLabel(text, q.x, y, 1, 1, HULL_LABEL_HALO_W);
    }
    ctx.font = FONT_DIM;
  }

  // ⑨ 노드 라벨 — 충돌 기반 배치(placeLabels, E14): 껍질 라벨 상자 → priority(선택·호버·이웃·ego) → 편수 desc 순으로
  //   R → T → B → L 중 라벨·노드 원과 안 겹치는 첫 자리. 전부 막히면 생략(priority는 R 강제). px 말줄임, 전체 이름은 카드.
  //   위계 2단: 편수 상위 LABEL_TOP_SHARE·priority = 600·잉크 100% / 나머지 400·잉크 LABEL_DIM_INK.
  //   포커스 뷰(ego) 중에는 중심·이웃 밖 라벨을 그리지 않는다(흐림이 아니라 숨김). 흐린 노드도 원은 장애물로 남긴다.
  //   후보 상자가 캔버스(− 열린 카드) 밖으로 나가면 버린다(bounds). R 강제는 선택·호버·포커스 중심 자신뿐 — 이웃은 안 맞으면 생략.
  //   배치는 캐시한다(s.labels): 키가 같으면 팬 이동량(tx·ty 차이)만 더해 재사용 — 팬 중 라벨이 깜빡이지 않게(sigma 관례).
  const always = new Set<string>();
  if (s.selected) always.add(s.selected);
  if (s.hover) always.add(s.hover);
  if (s.focus) for (const id of s.neighbors) always.add(id);
  for (const id of egoSet) always.add(id);
  const top = topLabelIds(m.nodes.map((n) => ({ id: n.id, papers: s.papersOf(n.id), slug: n.slug })), LABEL_TOP_SHARE);
  const nameOf = new Map(m.nodes.map((n) => [n.id, n.name] as const));
  const strongOf = (id: string) => top.has(id) || always.has(id);
  const fitOf = (sn: ScreenNode) => {
    ctx.font = strongOf(sn.id) ? FONT_TOP : FONT_DIM;
    return fitLabel(ctx, nameOf.get(sn.id) ?? sn.id);
  };
  const lh = LABEL_FONT_PX + 2; // 노드 라벨 상자 높이
  const labelOk = s.ego != null ? (id: string) => egoSet.has(id) : undefined;
  const placeNow = () => placeLabels(
    screen.map((sn) => ({ ...sn, w: labelOk && !labelOk(sn.id) ? 0 : fitOf(sn).w, h: lh })), always, hullBoxes,
    { labelable: labelOk, bounds: s.bounds, forced: [s.selected, s.hover, s.ego].filter((id): id is string => id != null) },
  );
  let placed: Map<string, XY>;
  let dx = 0;
  let dy = 0;
  if (s.labels) {
    const { cache, tx, ty } = s.labels;
    const key = `${s.labels.key}|${hullDrawn ? "h" : "-"}|${[...always].sort().join(",")}`;
    if (cache.m !== m || cache.key !== key) {
      cache.m = m;
      cache.key = key;
      cache.tx = tx;
      cache.ty = ty;
      cache.pos = placeNow();
    }
    placed = cache.pos;
    dx = tx - cache.tx;
    dy = ty - cache.ty;
  } else {
    placed = placeNow();
  }
  ctx.fillStyle = s.ink.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const sn of screen) {
    const p = placed.get(sn.id); // 포커스 뷰의 비이웃은 labelable에서 빠져 결과에 없다
    if (!p) continue;
    const strong = strongOf(sn.id);
    const t = fitOf(sn).text;
    drawLabel(t, p.x + dx, p.y + dy + lh / 2, alphaOf.get(sn.id) ?? 1, strong ? 1 : LABEL_DIM_INK);
  }

  ctx.restore();
  return screen;
}

export function EntityMapClient({ initialLens, initialLayout, modeSegment }: EntityMapClientProps): React.JSX.Element {
  // ── 상태 — 기본값(스펙 §4): 기관 렌즈·시간축·이동/공저 점선 켬·껍질 끔·접기 켬·전체 연도 ──
  const [lens, setLens] = useState<Lens>(initialLens);
  const [layout, setLayout] = useState<LayoutKind>(initialLayout);
  const [collapse, setCollapse] = useState(true);
  const [minPapers, setMinPapers] = useState(() => defaultMin(initialLens));
  const [map, setMap] = useState<EntityMap | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<[number, number] | null>(null); // null = 전체 연도 — 드래그 중 input마다 갱신(크기·색·선 즉시)
  const [dimRange, setDimRange] = useState<[number, number] | null>(null); // 흐림 기준 범위 — 포인터 드래그 중엔 range를 바로 따르고, 버튼·키보드는 onRangeEnd에 확정
  const [layers, setLayers] = useState({ cite: true, dotted: true });
  const [hull, setHull] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ego, setEgo] = useState<string | null>(null); // 포커스 뷰 중심(E3) — 일시 상태(URL 무변)
  const [othersOpen, setOthersOpen] = useState(false);
  const [reduced] = useState<boolean>(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );

  // ── 프레임 루프가 읽는 ref(매 프레임 setState 금지) ──
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef<Size>({ w: 0, h: 0, dpr: 1, left: 0, right: 0 });
  const panelRef = useRef<HTMLDivElement | null>(null); // 컨트롤 창 — 폭을 재서 맞춤 상자에서 뺀다
  const cardWrapRef = useRef<HTMLDivElement | null>(null); // 노드 카드 감싸개 — 첫 자식(CardShell)의 위치를 재서 right로
  const viewRef = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const animRef = useRef<LayoutAnim | null>(null);
  const crossRef = useRef<Cross | null>(null);
  const hoverFxRef = useRef<{ id: string | null; fade: Fade }>({ id: null, fade: { from: 0, to: 0, t0: 0 } });
  const rangeFxRef = useRef<Map<string, Fade>>(new Map());
  const rangeRef = useRef<[number, number] | null>(null); // 마지막 onRange 값 — onRangeEnd가 dimRange로 확정한다
  const sliderDragRef = useRef(false);  // 범례의 range input을 포인터로 누르고 있는 동안 true(창 pointerup·cancel에 내린다)
  const dimInstantRef = useRef(false);  // 다음 흐림 갱신을 페이드 없이 즉시(포인터 드래그 경로)
  const screenRef = useRef<ScreenNode[]>([]);
  const posRef = useRef<Map<string, XY>>(new Map()); // 마지막 프레임 월드 좌표 — 배치 토글 시 from 스냅샷
  const labelCacheRef = useRef<LabelCache>({ key: "", m: null, tx: 0, ty: 0, pos: new Map() }); // 노드 라벨 배치(팬 중 재사용)
  const inkRef = useRef<Ink>({ text: EDGE_INK, teal: EDGE_INK, border: EDGE_INK, bg: EDGE_INK });
  const mapRef = useRef<EntityMap | null>(null);
  const layoutRef = useRef<LayoutKind>(initialLayout);
  const egoRef = useRef<string | null>(null);                 // exitEgo(Esc 리스너 포함)가 읽는 ego — 렌더 사이 최신값
  const egoAtRef = useRef<XY>({ x: MAP_W / 2, y: MAP_H / 2 }); // 포커스 진입 순간 화면 가운데의 월드 좌표 — 동심원 중심
  const rafRef = useRef<number | null>(null);
  const drawRef = useRef<(now: number) => boolean>(() => false);
  const dragRef = useRef<{ x: number; y: number; tx: number; ty: number; onNode: boolean; moved: boolean } | null>(null);

  // rAF 한 번 예약 — drawRef가 true(아직 전환 중)를 돌려주는 동안만 이어진다.
  const kick = useCallback(() => {
    if (rafRef.current != null) return;
    const step = (now: number) => {
      rafRef.current = null;
      if (drawRef.current(now)) rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
  }, []);

  // ── 파생: 연도 범위(클램프)·범위 안 편수/근거 수·표시 노드 수. 전체 범위면 rangeStats를 부르지 않는다(연도 없는 논문 포함) ──
  const derived = useMemo(() => {
    if (!map) return null;
    const { min, max } = map.years;
    const lo = clamp(range?.[0] ?? min, min, max);
    const hi = clamp(range?.[1] ?? max, lo, max);
    const full = lo <= min && hi >= max;
    const stats = full ? null : rangeStats(map, [lo, hi]);
    const nodeById = new Map(map.nodes.map((n) => [n.id, n] as const));
    const papersOf = (id: string): number =>
      stats ? (stats.papersByNode.get(id) ?? 0) : (nodeById.get(id)?.papers ?? 0);
    const edgeCount = (e: EntityEdge): number => (stats ? (stats.countByEdge.get(edgeKey(e)) ?? 0) : e.count);
    const shareOf = (id: string): number[] =>
      (stats ? stats.shareByNode.get(id) : undefined) ?? nodeById.get(id)?.anchorShare ?? [];
    const inRangeNodes = map.nodes.filter((n) => papersOf(n.id) > 0).length;
    return { range: [lo, hi] as [number, number], full, nodeById, papersOf, edgeCount, shareOf, inRangeNodes };
  }, [map, range]);

  // ── 포커스 뷰(E3): 이웃 = 응답 엣지 전부(범위·레이어 무관) · 좌표 = 진입 순간 화면 가운데(egoAtRef) 중심 동심원 ──
  //    egoAtRef는 ego를 바꾸는 쪽(enterEgo)이 setEgo 전에 적는다 — 이 memo는 ego가 바뀐 렌더에서 새 값을 읽는다.
  const egoView = useMemo(() => {
    if (!map || ego == null) return null;
    const at = egoAtRef.current;
    const pos = egoLayout(ego, egoNeighbors(map.edges, ego), new Map(Object.entries(map.layouts[layout])), { w: 2 * at.x, h: 2 * at.y });
    return { pos, set: new Set(pos.keys()) };
  }, [map, layout, ego]);

  // ── fetch — 렌즈·접기·문턱이 바뀔 때. 이전 요청은 AbortController로 취소. 새 지도는 옛 지도와 크로스페이드 ──
  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    const q = new URLSearchParams({ lens, collapse: collapse ? "1" : "0", min: String(minPapers) });
    fetch(`/api/graph/entity?${q.toString()}`, { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<EntityMap>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((m) => {
        if (ac.signal.aborted) return; // 본문 파싱 중 취소된 요청 — 새 요청의 지도를 옛 응답으로 덮지 않는다
        const prev = mapRef.current;
        crossRef.current = prev && !reduced
          ? { prev, layout: layoutRef.current, start: performance.now(), pos: new Map(posRef.current) }
          : null;
        animRef.current = null; // 진행 중이던 배치 이동은 버린다(새 지도는 크로스페이드로 들어온다)
        setEgo(null); // 새 지도는 원래 배치로(로딩 중 다시 들어간 포커스도 버린다)
        setMap(m);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => ac.abort();
  }, [lens, collapse, minPapers, reduced]);

  useEffect(() => {
    mapRef.current = map;
    layoutRef.current = layout;
    egoRef.current = ego;
  }, [map, layout, ego]);

  // ── 포커스 뷰 이동 — 배치 토글과 같은 2단 전환(animRef): from = 마지막 프레임 화면 좌표, to = 다음 렌더의 목표 좌표 ──
  const startMove = useCallback(() => {
    if (mapRef.current && !reduced) animRef.current = { start: performance.now(), from: new Map(posRef.current) };
  }, [reduced]);
  const exitEgo = useCallback(() => {
    if (egoRef.current == null) return;
    egoRef.current = null; // 같은 틱의 두 번째 호출(예: 카드 닫기 + Esc)이 전환을 다시 시작하지 않게
    startMove();
    setEgo(null);
  }, [startMove]);

  // ── URL: ?mode=entity&lens=&layout=(기본값 생략 — entityUrl). 다른 파라미터는 보존. 언마운트 때 lens·layout 제거 ──
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("lens");
    url.searchParams.delete("layout");
    entityUrl(lens, layout).forEach((v, k) => url.searchParams.set(k, v));
    window.history.replaceState(null, "", url.toString());
  }, [lens, layout]);
  // 슬라이더 포인터 드래그 종료 — 창 수준에서 내린다(React 핸들러·input의 onPointerUp(onRangeEnd)보다 뒤에 돈다)
  useEffect(() => {
    const up = () => { sliderDragRef.current = false; };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  useEffect(() => () => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = null;
    // 다른 모드로 나가면 lens·layout을 지운다. mode 파라미터는 graph3-client의 동기화 effect가 이어서 고친다.
    const url = new URL(window.location.href);
    url.searchParams.delete("lens");
    url.searchParams.delete("layout");
    window.history.replaceState(null, "", url.toString());
  }, []);

  /** 좌우 가림 폭 다시 재기 — left = 컨트롤 창 offsetLeft + offsetWidth + 틈, right = 캔버스 폭 − 카드 offsetLeft + 틈.
   *  창·카드가 캔버스를 다 덮는 좁은 화면이면 0(전체 폭). */
  const measureInsets = useCallback(() => {
    const z = sizeRef.current;
    const panel = panelRef.current;
    const card = cardWrapRef.current?.firstElementChild as HTMLElement | null | undefined;
    const l = panel ? panel.offsetLeft + panel.offsetWidth + FIT_INSET_LEFT : 0;
    const left = l < z.w ? l : 0;
    const r = card ? z.w - card.offsetLeft + FIT_INSET_LEFT : 0;
    sizeRef.current = { ...z, left, right: r > 0 && left + r < z.w ? r : 0 };
  }, []);

  // ── 캔버스 크기(컨테이너 × devicePixelRatio) · CSS 변수 잉크 1회 읽기 ──
  useEffect(() => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return;
    inkRef.current = { text: cssVar("--text"), teal: cssVar("--accent-teal"), border: cssVar("--border"), bg: cssVar("--bg") };
    const fit = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { ...sizeRef.current, w, h, dpr };
      measureInsets();
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.width = `${w}px`;
      cv.style.height = `${h}px`;
      kick();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    if (panelRef.current) ro.observe(panelRef.current); // 창 폭이 바뀌면(maxWidth 등) 맞춤 상자도
    return () => ro.disconnect();
  }, [kick, measureInsets]);

  // ── 카드 가림 폭(right) — 카드가 열리고 닫힐 때·크기가 바뀔 때 다시 잰다(포커스 중심·라벨 bounds만 쓴다) ──
  const cardOpen = selected != null && derived != null && derived.nodeById.has(selected);
  useEffect(() => {
    measureInsets();
    kick();
    const el = cardWrapRef.current?.firstElementChild;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      measureInsets();
      kick();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [cardOpen, measureInsets, kick]);

  // ── 휠 줌(커서 중심). React onWheel은 passive라 preventDefault가 안 먹는다 → 직접 등록 ──
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = cv.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const v = viewRef.current;
      const k = clamp(v.k * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), ZOOM_MIN, ZOOM_MAX);
      if (k === v.k) return;
      viewRef.current = { k, tx: px - (px - v.tx) * (k / v.k), ty: py - (py - v.ty) * (k / v.k) };
      kick();
    };
    cv.addEventListener("wheel", onWheel, { passive: false });
    return () => cv.removeEventListener("wheel", onWheel);
  }, [kick]);

  // ── Esc: 포커스 뷰·선택·그 외 카드 해제(입력칸 포커스 중이면 무시 — graph3-client 관례) ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      if (e.key === "Escape") {
        exitEgo();
        setSelected(null);
        setOthersOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exitEgo]);

  // ── 호버 페이드(T_HOVER). 다른 노드로 바로 옮기면 흐림 정도를 이어받는다(깜빡임 방지) ──
  useEffect(() => {
    const fx = hoverFxRef.current;
    const now = performance.now();
    const cur = fadeAt(fx.fade, now, T_HOVER, reduced);
    if (hover != null) {
      fx.id = hover;
      fx.fade = { from: cur, to: 1, t0: now };
    } else {
      fx.fade = { from: cur, to: 0, t0: now }; // id는 남겨 페이드아웃 동안 같은 이웃을 흐리게 유지
    }
  }, [hover, reduced]);

  // ── 연도 범위 흐림(스펙 §4 · 3차 판정) — 크기·색·선은 range(input마다)로 derived가 즉시 다시 센다.
  //    흐림 목표(범위 안 1 / 밖 DIM_OUT_OF_RANGE)는 dimRange 기준이다. 포인터 드래그 중에는 dimRange가 range를 바로 따르고
  //    페이드 없이 즉시 바뀐다(dimInstantRef). 버튼·키보드 변경은 onRangeEnd에 확정되고 현재 값에서 T_SLIDER_FADE 동안 보간한다.
  useEffect(() => {
    if (!map) return;
    const now = performance.now();
    const rf = rangeFxRef.current;
    const { min, max } = map.years;
    const lo = clamp(dimRange?.[0] ?? min, min, max);
    const hi = clamp(dimRange?.[1] ?? max, lo, max);
    const stats = lo <= min && hi >= max ? null : rangeStats(map, [lo, hi]);
    for (const n of map.nodes) {
      const inR = stats ? (stats.papersByNode.get(n.id) ?? 0) : n.papers;
      const target = inR > 0 ? 1 : DIM_OUT_OF_RANGE;
      const f = rf.get(n.id);
      if (!f || dimInstantRef.current) rf.set(n.id, { from: target, to: target, t0: now });
      else if (f.to !== target) rf.set(n.id, { from: fadeAt(f, now, T_SLIDER_FADE, reduced), to: target, t0: now });
    }
    dimInstantRef.current = false;
  }, [map, dimRange, reduced]);

  // ── 한 프레임 그리기. true = 아직 전환 중(다음 프레임 필요) ──
  const draw = (now: number): boolean => {
    const cv = canvasRef.current;
    const { w, h, dpr } = sizeRef.current;
    if (!cv || w === 0 || h === 0) return false;
    const ctx = cv.getContext("2d");
    if (!ctx) return false;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!map || !derived) return false;
    let animating = false;
    const v = viewRef.current;
    const { s0, ox, oy } = fitBox(sizeRef.current);
    const toScreen = (p: XY): XY => ({ x: v.tx + (ox + p.x * s0) * v.k, y: v.ty + (oy + p.y * s0) * v.k });
    const scale = s0 * v.k;
    const ink = inkRef.current;

    // 크로스페이드(렌즈·접기·문턱 — T_CROSSFADE): 옛 지도를 (1−p)로 먼저, 새 지도를 p로 위에.
    let p = 1;
    const cross = crossRef.current;
    if (cross) {
      p = reduced ? 1 : clamp((now - cross.start) / T_CROSSFADE, 0, 1);
      if (p < 1) {
        animating = true;
        const prevPapers = new Map(cross.prev.nodes.map((n) => [n.id, n.papers] as const));
        const prevShare = new Map(cross.prev.nodes.map((n) => [n.id, n.anchorShare] as const));
        drawScene(ctx, {
          m: cross.prev, layout: cross.layout, pos: cross.pos ?? worldPositions(cross.prev, cross.layout, null, now, reduced).pos, // ?? = HMR 이전 Cross 방어
          chromeAlpha: 1, settled: true, toScreen, scale,
          papersOf: (id) => prevPapers.get(id) ?? 0, edgeCount: (e) => e.count, shareOf: (id) => prevShare.get(id) ?? [],
          rangeAlpha: () => 1,
          layers, hull, focus: null, focusAmt: 0, neighbors: new Set<string>(), selected: null, hover: null,
          ego: null, egoSet: new Set<string>(), ink, alpha: 1 - p, labels: null, bounds: { w: w - sizeRef.current.right, h },
        });
      } else {
        crossRef.current = null;
      }
    }

    // 배치 전환(2단 — 엣지 페이드아웃 → 노드 이동(stagger) → 엣지 페이드인). 포커스 뷰 진입·이동·해제도 같은 전환이다.
    const wp = worldPositions(map, layout, animRef.current, now, reduced, egoView?.pos ?? null);
    if (animRef.current) {
      if (wp.done) animRef.current = null;
      else animating = true;
    }
    posRef.current = wp.pos;

    // 호버 페이드 · 초점(선택이 호버보다 우선 — 선택 중 호버는 링·라벨 보조 강조만)
    const hf = hoverFxRef.current;
    const hAmt = fadeAt(hf.fade, now, T_HOVER, reduced);
    if (hAmt !== hf.fade.to) animating = true;
    const hoverShown = hAmt > 0 ? hf.id : null;
    const focus = selected ?? hoverShown;
    const focusAmt = selected ? 1 : hAmt;
    const neighbors = focus
      ? neighborsOf(
          map.edges.filter((e) => (e.kind === "cite" ? layers.cite : layers.dotted) && derived.edgeCount(e) > 0),
          focus,
        )
      : new Set<string>();

    // 연도 범위 흐림 보간
    const rf = rangeFxRef.current;
    const rangeAlpha = (id: string): number => {
      const f = rf.get(id);
      if (!f) return 1;
      const val = fadeAt(f, now, T_SLIDER_FADE, reduced);
      if (val !== f.to) animating = true;
      return val;
    };

    screenRef.current = drawScene(ctx, {
      m: map, layout, pos: wp.pos, chromeAlpha: wp.edgeAlpha, settled: animRef.current == null, toScreen, scale,
      papersOf: derived.papersOf, edgeCount: derived.edgeCount, shareOf: derived.shareOf, rangeAlpha, layers, hull,
      focus, focusAmt, neighbors, selected, hover, ego: egoView ? ego : null, egoSet: egoView?.set ?? new Set<string>(), ink, alpha: p,
      bounds: { w: w - sizeRef.current.right, h },
      labels: animRef.current
        ? null
        : {
            cache: labelCacheRef.current,
            key: `${v.k}|${w}x${h}+${sizeRef.current.left}-${sizeRef.current.right}|${layout}|${egoView ? ego : ""}|${derived.range.join("-")}`,
            tx: v.tx,
            ty: v.ty,
          },
    });
    return animating;
  };

  // 렌더마다 최신 draw를 걸고 **그 자리에서** 한 번 그린다 — 상태 변화 = 한 번 그리기. 전환 중이면(draw가 true) rAF로 잇는다.
  //   rAF에만 맡기지 않는 이유: 숨은 창·백그라운드 탭에서는 rAF가 오지 않고, 예약된 프레임이 걸린 채(rafRef ≠ null)라
  //   이후 kick이 전부 무시된다 → 껍질 토글 같은 상태 변화가 캔버스에 끝내 닿지 않는다(fix-wave 1).
  //   반드시 마지막 effect(위 ref 갱신 effect들이 먼저 돈다).
  useEffect(() => {
    drawRef.current = draw;
    if (draw(performance.now())) kick();
  });

  // ── 조작 ──
  /** 보이는 영역 가운데의 월드 좌표(toScreen의 역) — 줌·팬 중에도 포커스 중심이 화면 가운데에 오게. */
  const screenCenterWorld = (): XY => {
    const z = sizeRef.current;
    const { w, h } = z;
    if (w === 0 || h === 0) return { x: MAP_W / 2, y: MAP_H / 2 };
    const v = viewRef.current;
    const { s0, ox, oy } = fitBox(z);
    const cx = z.left + (w - z.left - z.right) / 2; // 가운데 = 컨트롤 창과 열린 카드 사이 보이는 영역의 가운데
    return { x: ((cx - v.tx) / v.k - ox) / s0, y: ((h / 2 - v.ty) / v.k - oy) / s0 };
  };
  /** 포커스 뷰 진입·이동 — id가 새 중심이자 선택(카드도 그 노드). from = 지금 화면 좌표. */
  const enterEgo = (id: string) => {
    egoAtRef.current = screenCenterWorld();
    egoRef.current = id;
    startMove();
    setEgo(id);
    setSelected(id);
    setOthersOpen(false);
  };
  const clearFocus = () => {
    exitEgo(); // 렌즈·접기·문턱 — 옛 지도는 원래 배치로 돌아가다 새 지도와 크로스페이드
    setSelected(null);
    setHover(null);
    setOthersOpen(false);
  };
  const onLens = (l: Lens) => {
    if (l === lens) return;
    clearFocus();
    setLens(l);
    setMinPapers(defaultMin(l)); // 문턱은 렌즈 기본값으로(기관 2·저자 3) — 연도 범위·배치는 유지
  };
  const onLayout = (l: LayoutKind) => {
    if (l === layout || animRef.current) return; // 전환 중 재토글 무시(기존 모드 전환 잠금 문법)
    if (map && !reduced) animRef.current = { start: performance.now(), from: new Map(posRef.current) };
    egoRef.current = null;
    setEgo(null); // 포커스 뷰 좌표에서 곧장 새 배치로(같은 전환 한 번)
    setLayout(l);
  };
  const onCollapse = (on: boolean) => {
    clearFocus();
    setCollapse(on);
  };
  const onMin = (n: number) => {
    clearFocus();
    setMinPapers(n);
  };

  const local = (e: React.PointerEvent<HTMLCanvasElement>): XY => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = local(e);
    const v = viewRef.current;
    dragRef.current = { x: p.x, y: p.y, tx: v.tx, ty: v.ty, onNode: hitTest(screenRef.current, p.x, p.y) != null, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = local(e);
    const d = dragRef.current;
    if (d) {
      if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) > DRAG_PX) d.moved = true;
      if (d.moved && !d.onNode) {
        viewRef.current = { ...viewRef.current, tx: d.tx + p.x - d.x, ty: d.ty + p.y - d.y }; // 빈 곳 드래그 = 팬
        kick();
      }
      return;
    }
    if (animRef.current) return; // 전환 중 호버 잠금
    const id = hitTest(screenRef.current, p.x, p.y);
    e.currentTarget.style.cursor = id ? "pointer" : "grab";
    if (id !== hover) setHover(id);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || d.moved) return;
    if (animRef.current) return; // 전환 중 클릭 무시
    const p = local(e);
    const id = hitTest(screenRef.current, p.x, p.y);
    setOthersOpen(false);
    if (ego != null) {
      // 포커스 뷰: 빈 곳 = 해제(원래 배치로) · 다른 노드(이웃이든 아니든) = 그 노드로 중심 이동 · 중심 재클릭 = 그대로
      if (id == null) {
        exitEgo();
        setSelected(null);
      } else if (id !== ego) enterEgo(id);
      else setSelected(id);
      return;
    }
    setSelected((cur) => (id == null || cur === id ? null : id)); // 빈 곳·재클릭 = 해제
  };
  // 포인터 취소(터치 제스처 가로채기 등)·캡처 상실 — pointerup 없이 끝난 드래그를 pointerup처럼 비운다(클릭 판정 없음).
  const onPointerCancel = () => {
    dragRef.current = null;
  };
  const onPointerLeave = () => {
    if (!dragRef.current) setHover(null);
  };

  const notice = error
    ? `불러오기 실패 — ${error}`
    : loading
      ? "불러오는 중…"
      : map && derived
        ? emptyState(map, derived.inRangeNodes)
        : null;
  const selectedNode = selected && derived ? (derived.nodeById.get(selected) ?? null) : null;

  return (
    <div ref={wrapRef} style={{ position: "absolute", inset: 0, background: "var(--bg)", overflow: "hidden" }}>
      <canvas
        ref={canvasRef}
        style={{ position: "absolute", left: 0, top: 0, touchAction: "none", cursor: "grab" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onLostPointerCapture={onPointerCancel}
        onPointerLeave={onPointerLeave}
      />
      {/* 컨트롤 창 — graph3-client 컨트롤 창과 같은 자리·다크 토큰(사본). 머리 = 모드 세그먼트(부모가 준 JSX). */}
      <div
        ref={panelRef}
        onPointerDownCapture={(e) => {
          const t = e.target as HTMLInputElement;
          if (t.tagName === "INPUT" && t.type === "range") sliderDragRef.current = true; // 연도·문턱 슬라이더 포인터 드래그 시작
        }}
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.8, width: 260, maxWidth: "calc(100vw - 32px)", border: "1px solid #1e2540",
          maxHeight: "calc(100% - 16px)", overflowY: "auto", boxSizing: "border-box",
        }}
      >
        {modeSegment}
        {modeSegment != null && <div style={{ borderTop: "1px solid var(--border)", margin: "8px 0" }} />}
        {map && derived ? (
          <EntityMapLegend
            lens={lens} layout={layout} layers={layers} hull={hull} collapse={collapse} minPapers={minPapers}
            range={derived.range} years={map.years} anchors={map.anchors} others={map.others}
            shown={derived.inRangeNodes} total={map.nodes.length + map.others.count} notice={notice}
            onLens={onLens}
            onLayout={onLayout}
            onLayer={(k, on) => setLayers((cur) => ({ ...cur, [k]: on }))}
            onHull={setHull}
            onCollapse={onCollapse}
            onMin={onMin}
            onRange={(r) => {
              rangeRef.current = r;
              setRange(r); // 즉시 — 크기·색·선
              if (sliderDragRef.current) {
                dimInstantRef.current = true; // 포인터 드래그 — 흐림도 페이드 없이 즉시
                setDimRange(r);
              }
            }}
            onRangeEnd={() => {
              if (!sliderDragRef.current) setDimRange(rangeRef.current); // 버튼·키보드 — 흐림 T_SLIDER_FADE 페이드
            }}
            onOthers={() => {
              exitEgo(); // 노드 카드가 닫힌다 — 카드 닫기와 같은 해제
              setSelected(null);
              setOthersOpen(true);
            }}
          />
        ) : (
          <div style={{ fontSize: 11, lineHeight: 1.4, color: error ? "var(--accent-gold)" : "var(--muted)" }}>{notice}</div>
        )}
      </div>
      {selectedNode && map && derived && (
        <div ref={cardWrapRef}>{/* 위치 없는 감싸개 — 카드(absolute)는 바깥 컨테이너 기준, 첫 자식을 재서 right로 */}
        <EntityMapCard
          node={selectedNode}
          map={map}
          range={derived.range}
          share={derived.shareOf(selectedNode.id)}
          onSelect={(id) => {
            setOthersOpen(false);
            setSelected(id);
          }}
          onClose={() => {
            exitEgo();
            setSelected(null);
          }}
          onToggleCollapse={() => onCollapse(!collapse)}
          ego={ego === selectedNode.id}
          onEgo={() => (ego === selectedNode.id ? exitEgo() : enterEgo(selectedNode.id))}
        />
        </div>
      )}
      {othersOpen && map && <OthersCard others={map.others} lens={map.lens} onClose={() => setOthersOpen(false)} />}
    </div>
  );
}
