import Link from "next/link";
import { db } from "@/db/client";
import { countEventsInWindow, loadRecentEvents } from "@/events/paper-events";
import { backLabel, backTarget } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import { DRILL_LIMIT, EVENTS_DAYS, drillCountText } from "../entity-feed";
import { eventKindCounts, groupEvents } from "../change-groups";
import { EventRows } from "../change-log";
import { GroupToggle } from "../group-toggle";

// /status 드릴다운 — 변경 소식 전체(2026-10-19 한 화면: /status는 최근 몇 줄 + "모두 보기 N →", 전체는 여기 — Shneiderman "details on demand").
// 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W 1120 · 여백 PAGE_PAD. 창은 /status 미리보기와 같은 EVENTS_DAYS, 상한 DRILL_LIMIT
// (넘으면 머리가 "N건 중 최근 M건"). 중복 흡수 알림(absorbed_duplicate)은 loadRecentEvents가 뺀다(인박스 수집 복구 흐름의 몫).
// 2026-11-26: 줄은 재료(change-groups.ts — 같은 논문의 같은 소식은 한 줄)를 클라 부품(change-log.tsx)이 그린다 — 서버가 줄마다 요소를 그리면
// /status에서 들어오는 이동이 끝나지 않는 일이 있었다(change-groups.ts 머리주석). 첫 자리 = 무엇 · 종류 거르기 칩 · 시안 ?group=0(하나씩).
export const dynamic = "force-dynamic";

export default async function StatusEventsPage(props: { searchParams: Promise<{ from?: string; group?: string }> }) {
  const now = Date.now();
  const { from, group } = await props.searchParams;
  const back = backTarget(from, "/status");
  const merge = group !== "0";
  const events = await loadRecentEvents(db, EVENTS_DAYS, DRILL_LIMIT);
  const total = await countEventsInWindow(db, EVENTS_DAYS);
  const groups = groupEvents(events, now, "/status/events", { merge });
  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        <Link href={back} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>{backLabel(back)}</Link>
        <h1 style={{ margin: `0 0 ${GAP.inner}px` }}>{tFull("events")}</h1>
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>
          최근 {EVENTS_DAYS}일 · {drillCountText(total, events.length)}{merge && groups.length < events.length ? ` · 같은 논문의 같은 소식은 한 줄(${groups.length}줄)` : ""} — 외부가 논문에 대해 알려온 것(피인용 급증·문턱·게재).{" "}
          <GroupToggle path="/status/events" from={from} merge={merge} />
        </p>
      </div>
      <section>
        <EventRows groups={groups} counts={eventKindCounts(events)} total={events.length} />
      </section>
    </main>
  );
}
