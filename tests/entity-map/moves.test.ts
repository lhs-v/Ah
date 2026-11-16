/**
 * `오간 사람` 렌즈 재료(entity-map/moves.ts · 엔티티 지도 스펙 §9.6) — 순수. 무리(해마다 | 쌍마다)·서로 다른 사람·두 끝의 근거·별(논문 칸만,
 * 하늘에 있는 것만)·함께 적힘(계열로 접어 같은 계열이면 뺀다)·키·사이 해.
 */
import { describe, it, expect } from "vitest";
import { buildAuthorColumns, type DatedCell } from "@/institutions/movement";
import { buildMoveLog } from "@/entity-map/moves";

// 계열: gr·gdm → google · 나머지는 자기 자신
const TOP: Record<string, string> = { gr: "google", gdm: "google" };
const topOf = (id: string) => TOP[id] ?? id;
const INSTS = new Map(Object.entries({
  google: { name: "Google", slug: "google" }, gr: { name: "Google Research", slug: "google-research" }, gdm: { name: "Google DeepMind", slug: "google-deepmind" },
  openai: { name: "OpenAI", slug: "openai" }, anthropic: { name: "Anthropic", slug: "anthropic" }, uva: { name: "University of Amsterdam", slug: "university-of-amsterdam" },
}));
const paper = (authorId: string, instId: string, date: string, paperId: string): DatedCell => ({ authorId, instId, date, paperId, title: `T-${paperId}` });

function fixture() {
  const cells: DatedCell[] = [
    // 셋이 OpenAI → Anthropic(둘은 2021, 하나는 2022 — 한 사람은 그 뒤 OpenAI로 돌아갔다가 다시 Anthropic)
    paper("ann", "openai", "2020-05-28", "gpt3"), paper("ann", "anthropic", "2021-12-01", "hh"),
    paper("bob", "openai", "2020-05-28", "gpt3"), paper("bob", "anthropic", "2021-12-01", "hh"),
    paper("kim", "openai", "2019-02-14", "gpt2"), paper("kim", "anthropic", "2022-04-12", "rlhf"), paper("kim", "openai", "2022-06-01", "back"),
    paper("kim", "anthropic", "2022-12-15", "cai"),
    // 같은 계열 안의 부서 이동 — 이동이 아니다
    paper("gus", "gr", "2019-01-01", "g1"), paper("gus", "gdm", "2021-01-01", "g2"),
    // Kingma — v1 Amsterdam · v9 관찰(주 소속 Amsterdam, OpenAI 함께 적힘) · 다음 논문 Google DeepMind(→ Google)
    paper("kingma", "uva", "2014-12-22", "adam"),
    { authorId: "kingma", instId: "uva", date: "2017-01-30", paperId: "adam", title: "Adam", source: "observation", basis: "later_page", version: "v9", alongside: ["openai"], observedId: "openai", raw: "OpenAI" },
    paper("kingma", "gdm", "2020-11-26", "sde"),
    // 같은 계열의 다른 이름이 함께 적힌 것 — 함께 적힘이 아니다
    paper("gus", "gdm", "2022-01-01", "g3"),
    { authorId: "gus", instId: "gdm", date: "2023-01-01", paperId: "g3", title: "G3", source: "observation", basis: "later_page", version: "v2", alongside: ["gr"], observedId: "gr", raw: "Google Research" },
  ];
  const authors = ["ann", "bob", "gus", "kim", "kingma", "zoe"].map((id) => ({
    id, slug: id, name: id.toUpperCase(), currentInstId: id === "zoe" ? "anthropic" : null, currentDate: id === "zoe" ? null : undefined,
  }));
  // zoe — OpenAI 논문 하나 뒤 현 소속 Anthropic(확인한 날 모름 — 옛 값)
  cells.push(paper("zoe", "openai", "2021-03-03", "zoe1"));
  const columns = buildAuthorColumns(cells, authors, { tail: true });
  return buildMoveLog({
    columns, topOf, institutions: INSTS, verified: new Set(["ann", "kingma"]),
    onSky: new Set(["gpt3", "hh", "gpt2", "rlhf", "back", "cai", "adam", "sde", "zoe1"]),
  });
}

describe("buildMoveLog — 이동(계열 접기 · 꼬리 포함)", () => {
  it("같은 계열 안의 부서 이동은 없다 · 이동은 도착 날짜 내림(모름은 맨 뒤) · 두 끝 = 출발의 마지막 근거 · 도착의 첫 근거(접기 전 기관 instId)", () => {
    const log = fixture();
    expect(log.moves.map((m) => [m.authorSlug, m.from.familyId, m.to.familyId, m.from.date, m.to.date])).toEqual([
      ["kim", "openai", "anthropic", "2022-06-01", "2022-12-15"],
      ["kim", "anthropic", "openai", "2022-04-12", "2022-06-01"],
      ["kim", "openai", "anthropic", "2019-02-14", "2022-04-12"],
      ["ann", "openai", "anthropic", "2020-05-28", "2021-12-01"],
      ["bob", "openai", "anthropic", "2020-05-28", "2021-12-01"],
      ["kingma", "uva", "google", "2017-01-30", "2020-11-26"],
      ["zoe", "openai", "anthropic", "2021-03-03", null],
    ]);
    const kingma = log.moves.find((m) => m.authorSlug === "kingma")!;
    expect(kingma.from).toMatchObject({ basis: "later_page", version: "v9", paperId: "adam", stars: ["adam"] }); // 관찰 칸은 별이 아니다 — 같은 논문의 첫 쪽 칸 별 하나
    expect(kingma.to).toMatchObject({ familyId: "google", instId: "gdm", basis: "first_page", stars: ["sde"] });
    expect(kingma.verified).toBe(true);
    expect(log.moves.find((m) => m.authorSlug === "zoe")!.to).toMatchObject({ basis: "confirmed", date: null, paperId: null, stars: [] });
  });

  it("함께 적힘 — Kingma의 OpenAI(옮김 아님) · 같은 계열의 다른 이름(Google Research ↔ Google DeepMind)은 뺀다", () => {
    const log = fixture();
    expect(log.coListings.map((c) => [c.authorSlug, c.familyId, c.withFamilyId, c.withInstId, c.date, c.version, c.raw])).toEqual([
      ["kingma", "openai", "uva", "uva", "2017-01-30", "v9", "OpenAI"],
    ]);
    expect(log.moves.some((m) => m.to.familyId === "openai" && m.authorSlug === "kingma")).toBe(false);
  });
});

describe("buildMoveLog — 무리(해마다 | 쌍마다) · 서로 다른 사람", () => {
  it("year = 도착 근거의 해마다 같은 계열 쌍(최근 해 먼저 · 사람 수 내림) · 키 \"해:출발~도착\" · 확인한 날 모름은 맨 뒤(none)", () => {
    const log = fixture();
    expect(log.groups.year.map((g) => [g.key, g.people, g.moves.length, g.span])).toEqual([
      ["2022:openai~anthropic", 1, 2, [2019, 2022]],
      ["2022:anthropic~openai", 1, 1, [2022, 2022]],
      ["2021:openai~anthropic", 2, 2, [2020, 2021]],
      ["2020:university-of-amsterdam~google", 1, 1, [2017, 2020]],
      ["none:openai~anthropic", 1, 1, [2021, 2021]],
    ]);
  });

  it("pair = 해를 가리지 않는 계열 쌍(사람 수 내림 → 최근 해) — 같은 사람이 같은 쌍을 두 번 옮겨도 1명(OpenAI → Anthropic 4명 · 이동 5건)", () => {
    const log = fixture();
    expect(log.groups.pair.map((g) => [g.key, g.people, g.moves.length, g.span, g.year])).toEqual([
      ["openai~anthropic", 4, 5, [2019, 2022], null],
      ["anthropic~openai", 1, 1, [2022, 2022], null],
      ["university-of-amsterdam~google", 1, 1, [2017, 2020], null],
    ]);
    // 이름 사전 — 계열 맨 위와 접기 전 기관 둘 다
    expect(Object.keys(log.institutions).sort()).toEqual(["anthropic", "gdm", "google", "openai", "uva"]);
  });

  it("별은 하늘에 있는 논문만 — onSky 밖 논문은 별이 아니다(별이 없는 끝은 화면이 글로 말한다)", () => {
    const columns = buildAuthorColumns([paper("a", "openai", "2020-01-01", "p1"), paper("a", "anthropic", "2021-01-01", "p2")], [{ id: "a", slug: "a", name: "A", currentInstId: null }], { tail: true });
    const log = buildMoveLog({ columns, topOf, institutions: INSTS, verified: new Set(), onSky: new Set(["p1"]) });
    expect(log.moves.map((m) => [m.from.stars, m.to.stars, m.verified])).toEqual([[["p1"], [], false]]);
  });
});
