import { describe, it, expect } from "vitest";
import type { AuthorPaperSnap, AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetails } from "@/ingest/semantic-scholar";
import { pickAuthorSnapshot, diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";

const NOW = new Date("2026-09-11T00:00:00Z");
const DETAILS: AuthorDetails = { hIndex: 10, paperCount: 50, citationCount: 1000, affiliations: ["X"], homepage: null };
const snap = (over: Partial<AuthorPaperSnap> & { s2Id: string }): AuthorPaperSnap => ({
  arxivId: null, title: `title-${over.s2Id}`, year: 2020, venue: null, citationCount: 0, ...over,
});

describe("pickAuthorSnapshot — 상위 10·최근 2년 ≤30·겹침 양쪽(§8.2, 결정 4)", () => {
  it("topCited = citationCount desc → year desc → title asc 상위 10 · null 인용은 꼬리", () => {
    const items = [
      ...Array.from({ length: 11 }, (_, i) => snap({ s2Id: `c${i}`, citationCount: i, year: 2010 })),
      snap({ s2Id: "tie-old", citationCount: 5, year: 2009, title: "a" }),
      snap({ s2Id: "tie-new", citationCount: 5, year: 2011, title: "b" }),
      snap({ s2Id: "nullcc", citationCount: null, year: 2010 }),
    ];
    const s = pickAuthorSnapshot(items, false, DETAILS, NOW);
    expect(s.topCited).toHaveLength(10);
    expect(s.topCited[0].s2Id).toBe("c10");
    // 동률 5: year desc가 먼저(tie-new 2011 > c5 2010 > tie-old 2009)
    const fives = s.topCited.filter((p) => p.citationCount === 5).map((p) => p.s2Id);
    expect(fives).toEqual(["tie-new", "c5", "tie-old"]);
    expect(s.topCited.find((p) => p.s2Id === "nullcc")).toBeUndefined();
  });
  it("recent = year ≥ now.year−1 만 · year desc → citationCount desc · 상한 30 · year null 제외", () => {
    const items = [
      ...Array.from({ length: 31 }, (_, i) => snap({ s2Id: `r${i}`, year: 2026, citationCount: i })),
      snap({ s2Id: "last-year", year: 2025, citationCount: 999 }),
      snap({ s2Id: "too-old", year: 2024, citationCount: 9999 }),
      snap({ s2Id: "no-year", year: null, citationCount: 9999 }),
    ];
    const s = pickAuthorSnapshot(items, false, DETAILS, NOW);
    expect(s.recent).toHaveLength(30);
    expect(s.recent[0].s2Id).toBe("r30"); // 2026 안에서 인용 desc
    expect(s.recent.map((p) => p.s2Id)).not.toContain("last-year"); // 2026 31편이 30 상한을 먹는다
    expect(s.recent.map((p) => p.s2Id)).not.toContain("too-old");
    expect(s.recent.map((p) => p.s2Id)).not.toContain("no-year");
    // 2026 편수를 줄이면 2025가 들어온다(경계 = now.year − 1 포함)
    const s2 = pickAuthorSnapshot(items.slice(29), false, DETAILS, NOW);
    expect(s2.recent.map((p) => p.s2Id)).toContain("last-year");
    expect(s2.recent.map((p) => p.s2Id)).not.toContain("too-old");
  });
  it("recent 컷 연도는 fetchedAt(UTC)과 같은 달력 — 연말 경계에서 로컬 연도로 밀리지 않는다", () => {
    const eve = new Date("2025-12-31T23:00:00Z"); // TZ에 따라 로컬 연도는 2026일 수 있다(KST 등)
    const items = [snap({ s2Id: "y2024", year: 2024 }), snap({ s2Id: "y2025", year: 2025 })];
    const s = pickAuthorSnapshot(items, false, DETAILS, eve);
    const cut = Number(s.fetchedAt.slice(0, 4)) - 1; // 컷은 fetchedAt과 같은 달력에서 나와야 한다
    expect(cut).toBe(2024);
    expect(s.recent.map((p) => p.s2Id)).toEqual(["y2025", "y2024"]); // year desc · 2024도 포함
  });
  it("겹치는 논문은 양쪽 표에 그대로 · fetchedAt ISO · truncated·지표 3 전달", () => {
    const items = [snap({ s2Id: "both", year: 2026, citationCount: 100 }), snap({ s2Id: "old", year: 2000, citationCount: 50 })];
    const s = pickAuthorSnapshot(items, true, DETAILS, NOW);
    expect(s.topCited.map((p) => p.s2Id)).toEqual(["both", "old"]);
    expect(s.recent.map((p) => p.s2Id)).toEqual(["both"]);
    expect(s.fetchedAt).toBe("2026-09-11T00:00:00.000Z");
    expect(s.truncated).toBe(true);
    expect([s.hIndex, s.paperCount, s.citationCount]).toEqual([10, 50, 1000]);
  });
});

function profile(over: Partial<AuthorProfileSnapshot>): AuthorProfileSnapshot {
  return { fetchedAt: "2026-01-01T00:00:00.000Z", hIndex: 10, paperCount: 50, citationCount: 1000, truncated: false, topCited: [], recent: [], ...over };
}

describe("diffAuthorSnapshots — 마지막 갱신 이후 달라진 것(§8.4)", () => {
  it("base null → firstTime·나머지 빈손", () => {
    expect(diffAuthorSnapshots(null, profile({}))).toEqual({
      firstTime: true, newPapers: [], citationDelta: null, hIndexDelta: null, paperCountDelta: null, enteredTop10: [],
    });
  });
  it("newPapers = latest(top∪recent) − base(top∪recent) s2Id 차집합(양쪽 표 중복 1회) · enteredTop10 = 상위 10 신규 제목", () => {
    const base = profile({ topCited: [snap({ s2Id: "a" })], recent: [snap({ s2Id: "b" })] });
    const latest = profile({
      topCited: [snap({ s2Id: "a" }), snap({ s2Id: "n1", title: "New One" })],
      recent: [snap({ s2Id: "n1", title: "New One" }), snap({ s2Id: "b" }), snap({ s2Id: "n2", title: "New Two" })],
    });
    const d = diffAuthorSnapshots(base, latest);
    expect(d.firstTime).toBe(false);
    expect(d.newPapers).toEqual([{ s2Id: "n1", title: "New One" }, { s2Id: "n2", title: "New Two" }]);
    expect(d.enteredTop10).toEqual(["New One"]);
  });
  it("지표 delta = latest − base · 어느 쪽이든 null이면 null", () => {
    const d = diffAuthorSnapshots(
      profile({ citationCount: 1000, hIndex: 10, paperCount: null }),
      profile({ citationCount: 1412, hIndex: 9, paperCount: 55 }),
    );
    expect([d.citationDelta, d.hIndexDelta, d.paperCountDelta]).toEqual([412, -1, null]);
  });
});

describe("formatSnapshotDiff — '신규 3편·인용 +412' 한 줄(변화 0이면 빈 문자열)", () => {
  it("항목을 '·'로 잇고 부호를 붙인다", () => {
    expect(formatSnapshotDiff({
      firstTime: false, newPapers: [{ s2Id: "1", title: "a" }, { s2Id: "2", title: "b" }, { s2Id: "3", title: "c" }],
      citationDelta: 412, hIndexDelta: 0, paperCountDelta: -2, enteredTop10: ["a"],
    })).toBe("신규 3편·인용 +412·논문 수 -2·상위 10 진입 1편");
  });
  it("변화 0 · firstTime → ''", () => {
    expect(formatSnapshotDiff({ firstTime: false, newPapers: [], citationDelta: 0, hIndexDelta: null, paperCountDelta: 0, enteredTop10: [] })).toBe("");
    expect(formatSnapshotDiff(diffAuthorSnapshots(null, profile({})))).toBe("");
  });
});
