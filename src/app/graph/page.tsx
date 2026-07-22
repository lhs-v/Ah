import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";
import { backTarget, backLabel } from "@/app/nav-back";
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
  // G-3(07-22 사용자 "지도는 왜 서재로만 돌아가나"): /graph도 ?from= 수신 — G-2a 수신 목록의 누락분.
  //   서버 컴포넌트라 searchParams에서 직접 해석(클라 시딩 불요). 폴백은 기존 서재.
  const back = backTarget(searchParams.from, "/library");
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--border)", color: "var(--text)" }}>
        <Link href={back} style={{ fontSize: 13, color: "var(--muted)" }}>{backLabel(back)}</Link>
        {/* G-3 용어 통일: 헤더도 nav 정면 명명("지도")을 따른다 — "← 서재" 전례와 동일 규칙 */}
        <strong style={{ marginLeft: 12 }}>지도</strong>
      </header>
      <Graph3Client graph={graph} initialFocusId={focus} arrive={arrive} />
    </main>
  );
}
