/**
 * 출처 은하수 가스 안 별의 확인 결과(v8.8 · 2026-11-19) — 못 정한 별을 "출처 없음"과 한 덩어리 "아직 게재 전"으로 세지 않는다.
 *   ① query2 G2Node.venueGas(서버 — venue-awaiting venueGasState · venueRecheckNote 한 벌) ② gasSplitOf(범례 줄·가스 카드가 같은 수)
 *   ③ 말(VENUE_COPY.gasSplit·gasLegend·gasStar — 0인 칸은 뺀다 · 상대 시간어 없음) ④ 별 카드 한 줄(LineageCard venueLine)
 *   ⑤ 가스 카드(VenueSimpleCard — 나눔 줄 · 출처 못 정함 목록)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDb } from "../helpers/db";
import { papers, venues } from "@/db/schema";
import { loadGraph2 } from "@/graph/query2";
import { gasSplitOf } from "@/graph/venue-sky";
import { VENUE_COPY } from "@/graph/mode-copy";
import { LineageCard } from "@/app/graph/lineage-card";
import { VenueSimpleCard } from "@/app/graph/venue-card";

describe("query2 venueGas — 가스 별(출처 없음)만, 서버가 정한 한 낱말 + 확인한 날 + 재확인 한 마디", () => {
  it("출처 없음 · 못 정함 · 아직 찾아보지 않음 · 출처 있는 논문은 null", async () => {
    const db = await createTestDb();
    const [v] = await db.insert(venues).values({ slug: "chi", shortName: "CHI", fullName: "CHI", kind: "conference" }).returning();
    const at = new Date(2026, 10, 15, 12); // 로컬 2026-11-15 정오 → 다음 재확인 + 90일 = 2027-02-13
    const now = new Date(2026, 10, 19, 12);
    const [none, unsure, unchecked, linked] = await db.insert(papers).values([
      { title: "none", publicationDate: "2025-09", venueCheckedAt: at, venueCheck: { verdict: "unpublished", reason: "r" } },
      { title: "unsure", publicationDate: "2025-09", venueCheckedAt: at, venueCheck: { verdict: "unsure", reason: "r" } },
      { title: "unchecked", publicationDate: "2025-09" },
      { title: "linked", publicationDate: "2025-09", venueId: v.id, venueSource: "s2" },
    ]).returning({ id: papers.id });
    const g = await loadGraph2(db, now);
    const gas = (id: string) => g.nodes.find((n) => n.id === id)!.venueGas;
    expect(gas(none.id)).toEqual({ state: "none", checkedAt: at.toISOString(), note: "다음 재확인 2027-02-13쯤" });
    expect(gas(unsure.id)).toEqual({ state: "unsure", checkedAt: at.toISOString(), note: "다음 재확인 2027-02-13쯤" });
    expect(gas(unchecked.id)).toEqual({ state: "unchecked", checkedAt: null, note: null });
    expect(gas(linked.id)).toBeNull();
  });
});

describe("gasSplitOf · 말", () => {
  it("가스 레인 별을 셋으로 센다 — 모르면 아직 찾아보지 않음(출처 없음이라고 말할 근거가 없다)", () => {
    const st: Record<string, "none" | "unsure" | "unchecked"> = { a: "none", b: "none", c: "unsure" };
    expect(gasSplitOf(["a", "b", "c", "d"], (id) => st[id])).toEqual({ none: 2, unsure: 1, unchecked: 1 });
  });
  it("나눔 줄·범례 줄 — 0인 칸은 뺀다 · 별 카드 한 줄(확인한 날 · 재확인 한 마디)", () => {
    expect(VENUE_COPY.gasSplit({ none: 162, unsure: 3, unchecked: 0 })).toBe("출처 없음 162편 · 출처 못 정함 3편");
    expect(VENUE_COPY.gasSplit({ none: 0, unsure: 0, unchecked: 2 })).toBe("아직 찾아보지 않음 2편");
    expect(VENUE_COPY.gasLegend({ none: 162, unsure: 3, unchecked: 0 }))
      .toBe("가스 안 별 — 출처 없음 162편 · 출처 못 정함 3편(별을 누르면 확인한 날과 다음 재확인 날짜)");
    expect(VENUE_COPY.gasStar("unsure", "2026-11-15", "다음 재확인 2027-02-13쯤"))
      .toBe("아직 게재 전 — 출처 못 정함(2026-11-15 자동 확인) · 다음 재확인 2027-02-13쯤");
    expect(VENUE_COPY.gasStar("none", "2026-11-15", "재확인 중단 — 2회 연속 출처 없음"))
      .toBe("아직 게재 전 — 출처 없음(2026-11-15 자동 확인) · 재확인 중단 — 2회 연속 출처 없음");
    expect(VENUE_COPY.gasStar("unchecked", null, null)).toBe("아직 게재 전 — 출처를 아직 찾아보지 않음");
    expect(VENUE_COPY.gasUnsureTitle(3)).toBe("출처 못 정함 3편");
    for (const w of [VENUE_COPY.gasSplit({ none: 1, unsure: 1, unchecked: 1 }), VENUE_COPY.gasStar("none", "2026-11-15", null)]) {
      expect(w).not.toMatch(/요즘|최근|나중에|그 뒤|이후|LLM|S2/);
    }
  });
});

describe("별 카드 · 가스 카드 렌더", () => {
  const noop = () => {};
  it("가스 별 한 줄은 제목 아래(venueLine) · 없으면 줄 없음 · 폴드 peek에서는 half부터", () => {
    const node = { id: "p1", title: "Continuous Context Management", hue: "#6f9dff" };
    const line = "아직 게재 전 — 출처 못 정함(2026-10-20 자동 확인) · 다음 재확인 2027-01-18쯤";
    const html = renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} venueLine={line} />);
    expect(html).toContain("data-venue-gas");
    expect(html).toContain(line);
    expect(html.indexOf(node.title)).toBeLessThan(html.indexOf(line));
    expect(renderToStaticMarkup(<LineageCard node={node} extra={null} onClose={noop} />)).not.toContain("data-venue-gas");
    expect(renderToStaticMarkup(<LineageCard variant="sheet" sheetStage="peek" node={node} extra={null} onClose={noop} venueLine={line} />)).not.toContain(line);
  });
  it("가스 카드 — 나눔 줄 + 출처 못 정함 목록(고르면 그 별로 — 넘치면 외 N편)", () => {
    const card = {
      kind: "unpublished" as const, title: VENUE_COPY.gasName, count: 165, yearMin: 2013, yearMax: 2026, members: [], topPapers: [],
      years: ["2026년 93편 · 그해 논문의 72%"], split: "출처 없음 162편 · 출처 못 정함 3편",
      unsure: [
        { id: "u1", title: "Continuous Context Management", citationCount: null },
        { id: "u2", title: "An Empirical Study of Proactive Coding Agents", citationCount: 3 },
        { id: "u3", title: "Language Modelling for Speaker Diarization", citationCount: 12 },
      ],
    };
    const html = renderToStaticMarkup(<VenueSimpleCard card={card} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />);
    expect(html).toContain("가스 안 별");
    expect(html).toContain("출처 없음 162편 · 출처 못 정함 3편");
    expect(html).toContain("출처 못 정함 3편");
    expect(html).toContain("Continuous Context Management");
    expect(html).not.toContain("외 ");
    const many = { ...card, unsure: Array.from({ length: 7 }, (_, i) => ({ id: `u${i}`, title: `P${i}`, citationCount: null })) };
    expect(renderToStaticMarkup(<VenueSimpleCard card={many} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />)).toContain("외 2편");
    // 기타 물줄기 카드에는 나눔·목록이 없다
    const minor = { ...card, kind: "minor" as const, title: "기타 4곳" };
    expect(renderToStaticMarkup(<VenueSimpleCard card={minor} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />)).not.toContain("가스 안 별");
  });
});
