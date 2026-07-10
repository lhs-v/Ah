"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useRef, useEffect } from "react";
import dynamic from "next/dynamic";
import type { Graph } from "@/graph/query";
import { forceCollide } from "d3-force-3d";
import { forceConfig, linkDistance, nodeRadius } from "@/graph/force-config";

// react-force-graph는 canvas 기반이라 SSR 불가
const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const EDGE_COLOR: Record<string, string> = {
  citation: "#e74c3c", // 빨강: 인용
  semantic: "#3498db", // 파랑: 의미 유사
  wiki: "#2ecc71", // 초록: 위키 공동참조
};
const EDGE_LABEL: Record<string, string> = { citation: "인용", semantic: "의미 유사", wiki: "위키 공동참조" };

// reception(0~max)을 파란 계열 명도로 — 반향 클수록 진한 파랑, 없으면 옅은 회청색
function receptionColor(reception: number, max: number): string {
  const t = max > 0 ? Math.min(1, reception / max) : 0; // 0~1
  // 옅은 회청색(226,238,245) → 진한 파랑(30,90,170) 보간
  const lerp = (a: number, b: number) => Math.round(a + (b - a) * t);
  return `rgb(${lerp(226, 30)},${lerp(238, 90)},${lerp(245, 170)})`;
}

export default function GraphClient({ graph }: { graph: Graph }) {
  const router = useRouter();
  const fgRef = useRef<any>(null);
  // dynamic(ssr:false)로 ForceGraph2D가 늦게 마운트되므로, ref가 채워지면 effect를 재실행시키는 플래그
  const [fgReady, setFgReady] = useState(false);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({
    citation: true,
    semantic: true,
    wiki: true,
  });

  // 색 농도 정규화 기준 + 라벨 표시 임계(상위 degree만 상시 라벨)
  const maxReception = useMemo(
    () => Math.max(1, ...graph.nodes.map((n) => n.reception)),
    [graph],
  );
  const labelThreshold = useMemo(() => {
    const degrees = graph.nodes.map((n) => n.degree).sort((a, b) => b - a);
    // 상위 약 1/3(최소 degree 3)만 상시 라벨 — 헤어볼에서 큰 노드만 이름 노출
    const idx = Math.floor(degrees.length / 3);
    return Math.max(3, degrees[idx] ?? 3);
  }, [graph]);

  const linkCounts = useMemo(() => {
    const c: Record<string, number> = { citation: 0, semantic: 0, wiki: 0 };
    for (const l of graph.links) c[l.type] = (c[l.type] ?? 0) + 1;
    return c;
  }, [graph]);

  const filtered = useMemo(
    () => ({
      nodes: graph.nodes,
      links: graph.links.filter((l) => enabled[l.type]),
    }),
    [graph, enabled],
  );

  // 데이터 규모에 적응하는 d3-force 힘 설정 (밀집 완화: 반발↑·거리 가변·충돌 반경·중심 인력↓)
  useEffect(() => {
    const fg = fgRef.current;
    if (!fg) return;
    const cfg = forceConfig(graph.nodes.length);
    // 반발(charge): 노드끼리 밀어냄
    fg.d3Force("charge")?.strength(cfg.charge);
    // 엣지 거리: 유사도 반비례(semantic) / 고정(그 외)
    fg.d3Force("link")?.distance((l: { type?: string; weight?: number }) =>
      linkDistance(l.weight ?? 0, l.type ?? ""),
    );
    // 중심 인력: 노드 많을수록 약하게
    fg.d3Force("center")?.strength(cfg.centerStrength);
    // 충돌: 노드 반지름 + 여백으로 겹침 방지 (없던 힘이라 새로 등록)
    fg.d3Force(
      "collide",
      forceCollide((n: { degree?: number }) => nodeRadius(n.degree ?? 0) + cfg.collidePadding),
    );
    // 힘을 바꿨으니 시뮬레이션을 다시 데운다
    fg.d3ReheatSimulation?.();
    // fgReady: dynamic import로 ref가 첫 effect 이후에 채워지므로, 채워지면 재실행되도록 dep에 포함
  }, [graph, fgReady]);

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <div style={{ position: "absolute", zIndex: 1, top: 8, left: 8, background: "rgba(255,255,255,0.92)", padding: 8, borderRadius: 6, fontSize: 13, lineHeight: 1.6 }}>
        {(["citation", "semantic", "wiki"] as const).map((t) => (
          <label key={t} style={{ display: "block", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={enabled[t]}
              onChange={(e) => setEnabled((s) => ({ ...s, [t]: e.target.checked }))}
            />
            <span style={{ color: EDGE_COLOR[t], marginLeft: 4 }}>■</span> {EDGE_LABEL[t]} ({linkCounts[t]})
          </label>
        ))}
        <hr style={{ margin: "6px 0", border: "none", borderTop: "1px solid #eee" }} />
        <div style={{ fontSize: 11, color: "#666" }}>
          크기=연결 수 · 색=반향(인용)<br />
          테두리 <span style={{ color: "#f39c12" }}>■</span>이정표 <span style={{ color: "#888" }}>■</span>일반
        </div>
      </div>
      <ForceGraph2D
        ref={(el: any) => {
          fgRef.current = el;
          if (el) setFgReady(true); // ref가 채워지면 힘 적용 effect를 트리거
        }}
        graphData={filtered}
        nodeLabel={(n: { title?: string; year?: string | null; degree?: number; reception?: number }) =>
          `${n.title ?? ""}${n.year ? ` (${n.year})` : ""} — 연결 ${n.degree ?? 0} · 반향 ${n.reception ?? 0}`
        }
        linkColor={(l: { type?: string }) => EDGE_COLOR[l.type ?? ""] ?? "#ccc"}
        linkWidth={(l: { weight?: number; type?: string }) =>
          l.type === "semantic" ? Math.max(1, (l.weight ?? 50) / 40) : Math.max(1, (l.weight ?? 1))
        }
        linkLabel={(l: { type?: string; weight?: number }) => {
          // semantic weight는 코사인 유사도×100 정수(edges.ts) — /100으로 0~1 유사도 복원
          if (l.type === "semantic") return `의미 유사 · 유사도 ${((l.weight ?? 0) / 100).toFixed(2)}`;
          if (l.type === "citation") return `인용 · 가중치 ${l.weight ?? 1}`;
          return `위키 공동참조 · 공유 개념 ${l.weight ?? 1}`;
        }}
        nodeCanvasObject={(
          n: { x?: number; y?: number; isMilestone?: boolean; degree?: number; reception?: number; alias?: string },
          ctx: CanvasRenderingContext2D,
          globalScale: number,
        ) => {
          const x = n.x ?? 0;
          const y = n.y ?? 0;
          const r = nodeRadius(n.degree ?? 0); // 연결도 → 반지름 (force-config와 공유)
          // 채움: 반향 농도
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 2 * Math.PI);
          ctx.fillStyle = receptionColor(n.reception ?? 0, maxReception);
          ctx.fill();
          // 테두리: 이정표 지위(isMilestone)
          ctx.lineWidth = 1.5;
          ctx.strokeStyle = n.isMilestone ? "#f39c12" : "#888";
          ctx.stroke();
          // 라벨: 큰 노드만 상시
          if ((n.degree ?? 0) >= labelThreshold && n.alias) {
            const fontSize = Math.max(10, 12 / globalScale);
            ctx.font = `${fontSize}px sans-serif`;
            ctx.textAlign = "center";
            ctx.textBaseline = "top";
            ctx.fillStyle = "#222";
            ctx.fillText(n.alias, x, y + r + 1);
          }
        }}
        nodePointerAreaPaint={(
          n: { x?: number; y?: number; degree?: number },
          color: string,
          ctx: CanvasRenderingContext2D,
        ) => {
          // 커스텀 노드 렌더 시 클릭/hover 히트 영역을 노드 원과 동일하게 그려준다
          const r = nodeRadius(n.degree ?? 0);
          ctx.beginPath();
          ctx.arc(n.x ?? 0, n.y ?? 0, r, 0, 2 * Math.PI);
          ctx.fillStyle = color;
          ctx.fill();
        }}
        onNodeClick={(n: { id?: string }) => {
          if (n.id) router.push(`/papers/${n.id}`);
        }}
      />
    </div>
  );
}
