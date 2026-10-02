/**
 * 오늘의 관측 피드(스펙 §3.3) — 이번 사이클의 피드는 **시간순 상한 5**가 전부다.
 * 순위·감쇠·종류 비율은 이월(§5)이므로 여기서 지어내지 않는다: 지금 잡을 계약은
 * "두 종류를 한 줄로 섞되 최신이 위, 다섯 장에서 끊는다" 하나다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import TodayFeed, { mergeFeed, noteFirstSentence, type FeedNote } from "@/app/home/today-feed";
import { FEED_MAX } from "@/app/home/home-scale";
import type { RecentEvent } from "@/events/paper-events";

const at = (iso: string) => new Date(iso);
const ev = (id: string, iso: string, title = "인용이 급증했습니다"): RecentEvent => ({
  id, paperId: `pe-${id}`, paperTitle: `논문 ${id}`, kind: "citation_surge", title, createdAt: at(iso),
});
const note = (id: string, iso: string, summary = "이 논문은 주의만으로 번역을 푼다. 둘째 문장."): FeedNote => ({
  paperId: `pn-${id}`, paperTitle: `노트 ${id}`, createdAt: at(iso), summary,
});

describe("noteFirstSentence", () => {
  it("요약의 첫 문장만 — 둘째 문장은 버린다", () => {
    expect(noteFirstSentence("이 논문은 주의만으로 번역을 푼다. 둘째 문장.")).toBe("이 논문은 주의만으로 번역을 푼다.");
  });
  it("마크다운 머리(#·-·>)는 떼고 첫 줄을 쓴다", () => {
    expect(noteFirstSentence("## 요약\n첫 문장이다. 둘째.")).toBe("첫 문장이다.");
    expect(noteFirstSentence("- 항목 하나다.")).toBe("항목 하나다.");
  });
  it("빈 요약·null은 빈 문자열(카드가 빈 줄을 그리지 않게)", () => {
    expect(noteFirstSentence(null)).toBe("");
    expect(noteFirstSentence("   ")).toBe("");
  });
});

describe("mergeFeed", () => {
  it("기록 갱신 소식(citation_milestone)은 '기록 갱신' 배지 — 새 kind가 '변경'으로 뭉개지지 않는다", () => {
    const [item] = mergeFeed([{ ...ev("m", "2026-09-20T10:00:00"), kind: "citation_milestone" }], [], FEED_MAX);
    expect(item.badge).toBe("기록 갱신");
  });

  it("두 종류를 시간 내림차순으로 섞는다", () => {
    const out = mergeFeed([ev("a", "2026-09-18T10:00:00"), ev("b", "2026-09-20T10:00:00")],
      [note("n", "2026-09-19T10:00:00")], FEED_MAX);
    expect(out.map((i) => i.title)).toEqual(["논문 b", "노트 n", "논문 a"]);
    expect(out.map((i) => i.kind)).toEqual(["news", "note", "news"]);
  });

  it("상한에서 끊는다 — 최신 5장만", () => {
    const events = Array.from({ length: 10 }, (_, i) => ev(`e${i}`, `2026-09-${10 + i}T10:00:00`));
    const out = mergeFeed(events, [], FEED_MAX);
    expect(out).toHaveLength(5);
    expect(out[0].title).toBe("논문 e9"); // 가장 최신이 맨 위
  });

  it("노트 카드는 요약 첫 문장을, 소식 카드는 이벤트 제목을 한 줄로 싣는다", () => {
    const [n, e] = mergeFeed([ev("a", "2026-09-18T10:00:00", "출처가 바뀌었습니다")],
      [note("n", "2026-09-19T10:00:00")], FEED_MAX);
    expect(n.line).toBe("이 논문은 주의만으로 번역을 푼다.");
    expect(e.line).toBe("출처가 바뀌었습니다");
    expect(n.href).toContain("/papers/pn-n");
    expect(e.href).toContain("/papers/pe-a");
  });

  it("빈 입력은 빈 목록(피드가 빈 틀을 만들지 않는다)", () => {
    expect(mergeFeed([], [], FEED_MAX)).toEqual([]);
  });
});

describe("TodayFeed — 렌더", () => {
  it("카드마다 종류 배지·제목·한 줄이 선다", () => {
    const items = mergeFeed([ev("a", "2026-09-18T10:00:00")], [note("n", "2026-09-19T10:00:00")], FEED_MAX);
    const html = renderToStaticMarkup(<TodayFeed items={items} />);
    expect(html).toContain("노트 n");
    expect(html).toContain("논문 a");
    expect(html).toContain("이 논문은 주의만으로 번역을 푼다.");
    expect(html).toContain("정리 노트"); // 배지
    expect(html).toContain("인용 급증");
  });

  it("항목이 없으면 섹션 자체를 그리지 않는다", () => {
    expect(renderToStaticMarkup(<TodayFeed items={[]} />)).toBe("");
  });
});
