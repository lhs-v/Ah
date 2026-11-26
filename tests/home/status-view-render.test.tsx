/**
 * /status 한 화면(2026-10-19 — 목적 "상태 살피기") 정적 렌더. 페이지는 async 서버 컴포넌트라 본문(StatusBody)을 떼어 여기서 렌더한다.
 * 계약: ① 절 여덟이 격자 자리에 선다(전폭 셋 → 2열 둘: 실행 이력 | 변경 소식 + 페이지 갱신 · 처리 실패 | DB 관리)
 *       ② 실행 이력은 최근 5건 고정 — 접힘(details) 없음 ③ 변경 소식·페이지 갱신은 2줄(페이지가 묶은 재료 — change-groups.ts) + "모두 보기 N →"(드릴다운)
 *       ④ 0건이어도 제목 + "없음"(자리가 사라지면 격자가 흔들린다) ⑤ aborted 행의 소요는 "—", 결과는 "중단(프로세스 종료)"
 *       ⑥ 대기열 타일은 흐름 수(여섯)만큼의 열 한 줄.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { StatusBody, type StatusBodyProps, type QueueItem } from "@/app/status/status-view";
import { PREVIEW_ROWS, RUN_PREVIEW_ROWS } from "@/app/status/entity-feed";
import { STREAM_KEYS } from "@/inbox/streams";
import { JOB_META } from "@/jobs/registry-meta";
import type { RunView } from "@/jobs/view";
import type { RecentEvent } from "@/events/paper-events";
import type { FeedRow } from "@/classify/entity-history";
import { notAskedLine } from "@/authors/worth-asking";
import { groupEvents, groupFeedRows } from "@/app/status/change-groups";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const NOW = Date.parse("2026-10-19T03:00:00Z");

const run = (n: number, over: Partial<RunView> = {}): RunView => ({
  id: `r${n}`, job: "note", label: JOB_META.note.label,
  startedAt: new Date(NOW - n * 60_000).toISOString(), finishedAt: new Date(NOW - n * 60_000 + 30_000).toISOString(),
  durationMs: 30_000, status: "ok", summary: `요약${n}`, provider: null, model: null, ...over,
});
const event = (n: number): RecentEvent => ({
  id: `e${n}`, paperId: `p${n}`, paperTitle: `논문${n}`, kind: "citation_surge",
  title: `논문${n} — 피인용 100→${200 + n} (+${100 + n})`, createdAt: new Date(NOW - n * 3_600_000),
});
const feedRow = (n: number): FeedRow => ({
  kind: "method", slug: `m${n}`, name: `개념${n}`, sectionKey: "definition", action: "update", actor: "llm",
  reason: "근거", sourcePaperTitle: "논문", createdAt: new Date(NOW - n * 3_600_000),
});
const stream = (label: string): QueueItem => ({ label, n: 1, href: `/inbox?stream=${label}` });

function props(over: Partial<StatusBodyProps> = {}): StatusBodyProps {
  return {
    now: NOW,
    streams: STREAM_KEYS.map((k) => stream(k)),
    metrics: [{ label: "노트 생성 대기", n: 3, href: null, hint: "잡 관리에서" }, { label: "인용 빈틈", n: 2, href: "/recommend?from=%2Fstatus#src-gap" }],
    freshness: [{ source: "s2", label: "S2", intervalDays: 7, lastOk: new Date(NOW), lastPartial: false, daysAgo: 1, dueInDays: 6, status: "fresh" }],
    runs: Array.from({ length: 8 }, (_, i) => run(i + 1)),
    runsMore: 50,
    // 페이지(status/page.tsx)와 같은 길 — 묶고 앞 PREVIEW_ROWS줄.
    eventGroups: groupEvents(Array.from({ length: 5 }, (_, i) => event(i + 1)), NOW, "/status").slice(0, PREVIEW_ROWS),
    eventsTotal: 118,
    feedGroups: groupFeedRows(Array.from({ length: 5 }, (_, i) => feedRow(i + 1)), NOW, "/status").slice(0, PREVIEW_ROWS),
    feedTotal: 1387,
    failedPapers: [],
    ...over,
  };
}
const render = (p: StatusBodyProps) => renderToStaticMarkup(
  <AppRouterContext.Provider value={routerStub}><StatusBody {...p} /></AppRouterContext.Provider>,
);
/** data-status-sec 순서(마크업 = 세로 순서 — 2열은 왼쪽이 먼저). */
const secs = (html: string) => [...html.matchAll(/data-status-sec="(\w+)"/g)].map((m) => m[1]);
/** class="status-cols" 격자 덩어리 둘 — 각 덩어리 안의 절. 덩어리는 다음 status-cols(또는 끝)까지. */
function colGroups(html: string): string[][] {
  return html.split('class="status-cols"').slice(1).map(secs);
}

describe("StatusBody — 한 화면 배치", () => {
  it("절 일곱(+ 페이지 머리 = 여덟) — 전폭(대기열·신선도) 뒤 2열 둘(실행 이력 | 변경 소식·페이지 갱신 · 처리 실패 | DB 관리)", () => {
    const html = render(props());
    expect(secs(html)).toEqual(["queue", "freshness", "runs", "events", "feed", "failed", "db"]);
    expect(colGroups(html)).toEqual([["runs", "events", "feed"], ["failed", "db"]]);
  });

  it("대기열 — 흐름 타일은 (넓은 칸에서) 흐름 수만큼의 열 한 줄, 그 아래 지표 칸이 같은 열(한 줄 칸 — 행 높이 32) · 열 수는 --st-cols로(globals.css .st-tiles가 좁은 칸에서 접는다)", () => {
    const html = render(props());
    expect(html.split(`class="st-tiles" style="--st-cols:${STREAM_KEYS.length}`).length - 1).toBe(2);
    expect(STREAM_KEYS.length).toBe(6);
    const queue = html.split('data-status-sec="freshness"')[0];
    expect(queue).toContain("data-status-metrics");
    expect(queue).toContain(">노트 생성 대기<");
    expect(queue).toContain("min-height:32px");
  });

  it("실행 이력은 최근 5건 고정 — 접힘(details·'더 보기') 없음 · 머리 링크 '모두 보기 50 →' /status/jobs", () => {
    const html = render(props());
    expect(RUN_PREVIEW_ROWS).toBe(5);
    for (let i = 1; i <= 5; i++) expect(html).toContain(`>요약${i}<`);
    expect(html).not.toContain(">요약6<");
    expect(html).not.toContain("<details");
    expect(html).not.toContain("더 보기");
    expect(html).toMatch(/href="\/status\/jobs"[^>]*>모두 보기 50 →</);
  });

  it("변경 소식·페이지 갱신은 2건 + '모두 보기 N →' 드릴다운(2026-10-19 실측 — 3건이면 오른쪽 열이 왼쪽 실행 이력보다 높아 900을 20 넘겼다)", () => {
    const html = render(props());
    expect(PREVIEW_ROWS).toBe(2);
    for (let i = 1; i <= 2; i++) expect(html).toContain(`>논문${i}<`);
    expect(html).not.toContain(">논문3<");
    for (let i = 1; i <= 2; i++) expect(html).toContain(`>개념${i}<`);
    expect(html).not.toContain(">개념3<");
    expect(html).toMatch(/href="\/status\/events"[^>]*>모두 보기 118 →</);
    expect(html).toMatch(/href="\/status\/feed"[^>]*>모두 보기 1387 →</);
    // "무엇" 칸은 논문 머리를 뗀 나머지 — 논문 칸과 같은 제목을 두 번 적지 않는다.
    expect(html).toContain(">피인용 100→201 (+101)<");
  });

  it("0건이어도 제목 + '없음' — 변경 소식·페이지 갱신·처리 실패", () => {
    const html = render(props({ eventGroups: [], eventsTotal: 0, feedGroups: [], feedTotal: 0 }));
    expect(html).toContain("변경 소식 (Events)");
    expect(html).toContain("페이지 갱신");
    expect(html.match(/>없음</g) ?? []).toHaveLength(2);
    expect(html).toContain("없음 — 모든 논문의 인제스트 단계가 정상입니다.");
    expect(secs(html)).toHaveLength(7);
  });

  it("aborted(좌초) 행 — 결과 '중단(프로세스 종료)', 소요는 걸린 시간이 아니라 '—'", () => {
    const aborted = run(1, { status: "aborted", durationMs: 20 * 3_600_000 });
    const html = render(props({ runs: [aborted] }));
    expect(html).toContain(">중단(프로세스 종료)<");
    expect(html).not.toContain("1200분");
    expect(html).toContain('<span class="st-dur" style="color:var(--muted)">—</span>');
  });

  it("🔴 사람에게 묻지 않고 둔 저자 일 한 줄(2026-11-24) — 대기열 절 안 지표 칸 아래 · 보조 글 · 링크 없음 · 없으면 줄도 없다", () => {
    const line = notAskedLine({ identity: 85, affiliation: 21, pair: 122 })!;
    const html = render(props({ notAsked: line }));
    const queue = html.split('data-status-sec="freshness"')[0];
    expect(queue).toMatch(/<p data-status-not-asked="" style="font-size:11px;color:var\(--muted\)[^"]*">[^<]+<\/p>/);
    expect(queue).toContain(`>${line}</p>`);
    expect(queue.indexOf("data-status-metrics")).toBeLessThan(queue.indexOf("data-status-not-asked"));
    expect(line).toContain("신원 확인 85명 · 지금 소속 확인 21명 · 같은 사람인지 확인 122건");
    for (const term of ["LLM", "S2", "쌍", "잡"]) expect(line).not.toContain(term); // 용어집 규칙 3
    expect(render(props())).not.toContain("data-status-not-asked");
    expect(render(props({ notAsked: notAskedLine({ identity: 0, affiliation: 0, pair: 0 }) }))).not.toContain("data-status-not-asked");
  });
});
