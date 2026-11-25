"use client";

// 별빛 띠(지도 UX 스펙 §10 — 시안, `별빛 띠` 칩·`?strip=0`으로 비교). 계산은 src/graph/starlight-strip.ts(순수), 여기는 그리기와 손.
//   폴드: 시트 half·full의 머리(스크롤되지 않는 자리) · peek은 손잡이 띠의 줄무늬(StarlightBarcode).
//   데스크톱: 지도 아래 독(컨트롤 창과 오른쪽 카드 사이).
//   겹: 서재 안 관계(금 받은 빛 · 청록 보낸 빛 — 실선) · 서재 밖 토대(점선, 서재 여러 편이 같이 인용하는데 서재에 없는 논문) ·
//     같은 빛(연도 줄 아래 동그라미 — 서로 인용하지 않지만 같은 참고문헌 위에 선 서재 논문). 덧붙임 둘은 칩으로 켜고 끈다.
//   손: 그림을 누르거나 끌면 가장 가까운 선을 읽는다(마우스는 올리기만 해도) · 같은 빛 줄도 같다 · 연도 줄을 누르면 그 해를 펼친다(다시 누르면 접는다) ·
//   읽는 줄의 `가 보기 →` = 망원경이 그 별로 간다 · 서재 밖 토대는 `+ 수집`. 키보드(독): ←/→ 선 옮기기 · Enter 가 보기.
//   지도 캔버스의 빛실·반짝 고리·시간 고리는 graph3-client가 onGeom으로 받은 자리에 그린다(DOM ↔ 캔버스).
//   글자는 FS 표의 단만, 치수는 home-scale, 수치는 fx-scale, 시간은 motion.ts — 리터럴 없음. 색은 지도 역할색(금·청록·흰)과 CSS 변수.

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  FS, FS_BADGE, GAP, TABLE_ROW_H, STRIP_PLOT_H, STRIP_PLOT_H_SPARSE, STRIP_PLOT_H_FULL, STRIP_AXIS_H, STRIP_GUTTER_W,
  STRIP_EDGE_W, STRIP_INDEX_H, STRIP_LANE_H, STRIP_BAND_W, TOUCH_TARGET,
} from "@/app/home/home-scale";
import {
  STRIP_SPARSE_MAX, STRIP_DENSE_MIN, STRIP_DENSE_TOP_K, STRIP_BLEND_DX, STRIP_DENSITY_GAIN, STRIP_LOG_TOP, STRIP_FAINT_ALPHA,
  STRIP_OUT_LABELS, STRIP_PEER_LABELS,
  STRIP_STAR_CORE_R, STRIP_STAR_MID_R, STRIP_STAR_GLOW_R, STRIP_STAR_GLOW_ALPHA, STRIP_STAR_SELF_MUL,
} from "@/graph/fx-scale";
import { anchorInks } from "@/graph/light-color";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { AnchorStar, isResidualHue } from "@/app/anchor-star";
import { ANCHOR_RESIDUAL_RING_PX } from "@/graph/fx-scale";
import { STRIP_ZOOM_MS, EASE_STANDARD } from "@/graph/motion";
import {
  stripTier, fullWindow, yearWindow, lerpWindow, stripTimeScale, logFrac, lineXs, groupLines, nearestGroup, labelCandidates, emphasizedIds,
  placeStripLabels, approxTextW, yearCounts, stripSummary, monthLabel,
  type StripLine, type StripWindow, type StripGroup, type StripTier, type LabelAsk, type LabelBox,
} from "@/graph/starlight-strip";
import type { StripFoundation } from "@/graph/strip-extras";
import { canCollect } from "@/ingest/collect-rule";
import { collectLabel } from "@/app/collect-button";

/** 지도 역할색(graph3-client C.anc·C.desc와 같은 값 — 새 색 아님). */
const GOLD = "#ffd166";
const TEAL = "#4ececb";
const WHITE = "#ffffff";

/** 이 논문 — hue·anchor = 지도 노드의 앵커 색·이름(잔여는 이름 null, 화면은 RESIDUAL_ANCHOR.name). */
export type StripSelf = { id: string; t: number; c: number | null; label: string; hue: string; anchor: string | null };
/** 같은 빛 한 편 — 지도에 있는 서재 논문(부모가 노드로 풀어 준다). shared = 흔하지 않은 공유 참고문헌 수. */
export type StripPeerLine = { id: string; t: number; label: string; hue: string; anchor?: string | null; shared: number };

/** 지도 별 세 겹과 같은 색 — light-color anchorInks 정본(새 색 아님). */
const starInks = anchorInks;
const anchorNameOf = (a: string | null | undefined) => a ?? RESIDUAL_ANCHOR.name;

/** 선 끝 꼭지 = 작은 별(코어·중간 + 대표 선·이 논문만 바깥 번짐) — 지도에서 그 별이 띠는 색 그대로. */
function StarCap({ x, y, hue, glowId, scale = 1 }: { x: number; y: number; hue: string; glowId: string | null; scale?: number }) {
  const { core, mid } = starInks(hue);
  // 잔여 = 빈 고리 · 번짐 없음(화면 전체와 같은 문법 — 6번째 앵커 회청색과 모양으로 가른다)
  if (isResidualHue(hue)) {
    return <circle cx={x} cy={y} r={STRIP_STAR_MID_R * scale - ANCHOR_RESIDUAL_RING_PX / 2} fill="none" stroke={mid} strokeWidth={ANCHOR_RESIDUAL_RING_PX} />;
  }
  return (
    <g>
      {glowId && <circle cx={x} cy={y} r={STRIP_STAR_GLOW_R * scale} fill={`url(#${glowId})`} />}
      <circle cx={x} cy={y} r={STRIP_STAR_MID_R * scale} fill={mid} />
      <circle cx={x} cy={y} r={STRIP_STAR_CORE_R * scale} fill={core} />
    </g>
  );
}

/** 읽기 줄의 앵커 표 — 같은 작은 별 점 + 이름(중간 색). 꼭지 색을 읽는 열쇠. */
function AnchorTag({ hue, name }: { hue: string; name: string }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner / 2, color: starInks(hue).mid, whiteSpace: "nowrap", verticalAlign: "middle" }}>
      <AnchorStar hue={hue} size={STRIP_STAR_MID_R * 2} />
      {name}
    </span>
  );
}

/** 캔버스가 매 프레임 읽는 자리 — el의 화면 사각형 + 그 안의 x(로컬 px). 위쪽 색인 줄(top)에 빛실이 닿는다. */
export type StripGeom = { el: Element; xs: Map<string, number>; restX: number | null };

const fmt = (n: number) => n.toLocaleString("en-US");
const yearsIn = (win: StripWindow) => {
  const out: number[] = [];
  for (let y = Math.ceil(win.from - 1e-9); y < win.to - 1e-9; y++) out.push(y);
  return out;
};
const shortTitle = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const outId = (f: StripFoundation) => `f:${f.s2Id}`;
const zoomYearIsSet = (y: number | null): y is number => y != null;

/** 띠 덩어리 높이(px) — 데스크톱 독이 구도 영역 아래를 이만큼 비운다. 보일 것이 없으면 한 줄. */
export function stripBlockHeight(n: number, tall: boolean, opts: { lane?: boolean; extras?: boolean } = {}): number {
  const tier = stripTier(n, STRIP_SPARSE_MAX, STRIP_DENSE_MIN);
  if (tier === "none" && !opts.extras) return TABLE_ROW_H + GAP.inner * 2;
  const plotH = tall ? STRIP_PLOT_H_FULL : tier === "sparse" || tier === "none" ? STRIP_PLOT_H_SPARSE : STRIP_PLOT_H;
  return STRIP_INDEX_H + plotH + STRIP_AXIS_H + (opts.lane ? STRIP_LANE_H : 0) + TABLE_ROW_H + GAP.inner * 2;
}

/** 폭을 재는 상자 — SSR·그림 뜨기(width prop)면 그 값을 쓴다. */
function useWidth(fixed?: number): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [w, setW] = useState(fixed ?? 0);
  useLayoutEffect(() => {
    if (fixed != null) return;
    const el = ref.current;
    if (!el) return;
    const read = () => setW(el.clientWidth);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fixed]);
  return [ref, fixed ?? w];
}

export function StarlightStrip({
  self, lines, now, rOf, rulerFrom, cohort, readId, cameFromId, onRead, onGo, tall = false, reduced, variant, onGeom, width: fixedW,
  defaultZoomYear = null, foundations = null, foundationTotal = 0, peers = null, peerTotal = 0, onCollect, defaultOut = null, defaultPeers = null,
}: {
  self: StripSelf;
  /** 서재 안 관계(점화 집합 — 하중 1홉). */
  lines: StripLine[];
  /** 오늘(t 값) — 띠 오른쪽 끝. */
  now: number;
  /** 하늘 시간 자(makeRadialScale(지평선 없음).radius) — 가로 자의 바탕. */
  rOf: (t: number) => number;
  /** 하늘 시간 자가 시작하는 해(서재의 가장 이른 해) — 그보다 오래된 서재 밖 토대는 왼쪽 띠에 모은다. */
  rulerFrom: number;
  /** 해마다 동년 중앙값(서재가 인용한 그해 논문들의 인용 수 중앙값) — 없으면 선을 그리지 않는다. */
  cohort?: Record<number, number> | null;
  readId: string | null;
  /** 방금 떠나온 별(가 보기 전의 별) — 그 선에 표시. */
  cameFromId: string | null;
  onRead: (id: string | null) => void;
  onGo: (id: string) => void;
  /** 시트 full — 그림을 두 배 높이로. */
  tall?: boolean;
  reduced: boolean;
  variant: "sheet" | "dock";
  onGeom?: (g: StripGeom | null) => void;
  /** 그림 뜨기·SSR용 고정 폭(px). 없으면 상자 폭을 잰다. */
  width?: number;
  /** 처음부터 펼쳐 둘 해(그림 뜨기·딥링크용). */
  defaultZoomYear?: number | null;
  /** 서재 밖 토대(/api/papers/[id]/strip-extras) — null이면 아직 못 받았다. */
  foundations?: StripFoundation[] | null;
  foundationTotal?: number;
  /** 같은 빛 — 지도에 있는 서재 논문으로 풀어 둔 것. */
  peers?: StripPeerLine[] | null;
  peerTotal?: number;
  /** `+ 수집` — 성공하면 true. */
  onCollect?: (f: StripFoundation) => Promise<boolean>;
  /** 덧붙임 겹의 처음 상태(그림 뜨기용) — null이면 기본 규칙. */
  defaultOut?: boolean | null;
  defaultPeers?: boolean | null;
}) {
  const [boxRef, width] = useWidth(fixedW);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tier: StripTier = stripTier(lines.length, STRIP_SPARSE_MAX, STRIP_DENSE_MIN);
  const sum = useMemo(() => stripSummary(lines, self.t, now), [lines, self.t, now]);

  // 덧붙임 겹 — 기본: 서재 안 관계가 드물면(3편 미만) 서재 밖 토대를, 서재 안 후속이 없으면(또는 관계가 없으면) 같은 빛을 켠다.
  const [showOut, setShowOut] = useState<boolean | null>(defaultOut);
  const [showPeers, setShowPeers] = useState<boolean | null>(defaultPeers);
  const outOn = (showOut ?? lines.length < STRIP_SPARSE_MAX) && (foundations?.length ?? 0) > 0;
  const peersOn = (showPeers ?? (sum.future === 0 || lines.length === 0)) && (peers?.length ?? 0) > 0;
  const [collectState, setCollectState] = useState<Record<string, "queued" | "failed">>({});
  const foundById = useMemo(() => new Map((foundations ?? []).map((f) => [outId(f), f])), [foundations]);
  const outRank = useMemo(() => new Map((foundations ?? []).map((f, i) => [outId(f), i])), [foundations]);
  const outLines = useMemo((): StripLine[] => (outOn ? (foundations ?? []) : [])
    .filter((f) => f.year != null)
    .map((f) => ({ id: outId(f), t: f.year! + 0.5, c: f.citationCount, kind: "out" as const, grade: 0, label: shortTitle(f.title ?? f.s2Id), hue: WHITE })),
  [outOn, foundations]);
  const bandLines = useMemo(() => outLines.filter((l) => l.t < rulerFrom), [outLines, rulerFrom]);
  const timeLines = useMemo(() => [...lines, ...outLines.filter((l) => l.t >= rulerFrom)], [lines, outLines, rulerFrom]);
  const hasContent = lines.length > 0 || outOn || peersOn;
  const shapeTier: StripTier = tier === "none" ? "sparse" : tier;
  const plotH = tall ? STRIP_PLOT_H_FULL : shapeTier === "sparse" ? STRIP_PLOT_H_SPARSE : STRIP_PLOT_H;

  // 연도 펼치기 — 기간을 STRIP_ZOOM_MS 동안 옮긴다(가로만 바뀐다). 움직임 줄이기면 즉시.
  const [zoomYear, setZoomYear] = useState<number | null>(defaultZoomYear);
  const full = useMemo(() => fullWindow(timeLines, self.t, now), [timeLines, self.t, now]);
  const target = zoomYear != null ? yearWindow(zoomYear, now) : full;
  const [win, setWin] = useState<StripWindow>(target);
  const winRef = useRef(win);
  winRef.current = win;
  useEffect(() => {
    const from = winRef.current;
    if (reduced || (from.from === target.from && from.to === target.to)) { setWin(target); return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (now2: number) => {
      const u = Math.min(1, (now2 - t0) / STRIP_ZOOM_MS);
      setWin(lerpWindow(from, target, EASE_STANDARD(u)));
      if (u < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.from, target.to, reduced]);

  const zoomed = zoomYear != null;
  const hasBand = !zoomed && bandLines.length > 0;
  const x0 = STRIP_GUTTER_W, x1 = Math.max(x0 + 1, width - STRIP_EDGE_W);
  const tx0 = hasBand ? x0 + STRIP_BAND_W : x0;
  const bandX = x0 + STRIP_BAND_W / 2;
  const plotTop = STRIP_INDEX_H, base = STRIP_INDEX_H + plotH - GAP.inner / 2, stemTop = plotTop + FS_BADGE + GAP.inner;
  const axisY = STRIP_INDEX_H + plotH;
  const laneY = axisY + STRIP_AXIS_H;
  const svgH = laneY + (peersOn ? STRIP_LANE_H : 0);
  const shown = useMemo(() => timeLines.filter((l) => l.t >= win.from - 1e-9 && l.t <= win.to + 1e-9), [timeLines, win]);
  // 같은 빛도 가로 자의 밀도에 넣는다 — 몰린 달(대개 올해)이 넓어져야 동그라미를 하나씩 짚을 수 있다.
  const peerShown = useMemo(() => (peersOn ? (peers ?? []) : []).filter((p) => !zoomYearIsSet(zoomYear) || (p.t >= win.from - 1e-9 && p.t <= win.to + 1e-9)), [peersOn, peers, zoomYear, win]);
  const xOf = useMemo(() => stripTimeScale([...shown, ...peerShown], win, tx0, x1, rOf, STRIP_DENSITY_GAIN), [shown, peerShown, win, tx0, x1, rOf]);
  const peerXs = useMemo(() => lineXs(peerShown.map((p) => ({ id: p.id, t: p.t, c: p.shared, kind: "desc" as const, grade: 0, label: p.label, hue: p.hue })), xOf), [peerShown, xOf]);
  const yOf = (frac: number) => base - frac * (base - stemTop);
  const inLib = useMemo(() => shown.filter((l) => l.kind !== "out"), [shown]);
  // 펼친 해는 그 해의 선 수로 단계를 다시 고른다 — 펼치는 뜻이 "그 해의 선을 다 읽게"라서(빽빽한 72편도 한 해는 보통·드묾).
  const viewTier: StripTier = zoomed ? stripTier(inLib.length, STRIP_SPARSE_MAX, STRIP_DENSE_MIN) : tier;
  const xsLine = useMemo(() => lineXs(shown, xOf), [shown, xOf]);
  const groups = useMemo(() => groupLines(
    [...shown, ...(hasBand ? bandLines : [])],
    (l) => (l.t < rulerFrom ? bandX : xsLine.get(l.id) ?? xOf(l.t)),
    STRIP_BLEND_DX,
  ), [shown, hasBand, bandLines, rulerFrom, bandX, xsLine, xOf]);
  const strong = useMemo(() => emphasizedIds(inLib, viewTier, STRIP_DENSE_TOP_K), [inLib, viewTier]);
  // 꼭지 바깥 번짐 — 앵커 색마다 방사 그라데이션 하나(지도 ③ 바깥 번짐처럼 hue 그대로 → 0). id는 띠마다 따로.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const glowId = (hue: string) => `${uid}g${hue.replace(/[^a-zA-Z0-9]/g, "")}`;
  const glowHues = useMemo(() => [...new Set([self.hue, ...inLib.map((l) => l.hue), ...peerShown.map((p) => p.hue)])], [self.hue, inLib, peerShown]);
  const restX = self.t >= win.from && self.t <= win.to ? xOf(self.t) : null;
  const peerX = (p: StripPeerLine) => peerXs.get(p.id) ?? xOf(p.t);

  // 캔버스에 자리 알리기(빛실이 닿는 x — 서재 별만: 관계·같은 빛). el은 매 프레임 사각형을 다시 잰다 — 시트가 오르내려도 따라간다.
  useLayoutEffect(() => {
    if (!onGeom || !svgRef.current || width <= 0) return;
    const xs = new Map<string, number>();
    for (const g of groups) for (const l of g.lines) if (l.kind !== "out") xs.set(l.id, g.x);
    for (const p of peerShown) xs.set(p.id, peerX(p));
    onGeom({ el: svgRef.current, xs, restX });
    return () => onGeom(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onGeom, groups, restX, width, peerShown]);

  const readLine = readId ? lines.find((l) => l.id === readId) ?? null : null;
  const readOut = readId ? foundById.get(readId) ?? null : null;
  const readPeer = readId ? (peers ?? []).find((p) => p.id === readId) ?? null : null;
  const readGroup = readId ? groups.find((g) => g.lines.some((l) => l.id === readId)) ?? null : null;

  // ── 손 ──────────────────────────────────────────────────────────────────────
  type Zone = "plot" | "axis" | "lane";
  const press = useRef<{ x: number; y: number; zone: Zone } | null>(null);
  const local = (e: React.PointerEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const zoneOf = (y: number): Zone => (y <= axisY ? "plot" : y <= laneY || !peersOn ? "axis" : "lane");
  const readAt = (x: number, zone: Zone) => {
    if (zone === "lane") {
      let best: StripPeerLine | null = null, bd = Infinity;
      for (const p of peerShown) { const d = Math.abs(peerX(p) - x); if (d < bd) { bd = d; best = p; } }
      if (best && best.id !== readId) onRead(best.id);
      return;
    }
    const g = nearestGroup(groups, x);
    if (!g) return;
    const id = g.lines.length > 1 && readGroup === g && readId ? readId : g.top.id;
    if (id !== readId) onRead(id);
  };
  const onDown = (e: React.PointerEvent) => {
    const p = local(e);
    const zone = zoneOf(p.y);
    press.current = { ...p, zone };
    if (zone !== "axis") {
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      readAt(p.x, zone);
    }
  };
  const onMove = (e: React.PointerEvent) => {
    const p = local(e);
    if (press.current && press.current.zone !== "axis") { readAt(p.x, press.current.zone); return; }
    if (!press.current && e.pointerType === "mouse") { const z = zoneOf(p.y); if (z !== "axis") readAt(p.x, z); } // 마우스는 올리기만 해도 읽는다
  };
  const onUp = (e: React.PointerEvent) => {
    const pr = press.current;
    press.current = null;
    if (!pr || pr.zone !== "axis") return;
    const p = local(e);
    if (Math.hypot(p.x - pr.x, p.y - pr.y) > GAP.inner) return; // 끌기는 탭이 아니다
    if (zoomed) { setZoomYear(null); return; }
    // 누른 x가 든 해 — 그 해에 서재 안 선이 있을 때만 펼친다.
    let pick: number | null = null;
    for (const y of yearsIn(win)) if (p.x >= xOf(y) - 1 && (y + 1 >= win.to || p.x < xOf(y + 1))) pick = y;
    if (pick != null && (yearCounts(lines, yearWindow(pick, now)).get(pick) ?? 0) > 0) setZoomYear(pick);
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (groups.length === 0) return;
    const i = readGroup ? groups.indexOf(readGroup) : -1;
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const j = i < 0 ? (e.key === "ArrowRight" ? 0 : groups.length - 1) : Math.max(0, Math.min(groups.length - 1, i + (e.key === "ArrowRight" ? 1 : -1)));
      onRead(groups[j].top.id);
    } else if (e.key === "Enter" && readId && !readOut) {
      e.preventDefault();
      onGo(readId);
    }
  };

  // ── 글자 배치 ──────────────────────────────────────────────────────────────
  const capY = (l: StripLine) => {
    const f = logFrac(l.c, STRIP_LOG_TOP);
    return f == null ? base - GAP.inner : Math.min(yOf(f), base - GAP.inner / 2);
  };
  const labelText = (g: StripGroup) => {
    const name = g.lines.length > 1 ? `${g.top.label} 외 ${g.lines.length - 1}` : g.top.label;
    if (g.kind === "out") return `${name} · 서재 ${foundById.get(g.top.id)?.sharedBy ?? 0}편`;
    return viewTier === "sparse" ? `${name} · ${Math.floor(g.top.t)}` : name;
  };
  const restLabel = `이 논문 ${self.c != null ? fmt(self.c) : "인용 수 없음"}`;
  // 이 논문이 어느 앵커인지 — 이름을 그 앵커의 빛 색으로 붙인다(11-14 사용자 "선택한 논문도 어떤 앵커에 속하는지").
  const restAnchor = ` · ${anchorNameOf(self.anchor)}`;
  const restBox = restX != null ? (() => {
    const w = approxTextW(restLabel + restAnchor, FS_BADGE);
    const left = restX + w + GAP.inner > x1 ? Math.max(0, restX - w - GAP.inner / 2) : restX + GAP.inner / 2;
    return { x0: left, x1: left + w, y0: plotTop, y1: plotTop + FS_BADGE + 2, left };
  })() : null;
  // 동년 중앙값(계단) — 해마다 서재가 인용한 그해 논문들의 인용 수 중앙값. 이 선보다 위면 나이에 비해 많이 인용된 논문이다.
  const cohortSegs = useMemo(() => {
    if (!cohort) return [];
    const segs: { a: number; b: number; y: number }[] = [];
    for (let y = Math.floor(win.from); y < win.to; y++) {
      const m = cohort[y];
      const f = m == null ? null : logFrac(m, STRIP_LOG_TOP);
      if (f == null) continue;
      segs.push({ a: xOf(Math.max(y, win.from)), b: xOf(Math.min(y + 1, win.to)), y: yOf(f) });
    }
    return segs;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cohort, win, xOf, base, stemTop]);
  const cohortPath = cohortSegs.length ? cohortSegs.map((s) => `M ${s.a.toFixed(1)} ${s.y.toFixed(1)} H ${s.b.toFixed(1)}`).join(" ") : null;
  const cohortLabel = "동년 중앙값";
  // 이름은 계단 왼쪽 끝에 — 오른쪽 끝은 "이 논문"·미래 쪽 괄호와 자리를 다툰다.
  const cohortBox = cohortSegs.length ? (() => {
    const s = cohortSegs[0], w = approxTextW(cohortLabel, FS_BADGE);
    return { x0: s.a + 2, x1: s.a + 2 + w, y0: s.y - FS_BADGE - 3, y1: s.y - 3 };
  })() : null;
  // 그림 위 한 줄 범례 — 굵은 선(빽빽할 때) · 점선(서재 밖 토대). 왼쪽이 "이 논문" 글자와 겹치면 오른쪽 끝으로.
  const legendParts = [
    viewTier === "dense" ? `굵은 선 = 가장 깊이 이어진 ${STRIP_DENSE_TOP_K}편` : null,
    outOn ? "점선 = 서재 밖 토대" : null,
  ].filter(Boolean);
  const legend = legendParts.length ? legendParts.join(" · ") : null;
  // 자리: 왼쪽 위 → 오른쪽 위 → (둘 다 "이 논문" 글자와 겹치면) 왼쪽 한 줄 아래.
  const legendBox = legend ? (() => {
    const w = approxTextW(legend, FS_BADGE), h = FS_BADGE + 2;
    const opts = [
      { x0: x0 + GAP.inner / 2, x1: x0 + GAP.inner / 2 + w, y0: plotTop, y1: plotTop + h },
      { x0: x1 - 2 - w, x1: x1 - 2, y0: plotTop, y1: plotTop + h },
    ];
    const clash = (b: LabelBox) => !!restBox && b.x0 < restBox.x1 && b.x1 > restBox.x0;
    return opts.find((b) => !clash(b)) ?? { ...opts[0], y0: plotTop + h, y1: plotTop + h * 2 };
  })() : null;
  const placed = useMemo(() => {
    const inGroups = groups.filter((g) => g.kind !== "out");
    const outGroups = groups.filter((g) => g.kind === "out");
    const outRankOf = (g: StripGroup) => Math.min(...g.lines.map((l) => outRank.get(l.id) ?? Infinity));
    const outCands = [...outGroups]
      .sort((a, b) => Number(b.lines.some((l) => l.id === readId)) - Number(a.lines.some((l) => l.id === readId)) || outRankOf(a) - outRankOf(b))
      .slice(0, STRIP_OUT_LABELS + (outGroups.some((g) => g.lines.some((l) => l.id === readId)) ? 1 : 0));
    const cands = [...labelCandidates(inGroups, viewTier, STRIP_DENSE_TOP_K, readId, cameFromId), ...outCands];
    const readFirst = cands.sort((a, b) => Number(b === readGroup) - Number(a === readGroup));
    // 선 끝이 막히면 위로 올려도 된다(그림 위쪽은 대개 비어 있다 — 펼친 해의 이름이 다 붙게). 위가 막히면 선 옆으로 내린다.
    const asks: LabelAsk[] = readFirst.map((g) => ({
      key: g.top.id, x: g.x, y: capY(g.top) - 2, w: approxTextW(labelText(g), FS_BADGE), h: FS_BADGE, yMin: plotTop + FS_BADGE, yMax: base - 2,
    }));
    const blocked = [restBox, legendBox, cohortBox].filter((b): b is NonNullable<typeof b> => b != null);
    return placeStripLabels(asks, { x0: 0, x1: width, y0: plotTop, y1: base }, blocked);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, viewTier, readId, cameFromId, width, base, restX, cohortSegs, legend, outRank]);
  const placedByKey = new Map(placed.map((p) => [p.key, p]));

  // ── 연도 줄 ────────────────────────────────────────────────────────────────
  const counts = useMemo(() => yearCounts(lines, win), [lines, win]);
  const axisTicks: ReactNode[] = [];
  if (!zoomed) {
    let lastRight = -Infinity;
    if (hasBand) {
      const text = `${rulerFrom} 이전`;
      axisTicks.push(<text key="band" x={x0} y={axisY + FS_BADGE + 2} fontSize={FS_BADGE} fill="var(--muted)">{text}</text>);
      lastRight = x0 + approxTextW(text, FS_BADGE);
    }
    for (const y of yearsIn(win)) {
      const x = xOf(y);
      const n = counts.get(y) ?? 0;
      const text = tier === "dense" && n > 0 ? `${y} · ${n}` : String(y);
      const w = approxTextW(text, FS_BADGE);
      axisTicks.push(<line key={`t${y}`} x1={x} y1={axisY} x2={x} y2={axisY + GAP.inner / 2} stroke="var(--muted)" />);
      if (x + 2 > lastRight + GAP.inner / 2 && x + 2 + w < x1 + STRIP_EDGE_W / 2) {
        axisTicks.push(<text key={`y${y}`} x={x + 2} y={axisY + FS_BADGE + 2} fontSize={FS_BADGE} fill="var(--muted)">{text}</text>);
        lastRight = x + 2 + w;
      }
    }
  } else {
    const y = zoomYear!;
    axisTicks.push(<text key="zy" x={x0} y={axisY + FS_BADGE + 2} fontSize={FS_BADGE} fill="var(--text)" fontWeight={600}>{`${y}년`}</text>);
    let lastRight = x0 + approxTextW(`${y}년`, FS_BADGE);
    for (let m = 1; m <= 12; m++) {
      const t = y + (m - 1) / 12;
      if (t > win.to) break;
      const x = xOf(t);
      axisTicks.push(<line key={`m${m}`} x1={x} y1={axisY} x2={x} y2={axisY + GAP.inner / 2} stroke="var(--muted)" />);
      const text = `${m}월`;
      const w = approxTextW(text, FS_BADGE);
      if (x + 2 > lastRight + GAP.inner / 2 && x + 2 + w < x1 + STRIP_EDGE_W / 2) {
        axisTicks.push(<text key={`ml${m}`} x={x + 2} y={axisY + FS_BADGE + 2} fontSize={FS_BADGE} fill="var(--muted)">{text}</text>);
        lastRight = x + 2 + w;
      }
    }
  }
  const nowLabelW = approxTextW("지금", FS_BADGE);

  // ── 같은 빛 줄 — 동그라미 + 가장 무겁게 공유한 몇 편의 이름 ─────────────────────────────
  const peerLabels = useMemo(() => {
    if (!peersOn) return [] as { id: string; x: number; text: string; anchor: "start" | "end" }[];
    const byWeight = [...peerShown].sort((a, b) => Number(b.id === readId) - Number(a.id === readId) || b.shared - a.shared);
    // 동그라미 자리는 막는다(이름이 다른 동그라미를 덮지 않게). 오른쪽 → 왼쪽 순으로 자리를 본다.
    const r = 5;
    const taken: LabelBox[] = [{ x0: 0, x1: x0, y0: laneY, y1: laneY + STRIP_LANE_H }, ...peerShown.map((p) => ({ x0: peerX(p) - r, x1: peerX(p) + r, y0: laneY, y1: laneY + STRIP_LANE_H }))];
    const out: { id: string; x: number; text: string; anchor: "start" | "end" }[] = [];
    for (const p of byWeight.slice(0, STRIP_PEER_LABELS + (byWeight[0]?.id === readId ? 1 : 0))) {
      const text = `${shortTitle(p.label, 18)} · 공유 ${p.shared}`;
      const w = approxTextW(text, FS_BADGE), px = peerX(p);
      const self0 = (o: LabelBox) => o.x0 === px - r && o.x1 === px + r;
      for (const anchor of ["start", "end"] as const) {
        const x = anchor === "start" ? px + r + 2 : px - r - 2;
        const b = { x0: anchor === "start" ? x : x - w, x1: anchor === "start" ? x + w : x, y0: laneY, y1: laneY + STRIP_LANE_H };
        if (b.x0 < x0 || b.x1 > width || taken.some((o) => !self0(o) && b.x0 < o.x1 && b.x1 > o.x0)) continue;
        taken.push(b);
        out.push({ id: p.id, x, text, anchor });
        break;
      }
    }
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peersOn, peerShown, readId, width, laneY, xOf]);

  // ── 세로 눈금(인용 수) ────────────────────────────────────────────────────────
  const logTicks: [number, string][] = shapeTier === "sparse" && !tall
    ? [[1, "1"], [100, "100"], [10000, "1만"]]
    : [[1, "1"], [10, "10"], [100, "100"], [1000, "1천"], [10000, "1만"], [100000, "10만"]];

  // ── 읽기 줄 ────────────────────────────────────────────────────────────────
  const linkBtn: React.CSSProperties = {
    background: "none", border: "none", padding: `0 ${GAP.inner / 2}px`, cursor: "pointer", color: "var(--link)",
    fontSize: FS[0], whiteSpace: "nowrap", minHeight: TABLE_ROW_H, touchAction: "manipulation",
  };
  const chip = (on: boolean): React.CSSProperties => ({
    background: "none", border: `1px solid ${on ? "var(--muted)" : "var(--border)"}`, borderRadius: GAP.inner, cursor: "pointer",
    color: on ? "var(--text)" : "var(--muted)", fontSize: FS_BADGE, padding: `${GAP.inner / 4}px ${GAP.inner}px`, whiteSpace: "nowrap",
    flex: "0 0 auto", touchAction: "manipulation",
  });
  const ellipsis: React.CSSProperties = { flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  const collect = (f: StripFoundation) => {
    if (!onCollect) return;
    setCollectState((s) => ({ ...s, [f.s2Id]: "queued" }));
    onCollect(f).then((ok) => { if (!ok) setCollectState((s) => ({ ...s, [f.s2Id]: "failed" })); });
  };
  const readout = (() => {
    if (readOut) {
      const st = collectState[readOut.s2Id];
      // 수집 입구와 같은 규칙(collect-rule — 2026-11-25: 공개 PDF가 없어도 S2 신원으로 서지만 있는 논문으로 들인다 · 글자가 갈래를 말한다).
      const can = canCollect(readOut) && !!onCollect;
      const how = collectLabel(readOut);
      return (
        <>
          <span style={{ color: "var(--muted)", fontSize: FS_BADGE, flex: "0 0 auto" }}>서재 밖</span>
          <span style={ellipsis}>
            <b>{readOut.title ?? readOut.s2Id}</b>{readOut.year != null ? ` · ${readOut.year}` : ""} · {readOut.citationCount != null ? `인용 ${fmt(readOut.citationCount)}` : "인용 수 없음"} · 서재 {readOut.sharedBy}편이 인용
          </span>
          {st === "queued" ? <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}>수집 요청됨</span>
            : st === "failed" ? <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}>수집 실패</span>
            : can ? <button type="button" onClick={() => collect(readOut)} style={{ ...linkBtn, color: GOLD }} title={how.title}>{how.label}</button>
            : null}
        </>
      );
    }
    if (readPeer) {
      return (
        <>
          <span style={{ color: "var(--muted)", fontSize: FS_BADGE, flex: "0 0 auto" }} title="서로 인용하지 않지만 같은 참고문헌 위에 선 서재 논문">같은 빛</span>
          <span style={ellipsis}><b>{readPeer.label}</b> <AnchorTag hue={readPeer.hue} name={anchorNameOf(readPeer.anchor)} /> · {monthLabel(readPeer.t)} · 흔하지 않은 참고문헌 {readPeer.shared}개 공유</span>
          <button type="button" onClick={() => onGo(readPeer.id)} style={linkBtn} title="망원경을 이 별로 — 하늘은 돌지 않고 옮기고 맞춘다">가 보기 →</button>
        </>
      );
    }
    if (readLine) {
      const role = readLine.kind === "anc" ? "이 논문이 인용" : "이 논문을 인용";
      const peer = cohort?.[Math.floor(readLine.t)];
      const cite = readLine.c != null ? `인용 ${fmt(readLine.c)}${peer != null ? ` (동년 중앙값 ${fmt(Math.round(peer))})` : ""}` : "인용 수 없음";
      return (
        <>
          <span style={{ color: readLine.kind === "anc" ? GOLD : TEAL, fontSize: FS_BADGE, flex: "0 0 auto" }}>{role}</span>
          <span style={ellipsis}>
            <b>{readLine.label}</b> <AnchorTag hue={readLine.hue} name={anchorNameOf(readLine.anchor)} /> · {monthLabel(readLine.t)} · {cite}{readLine.id === cameFromId ? " · 방금 온 별" : ""}
          </span>
          <button type="button" onClick={() => onGo(readLine.id)} style={linkBtn} title="망원경을 이 별로 — 하늘은 돌지 않고 옮기고 맞춘다">가 보기 →</button>
        </>
      );
    }
    const parts: string[] = [];
    if (zoomed) parts.push(`${zoomYear}년만 · ${counts.get(zoomYear!) ?? 0}편`);
    else if (lines.length === 0) parts.push("이 서재 안에서 이어진 별 없음", `전체 인용 ${self.c != null ? fmt(self.c) : "없음"}`);
    else if (sum.future === 0 && sum.past > 0) parts.push(`과거 쪽 ${sum.past}편`, "미래 쪽 · 서재 안에서 아직 이 빛을 받은 논문 없음", `발표 ${sum.monthsSince}개월`, `전체 인용 ${self.c != null ? fmt(self.c) : "없음"}`);
    else if (sum.past === 0 && sum.future > 0) parts.push("과거 쪽 · 서재 안에 이 논문이 인용한 논문 없음", `미래 쪽 ${sum.future}편`);
    else parts.push(`과거 쪽 ${sum.past}편`, `미래 쪽 ${sum.future}편`);
    if (!zoomed && tier === "dense" && sum.peakYear != null) parts.push(`${sum.peakYear}년에 가장 많음 ${sum.peakCount}편`);
    const hint = zoomed ? null : tier === "dense" ? "연도를 누르면 그 해를 펼칩니다" : lines.length > 0 ? "선을 짚으면 그 별이 빛납니다" : null;
    return (
      <span style={ellipsis}>
        {parts.join(" · ")}
        {hint && <span style={{ color: "var(--muted)" }}> · {hint}</span>}
      </span>
    );
  })();
  const chips = (
    <>
      {zoomed && <button type="button" onClick={() => setZoomYear(null)} style={linkBtn}>전체 기간</button>}
      {foundationTotal > 0 && (
        <button type="button" onClick={() => setShowOut(!outOn)} style={chip(outOn)} aria-pressed={outOn}
          title={`서재 밖 토대 — 이 논문이 인용했고 서재 여러 편이 같이 인용하는데 서재에 없는 논문(상위 ${foundations?.length ?? 0}편까지 그림)`}>
          서재 밖 {foundationTotal}
        </button>
      )}
      {peerTotal > 0 && (
        <button type="button" onClick={() => setShowPeers(!peersOn)} style={chip(peersOn)} aria-pressed={peersOn}
          title="같은 빛 — 서로 인용하지 않지만 흔하지 않은 같은 참고문헌 위에 선 서재 논문">
          같은 빛 {peerTotal}
        </button>
      )}
    </>
  );

  const rowStyle: React.CSSProperties = {
    display: "flex", alignItems: "center", gap: GAP.inner, minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner * 2}px`,
    fontSize: FS[0], color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden",
  };
  if (!hasContent) {
    return (
      <div ref={boxRef} style={{ padding: `${GAP.inner}px 0`, color: "var(--muted)" }}>
        <div style={rowStyle}>
          <span style={{ ...ellipsis, color: "var(--muted)" }}>이 서재 안에서 이어진 별 없음 · 전체 인용 {self.c != null ? fmt(self.c) : "없음"}</span>
          {chips}
        </div>
      </div>
    );
  }

  const ariaSummary = `별빛 띠 — 과거 쪽 ${sum.past}편, 미래 쪽 ${sum.future}편. 가로는 발표 시기, 세로는 인용 수.`;
  return (
    <div ref={boxRef} style={{ padding: `${GAP.inner / 2}px 0 ${GAP.inner / 2}px`, color: "var(--text)" }}>
      {width > 0 && (
        <svg
          ref={svgRef}
          width={width}
          height={svgH}
          role="img"
          aria-label={ariaSummary}
          tabIndex={variant === "dock" ? 0 : -1}
          onKeyDown={onKey}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={() => { press.current = null; }}
          style={{ display: "block", touchAction: "none", cursor: "crosshair", outline: "none" }}
        >
          <defs>
            {glowHues.map((h) => (
              <radialGradient key={h} id={glowId(h)}>
                <stop offset="0" stopColor={h} stopOpacity={STRIP_STAR_GLOW_ALPHA} />
                <stop offset="1" stopColor={h} stopOpacity={0} />
              </radialGradient>
            ))}
          </defs>
          {/* 세로 눈금 */}
          {logTicks.map(([v, lb]) => {
            const y = yOf(logFrac(v, STRIP_LOG_TOP) ?? 0);
            return (
              <g key={lb}>
                <line x1={x0} y1={y} x2={x1} y2={y} stroke="var(--muted)" strokeOpacity={0.12} />
                <text x={x0 - GAP.inner / 2} y={y + FS_BADGE / 3} fontSize={FS_BADGE} fill="var(--muted)" textAnchor="end">{lb}</text>
              </g>
            );
          })}
          <line x1={x0} y1={base} x2={x1} y2={base} stroke="var(--muted)" strokeOpacity={0.45} />
          {hasBand && <line x1={tx0 - 1} y1={plotTop} x2={tx0 - 1} y2={base} stroke="var(--muted)" strokeOpacity={0.35} strokeDasharray="2 3" />}
          {/* 지금 */}
          {!zoomed || win.to >= now - 1e-6 ? (
            <>
              <line x1={x1} y1={plotTop} x2={x1} y2={base} stroke="var(--muted)" strokeOpacity={0.35} strokeDasharray="2 3" />
              <text x={x1 + STRIP_EDGE_W - nowLabelW - 2} y={axisY + FS_BADGE + 2} fontSize={FS_BADGE} fill="var(--muted)">지금</text>
            </>
          ) : null}
          {/* 동년 중앙값 */}
          {cohortPath && <path d={cohortPath} fill="none" stroke="var(--muted)" strokeOpacity={0.6} strokeWidth={1.2} strokeDasharray="4 3" />}
          {cohortBox && <text x={cohortBox.x0} y={cohortBox.y1} fontSize={FS_BADGE} fill="var(--muted)">{cohortLabel}</text>}
          {legend && legendBox && <text x={legendBox.x0} y={legendBox.y1 - 2} fontSize={FS_BADGE} fill="var(--muted)">{legend}</text>}
          {/* 아직 받은 논문이 없는 미래 쪽 — 그 빈 폭이 발표 뒤 흐른 실제 시간 */}
          {!zoomed && restX != null && sum.future === 0 && sum.past > 0 && x1 - restX > GAP.block && (
            <g>
              <path d={`M ${restX + GAP.inner / 2} ${base - GAP.inner} V ${base - GAP.inner * 1.75} H ${x1 - 2} V ${base - GAP.inner}`} fill="none" stroke={TEAL} strokeOpacity={0.75} strokeDasharray="4 3" />
              <text x={(restX + x1) / 2} y={base - GAP.inner * 2.25} fontSize={FS_BADGE} fill={TEAL} textAnchor="middle">{`${sum.monthsSince}개월`}</text>
            </g>
          )}
          {/* 선 */}
          {groups.map((g) => {
            const isRead = readGroup === g;
            const y = capY(g.top);
            if (g.kind === "out") {
              return (
                <g key={g.top.id} opacity={isRead ? 1 : 0.8}>
                  {isRead && <rect x={g.x - GAP.inner} y={plotTop} width={GAP.inner * 2} height={base - plotTop} fill={WHITE} fillOpacity={0.08} rx={2} />}
                  <line x1={g.x} y1={base} x2={g.x} y2={y} stroke="var(--muted)" strokeWidth={isRead ? 1.6 : 1.2} strokeDasharray="3 2" />
                  <circle cx={g.x} cy={y - 1.5} r={2.2} fill="none" stroke="var(--muted)" />
                </g>
              );
            }
            const col = g.kind === "anc" ? GOLD : TEAL;
            const emph = isRead || g.lines.some((l) => strong.has(l.id) || l.id === cameFromId);
            const grade = Math.max(...g.lines.map((l) => l.grade));
            return (
              <g key={g.top.id}>
                <g opacity={emph ? 1 : STRIP_FAINT_ALPHA}>
                  {isRead && <rect x={g.x - GAP.inner} y={plotTop} width={GAP.inner * 2} height={base - plotTop} fill={WHITE} fillOpacity={0.08} rx={2} />}
                  <line x1={g.x} y1={0} x2={g.x} y2={STRIP_INDEX_H - 2} stroke={col} strokeOpacity={0.85} />
                  <line x1={g.x} y1={base} x2={g.x} y2={y} stroke={col} strokeWidth={emph ? 1 + 0.6 * grade : 1} strokeDasharray={g.top.c == null ? "2 2" : undefined} />
                </g>
                {/* 꼭지 = 그 별의 앵커 빛 — 흐린 선도 색은 보이게(바깥 번짐만 뺀다). 인용 0·모름은 빈 동그라미(앵커 색). */}
                {g.top.c != null && g.top.c > 0
                  ? <StarCap x={g.x} y={y} hue={g.top.hue} glowId={emph ? glowId(g.top.hue) : null} />
                  : <circle cx={g.x} cy={y - 2} r={2.4} fill="none" stroke={starInks(g.top.hue).mid} />}
              </g>
            );
          })}
          {/* 이 논문 */}
          {restX != null && (
            <g>
              <line x1={restX} y1={plotTop} x2={restX} y2={base} stroke={WHITE} strokeOpacity={0.85} strokeWidth={1.2} />
              {(() => {
                const ry = self.c != null ? yOf(logFrac(self.c, STRIP_LOG_TOP) ?? 0) : base;
                return (
                  <>
                    <StarCap x={restX} y={ry} hue={self.hue} glowId={glowId(self.hue)} scale={STRIP_STAR_SELF_MUL} />
                    <circle cx={restX} cy={ry} r={STRIP_STAR_MID_R * STRIP_STAR_SELF_MUL + 2} fill="none" stroke={WHITE} strokeWidth={1.6} />
                  </>
                );
              })()}
              <line x1={restX} y1={0} x2={restX} y2={STRIP_INDEX_H} stroke={WHITE} strokeWidth={1.6} />
              {restBox && (
                <text x={restBox.left} y={plotTop + FS_BADGE} fontSize={FS_BADGE} fill={WHITE} fontWeight={700}>
                  {restLabel}<tspan fill={starInks(self.hue).mid} fontWeight={400}>{restAnchor}</tspan>
                </text>
              )}
            </g>
          )}
          {/* 이름 */}
          {groups.map((g) => {
            const p = placedByKey.get(g.top.id);
            if (!p) return null;
            const isRead = readGroup === g;
            const cameFrom = g.lines.some((l) => l.id === cameFromId);
            const col = g.kind === "anc" ? GOLD : g.kind === "desc" ? TEAL : "var(--muted)";
            // 올린 이름 — 선 끝에서 이름까지 점선(선 높이 = 인용 수라 실선으로 늘이지 않는다).
            const leaderTo = capY(g.top) - 3;
            return (
              <g key={`l${g.top.id}`}>
                {p.raised && leaderTo > p.y + 2 && (
                  <line x1={g.x} y1={p.y + 2} x2={g.x} y2={leaderTo} stroke={isRead ? WHITE : col} strokeOpacity={STRIP_FAINT_ALPHA} strokeDasharray="1 3" />
                )}
                <text x={p.x} y={p.y} textAnchor={p.anchor} fontSize={FS_BADGE} fill={isRead ? WHITE : col} fontWeight={isRead ? 700 : 400}
                  stroke="var(--bg)" strokeWidth={3} strokeOpacity={0.8} paintOrder="stroke">
                  {labelText(g)}{cameFrom ? " · 방금 온 별" : ""}
                </text>
              </g>
            );
          })}
          {/* 연도 줄 */}
          <rect x={0} y={axisY} width={width} height={STRIP_AXIS_H} fill="transparent" style={{ cursor: "pointer" }} />
          {axisTicks}
          {/* 같은 빛 줄 */}
          {peersOn && (
            <g>
              <text x={2} y={laneY + STRIP_LANE_H / 2 + FS_BADGE / 3} fontSize={FS_BADGE} fill="var(--muted)">같은 빛</text>
              <line x1={x0} y1={laneY + STRIP_LANE_H / 2} x2={x1} y2={laneY + STRIP_LANE_H / 2} stroke="var(--muted)" strokeOpacity={0.15} />
              {peerShown.map((p) => {
                // 같은 빛 = 꼭지와 같은 작은 별(잔여만 빈 고리 — 빈 고리가 두 뜻을 갖지 않게) · 읽는 별은 흰 고리
                const isRead = p.id === readId, cy = laneY + STRIP_LANE_H / 2;
                return (
                  <g key={p.id}>
                    <StarCap x={peerX(p)} y={cy} hue={p.hue} glowId={isRead ? glowId(p.hue) : null} />
                    {isRead && <circle cx={peerX(p)} cy={cy} r={STRIP_STAR_MID_R + 2} fill="none" stroke={WHITE} strokeWidth={1.4} />}
                  </g>
                );
              })}
              {peerLabels.map((l) => (
                <text key={`pl${l.id}`} x={l.x} y={laneY + STRIP_LANE_H / 2 + FS_BADGE / 3} textAnchor={l.anchor} fontSize={FS_BADGE} fill={l.id === readId ? WHITE : "var(--muted)"} fontWeight={l.id === readId ? 700 : 400}
                  stroke="var(--bg)" strokeWidth={3} strokeOpacity={0.8} paintOrder="stroke">{l.text}</text>
              ))}
            </g>
          )}
        </svg>
      )}
      <div aria-live="polite" style={rowStyle}>
        {readout}
        {chips}
      </div>
    </div>
  );
}

/** 폴드 peek — 시트 손잡이 띠 안의 줄무늬(관계 별들의 빛이 모인 자리). 손잡이 알약 근처(누르는 자리)는 비운다. 장식이라 누를 수 없다(손잡이가 받는다). */
export function StarlightBarcode({ self, lines, now, rOf, height, onGeom, width: fixedW }: {
  self: StripSelf; lines: StripLine[]; now: number; rOf: (t: number) => number; height: number;
  onGeom?: (g: StripGeom | null) => void; width?: number;
}) {
  const [boxRef, width] = useWidth(fixedW);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const win = useMemo(() => fullWindow(lines, self.t, now), [lines, self.t, now]);
  const x0 = STRIP_GUTTER_W, x1 = Math.max(x0 + 1, width - STRIP_EDGE_W);
  const xOf = useMemo(() => stripTimeScale(lines, win, x0, x1, rOf, STRIP_DENSITY_GAIN), [lines, win, x0, x1, rOf]);
  const groups = useMemo(() => {
    const xs = lineXs(lines, xOf);
    return groupLines(lines, (l) => xs.get(l.id) ?? xOf(l.t), STRIP_BLEND_DX);
  }, [lines, xOf]);
  const restX = xOf(self.t);
  const pill = { a: width / 2 - TOUCH_TARGET / 2 - GAP.inner, b: width / 2 + TOUCH_TARGET / 2 + GAP.inner };
  useLayoutEffect(() => {
    if (!onGeom || !svgRef.current || width <= 0) return;
    const xs = new Map<string, number>();
    for (const g of groups) for (const l of g.lines) xs.set(l.id, g.x);
    onGeom({ el: svgRef.current, xs, restX });
    return () => onGeom(null);
  }, [onGeom, groups, restX, width]);
  const tickH = height / 2;
  return (
    <div ref={boxRef} aria-hidden style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {width > 0 && (
        <svg ref={svgRef} width={width} height={height} style={{ display: "block" }}>
          {groups.map((g) => (g.x > pill.a && g.x < pill.b ? null : (
            <line key={g.top.id} x1={g.x} y1={GAP.inner / 2} x2={g.x} y2={GAP.inner / 2 + tickH} stroke={g.kind === "anc" ? GOLD : TEAL} strokeOpacity={0.8} strokeWidth={1.3} />
          )))}
          {(restX < pill.a || restX > pill.b) && <line x1={restX} y1={2} x2={restX} y2={GAP.inner / 2 + tickH + 2} stroke={WHITE} strokeWidth={1.8} />}
        </svg>
      )}
    </div>
  );
}
