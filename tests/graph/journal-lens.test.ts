/**
 * 지도 관측 일지 렌즈(일지 2묶음 → 지도 UX 2026-10-23) — 순수 함수. 일지(Journal)를 손으로 만들어 넣는다(DB 없음).
 *   toLens(자리 id = 일지 slot · Date → ms · 별·다시 본 별은 id만) · sessionOfPaper · revisitsOfPaper · sessionIndex · lensOrder · journalHref.
 */
import { describe, it, expect } from "vitest";
import type { Journal, JournalStar, Revisit, Session, SessionKind } from "@/journal/sessions";
import { journalHref, lensOrder, revisitsOfPaper, sessionIndex, sessionOfPaper, slotOf, toLens } from "@/graph/journal-lens";
import { KIND_GLYPH } from "@/journal/glyphs";
import { KIND_GLYPH as UI_GLYPH } from "@/app/graph/journal/journal-ui";

const T0 = Date.UTC(2026, 9, 20, 1, 0);
const star = (id: string, min: number): JournalStar => ({
  id, title: id, anchorId: null, hue: "#888", createdAt: new Date(T0 + min * 60_000), noteReady: false, visited: false, bibliographyOnly: false,
});
const rv = (paperId: string, from: string): Revisit => ({ paperId, fromSessionId: from, title: paperId, anchorId: null, hue: "#888", at: new Date(T0) });
const session = (id: string, kind: SessionKind, min: number, papers: JournalStar[], revisits: Revisit[] = [], unresolved = 0): Session => ({
  id, kind, label: `L-${id}`, why: null, at: new Date(T0 + min * 60_000), day: "2026-10-20", topics: [], papers, revisits, unresolved, batch: null,
});

// at 오름차순 — seed(0분) · chat A(60분) · chat B(60분, 같은 시각) · recommend(120분)
const journal: Journal = {
  sessions: [
    session("seed", "seed", 0, [star("p1", 0), star("p2", 0)]),
    session("chat:code:a", "chat", 60, [star("p3", 60), star("p4", 61)], [rv("p1", "seed")], 2),
    session("chat:app:b", "chat", 60, [star("p5", 60)], [rv("p1", "seed")]),
    session("recommend:x", "recommend", 120, [star("p6", 120)], [rv("p3", "chat:code:a")]),
  ],
  threads: [], anchors: [], totals: { stars: 6, revisitedStars: 2, revisits: 3, unresolved: 2 },
};
const lens = toLens(journal);

describe("toLens", () => {
  it("자리 id(sN — 일지 두루마리와 같은 값) · 종류·이름·날 · at → ms · 별·다시 본 별은 id만 · 못 찾은 수", () => {
    expect(lens.sessions.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
    expect(slotOf(1)).toBe("s1");
    expect(lens.sessions[1]).toEqual({
      id: "s1", kind: "chat", label: "L-chat:code:a", day: "2026-10-20", atMs: T0 + 60 * 60_000, why: null,
      paperIds: ["p3", "p4"], revisitIds: ["p1"], unresolved: 2,
    });
  });
});

describe("별 → 세션", () => {
  it("sessionOfPaper: 별이 선 세션 한 곳", () => {
    const m = sessionOfPaper(lens);
    expect(m.get("p1")).toBe("s0");
    expect(m.get("p4")).toBe("s1");
    expect(m.get("p6")).toBe("s3");
    expect(m.get("nope")).toBeUndefined();
  });
  it("revisitsOfPaper: 그 별을 다시 본 세션들(at 순)", () => {
    const m = revisitsOfPaper(lens);
    expect(m.get("p1")).toEqual(["s1", "s2"]);
    expect(m.get("p3")).toEqual(["s3"]);
    expect(m.get("p2")).toBeUndefined();
  });
});

// (늦게 들어온 별을 숨기던 렌즈 함수는 지도 UX 스펙 2026-10-23 D1로 은퇴 — 이름은 tests/jobs/retired-names.test.ts가 막는다.)

describe("sessionIndex · lensOrder · journalHref", () => {
  it("sessionIndex: 자리 → 인덱스, null·모르는 id → -1", () => {
    expect(sessionIndex(lens, "s2")).toBe(2);
    expect(sessionIndex(lens, null)).toBe(-1);
    expect(sessionIndex(lens, "chat:code:a")).toBe(-1); // 원래 세션 id는 주소 값이 아니다
  });
  it("lensOrder: 세션 at 순 → 세션 안 들어온 순", () => {
    expect(lensOrder(lens)).toEqual(["p1", "p2", "p3", "p4", "p5", "p6"]);
  });
  it("journalHref: 세션이 있으면 그 행을 펼치는 주소 + from(해시는 끝)", () => {
    expect(journalHref("s1", "/graph")).toBe("/graph/journal?open=s1&from=%2Fgraph#s1");
    expect(journalHref(null, "/graph")).toBe("/graph/journal?from=%2Fgraph");
  });
  it("종류 글리프는 한 벌(일지 화면이 같은 상수를 다시 내보낸다)", () => {
    expect(UI_GLYPH).toBe(KIND_GLYPH);
  });
});
