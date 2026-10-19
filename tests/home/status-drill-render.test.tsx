/**
 * /status 드릴다운 두 화면(2026-10-19 한 화면 — /status는 최근 몇 건, 전체는 여기) — 견주기(표) 규격.
 * 표 부품(EventsTable·FeedTable)은 정적 렌더로, 페이지(async 서버 컴포넌트 — DB)는 소스로 잡는다(status-jobs-structure 관례).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EventsTable, eventWhat } from "@/app/status/events-feed";
import { DRILL_LIMIT, EVENTS_DAYS, FeedTable, drillCountText } from "@/app/status/entity-feed";
import { READ_MEASURE_W } from "@/app/home/home-scale";
import type { RecentEvent } from "@/events/paper-events";
import type { FeedRow } from "@/classify/entity-history";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-10-19T03:00:00Z");
const wrap = (node: React.ReactNode) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{node}</AppRouterContext.Provider>);
const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", "app", "status", ...p), "utf8");

const event = (n: number): RecentEvent => ({
  id: `e${n}`, paperId: `p${n}`, paperTitle: `논문${n}`, kind: "citation_surge",
  title: `논문${n} — 피인용 100→${200 + n} (+${100 + n})`, createdAt: new Date(NOW - n * 3_600_000),
});
const feedRow = (n: number): FeedRow => ({
  kind: "method", slug: `m${n}`, name: `개념${n}`, sectionKey: "definition", action: "update", actor: "llm",
  reason: `근거${n}`, sourcePaperTitle: "논문", createdAt: new Date(NOW - n * 3_600_000),
});

describe("/status/events 표", () => {
  it("열 = 언제(상대 · 절대 한 줄) · 무엇 · 논문(링크 ?from=/status/events, 말줄임 READ_MEASURE_W) — 행 높이 32 · 행 수 그대로", () => {
    const html = wrap(<EventsTable events={Array.from({ length: 12 }, (_, i) => event(i + 1))} now={NOW} />);
    for (const h of ["언제", "무엇", "논문"]) expect(html).toContain(`>${h}<`);
    expect(html.match(/href="\/papers\/p\d+\?from=%2Fstatus%2Fevents"/g) ?? []).toHaveLength(12);
    expect(html).toContain("1시간 전 · ");
    expect(html).toContain(`flex:0 1 ${READ_MEASURE_W}px`);
    expect(html).toContain("min-height:32px");
    expect(html).toContain(">피인용 100→201 (+101)<");
  });
  it("0건이면 '없음' · 무엇 칸은 논문 머리가 다르면 원문 그대로", () => {
    expect(wrap(<EventsTable events={[]} now={NOW} />)).toContain(">없음<");
    expect(eventWhat({ title: "다른 제목 — 피인용 +3", paperTitle: "논문" })).toBe("다른 제목 — 피인용 +3");
  });
});

describe("/status/feed 표", () => {
  it("열 = 언제 · 이름 · 절 · 행위 · 근거 — 전폭 행(근거 칸 있음), 엔티티 링크 ?from=/status/feed", () => {
    const html = wrap(<FeedTable rows={Array.from({ length: 7 }, (_, i) => feedRow(i + 1))} now={NOW} />);
    for (const h of ["언제", "이름", "절", "행위", "근거"]) expect(html).toContain(`>${h}<`);
    expect(html.match(/href="\/concepts\/m\d\?from=%2Fstatus%2Ffeed"/g) ?? []).toHaveLength(7);
    expect(html).toContain(">논문 · 근거1<");
    expect(html).toContain("1시간 전 · ");
  });
  it("0건이면 '없음'", () => {
    expect(wrap(<FeedTable rows={[]} now={NOW} />)).toContain(">없음<");
  });
});

describe("드릴다운 페이지 구조(소스)", () => {
  it.each([
    ["events", "loadRecentEvents(db, EVENTS_DAYS, DRILL_LIMIT)", "countEventsInWindow(db, EVENTS_DAYS)", 'tFull("events")', "<EventsTable"],
    ["feed", "recentEntityRevisions(db, DRILL_LIMIT)", "countEntityRevisions(db)", 'tFull("pageUpdates")', "<FeedTable"],
  ])("/status/%s — force-dynamic · 견주기(표) main · 백링크 backTarget(from, \"/status\") · 상한 읽기 + 전체 셈", (dir, load, count, h1, table) => {
    const src = read(dir, "page.tsx");
    expect(src).toContain('export const dynamic = "force-dynamic";');
    expect(src).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>');
    expect(src).toContain('backTarget(from, "/status")');
    expect(src).toContain("{backLabel(back)}");
    expect(src).toContain(load);
    expect(src).toContain(count);
    expect(src).toContain(h1);
    expect(src).toContain(table);
    expect(src).toContain("drillCountText(total, ");
  });
  it("상한·창·건수 문구", () => {
    expect(DRILL_LIMIT).toBe(500);
    expect(EVENTS_DAYS).toBe(90);
    expect(drillCountText(1387, 500)).toBe("1387건 중 최근 500건");
    expect(drillCountText(118, 118)).toBe("118건");
  });
});
