/**
 * `오간 사람` 렌즈의 말·고르기·하늘 재료(src/app/graph/moves-words.ts · moves-lens.ts — 엔티티 지도 스펙 §9.6) — 순수.
 * 낱말 규칙(사용자 11-16): 맨 상대 시간 말 없이 절대 날짜 + 그 날짜가 무엇인가 + 누구 · 옮긴 날은 두 근거 "사이".
 */
import { describe, it, expect } from "vitest";
import {
  basisText, betweenText, dateText, endText, fromToText, groupLine, personLine, roParticle, spanText,
} from "@/app/graph/moves-words";
import {
  MOVES_VIEW_DEFAULT, bowedCurve, entFamily, groupKeyFor, movesLensHref, parseMovesView, peopleOf, pickOf, skyOf, visibleCoListings, visibleGroups,
  writeMovesView,
} from "@/app/graph/moves-lens";
import type { MoveEnd, MoveEntry, MoveLog } from "@/entity-map/types";

describe("moves-words — 로/으로 · 날짜 · 사이", () => {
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

  it("날짜 글 · 근거 낱말 · 두 근거 사이(같은 달이면 하나 · 확인한 날 모름) · 무리 사이 해", () => {
    expect([dateText("2014-12-22"), dateText("2022"), dateText(null), dateText("n.d.")]).toEqual(["2014년 12월", "2022년", null, null]);
    expect([basisText("first_page", null), basisText("later_page", "v9"), basisText("footnote", "v1"), basisText("confirmed", null)])
      .toEqual(["첫 쪽", "v9 첫 쪽", "각주", "확인"]);
    expect(endText({ date: "2017-01-30", basis: "later_page", version: "v9" })).toBe("2017년 1월 v9 첫 쪽");
    expect(endText({ date: null, basis: "confirmed", version: null })).toBe("확인(날짜 모름)");
    expect(betweenText({ date: "2014-12-22" }, { date: "2017-01-30" })).toBe("2014년 12월과 2017년 1월 사이");
    expect(betweenText({ date: "2022-03-04" }, { date: "2022-03-04" })).toBe("2022년 3월");
    expect(betweenText({ date: "2023-05-01" }, { date: null })).toBe("2023년 5월과 확인한 날(날짜 모름) 사이");
    expect([spanText([2020, 2022]), spanText([2022, 2022]), spanText(null)]).toEqual(["2020~2022년 사이", "2022년", null]);
    expect(groupLine("OpenAI", "Anthropic", 7, [2020, 2022])).toBe("OpenAI에서 Anthropic으로 · 7명 · 2020~2022년 사이");
    expect(personLine("Kingma", "Amsterdam", "OpenAI", { date: "2014-12-22" }, { date: "2017-01-30" }))
      .toBe("Kingma · Amsterdam에서 OpenAI로 · 2014년 12월과 2017년 1월 사이");
  });

  it("맨 상대 시간 말이 없다 — 나중에·이전·날짜 없는 지금(낱말 규칙 11-16)", () => {
    const out = [
      groupLine("A", "B", 1, null), betweenText({ date: "2023-05-01" }, { date: null }), endText({ date: null, basis: "confirmed", version: null }),
      basisText("later_page", null),
    ].join(" ");
    expect(out).not.toMatch(/나중에|이전|지금/);
  });
});

const end = (familyId: string, instId: string, date: string | null, stars: string[], over: Partial<MoveEnd> = {}): MoveEnd =>
  ({ familyId, instId, thenId: instId, date, basis: "first_page", version: null, paperId: stars[0] ?? null, title: "T", stars, ...over });
const move = (authorSlug: string, from: MoveEnd, to: MoveEnd): MoveEntry =>
  ({ authorId: `id-${authorSlug}`, authorSlug, authorName: authorSlug.toUpperCase(), verified: authorSlug !== "kim", from, to, coListed: false, year: to.date?.slice(0, 4) ?? null, asOfOnly: false });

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
  };
}

describe("moves-lens — 주소 · 거르기 · 고르기 · 하늘", () => {
  it("주소 읽기·쓰기 — 기본값은 지운다 · 렌즈로 가는 주소(/institutions·기관 페이지의 지도에서 보기)", () => {
    expect(parseMovesView(new URLSearchParams("moves=pair&ent=openai&grp=openai~anthropic&who=ann&refs=1")))
      .toEqual({ by: "pair", ent: "openai", grp: "openai~anthropic", who: "ann", refs: true });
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
