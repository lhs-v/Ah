import Link from "next/link";
import { db } from "@/db/client";
import { countEntityRevisions, recentEntityRevisions } from "@/classify/entity-history";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { DRILL_LIMIT, FEED_ABOUT, FeedTable, drillCountText } from "../entity-feed";

// /status 드릴다운 — 페이지 갱신 전체(2026-10-19 한 화면: /status는 최근 3건 + "모두 보기 N →", 전체는 여기 — Shneiderman "details on demand").
// 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W 1120 · 여백 PAGE_PAD · 행 TABLE_ROW_H 32(LINE_ROW) · 열 순서 = 중요도
// (언제 → 이름 → 절 → 행위 → 근거). 행은 /status 절과 같은 부품(entity-feed.tsx FeedLine — 여기는 전폭 꼴). 상한 DRILL_LIMIT.
export const dynamic = "force-dynamic";

export default async function StatusFeedPage(props: { searchParams: Promise<{ from?: string }> }) {
  const now = Date.now();
  const { from } = await props.searchParams;
  const back = backTarget(from, "/status");
  const rows = await recentEntityRevisions(db, DRILL_LIMIT);
  const total = await countEntityRevisions(db);
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ margin: `0 0 ${GAP.inner}px` }}>{tFull("pageUpdates")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
          {drillCountText(total, rows.length)} — {FEED_ABOUT}
        </p>
      </div>
      <section>
        <FeedTable rows={rows} now={now} />
      </section>
    </main>
  );
}
