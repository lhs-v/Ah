import Link from "next/link";
import { db } from "@/db/client";
import { countEventsInWindow, loadRecentEvents } from "@/events/paper-events";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { DRILL_LIMIT, EVENTS_DAYS, drillCountText } from "../entity-feed";
import { EventsTable } from "../events-feed";

// /status 드릴다운 — 변경 소식 전체(2026-10-19 한 화면: /status는 최근 3건 + "모두 보기 N →", 전체는 여기 — Shneiderman "details on demand").
// 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W 1120 · 여백 PAGE_PAD · 행 TABLE_ROW_H 32(LINE_ROW) · 열 순서 = 중요도
// (언제 → 무엇 → 논문). 창은 /status 미리보기와 같은 EVENTS_DAYS, 상한 DRILL_LIMIT(넘으면 머리가 "N건 중 최근 M건").
// 중복 흡수 알림(absorbed_duplicate)은 loadRecentEvents가 뺀다(인박스 수집 복구 흐름의 몫).
export const dynamic = "force-dynamic";

export default async function StatusEventsPage(props: { searchParams: Promise<{ from?: string }> }) {
  const now = Date.now();
  const { from } = await props.searchParams;
  const back = backTarget(from, "/status");
  const events = await loadRecentEvents(db, EVENTS_DAYS, DRILL_LIMIT);
  const total = await countEventsInWindow(db, EVENTS_DAYS);
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ margin: `0 0 ${GAP.inner}px` }}>{tFull("events")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
          최근 {EVENTS_DAYS}일 · {drillCountText(total, events.length)} — 외부가 논문에 대해 알려온 것(피인용 급증·문턱·게재).
        </p>
      </div>
      <section>
        <EventsTable events={events} now={now} />
      </section>
    </main>
  );
}
