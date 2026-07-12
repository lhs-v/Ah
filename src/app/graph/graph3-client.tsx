"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { forceRadial, forceCollide, forceManyBody } from "d3-force-3d";
import type { Graph2, G2Link, G2Node } from "@/graph/query2";
import { makeTimeToRadius, initialAngle, laneHue, R_MAX } from "@/graph/view3";
import { LANES } from "@/graph/lanes";
import { nodeRadius } from "@/graph/force-config";

const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const C = { bg: "#0b0e1a", ring: "rgba(90,102,144,0.14)", milestone: "#ffd166" };
const RECEPTION_GLOW_MAX = 30;
const CACHE_KEY = "g3:coords";

export default function Graph3Client({ graph }: { graph: Graph2 }) {
  const router = useRouter();
  const fgRef = useRef<any>(null);
  const [fgReady, setFgReady] = useState(false);

  const timeToRadius = useMemo(() => {
    const counts = new Map<number, number>();
    for (const n of graph.nodes) {
      if (n.kind !== "paper" || n.t == null) continue;
      const y = Math.floor(n.t);
      counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return makeTimeToRadius(counts);
  }, [graph]);

  const cachedCoords = useMemo<Record<string, { x: number; y: number }>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "{}"); } catch { return {}; }
  }, []);

  const renderData = useMemo(
    () => ({ nodes: graph.nodes, links: graph.links.filter((l) => l.type === "cites" && l.weight >= 3).map((l) => ({ ...l })) }),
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
        onRenderFramePre={(ctx: CanvasRenderingContext2D) => {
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
        }}
        linkColor={() => "rgba(235,225,200,0.35)"}
        linkWidth={(l: G2Link) => Math.max(0.5, l.weight / 2)}
        nodeCanvasObject={(n: G2Node & { x?: number; y?: number }, ctx: CanvasRenderingContext2D, globalScale: number) => {
          const x = n.x ?? 0, y = n.y ?? 0;
          const r = nodeRadius(n.degree);
          const glow = Math.min(1, n.reception / RECEPTION_GLOW_MAX);
          const bright = Math.round(glow * 5) / 5;
          const hue = n.isMilestone ? C.milestone : laneHue(n.lane);
          const useShadow = n.isMilestone || bright > 0.25;
          ctx.shadowBlur = useShadow ? (n.isMilestone ? 16 : 4 + bright * 10) : 0;
          ctx.shadowColor = hue;
          ctx.globalAlpha = 0.55 + bright * 0.45;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = hue;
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
        onNodeClick={(n: G2Node) => { router.push(`/papers/${n.id}`); }}
      />
    </div>
  );
}
