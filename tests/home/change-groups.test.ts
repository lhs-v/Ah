/**
 * 변경 소식·페이지 갱신 줄의 재료(src/app/status/change-groups.ts — 2026-11-26 사용자 "변경 소식 모두 보기 들어가서 봐도 무엇이 잘려보여,
 * 논문 보다 무엇이 중요하지 않을까?"). 화면은 재료(문자열·수)만 받아 그린다 — 묶기·문구·링크·시각 문자열은 여기 한 곳.
 */
import { describe, it, expect } from "vitest";
import { eventKindCounts, eventWhat, groupEvents, groupFeedRows, FEED_GROUP_GAP_MS } from "@/app/status/change-groups";
import { PAPER_EVENT_KIND_LABEL, type RecentEvent } from "@/events/paper-events";
import type { FeedRow } from "@/classify/entity-history";

const NOW = Date.parse("2026-11-26T12:00:00Z");
const H = 3_600_000;
const ev = (id: string, paperId: string, kind: RecentEvent["kind"], what: string, hoursAgo: number, paperTitle = `논문 ${paperId}`): RecentEvent => ({
  id, paperId, paperTitle, kind, title: `${paperTitle} — ${what}`, createdAt: new Date(NOW - hoursAgo * H),
});
const fr = (slug: string, sectionKey: FeedRow["sectionKey"], minutesAgo: number, o: Partial<FeedRow> = {}): FeedRow => ({
  kind: "method", slug, name: slug.toUpperCase(), sectionKey, action: "create", actor: "llm",
  reason: `${sectionKey} 근거`, sourcePaperTitle: "근거 논문", createdAt: new Date(NOW - minutesAgo * 60_000), ...o,
});

describe("변경 소식 — 같은 논문·같은 종류는 한 줄(최신 + 지난 소식)", () => {
  it("논문·종류로 묶고 줄 순서는 최신 소식 순 · 무엇은 논문 머리를 뗀 문장", () => {
    const groups = groupEvents([
      ev("a1", "A", "citation_surge", "피인용 3,946→4,057 (+111)", 24),
      ev("b1", "B", "citation_milestone", "피인용 1,000 돌파 (981→1,031)", 30),
      ev("a2", "A", "citation_surge", "피인용 3,946→4,055 (+109)", 72),
      ev("a3", "A", "citation_surge", "피인용 3,946→4,051 (+105)", 120),
      ev("a4", "A", "venue_change", "IAAI 2020 게재 확인", 200),
    ], NOW, "/status/events");
    expect(groups.map((g) => g.key)).toEqual(["A|citation_surge", "B|citation_milestone", "A|venue_change"]);
    const a = groups[0];
    expect(a.latest.what).toBe("피인용 3,946→4,057 (+111)");
    expect(a.older.map((o) => o.what)).toEqual(["피인용 3,946→4,055 (+109)", "피인용 3,946→4,051 (+105)"]);
    expect(a.kindLabel).toBe(PAPER_EVENT_KIND_LABEL.citation_surge);
    expect(a.paperTitle).toBe("논문 A");
    expect(a.paperHref).toBe("/papers/A?from=%2Fstatus%2Fevents");
  });
  it("시각은 서버가 문자열로 — 상대(1일 전) · 절대(MM-DD HH:mm) 둘 다(절대 병기는 사용자 요청 08-06)", () => {
    const [g] = groupEvents([ev("a1", "A", "citation_surge", "x", 24)], NOW, "/status/events");
    expect(g.latest.when).toBe("1일 전");
    expect(g.latest.abs).toMatch(/^\d{2}-\d{2} \d{2}:\d{2}$/);
  });
  it("무엇 — 머리가 논문 제목과 다르면(제목이 바뀐 옛 소식) 원문 그대로 · 지어내지 않는다", () => {
    expect(eventWhat({ title: "옛 제목 — 피인용 +3", paperTitle: "새 제목" })).toBe("옛 제목 — 피인용 +3");
    expect(eventWhat({ title: "새 제목 — 피인용 +3", paperTitle: "새 제목" })).toBe("피인용 +3");
  });
  it("종류별 수 — 소식 건수(줄 수가 아니다) · 정해진 종류 순서 · 0건 종류는 뺀다", () => {
    const counts = eventKindCounts([
      ev("1", "A", "citation_surge", "x", 1), ev("2", "A", "citation_surge", "x", 2), ev("3", "B", "venue_change", "x", 3),
    ]);
    expect(counts).toEqual([
      { kind: "citation_surge", label: PAPER_EVENT_KIND_LABEL.citation_surge, n: 2 },
      { kind: "venue_change", label: PAPER_EVENT_KIND_LABEL.venue_change, n: 1 },
    ]);
  });
});

describe("시안 ?group=0 — 묶지 않고 하나씩(같은 재료 꼴)", () => {
  it("소식·절 이력 하나가 한 줄 · 지난 소식 없음", () => {
    const evs = [ev("a1", "A", "citation_surge", "x", 1), ev("a2", "A", "citation_surge", "y", 2)];
    const flat = groupEvents(evs, NOW, "/status/events", { merge: false });
    expect(flat.map((g) => g.latest.what)).toEqual(["x", "y"]);
    expect(flat.every((g) => g.older.length === 0)).toBe(true);
    expect(new Set(flat.map((g) => g.key)).size).toBe(2);
    const rows = groupFeedRows([fr("k", "definition", 5), fr("k", "usage", 5)], NOW, "/status/feed", { merge: false });
    expect(rows.map((g) => g.sections)).toEqual([["정의·핵심 아이디어"], ["서재에서의 쓰임"]]);
    expect(new Set(rows.map((g) => g.key)).size).toBe(2);
  });
});

describe("페이지 갱신 — 한 페이지를 한 번에 고친 절들은 한 줄", () => {
  it("같은 엔티티·같은 주체가 묶음 틈(FEED_GROUP_GAP_MS) 안이면 한 줄 · 절 이름은 쓴 순서 · 요약은 행위별 수", () => {
    const groups = groupFeedRows([
      fr("k-means", "definition", 27), fr("k-means", "history", 27), fr("k-means", "usage", 27), fr("k-means", "related", 27, { action: "update" }),
      fr("affinity", "definition", 35),
    ], NOW, "/status/feed");
    expect(groups).toHaveLength(2);
    const k = groups[0];
    expect(k.name).toBe("K-MEANS");
    expect(k.href).toBe("/concepts/k-means?from=%2Fstatus%2Ffeed");
    expect(k.sections).toEqual(["정의·핵심 아이디어", "역사와 변형", "서재에서의 쓰임", "관련 개념과 차이"]);
    expect(k.summary).toBe("절 3개 생성 · 1개 갱신");
    expect(k.sources).toEqual(["근거 논문"]);
    expect(k.items.map((i) => i.reason)).toEqual(["definition 근거", "history 근거", "usage 근거", "related 근거"]);
    expect(k.when).toBe("27분 전");
  });
  it("같은 엔티티라도 묶음 틈을 넘으면 따로 · 다른 엔티티가 사이에 끼면 그 앞뒤는 따로", () => {
    const gapMin = FEED_GROUP_GAP_MS / 60_000;
    const far = groupFeedRows([fr("k", "definition", 10), fr("k", "usage", 10 + gapMin + 1)], NOW, "/status/feed");
    expect(far).toHaveLength(2);
    const split = groupFeedRows([fr("k", "definition", 10), fr("j", "definition", 11), fr("k", "usage", 12)], NOW, "/status/feed");
    expect(split.map((g) => g.name)).toEqual(["K", "J", "K"]);
  });
  it("사람이 직접 고친 행 — 근거·근거 논문을 붙이지 않는다(user_edit 행은 계약상 null — 인과 덧말은 거짓)", () => {
    const [g] = groupFeedRows([fr("k", "definition", 5, { actor: "user", action: "user_edit", reason: "남은 값", sourcePaperTitle: "남은 논문" })], NOW, "/status/feed");
    expect(g.summary).toBe("절 1개 직접 수정");
    expect(g.sources).toEqual([]);
    expect(g.items[0].reason).toBeNull();
  });
  it("저자·기관 절 이름은 그 kind의 말(누구인가 · 서재 논문 요약)", () => {
    const [g] = groupFeedRows([fr("qihao-zhu", "definition", 5, { kind: "author", name: "Qihao Zhu" }), fr("qihao-zhu", "usage", 5, { kind: "author", name: "Qihao Zhu" })], NOW, "/status/feed");
    expect(g.sections).toEqual(["누구인가", "서재 논문 요약"]);
    expect(g.href).toBe("/authors/qihao-zhu?from=%2Fstatus%2Ffeed");
  });
});
