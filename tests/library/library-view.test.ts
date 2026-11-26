/**
 * 서재 목록의 거르기·정렬·주소(2026-11-26 사용자 "앵커를 눌렀을 때 리스트가 바뀌는 부분에 부하" — 순수 모듈 한 벌: 서버 첫 그림과 클라 전환이 같은
 * 함수를 쓴다). 전엔 칩·정렬·출처·검색을 바꿀 때마다 router.replace → 서버가 papers 전 칸(85MB)을 다시 읽고 622행을 다시 그렸다(실측 약 0.3초 + 117~650KB).
 *   거르기 — 앵커 칩 키 · 출처(셀렉트가 보여 주는 값과 같은 잣대 — 편수 있는 정본 slug, 미게재는 그 행이 있을 때만, 모르는 값은 무필터) · 검색(제목·1저자, 대소문자 무시)
 *   정렬 — 최신 추가(서재에 들어온 시각) · 인용수 · 연도(출판일) 내림차순, 값 없음은 끝, 동률은 최신 추가 → id(결정론 — 전엔 DB 임의 순서)
 *   주소 — 검증된 값만, 기본값은 빼고, 순서 sort·q·anchor·venue(옛 서버 selfQs와 같다) · 옛 ?lane=·?area=는 싣지 않는다
 */
import { describe, it, expect } from "vitest";
import { activeVenue, libraryPath, libraryQuery, libraryQueryString, viewRows, type LibraryQuery, type LibraryRow } from "@/app/library/library-view";

const row = (id: string, over: Partial<LibraryRow> = {}): LibraryRow => ({
  id, title: `Title ${id}`, citations: null, date: null, addedAt: 0, anchor: "residual", venueSlug: null, venueText: null,
  first: null, authors: 0, org: null, summary: null, highlights: 0, stars: 0, models: 0, comet: false, metaBadge: null, noPdf: null,
  status: "ready", queueState: null, mapStatus: "active", ...over,
});
const Q = (over: Partial<LibraryQuery> = {}): LibraryQuery => ({ sort: "added", q: "", anchor: null, venue: null, ...over });
const ids = (rs: LibraryRow[]) => rs.map((r) => r.id);
const OPTIONS = [{ slug: "neurips" }, { slug: "none" }];

describe("libraryQuery — 주소 값 검증", () => {
  it("모르는 정렬은 최신 추가순 · 검색은 앞뒤 공백을 뗀다 · 빈 출처는 null · 앵커는 readAnchorParam 결과 그대로", () => {
    expect(libraryQuery({}, null)).toEqual(Q());
    expect(libraryQuery({ sort: "citations", q: "  bert ", venue: " neurips " }, "a1")).toEqual(Q({ sort: "citations", q: "bert", anchor: "a1", venue: "neurips" }));
    expect(libraryQuery({ sort: "random", venue: "  " }, null)).toEqual(Q());
  });
});

describe("libraryQueryString · libraryPath — 검증된 값만 · 기본값은 빼고 · 순서 sort·q·anchor·venue", () => {
  it("기본 질의는 빈 주소", () => {
    expect(libraryQueryString(Q())).toBe("");
    expect(libraryPath(Q())).toBe("/library");
  });
  it("값이 있으면 그 순서로 — 앵커 이름은 anchor(옛 lane·area는 없다)", () => {
    const q = Q({ sort: "citations", q: "large model", anchor: "a1", venue: "neurips" });
    expect(libraryQueryString(q)).toBe("sort=citations&q=large+model&anchor=a1&venue=neurips");
    expect(libraryPath(q)).toBe("/library?sort=citations&q=large+model&anchor=a1&venue=neurips");
    expect(libraryPath(Q({ anchor: "residual" }))).toBe("/library?anchor=residual");
  });
});

describe("activeVenue — 출처 필터가 실제로 걸리는 값(셀렉트 표시와 같은 잣대)", () => {
  it("편수 있는 정본 slug · 미게재(none)는 옵션에 있을 때만 · 모르는 값·없음은 null", () => {
    expect(activeVenue("neurips", OPTIONS)).toBe("neurips");
    expect(activeVenue("none", OPTIONS)).toBe("none");
    expect(activeVenue("none", [{ slug: "neurips" }])).toBeNull();
    expect(activeVenue("icml", OPTIONS)).toBeNull();
    expect(activeVenue(null, OPTIONS)).toBeNull();
  });
});

describe("viewRows — 거르기", () => {
  const rows = [
    row("a", { anchor: "a1", venueSlug: "neurips", title: "Attention Is All You Need", first: "Ashish Vaswani" }),
    row("b", { anchor: "a2", venueSlug: null, title: "BERT", first: "Jacob Devlin" }),
    row("c", { anchor: "a1", venueSlug: "icml", title: "Adam", first: "Diederik Kingma" }),
  ];
  it("앵커 칩 키", () => {
    expect(ids(viewRows(rows, Q({ anchor: "a1" }), OPTIONS))).toEqual(["a", "c"]);
    expect(ids(viewRows(rows, Q({ anchor: "residual" }), OPTIONS))).toEqual([]);
  });
  it("출처 — 정본 slug · 미게재 · 모르는 값(편수 없는 정본 포함)은 무필터", () => {
    expect(ids(viewRows(rows, Q({ venue: "neurips" }), OPTIONS))).toEqual(["a"]);
    expect(ids(viewRows(rows, Q({ venue: "none" }), OPTIONS))).toEqual(["b"]);
    expect(ids(viewRows(rows, Q({ venue: "icml" }), OPTIONS))).toEqual(["a", "b", "c"]);
  });
  it("검색 — 제목 또는 1저자, 대소문자 무시 · 다른 거르기와 함께", () => {
    expect(ids(viewRows(rows, Q({ q: "bert" }), OPTIONS))).toEqual(["b"]);
    expect(ids(viewRows(rows, Q({ q: "KINGMA" }), OPTIONS))).toEqual(["c"]);
    expect(ids(viewRows(rows, Q({ q: "a", anchor: "a2" }), OPTIONS))).toEqual(["b"]); // "Jacob Devlin"
    expect(ids(viewRows(rows, Q({ q: "zzz" }), OPTIONS))).toEqual([]);
  });
});

describe("viewRows — 정렬", () => {
  const rows = [
    row("old-cited", { addedAt: 1, citations: 900, date: "2017-06-12" }),
    row("new-nocite", { addedAt: 3, citations: null, date: null }),
    row("mid-cited", { addedAt: 2, citations: 900, date: "2023-01-01" }),
    row("newest", { addedAt: 4, citations: 5, date: "2017-06-12" }),
  ];
  it("최신 추가순 — 서재에 들어온 시각 내림차순", () => {
    expect(ids(viewRows(rows, Q(), OPTIONS))).toEqual(["newest", "new-nocite", "mid-cited", "old-cited"]);
  });
  it("인용수 — 내림차순 · 값 없음은 끝 · 동률은 최신 추가 먼저", () => {
    expect(ids(viewRows(rows, Q({ sort: "citations" }), OPTIONS))).toEqual(["mid-cited", "old-cited", "newest", "new-nocite"]);
  });
  it("연도 — 출판일 내림차순 · 값 없음은 끝 · 동률은 최신 추가 먼저", () => {
    expect(ids(viewRows(rows, Q({ sort: "year" }), OPTIONS))).toEqual(["mid-cited", "newest", "old-cited", "new-nocite"]);
  });
  it("동률이 끝까지 같으면 id — 입력 배열은 건드리지 않는다", () => {
    const same = [row("b", { addedAt: 1 }), row("a", { addedAt: 1 })];
    expect(ids(viewRows(same, Q({ sort: "citations" }), OPTIONS))).toEqual(["a", "b"]);
    expect(ids(same)).toEqual(["b", "a"]);
  });
});
