"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceRadial, forceCollide, forceManyBody } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import {
  makeTimeToRadius, initialAngle, laneHue, R_MAX, convexHull,
  lineageChain, cohortSet, dimSet, fireLinkKind, LANE_HUE,
} from "@/graph/view3";
import { LANES } from "@/graph/lanes";
import { nodeRadius } from "@/graph/force-config";
import { LineageCard } from "./lineage-card";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

// 역할색: 조상 금(뿌리)·후손 청록(가지) — 분야 팔레트와 불겹침 유지(Multimodal은 #e07aa8로 재배정됨).
// 금은 이정표 제거(2026-07-13 동결)로 조상 전용이 됐다 — "금 = 영향의 과거 방향" 단일 의미.
const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", anc: "#ffd166", desc: "#4ececb" };
const RECEPTION_GLOW_MAX = 30;
const CACHE_KEY = "g3:coords";
const LAST_VISIT_KEY = "g3:lastVisit";
const FIRE_MS = 700; // 4악장 안무 총 길이 (스펙 §7)

// 악장별 등장 임계 + 페이드 폭 (하드 컷 금지 — 임계 후 짧은 구간 선형 알파, 추가요구 4)
const T_ANC = 0.15, T_DESC = 0.35, T_COHORT = 0.65, FADE = 0.15;
// 임계 t에서 시작해 FADE 구간 선형으로 0→1
const gate = (phase: number, t: number) => Math.max(0, Math.min(1, (phase - t) / FADE));

// 점화 흐름 대시 1선분을 그린다. linkCanvasObject(가중≥3)와 onRenderFramePre의 extraFireLinks(가중<3)가
// 같은 시각 언어를 쓰도록 유일한 그리기 본체 — 게이트(조상 0.15/후손 0.35)·offset(조상 −/후손 + 주기12)·
// 색·대시([6,6])·reduced-motion 시 offset 0을 여기서 일괄 결정. 게이트 0이면 그리지 않음.
function paintFireDash(
  ctx: CanvasRenderingContext2D,
  sx: number, sy: number, tx: number, ty: number,
  kind: "anc" | "desc", weight: number, globalScale: number,
  phase: number, reducedMotion: boolean,
) {
  const g = gate(phase, kind === "anc" ? T_ANC : T_DESC);
  if (g <= 0) return;
  const dir = kind === "anc" ? -1 : 1; // 조상 구심(offset 감소) · 후손 원심(증가)
  const offset = reducedMotion ? 0 : dir * (((performance.now() / 1000) * 8) % 12);
  ctx.save();
  ctx.globalAlpha = g;
  ctx.strokeStyle = kind === "anc" ? C.anc : C.desc;
  ctx.lineWidth = Math.max(0.7, weight / 2 + 0.6) / globalScale;
  ctx.setLineDash([6 / globalScale, 6 / globalScale]);
  ctx.lineDashOffset = offset / globalScale;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(tx, ty);
  ctx.stroke();
  ctx.restore();
}

export default function Graph3Client({ graph }: { graph: Graph2 }) {
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);
  const [selected, setSelected] = useState<G2Node | null>(null);
  // 클릭 안무 진행도(0→1). 캔버스 콜백에서만 읽히므로 state가 아닌 ref — 60fps setFirePhase 리렌더 제거.
  // 애니메이션 중 리페인트는 autoPauseRedraw={false}가 보장(선택 열림+비reduced일 때).
  const firePhaseRef = useRef(1);

  // 전역 도구 상태
  const [query, setQuery] = useState("");
  const [depth, setDepth] = useState(2);
  const [yearRange, setYearRange] = useState<[number, number] | null>(null); // 연대 브러시(선택 시 밴드 선명)
  const [laneFilter, setLaneFilter] = useState<string | null>(null); // 범례 필터(단일 분야 토글)

  // reduced-motion: 안무·흐름 대시 전체 스킵 판단에 재사용 (렌더의 autoPauseRedraw에도 필요해 상태로)
  const [reducedMotion] = useState(
    () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches,
  );

  // 성장 칩·신생 글로우: 읽기=초기화자 / 쓰기=useEffect 1회 (strict mode 이중 호출 안전 — C-2 검증 패턴)
  const [lastVisit] = useState<number>(() =>
    typeof window === "undefined" ? 0 : Number(localStorage.getItem(LAST_VISIT_KEY) ?? 0),
  );
  useEffect(() => {
    localStorage.setItem(LAST_VISIT_KEY, String(Date.now()));
  }, []);
  const growth = useMemo(() => {
    if (lastVisit === 0) return null;
    const papers = graph.nodes.filter((n) => n.kind === "paper" && n.createdAtMs > lastVisit).length;
    return papers > 0 ? { papers } : null;
  }, [graph, lastVisit]);

  const timeToRadius = useMemo(() => {
    const counts = new Map<number, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.t == null) continue;
      const y = Math.floor(n.t);
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return makeTimeToRadius(counts);
  }, [graph]);

  const fire = useMemo(() => {
    if (!selected) return null;
    const anc = new Set(lineageChain(selected.id, graph.links, "ancestors", 4).flat());
    const desc = new Set(lineageChain(selected.id, graph.links, "descendants", 4).flat());
    const cohort = cohortSet(selected.id, graph.nodes);
    const all = new Set<string>([selected.id, ...anc, ...desc]);
    // 점화 잉크 완전성: fire 집합은 전체 cites(가중 무관)로 잡히는데 상시 잉크는 renderData(가중≥3)만
    // 그린다 → 가중<3으로만 이어진 조상/후손은 노드만 켜지고 선이 없다. 그 누락분을 오버레이로 보충.
    // renderData와 동일 술어(cites·weight≥3)로 "이미 그려질 쌍"을 키셋 대조 → 없는 것만 extraFireLinks.
    const drawnPairs = new Set<string>();
    for (const l of graph.links) {
      if (l.type === "cites" && l.weight >= 3) drawnPairs.add(`${l.source}|${l.target}`);
    }
    const extraFireLinks: { sourceId: string; targetId: string; kind: "anc" | "desc"; weight: number }[] = [];
    for (const l of graph.links) {
      if (l.type !== "cites") continue;
      const kind = fireLinkKind(l.source, l.target, anc, desc, selected.id);
      if (!kind) continue;
      if (drawnPairs.has(`${l.source}|${l.target}`)) continue; // 이미 상시 잉크로 그려짐
      extraFireLinks.push({ sourceId: l.source, targetId: l.target, kind, weight: l.weight });
    }
    return { anc, desc, cohort, all, self: selected.id, extraFireLinks };
  }, [selected, graph]);

  // 클릭 안무 진행도: 700ms 동안 phase 증가(ref만 갱신, 리렌더 없음). autoPauseRedraw={false}가
  // 매 프레임 캔버스 자체 리페인트를 구동하므로 ref 값이 콜백에 반영된다.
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

  // 검색 시드 → k-홉 선명 집합 (C-2 그대로)
  const seeds = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return new Set<string>();
    return new Set(
      graph.nodes
        .filter((n) => n.title.toLowerCase().includes(q) || n.alias.toLowerCase().includes(q) || (n.org ?? "").toLowerCase() === q)
        .map((n) => n.id),
    );
  }, [graph, query]);
  const searchVisible = useMemo(() => dimSet(graph.nodes, graph.links, seeds, depth), [graph, seeds, depth]);
  const yearVisible = useMemo(() => {
    if (!yearRange) return null;
    const [lo, hi] = yearRange;
    return new Set(graph.nodes.filter((n) => n.t != null && n.t >= lo && n.t <= hi + 1).map((n) => n.id));
  }, [graph, yearRange]);
  const laneVisible = useMemo(() => {
    if (!laneFilter) return null;
    return new Set(graph.nodes.filter((n) => n.lane === laneFilter).map((n) => n.id));
  }, [graph, laneFilter]);
  // 도구 디밍 합성: 활성 도구들의 교집합이 선명(추가요구 7). 선택(fire) 활성 시 fire 디밍 우선 → 도구 무시.
  const toolVisible = useMemo(() => {
    const active = [searchVisible, yearVisible, laneVisible].filter((s): s is Set<string> => s !== null);
    if (active.length === 0) return null;
    let out = active[0];
    for (let i = 1; i < active.length; i++) out = new Set([...out].filter((id) => active[i].has(id)));
    return out;
  }, [searchVisible, yearVisible, laneVisible]);

  const cachedCoords = useMemo<Record<string, { x: number; y: number }>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}"); } catch { return {}; }
  }, []);

  const renderData = useMemo(
    () => ({
      nodes: graph.nodes.filter((n) => n.kind !== "concept"),
      links: graph.links.filter((l) => l.type === "cites" && l.weight >= 3).map((l) => ({ ...l })),
    }),
    [graph],
  );

  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    for (const n of graph.nodes as (G2Node & { x?: number; y?: number; fx?: number; fy?: number })[]) {
      const cached = cachedCoords[n.id];
      if (cached) {
        // 캐시된(기존) 노드는 고정 — 재방문 시 같은 자리(§8 멘탈맵 안정). 재정렬 액션이 캐시를 지우면 해제된다.
        n.x = cached.x; n.y = cached.y; n.fx = cached.x; n.fy = cached.y;
      } else if (n.kind === "paper" && n.t != null) {
        // 신규 노드만 자유 — 프런티어에서 안착(§7). 초기 위치만 지정.
        const r = timeToRadius(n.t) ?? R_MAX;
        const a = initialAngle(n.lane, n.id, LANES as unknown as string[]);
        n.x = Math.cos(a) * r; n.y = Math.sin(a) * r;
      }
    }
    fg.d3Force("charge", forceManyBody().strength(-30));
    fg.d3Force("center", null);
    fg.d3Force("radial", forceRadial((n: G2Node) => timeToRadius(n.t) ?? R_MAX, 0, 0).strength((n: G2Node) => (n.t != null ? 0.9 : 0.02)));
    fg.d3Force("collide", forceCollide((n: G2Node) => nodeRadius(n.degree) + 3));
    fg.d3ReheatSimulation?.();
  }, [graph, fgReady, timeToRadius, cachedCoords]);

  // 재정렬: 좌표 캐시 폐기 후 force 재수렴 — 핀 고정 해제(fx/fy null)해야 실제로 다시 흐른다(추가요구 §6 도구).
  const reheat = () => {
    try { localStorage.removeItem(CACHE_KEY); } catch {}
    for (const n of graph.nodes as (G2Node & { fx?: number | null; fy?: number | null })[]) { n.fx = null; n.fy = null; }
    fgRef.current?.d3ReheatSimulation?.();
  };

  const nodeDim = (id: string) => !fire && toolVisible !== null && !toolVisible.has(id);

  const btn = { background: "#12193a", color: "#cbd2ea", border: "1px solid #2a3358", borderRadius: 6, padding: "6px 10px", fontSize: 12, cursor: "pointer", minHeight: 32 };

  return (
    <div style={{ flex: 1, position: "relative" }}>
      {/* 전역 도구 — 터치 타깃 40px+ (스펙 §10) */}
      <div
        style={{
          position: "absolute", zIndex: 2, top: 8, left: 8,
          background: "rgba(12,16,32,0.92)", color: "#cbd2ea", padding: 10, borderRadius: 8,
          fontSize: 13, lineHeight: 1.8, width: 260, maxWidth: "calc(100vw - 32px)", border: "1px solid #1e2540",
        }}
      >
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="검색: 제목·개념·org"
          style={{ width: "100%", boxSizing: "border-box", padding: 10, borderRadius: 6, border: "1px solid #2a3358", background: "#0e1326", color: "#e6ebff", minHeight: 40 }}
        />
        <label style={{ display: "block" }}>
          연결 깊이 {depth}
          <input type="range" min={1} max={3} value={depth} onChange={(e) => setDepth(Number(e.target.value))} style={{ width: "100%" }} />
        </label>
        <label style={{ display: "block" }}>
          연대 브러시 {yearRange ? `${yearRange[0]}–${yearRange[1]}` : "(전체)"}
          <input
            type="range" min={2013} max={2027} value={yearRange ? yearRange[0] : 2013}
            onChange={(e) => {
              const lo = Number(e.target.value);
              const hi = yearRange ? Math.max(yearRange[1], lo) : 2027;
              setYearRange(lo <= 2013 && hi >= 2027 ? null : [lo, hi]);
            }}
            style={{ width: "100%" }}
          />
          <input
            type="range" min={2013} max={2027} value={yearRange ? yearRange[1] : 2027}
            onChange={(e) => {
              const hi = Number(e.target.value);
              const lo = yearRange ? Math.min(yearRange[0], hi) : 2013;
              setYearRange(lo <= 2013 && hi >= 2027 ? null : [lo, hi]);
            }}
            style={{ width: "100%" }}
          />
        </label>
        {/* 범례 = 필터: 분야 hue 칩 상시. 클릭 시 그 분야만 선명(재클릭 해제) — 스펙 §6 */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4, margin: "4px 0" }}>
          {LANES.map((lane) => (
            <button
              key={lane}
              onClick={() => setLaneFilter((cur) => (cur === lane ? null : lane))}
              style={{
                display: "flex", alignItems: "center", gap: 4, fontSize: 11, cursor: "pointer",
                background: laneFilter === lane ? "#1e2a52" : "transparent",
                border: `1px solid ${laneFilter === lane ? LANE_HUE[lane] : "#2a3358"}`,
                borderRadius: 12, padding: "3px 8px", color: "#cbd2ea", minHeight: 26,
              }}
            >
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: LANE_HUE[lane] }} />
              {lane}
            </button>
          ))}
        </div>
        <button onClick={reheat} style={{ ...btn, width: "100%", marginTop: 4 }}>재정렬 (좌표 재수렴)</button>
        {growth && (
          <div style={{ marginTop: 6, color: "#e8ecf8", fontSize: 12 }}>지난 방문 이후 +논문 {growth.papers}</div>
        )}
        <div style={{ marginTop: 6, fontSize: 11, color: "#7683ab" }}>클릭 = 계보 점화 · <span style={{ color: C.anc }}>조상</span>/<span style={{ color: C.desc }}>후손</span></div>
      </div>

      <ForceGraph2D
        ref={(el: any) => { fgRef.current = el; if (el) setFgReady(true); }}
        graphData={renderData}
        backgroundColor={C.bg}
        // 카드 열림 + 모션 허용 시에만 상시 리페인트(안무·흐름 대시 구동). 닫히거나 reduced-motion이면
        // 오토포즈 복귀 — 정보 없는 상시 모션 금지(스펙 §7).
        autoPauseRedraw={!selected || reducedMotion}
        onEngineStop={() => {
          const coords: Record<string, { x: number; y: number }> = {};
          for (const n of graph.nodes as (G2Node & { x?: number; y?: number })[]) {
            if (n.x != null && n.y != null) coords[n.id] = { x: n.x, y: n.y };
          }
          try { localStorage.setItem(CACHE_KEY, JSON.stringify(coords)); } catch {}
        }}
        nodeLabel={(n: G2Node) => `${n.title} — ${n.lane} · 연결 ${n.degree} · 반향 ${n.reception}`}
        onRenderFramePre={(ctx: CanvasRenderingContext2D, globalScale: number) => {
          ctx.globalAlpha = 1; // 이전 프레임 상태 방어적 리셋
          ctx.strokeStyle = C.ring;
          ctx.lineWidth = 1 / globalScale;
          for (let y = 2013; y <= 2027; y++) {
            const r = timeToRadius(y);
            if (r == null) continue;
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, 2 * Math.PI);
            ctx.stroke();
          }
          // 개념 버블: 각 승격 개념의 소속 논문 좌표 볼록 껍질 (스펙 §3 — 저투명·라운딩·라벨)
          const conceptMembers = new Map<string, { x: number; y: number }[]>();
          const conceptTitle = new Map<string, string>();
          for (const n of graph.nodes) if (n.kind === "concept") conceptTitle.set(n.id, n.title);
          const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
          for (const l of graph.links) {
            if (l.type !== "concept") continue;
            const paper = nodeById.get(l.source) as (G2Node & { x?: number; y?: number }) | undefined;
            if (!paper || paper.x == null || paper.y == null) continue;
            const arr = conceptMembers.get(l.target) ?? [];
            arr.push({ x: paper.x, y: paper.y });
            conceptMembers.set(l.target, arr);
          }
          for (const [conceptId, pts] of conceptMembers) {
            if (pts.length < 3) continue;
            const hull = convexHull(pts);
            ctx.beginPath();
            hull.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
            ctx.closePath();
            ctx.fillStyle = "rgba(150,160,190,0.06)"; // 거의 무채색 저투명 — 색 혼탁 방지(§8)
            ctx.fill();
            // 라벨: 헐 정점 평균(중심 근사)에 저채도, 보통 줌부터
            if (globalScale > 0.8) {
              const cx = hull.reduce((s, p) => s + p.x, 0) / hull.length;
              const cy = hull.reduce((s, p) => s + p.y, 0) / hull.length;
              ctx.font = `${Math.max(9, 11 / globalScale)}px sans-serif`;
              ctx.fillStyle = "rgba(174,185,222,0.5)";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(conceptTitle.get(conceptId) ?? "", cx, cy);
            }
          }
          // 동시대 원호 밴드: 4악장(phase>0.65)에 은은히 밝아져 정착(pulse-once, 흰빛, 흐름 없음).
          // 선폭은 globalScale로 정규화 — 줌 확대 시 화면상 두께 일정(Task 13 이월).
          if (fire && selected && selected.t != null) {
            const rc = timeToRadius(selected.t);
            if (rc != null) {
              const g = gate(firePhaseRef.current, T_COHORT);
              ctx.beginPath();
              ctx.arc(0, 0, rc, 0, 2 * Math.PI);
              ctx.strokeStyle = `rgba(255,255,255,${0.18 * g})`;
              ctx.lineWidth = 10 / globalScale;
              ctx.stroke();
            }
          }
          // 점화 잉크 보충 오버레이: 가중<3이라 renderData에 없어 linkCanvasObject가 못 그리는 조상/후손 링크를
          // 상시 흐름 대시와 동일한 시각 언어로 그린다(paintFireDash 공용). 시뮬은 손대지 않음 — 페인트만(§8).
          // 라이브러리 링크/노드 층보다 아래에 깔리지만 같은 색·패턴이라 시각적으로 동질.
          if (fire) {
            for (const e of fire.extraFireLinks) {
              const s = nodeById.get(e.sourceId) as (G2Node & { x?: number; y?: number }) | undefined;
              const t = nodeById.get(e.targetId) as (G2Node & { x?: number; y?: number }) | undefined;
              if (!s || !t || s.x == null || s.y == null || t.x == null || t.y == null) continue; // 미배치 가드
              paintFireDash(ctx, s.x, s.y, t.x, t.y, e.kind, e.weight, globalScale, firePhaseRef.current, reducedMotion);
            }
          }
          ctx.globalAlpha = 1;
        }}
        linkColor={() => "rgba(235,225,200,0.35)"}
        linkWidth={(l: G2Link) => Math.max(0.5, l.weight / 2)}
        // fire 관계 잉크만 흐름 대시로 직접 렌더(replace). 비-fire는 falsy 반환 → 기본 렌더 유지.
        // 방향 함정(추가요구 3): cites는 항상 source(신)→target(구). dash offset 부호로 구심/원심을 가른다.
        linkCanvasObjectMode={(l: G2Link) => {
          if (!fire) return undefined;
          const s = typeof l.source === "object" ? (l.source as unknown as { id: string }).id : (l.source as string);
          const t = typeof l.target === "object" ? (l.target as unknown as { id: string }).id : (l.target as string);
          return fireLinkKind(s, t, fire.anc, fire.desc, fire.self) ? "replace" : undefined;
        }}
        linkCanvasObject={(l: any, ctx: CanvasRenderingContext2D, globalScale: number) => {
          if (!fire) return;
          const src = l.source, tgt = l.target;
          if (!src || !tgt || src.x == null || tgt.x == null) return;
          const kind = fireLinkKind(src.id, tgt.id, fire.anc, fire.desc, fire.self);
          if (!kind) return;
          // draw-on: 선을 자르지 않고 투명도 스윕(재계산 없음). 대시·offset·게이트는 paintFireDash 공용
          // (extraFireLinks 오버레이와 동일 시각 언어). 조상 구심(offset −)·후손 원심(+), reduced-motion 시 정지.
          paintFireDash(ctx, src.x, src.y, tgt.x, tgt.y, kind, l.weight ?? 1, globalScale, firePhaseRef.current, reducedMotion);
        }}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          // 개념 노드는 버블(볼록 껍질)로 표현 — 점으로 그리지 않음 (스펙 §3)
          if (n.kind === "concept") return;
          const x = n.x ?? 0, y = n.y ?? 0;
          let r = nodeRadius(n.degree);
          const glow = Math.min(1, n.reception / RECEPTION_GLOW_MAX);
          const bright = Math.round(glow * 5) / 5;
          // 채움은 항상 분야색 — 점화 역할은 링이 말한다(채움 덮기 폐지: 점화 중에도 분야·수용 밝기 식별 유지)
          const drawHue = laneHue(n.lane);
          const natural = 0.55 + bright * 0.45; // 밝기 = reception (이중 인코딩, 스펙 §3)
          let alpha = natural;
          let ringColor: string | null = null; // 역할 링: 선택 흰·조상 금·후손 청록
          let ringAlpha = 0;
          if (nodeDim(n.id)) alpha = 0.12; // 도구 디밍(fire 아닐 때만)
          if (fire) {
            // 1악장: 비관련 먼저 디밍, 선택 노드 살짝 커짐. 2~4악장: 조상·후손·동시대 순차 등장(링·라벨·알파 램프).
            const isSelf = n.id === fire.self;
            const gAnc = fire.anc.has(n.id) ? gate(firePhaseRef.current, T_ANC) : 0;
            const gDesc = fire.desc.has(n.id) ? gate(firePhaseRef.current, T_DESC) : 0;
            const gCohort = fire.cohort.has(n.id) && !fire.all.has(n.id) ? gate(firePhaseRef.current, T_COHORT) : 0;
            if (isSelf) { alpha = 1; ringColor = "#ffffff"; ringAlpha = 1; r *= 1 + 0.25 * firePhaseRef.current; }
            else if (gAnc > 0) { alpha = 0.08 + (natural - 0.08) * gAnc; ringColor = C.anc; ringAlpha = gAnc; }
            else if (gDesc > 0) { alpha = 0.08 + (natural - 0.08) * gDesc; ringColor = C.desc; ringAlpha = gDesc; }
            else if (gCohort > 0) alpha = 0.08 + (natural - 0.08) * gCohort; // 동시대: 링 없이 밝기 복귀만
            else alpha = 0.08; // 비관련
          }
          ctx.shadowBlur = bright > 0.25 ? 4 + bright * 10 : 0; // 수용 글로우 (비용 게이트 유지)
          ctx.shadowColor = drawHue;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = drawHue;
          ctx.fill();
          ctx.shadowBlur = 0;
          if (ringColor && ringAlpha > 0) {
            // 역할 링: 채움 바깥 얇은 띠 + 역할색 글로우 — 분야색을 덮지 않고 역할을 얹는다
            ctx.globalAlpha = ringAlpha;
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 2.4 / globalScale;
            ctx.shadowBlur = 12 * ringAlpha;
            ctx.shadowColor = ringColor;
            ctx.beginPath();
            ctx.arc(x, y, r + 1.4 / globalScale, 0, 2 * Math.PI);
            ctx.stroke();
            ctx.shadowBlur = 0;
          }
          ctx.globalAlpha = 1;
          // 라벨: 점화 멤버는 줌 LOD 면제(별칭·연도 — 파동이 닿으면 이름이 붙는다)
          const lit = ringColor != null && ringAlpha > 0;
          if ((lit || globalScale > 2.2) && n.alias) {
            const year = n.t != null ? Math.floor(n.t) : null;
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.globalAlpha = lit ? ringAlpha : 1;
            ctx.fillStyle = lit ? (ringColor as string) : "#aeb9de";
            ctx.fillText(lit && year != null ? `${n.alias} · ${year}` : n.alias, x, y + r + 2);
            ctx.globalAlpha = 1;
          }
        }}
        nodePointerAreaPaint={(n: G2Node & { x?: number; y?: number }, color: string, ctx: CanvasRenderingContext2D) => {
          const r = Math.max(12, nodeRadius(n.degree));
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: G2Node) => setSelected(n)}
      />
      <LineageCard node={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
