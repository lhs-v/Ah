"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import dynamic from "next/dynamic";
import type { Graph } from "@/graph/query";

// react-force-graph는 canvas 기반이라 SSR 불가
const ForceGraph2D = dynamic(() => import("react-force-graph-2d"), { ssr: false }) as any;

const EDGE_COLOR: Record<string, string> = {
  citation: "#e74c3c", // 빨강: 인용
  semantic: "#3498db", // 파랑: 의미 유사
  wiki: "#2ecc71", // 초록: 위키 공동참조
};

const EDGE_LABEL: Record<string, string> = { citation: "인용", semantic: "의미 유사", wiki: "위키 공동참조" };

export default function GraphClient({ graph }: { graph: Graph }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState<Record<string, boolean>>({
    citation: true,
    semantic: true,
    wiki: true,
  });

  const filtered = useMemo(
    () => ({
      nodes: graph.nodes,
      links: graph.links.filter((l) => enabled[l.type]),
    }),
    [graph, enabled],
  );

  return (
    <div style={{ flex: 1, position: "relative" }}>
      <div style={{ position: "absolute", zIndex: 1, top: 8, left: 8, background: "rgba(255,255,255,0.9)", padding: 8, borderRadius: 6, fontSize: 13 }}>
        {(["citation", "semantic", "wiki"] as const).map((t) => (
          <label key={t} style={{ display: "block", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={enabled[t]}
              onChange={(e) => setEnabled((s) => ({ ...s, [t]: e.target.checked }))}
            />
            <span style={{ color: EDGE_COLOR[t], marginLeft: 4 }}>■</span> {EDGE_LABEL[t]}
          </label>
        ))}
      </div>
      <ForceGraph2D
        graphData={filtered}
        nodeLabel={(n: { title?: string; year?: string | null }) => `${n.title ?? ""}${n.year ? ` (${n.year})` : ""}`}
        nodeColor={(n: { kind?: string }) => (n.kind === "milestone" ? "#f39c12" : "#555")}
        nodeRelSize={6}
        linkColor={(l: { type?: string }) => EDGE_COLOR[l.type ?? ""] ?? "#ccc"}
        linkWidth={(l: { weight?: number; type?: string }) =>
          l.type === "semantic" ? Math.max(1, (l.weight ?? 50) / 40) : Math.max(1, (l.weight ?? 1))
        }
        onNodeClick={(n: { id?: string }) => {
          if (n.id) router.push(`/papers/${n.id}`);
        }}
      />
    </div>
  );
}
