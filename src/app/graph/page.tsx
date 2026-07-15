import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";
import Graph3Client from "./graph3-client";

export const dynamic = "force-dynamic";

// Next.js 16: searchParams는 Promise — await 필수 (wiki/[slug]/page.tsx params 처리와 동일 패턴).
export default async function GraphPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const searchParams = await props.searchParams;
  // focus 파라미터: /graph?focus=<paperId> — 뷰어 팝오버 "지도에서 점화" 링크 진입점(§3.4 연동).
  const focus = typeof searchParams.focus === "string" ? searchParams.focus : undefined;
  // arrive 파라미터(F-1 §6.6): /graph?focus=&arrive=1 — 지도 입장 의식(낙하 입장 연출 선행 후 focus 점화 1회).
  const arrive = searchParams.arrive === "1";
  const graph = await loadGraph2(db);
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--border)", color: "var(--text)" }}>
        <Link href="/library" style={{ fontSize: 13, color: "var(--muted)" }}>← 라이브러리</Link>
        <strong style={{ marginLeft: 12 }}>연구 지도</strong>
      </header>
      <Graph3Client graph={graph} initialFocusId={focus} arrive={arrive} />
    </main>
  );
}
