import Link from "next/link";
import { db } from "@/db/client";
import { loadTimeline } from "@/graph/timeline";
import TimelineClient from "./timeline-client";

export const dynamic = "force-dynamic";

export default async function TimelinePage() {
  const items = await loadTimeline(db);
  return (
    <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid #ddd" }}>
        <Link href="/" style={{ fontSize: 13 }}>← 라이브러리</Link>
        <Link href="/graph" style={{ fontSize: 13, marginLeft: 12 }}>그래프 →</Link>
        <strong style={{ marginLeft: 12 }}>히스토리 타임라인</strong>
      </header>
      {items.length === 0 ? (
        <p style={{ padding: "1rem" }}>표시할 논문이 없습니다.</p>
      ) : (
        <TimelineClient items={items} />
      )}
    </main>
  );
}
