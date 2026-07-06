import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph } from "@/graph/query";
import GraphClient from "./graph-client";

export const dynamic = "force-dynamic";

export default async function GraphPage() {
  const graph = await loadGraph(db);
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <Link href="/" style={{ fontSize: 13 }}>← 라이브러리</Link>
        <Link href="/timeline" style={{ fontSize: 13, marginLeft: 12 }}>타임라인 →</Link>
        <strong style={{ marginLeft: 12 }}>연관성 그래프</strong>
        <span style={{ marginLeft: 8, fontSize: 12, color: "#777" }}>
          노드 {graph.nodes.length} · 엣지 {graph.links.length}
        </span>
      </header>
      {graph.nodes.length === 0 ? (
        <p style={{ padding: "1rem" }}>아직 논문이 없습니다.</p>
      ) : (
        <GraphClient graph={graph} />
      )}
    </main>
  );
}
