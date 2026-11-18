/**
 * `오간 사람` 렌즈의 말·고르기·하늘 재료(src/app/graph/moves-words.ts · moves-lens.ts — 엔티티 지도 스펙 §9.6 · 기관 스펙 §17.4 2단계) — 순수.
 * 2단계: 묶음 행 한 꼴(groupRowSegs — `A → B · N명 · 2021–2022년` / `사람 셋 외 N명 · 옮긴 해를 모름 N명`) · 해 = 옮긴 해의 범위 · 사람 순서 = 옮긴 해 오름.
 */
import { describe, it, expect } from "vitest";
import { fromToText, roParticle } from "@/app/graph/moves-words";
import {
  MOVES_VIEW_DEFAULT, bowedCurve, entFamily, groupKeyFor, groupRowSegs, moveYearSpan, movesLensHref, parseMovesView, peopleOf, pickOf, skyOf,
  visibleCoListings, visibleGroups, writeMovesView,
} from "@/app/graph/moves-lens";
import type { MoveEnd, MoveEntry, MoveLine, MoveLog } from "@/entity-map/types";
import type { Seg } from "@/institutions/position-view";

describe("moves-words — 로/으로(기관 카드의 오간 사람 줄)", () => {
  it("roParticle — 받침(한글) · 로마자 끝소리 어림 · 대문자 약어는 글자 이름(M·N만 으로) · 끝 괄호는 건너뛴다", () => {
    const cases: [string, string][] = [
      ["Anthropic", "으로"], ["OpenAI", "로"], ["University of Amsterdam", "으로"], ["Google", "로"], ["Google DeepMind", "로"],
      ["Amazon", "으로"], ["Samsung", "으로"], ["Facebook", "으로"], ["Intel", "로"], ["MIT", "로"], ["IBM", "으로"], ["CMU", "로"],
      ["Meta AI (FAIR)", "로"], ["Qwen Team", "으로"], ["Princeton University", "로"], ["University of Washington", "으로"],
      ["서울대학교", "로"], ["카이스트", "로"], ["네이버 클라우드", "로"], ["연구원", "으로"], ["서울", "로"], ["AI2", "로"], ["Lab 1", "로"], ["Lab 3", "으로"], ["DeepSeek", "로"], ["Acme Inc.", "로"],
    ];
    expect(cases.map(([n]) => [n, roParticle(n)])).toEqual(cases);
    expect(fromToText("OpenAI", "Anthropic")).toBe("OpenAI에서 Anthropic으로");
    expect(fromToText("University of Amsterdam", "OpenAI")).toBe("University of Amsterdam에서 OpenAI로");
  });

});

const end = (familyId: string, instId: string, date: string | null, stars: string[], over: Partial<MoveEnd> = {}): MoveEnd =>
  ({ familyId, instId, thenId: instId, date, basis: "first_page", version: null, paperId: stars[0] ?? null, title: "T", stars, ...over });
const LINE: MoveLine = { fromYears: null, toYears: null, fromChecked: null, toChecked: null, fromThen: [], toThen: [], merged: [] };
const move = (authorSlug: string, from: MoveEnd, to: MoveEnd, over: Partial<MoveEntry> = {}): MoveEntry =>
  ({ authorId: `id-${authorSlug}`, authorSlug, authorName: authorSlug.toUpperCase(), verified: authorSlug !== "kim", from, to, coListed: false, year: to.date?.slice(0, 4) ?? null, asOfOnly: false, line: LINE, ...over });

function log(): MoveLog {
  const moves = [
    move("ann", end("openai", "openai", "2020-05-28", ["gpt3"]), end("anthropic", "anthropic", "2021-12-01", ["hh"])),
    move("bob", end("openai", "openai", "2020-05-28", ["gpt3", "gpt3b"]), end("anthropic", "anthropic", "2021-12-01", [])),
    move("kim", end("google", "gdm", "2019-01-01", ["g1"]), end("openai", "openai", "2022-01-01", ["o1"])),
  ];
  return {
    moves,
    coListings: [{
      authorId: "id-kingma", authorSlug: "kingma", authorName: "Kingma", familyId: "openai", instId: "openai", thenId: "openai", raw: "OpenAI",
      withFamilyId: "uva", withInstId: "uva", withThenId: "uva", date: "2017-01-30", version: "v9", paperId: "adam", title: "Adam",
    }],
    groups: {
      year: [
        { key: "2022:google~openai", fromId: "google", toId: "openai", year: "2022", people: 1, unknownYear: 0, moves: [2], span: [2019, 2022] },
        { key: "2021:openai~anthropic", fromId: "openai", toId: "anthropic", year: "2021", people: 2, unknownYear: 0, moves: [0, 1], span: [2020, 2021] },
      ],
      pair: [
        { key: "openai~anthropic", fromId: "openai", toId: "anthropic", year: null, people: 2, unknownYear: 0, moves: [0, 1], span: [2020, 2021] },
        { key: "google~openai", fromId: "google", toId: "openai", year: null, people: 1, unknownYear: 0, moves: [2], span: [2019, 2022] },
      ],
    },
    institutions: {
      openai: { name: "OpenAI", slug: "openai" }, anthropic: { name: "Anthropic", slug: "anthropic" }, google: { name: "Google", slug: "google" },
      gdm: { name: "Google DeepMind", slug: "google-deepmind" }, uva: { name: "University of Amsterdam", slug: "university-of-amsterdam" },
    },
    cards: {},
  };
}

describe("moves-lens — 주소 · 거르기 · 고르기 · 하늘", () => {
  it("주소 읽기·쓰기 — 기본값은 지운다 · 렌즈로 가는 주소(/institutions·기관 페이지의 지도에서 보기)", () => {
    // 옛 시안 주소 refs=는 읽지 않고(MovesView에 칸이 없다) 쓸 때 지운다
    expect(parseMovesView(new URLSearchParams("moves=pair&ent=openai&grp=openai~anthropic&who=ann&refs=1")))
      .toEqual({ by: "pair", ent: "openai", grp: "openai~anthropic", who: "ann" });
    expect(parseMovesView(new URLSearchParams("moves=zzz"))).toEqual(MOVES_VIEW_DEFAULT);
    const q = new URLSearchParams("mode=entity&lens=moves&moves=pair&refs=1&focus=x");
    writeMovesView(q, { ...MOVES_VIEW_DEFAULT, ent: "openai" });
    expect(q.toString()).toBe("mode=entity&lens=moves&focus=x&ent=openai");
    expect(movesLensHref()).toBe("/graph?mode=entity&lens=moves");
    expect(movesLensHref({ by: "pair", ent: "google-deepmind", grp: "google~openai" }))
      .toBe("/graph?mode=entity&lens=moves&moves=pair&ent=google-deepmind&grp=google%7Eopenai");
  });

  it("ent(slug·id) → 계열(접기 전 기관이면 이동이 알려 준다) · 그 계열의 무리·함께 적힘만 · 기준을 바꾸면 같은 쌍으로 잇는다", () => {
    const l = log();
    expect([entFamily(l, "google-deepmind"), entFamily(l, "gdm"), entFamily(l, "openai"), entFamily(l, "nowhere"), entFamily(l, null)])
      .toEqual(["google", "google", "openai", null, null]);
    expect(visibleGroups(l, { by: "year", ent: "google-deepmind" }).map((g) => g.key)).toEqual(["2022:google~openai"]);
    expect(visibleGroups(l, { by: "pair", ent: "openai" }).map((g) => g.key)).toEqual(["openai~anthropic", "google~openai"]);
    expect(visibleCoListings(l, "university-of-amsterdam").map((c) => c.authorSlug)).toEqual(["kingma"]);
    expect(visibleCoListings(l, "anthropic")).toEqual([]);
    expect(groupKeyFor(l, "2021:openai~anthropic", "pair")).toBe("openai~anthropic");
    expect(groupKeyFor(l, "openai~anthropic", "year")).toBe("2021:openai~anthropic");
    expect(groupKeyFor(l, "x~y", "year")).toBeNull();
  });

  it("고르기 — 무리 → 사람(서로 다른 저자) · 사람을 고르면 그 사람 것만 · 하늘 = 출발 별·도착 별·사람마다 선(출발의 마지막 별 → 도착의 첫 별, 도착 별 없으면 짧은 표시)", () => {
    const l = log();
    const pick = pickOf(l, { ...MOVES_VIEW_DEFAULT, grp: "2021:openai~anthropic" });
    expect(pick.group?.key).toBe("2021:openai~anthropic");
    expect(pick.people.map((p) => [p.authorSlug, p.moves.length, p.verified])).toEqual([["ann", 1, true], ["bob", 1, true]]);
    const sky = skyOf(pick.moves, new Set(["gpt3", "gpt3b", "hh"]));
    expect(sky.fromStars).toEqual(["gpt3", "gpt3b"]);
    expect(sky.toStars).toEqual(["hh"]);
    expect(sky.arrows.map((a) => [a.from, a.to])).toEqual([["gpt3", "hh"], ["gpt3b", null]]);
    const one = pickOf(l, { ...MOVES_VIEW_DEFAULT, grp: "2021:openai~anthropic", who: "bob" });
    expect(one.person?.authorSlug).toBe("bob");
    expect(one.moves.map((m) => m.authorSlug)).toEqual(["bob"]);
    expect(pickOf(l, { ...MOVES_VIEW_DEFAULT, grp: "none" }).group).toBeNull();
    expect(peopleOf(l, l.groups.pair[1]).map((p) => p.authorSlug)).toEqual(["kim"]);
    // 보이지 않는 별은 하늘 재료가 아니다
    expect(skyOf(pick.moves, new Set()).arrows).toEqual([]);
  });

  it("휜 선 — 조절점은 진행 방향의 왼쪽 · 가운데 점은 두 끝의 가운데에서 옆으로 · 가운데 접선 = 두 끝 방향", () => {
    const { c, mid, dir } = bowedCurve({ x: 0, y: 0 }, { x: 10, y: 0 }, 0.12);
    expect(c).toEqual({ x: 5, y: 1.2 });
    expect(mid.x).toBeCloseTo(5, 9);
    expect(mid.y).toBeCloseTo(0.6, 9);
    expect(dir).toEqual({ x: 1, y: 0 });
  });
});

const text = (segs: readonly Seg[]) => segs.map((x) => x.text).join("");

describe("묶음 행 한 꼴(groupRowSegs — 지도 두 보기 · /institutions)", () => {
  /** OpenAI → Anthropic 7명 꼴 — 2021년 3명 · 2022년 3명 · 해 모름(확인으로만) 1명. */
  function pairLog(): MoveLog {
    const o = (d: string) => end("openai", "openai", d, []);
    const a = (d: string, over: Partial<MoveEnd> = {}) => end("anthropic", "anthropic", d, [], over);
    const moves = [
      move("jan-leike", o("2022-03-04"), a("2026-11-16", { basis: "confirmed" }), { authorName: "Jan Leike", year: null, asOfOnly: true }),
      move("tom-brown", o("2020-05-28"), a("2022-12-15"), { authorName: "Tom B. Brown" }),
      move("amanda-askell", o("2022-03-04"), a("2022-03-04", { basis: "footnote" }), { authorName: "Amanda Askell" }),
      move("sam-mccandlish", o("2020-05-28"), a("2021-07-07"), { authorName: "Sam McCandlish" }),
      move("dario-amodei", o("2020-05-28"), a("2021-07-07"), { authorName: "Dario Amodei" }),
      move("jared-kaplan", o("2020-05-28"), a("2021-07-07"), { authorName: "Jared Kaplan" }),
      move("ben-mann", o("2020-05-28"), a("2022-12-15"), { authorName: "Benjamin Mann" }),
    ];
    const g = (key: string, year: string | null, idx: number[], unknownYear = 0) =>
      ({ key, fromId: "openai", toId: "anthropic", year, people: idx.length, unknownYear, moves: idx, span: [2020, 2022] as [number, number] });
    return {
      moves, coListings: [],
      groups: {
        year: [g("2022:openai~anthropic", "2022", [1, 2, 6]), g("2021:openai~anthropic", "2021", [3, 4, 5]), g("none:openai~anthropic", null, [0], 1)],
        pair: [g("openai~anthropic", null, [0, 1, 2, 3, 4, 5, 6], 1)],
      },
      institutions: { openai: { name: "OpenAI", slug: "openai" }, anthropic: { name: "Anthropic", slug: "anthropic" } },
      cards: {},
    };
  }

  it("어디서 어디로 — `OpenAI → Anthropic · 7명 · 2021–2022년`(옮긴 해 범위 — 출발 쪽 해·확인한 해 없음) / 옮긴 해 순 셋 외 4명 · 옮긴 해를 모름 1명", () => {
    const l = pairLog();
    const pair = l.groups.pair[0];
    expect(moveYearSpan(l, pair)).toEqual(["2021", "2022"]);
    const r = groupRowSegs(l, pair, { showYears: true, showUnknown: true, links: false });
    expect(text(r.first)).toBe("OpenAI → Anthropic\u00a0· 7명\u00a0· 2021–2022년");
    expect(text(r.second)).toBe("Dario Amodei\u00a0· Jared Kaplan\u00a0· Sam McCandlish 외 4명\u00a0· 옮긴 해를 모름 1명");
    expect([...r.first, ...r.second].every((x) => x.href == null)).toBe(true); // 지도 — 행 전체가 단추
    expect(peopleOf(l, pair).map((p) => p.authorSlug)).toEqual([
      "dario-amodei", "jared-kaplan", "sam-mccandlish", "amanda-askell", "ben-mann", "tom-brown", "jan-leike", // 옮긴 해 → 도착 날짜 → 이름 · 해 모름은 끝
    ]);
  });

  it("옮긴 해별로 — 같은 행 꼴(칸 이름이 해를 말하므로 해를 되풀이하지 않는다) · 해 모름 칸의 행 · /institutions는 이름이 링크", () => {
    const l = pairLog();
    const y2022 = groupRowSegs(l, l.groups.year[0], { showYears: false, showUnknown: false, links: false });
    expect(text(y2022.first)).toBe("OpenAI → Anthropic\u00a0· 3명");
    expect(text(y2022.second)).toBe("Amanda Askell\u00a0· Benjamin Mann\u00a0· Tom B. Brown");
    const none = groupRowSegs(l, l.groups.year[2], { showYears: false, showUnknown: false, links: false });
    expect(text(none.first)).toBe("OpenAI → Anthropic\u00a0· 1명");
    expect(text(none.second)).toBe("Jan Leike");
    expect(moveYearSpan(l, l.groups.year[2])).toBeNull();
    const linked = groupRowSegs(l, l.groups.pair[0], { showYears: true, showUnknown: true, links: true });
    expect(linked.first.filter((x) => x.href).map((x) => x.href)).toEqual(["/institutions/openai", "/institutions/anthropic"]);
    expect(linked.second.find((x) => x.text === "Dario Amodei")?.href).toBe("/authors/dario-amodei");
  });
});
