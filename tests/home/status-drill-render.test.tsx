/**
 * /status 드릴다운 두 화면(2026-10-19 한 화면 — /status는 최근 몇 줄, 전체는 여기). 줄 부품(change-log.tsx EventRows·FeedRows)은 정적 렌더로,
 * 페이지(async 서버 컴포넌트 — DB)는 소스로 잡는다(status-jobs-structure 관례).
 * 2026-11-26 사용자 "변경 소식 모두 보기·페이지 갱신 모두 보기가 버벅이거나 안 들어가지고 · 무엇이 잘려보여, 논문 보다 무엇이 중요하지 않을까?":
 *   - 첫 자리 = 무엇(종류 낱말 + 소식) · 논문·때는 덧말 · 같은 논문의 같은 소식은 한 줄 + "지난 소식 N" · 종류 거르기 칩.
 *   - 줄은 서버가 요소로 그리지 않는다 — 재료를 클라 부품이 그린다("use client"). 서버가 그리면 React가 3,200자마다 떼어 보내 /status에서
 *     들어오는 이동이 끝나지 않았다(change-groups.ts 머리주석). 링크는 미리 받지 않는다(옛 화면은 넘기면 논문 미리 받기 320건).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EventRows, FeedRows } from "@/app/status/change-log";
import { eventKindCounts, groupEvents, groupFeedRows } from "@/app/status/change-groups";
import { DRILL_LIMIT, EVENTS_DAYS, drillCountText } from "@/app/status/entity-feed";
import type { RecentEvent } from "@/events/paper-events";
import type { FeedRow } from "@/classify/entity-history";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-10-19T03:00:00Z");
const wrap = (node: React.ReactNode) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{node}</AppRouterContext.Provider>);
const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", "app", "status", ...p), "utf8");

const event = (n: number, paper = `p${n}`, kind: RecentEvent["kind"] = "citation_surge"): RecentEvent => ({
  id: `e${n}`, paperId: paper, paperTitle: `논문${paper}`, kind,
  title: `논문${paper} — 피인용 100→${200 + n} (+${100 + n})`, createdAt: new Date(NOW - n * 3_600_000),
});
const feedRow = (n: number): FeedRow => ({
  kind: "method", slug: `m${n}`, name: `개념${n}`, sectionKey: "definition", action: "update", actor: "llm",
  reason: `근거${n}`, sourcePaperTitle: "논문", createdAt: new Date(NOW - n * 3_600_000),
});

describe("/status/events 줄", () => {
  it("첫 자리 = 종류 낱말 + 무엇 · 논문 링크(?from=/status/events) · 때(상대 · 절대) · 같은 논문의 같은 소식은 한 줄 + '지난 소식 N'", () => {
    const events = [event(1, "A"), event(2, "B"), event(3, "A"), event(4, "A", "venue_change")];
    const html = wrap(<EventRows groups={groupEvents(events, NOW, "/status/events")} counts={eventKindCounts(events)} total={events.length} />);
    expect(html).toContain('<span class="cl-kind">인용 급증</span>피인용 100→201 (+101)');
    expect(html.match(/href="\/papers\/[AB]\?from=%2Fstatus%2Fevents"/g) ?? []).toHaveLength(3); // A 인용 급증 · B · A 게재
    expect(html).toMatch(/aria-expanded="false">지난 소식 1<\/button>/);
    expect(html).toMatch(/>1시간 전 · \d{2}-\d{2} \d{2}:\d{2}</);
  });
  it("종류 거르기 칩 — 전체 N(소식 건수) + 종류별 수 · 고른 칩은 aria-pressed", () => {
    const events = [event(1, "A"), event(2, "B"), event(3, "C", "citation_milestone")];
    const html = wrap(<EventRows groups={groupEvents(events, NOW, "/status/events")} counts={eventKindCounts(events)} total={3} />);
    expect(html).toContain('role="group" aria-label="종류로 거르기"');
    expect(html).toContain('aria-pressed="true">전체 3<');
    expect(html).toContain('aria-pressed="false">기록 갱신 1<');
    expect(html).toContain('aria-pressed="false">인용 급증 2<');
    // 칩 순서 = PAPER_EVENT_KIND_ORDER(드문 큰 소식 먼저)
    expect(html.indexOf(">기록 갱신 1<")).toBeLessThan(html.indexOf(">인용 급증 2<"));
  });
  it("0건이면 '없음' · 미리보기(칩 없음)", () => {
    expect(wrap(<EventRows groups={[]} />)).toContain(">없음<");
    expect(wrap(<EventRows groups={groupEvents([event(1)], NOW, "/status")} />)).not.toContain("종류로 거르기");
  });
});

describe("/status/feed 줄", () => {
  it("이름(엔티티 링크 ?from=/status/feed) · 행위별 수 · 고친 절 · 근거 논문 · 때 — 줄마다 사유 단추", () => {
    const html = wrap(<FeedRows groups={groupFeedRows(Array.from({ length: 7 }, (_, i) => feedRow(i + 1)), NOW, "/status/feed")} />);
    expect(html.match(/href="\/concepts\/m\d\?from=%2Fstatus%2Ffeed"/g) ?? []).toHaveLength(7);
    expect(html).toContain(">절 1개 갱신<");
    expect(html).toContain(">근거 논문<");
    expect(html.match(/>사유<\/button>/g) ?? []).toHaveLength(7);
    expect(html).toMatch(/>1시간 전 · \d{2}-\d{2} \d{2}:\d{2}</);
  });
  it("0건이면 '없음'", () => {
    expect(wrap(<FeedRows groups={[]} />)).toContain(">없음<");
  });
});

describe("줄 부품의 꼴(소스) — 이동이 끝나지 않던 원인과 미리 받기 폭주를 다시 들이지 않는다", () => {
  it("change-log.tsx는 클라 부품 · 링크는 RowLink(미리 받지 않음 — tests/home/row-link.test.ts) · 서버 모듈(change-groups)은 타입만 가져온다", () => {
    const src = read("change-log.tsx");
    expect(src.startsWith('"use client";')).toBe(true);
    expect(src.match(/<RowLink /g) ?? []).toHaveLength(2);
    expect(src).not.toMatch(/<Link[\s>]/);
    expect(src).toContain('import type { EventGroup, FeedGroup, KindCount } from "./change-groups";');
  });
  it("줄 꼴은 CSS 한 벌(globals.css .cl-*) — 첫 자리는 접고(keep-all), 덧말이 말줄임 · 760 이상 한 줄 표", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src", "app", "globals.css"), "utf8");
    expect(css).toContain(".cl-list { container-type: inline-size; word-break: keep-all;");
    expect(css).toMatch(/\.cl-link, \.cl-src \{[^}]*text-overflow: ellipsis/);
    expect(css).not.toMatch(/\.cl-what \{[^}]*ellipsis/);
    expect(css).toContain("@container (min-width: 760px)");
  });
});

describe("드릴다운 페이지 구조(소스)", () => {
  it.each([
    ["events", "loadRecentEvents(db, EVENTS_DAYS, DRILL_LIMIT)", "countEventsInWindow(db, EVENTS_DAYS)", 'tFull("events")', 'groupEvents(events, now, "/status/events")', "<EventRows "],
    ["feed", "recentEntityRevisions(db, DRILL_LIMIT)", "countEntityRevisions(db)", 'tFull("pageUpdates")', 'groupFeedRows(rows, now, "/status/feed")', "<FeedRows "],
  ])("/status/%s — force-dynamic · 견주기(표) main · 백링크 backTarget(from, \"/status\") · 상한 읽기 + 전체 셈 · 재료 → 클라 줄 · 묶어 보기 한 벌", (dir, load, count, h1, group, rows) => {
    const src = read(dir, "page.tsx");
    expect(src).toContain('export const dynamic = "force-dynamic";');
    expect(src).toContain('<main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>');
    expect(src).toContain('backTarget(from, "/status")');
    expect(src).toContain("{backLabel(back)}");
    for (const s of [load, count, h1, group, rows, "drillCountText(total, "]) expect(src).toContain(s);
    // 시안 ?group=0(하나씩 보기)은 2026-11-26 사용자 "추천대로 해주고"로 걷었다 — 주소 값도 토글도 남기지 않는다.
    for (const s of ["group?: string", "GroupToggle", "merge"]) expect(src).not.toContain(s);
  });
  it("시안 부품·묶기 갈래가 없다 — group-toggle.tsx 없음 · change-groups.ts에 merge 갈래 없음", () => {
    expect(fs.existsSync(path.join(process.cwd(), "src", "app", "status", "group-toggle.tsx"))).toBe(false);
    const groups = fs.readFileSync(path.join(process.cwd(), "src", "app", "status", "change-groups.ts"), "utf8");
    for (const s of ["GroupOpts", "merge", "group=0"]) expect(groups).not.toContain(s);
  });
  it("상한·창·건수 문구", () => {
    expect(DRILL_LIMIT).toBe(500);
    expect(EVENTS_DAYS).toBe(90);
    expect(drillCountText(1387, 500)).toBe("1387건 중 최근 500건");
    expect(drillCountText(118, 118)).toBe("118건");
  });
});
