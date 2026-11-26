import Link from "next/link";
import { db } from "@/db/client";
import { countEntityRevisions, recentEntityRevisions } from "@/classify/entity-history";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { DRILL_LIMIT, FEED_ABOUT, drillCountText } from "../entity-feed";
import { groupFeedRows } from "../change-groups";
import { FeedRows } from "../change-log";
import { GroupToggle } from "../group-toggle";

// /status 드릴다운 — 페이지 갱신 전체(2026-10-19 한 화면: /status는 최근 몇 줄 + "모두 보기 N →", 전체는 여기 — Shneiderman "details on demand").
// 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W 1120 · 여백 PAGE_PAD · 상한 DRILL_LIMIT.
// 2026-11-26: 한 페이지를 한 번에 고친 절들은 한 줄(이름 · 행위별 수 / 고친 절 · 근거 논문 · 때 — 절마다의 사유는 펼침). 줄은 재료(change-groups.ts)를
// 클라 부품(change-log.tsx)이 그린다 — 서버가 줄마다 요소를 그리면 /status에서 들어오는 이동이 끝나지 않는 일이 있었다. 시안 ?group=0(하나씩).
export const dynamic = "force-dynamic";

export default async function StatusFeedPage(props: { searchParams: Promise<{ from?: string; group?: string }> }) {
  const now = Date.now();
  const { from, group } = await props.searchParams;
  const back = backTarget(from, "/status");
  const merge = group !== "0";
  const rows = await recentEntityRevisions(db, DRILL_LIMIT);
  const total = await countEntityRevisions(db);
  const groups = groupFeedRows(rows, now, "/status/feed", { merge });
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ margin: `0 0 ${GAP.inner}px` }}>{tFull("pageUpdates")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
          {drillCountText(total, rows.length)}{merge && groups.length < rows.length ? ` · 한 번에 고친 절은 한 줄(${groups.length}줄)` : ""} — {FEED_ABOUT}{" "}
          <GroupToggle path="/status/feed" from={from} merge={merge} />
        </p>
      </div>
      <section>
        <FeedRows groups={groups} />
      </section>
    </main>
  );
}
