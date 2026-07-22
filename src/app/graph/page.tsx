import Link from "next/link";
import { db } from "@/db/client";
import { loadGraph2 } from "@/graph/query2";
import { backTarget, backLabel, backLinkRedundant } from "@/app/nav-back";
import { NAV_TABS } from "@/app/nav-tabs";
import SlimNavTabs from "@/app/slim-nav";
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
  // G-3: 인라인 탭이 커버하는 맨 경로로의 복귀는 백링크 중복(사용자 지적 "← Library가 왜 또") — 숨김.
  const showBack = !backLinkRedundant(back, NAV_TABS.map((t) => t.href));
  return (
    <main style={{ height: "100vh", display: "flex", flexDirection: "column", background: "var(--bg)" }}>
      <header style={{ padding: "0.5rem 1rem", borderBottom: "1px solid var(--border)", color: "var(--text)", display: "flex", alignItems: "center", gap: 12 }}>
        {showBack && <Link href={back} style={{ fontSize: 13, color: "var(--muted)", flex: "0 0 auto" }}>{backLabel(back)}</Link>}
        {/* G-3 D(규약 1): 전역 nav 숨김의 대가로 헤더 행 안 인라인 탭 — 높이 추가 없이 백링크 옆.
            활성 강조된 Graph 탭이 화면 제목을 겸한다(구 <strong>지도</strong> 중복 제거). */}
        <SlimNavTabs />
      </header>
      <Graph3Client graph={graph} initialFocusId={focus} arrive={arrive} />
    </main>
  );
}
