import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";
import Graph2Client from "./graph2-client";

export const dynamic = "force-dynamic";

export default async function GraphPage() {
  const graph = await loadGraph2(db);
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "#0b0e1a" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #1e2540", color: "#cbd2ea" }}>
        <Link href="/" style={{ fontSize: 13, color: "#8fa0d0" }}>← 라이브러리</Link>
        <Link href="/milestones" style={{ fontSize: 13, marginLeft: 12, color: "#8fa0d0" }}>이정표 제안 →</Link>
        <strong style={{ marginLeft: 12 }}>연구 지도</strong>
      </header>
      <Graph2Client graph={graph} />
    </main>
  );
}
