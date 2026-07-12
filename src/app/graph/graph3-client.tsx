"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceRadial, forceCollide, forceManyBody } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import { makeTimeToRadius, initialAngle, laneHue, R_MAX, convexHull, lineageChain, cohortSet } from "@/graph/view3";
import { LANES } from "@/graph/lanes";
import { nodeRadius } from "@/graph/force-config";
import { LineageCard } from "./lineage-card";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", milestone: "#ffd166" };
const RECEPTION_GLOW_MAX = 30;
const CACHE_KEY = "g3:coords";

export default function Graph3Client({ graph }: { graph: Graph2 }) {
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);
  const [selected, setSelected] = useState<G2Node | null>(null);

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
    return { anc, desc, cohort, all };
  }, [selected, graph]);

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
        // 캐시된(기존) 노드는 고정 — 재방문 시 같은 자리(§8 멘탈맵 안정)
        // ※ fx/fy는 추후 "재정렬" 액션(Task 14)에서 null로 해제 예정 — 현재는 고정 유지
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

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <ForceGraph2D
        ref={(el: any) => { fgRef.current = el; if (el) setFgReady(true); }}
        graphData={renderData}
        backgroundColor={C.bg}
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
          ctx.lineWidth = 1;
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
          // 이정표 나선 등뼈: 이정표를 t 순으로 이은 금색 곡선 (노드 아래, 상시 — 스펙 §3)
          const spine = graph.nodes
            .filter((n) => n.isMilestone && n.t != null && (n as any).x != null && (n as any).y != null)
            .sort((a, b) => a.t! - b.t!) as (G2Node & { x?: number; y?: number })[];
          if (spine.length > 1) {
            ctx.beginPath();
            spine.forEach((m, i) => {
              const x = m.x ?? 0, y = m.y ?? 0;
              if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            });
            ctx.strokeStyle = "rgba(255,209,102,0.5)";
            ctx.lineWidth = 2.5;
            ctx.stroke();
          }
          if (fire && selected && selected.t != null) {
            const rc = timeToRadius(selected.t);
            if (rc != null) {
              ctx.beginPath();
              ctx.arc(0, 0, rc, 0, 2 * Math.PI);
              ctx.strokeStyle = "rgba(255,255,255,0.18)";
              ctx.lineWidth = 10;
              ctx.stroke();
            }
          }
          ctx.globalAlpha = 1;
        }}
        linkColor={() => "rgba(235,225,200,0.35)"}
        linkWidth={(l: G2Link) => Math.max(0.5, l.weight / 2)}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          // 개념 노드는 버블(볼록 껍질)로 표현 — 점으로 그리지 않음 (스펙 §3)
          if (n.kind === "concept") return;
          const x = n.x ?? 0, y = n.y ?? 0;
          const r = nodeRadius(n.degree);
          const glow = Math.min(1, n.reception / RECEPTION_GLOW_MAX);
          const bright = Math.round(glow * 5) / 5;
          let drawHue = n.isMilestone ? C.milestone : laneHue(n.lane);
          let alpha = 0.55 + bright * 0.45;
          if (fire) {
            if (n.id === selected!.id) drawHue = "#ffffff";
            else if (fire.anc.has(n.id)) drawHue = "#ffd166";
            else if (fire.desc.has(n.id)) drawHue = "#4ececb";
            const lit = fire.all.has(n.id) || fire.cohort.has(n.id);
            alpha = lit ? 1 : 0.08;
          }
          const useShadow = n.isMilestone || bright > 0.25;
          ctx.shadowBlur = useShadow ? (n.isMilestone ? 16 : 4 + bright * 10) : 0;
          ctx.shadowColor = drawHue;
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = drawHue;
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 1;
          if ((n.isMilestone || globalScale > 2.2) && n.alias) {
            ctx.font = `${Math.max(10, 12 / globalScale)}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = n.isMilestone ? C.milestone : "#aeb9de";
            ctx.fillText(n.alias, x, y + r + 2);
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
