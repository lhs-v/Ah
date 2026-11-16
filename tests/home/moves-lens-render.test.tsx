/**
 * `오간 사람` 렌즈 정적 렌더(엔티티 지도 스펙 §9.6 · sources §3-3 A) — 렌즈 이름 셋 · 무리 줄·사람 줄의 말(절대 날짜 + 무엇의 날짜 + 누구,
 * 두 근거 "사이") · 함께 적힘(옮김으로 세지 않음) · 맨 상대 시간 말 없음 · 방향에 금·청록을 쓰지 않음 · 시안 막대 · /institutions 이름이 글로 보임.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MovesCard, MovesList, PeopleCard, PeopleList } from "@/app/graph/people-view";
import { MovesProtoBar } from "@/app/graph/moves-proto-bar";
import { MOVES_VIEW_DEFAULT, pickOf } from "@/app/graph/moves-lens";
import { MovementGraph } from "@/app/institutions/movement-graph";
import { buildMovementGraph, layoutMovementGraph } from "@/app/institutions/movement-layout";
import type { EntityMap, EntityNode, MoveEnd, MoveEntry, MoveLog } from "@/entity-map/types";

const noop = () => {};
/** 맨 상대 시간 말(사용자 11-16) — 나중에·이전·날짜 없는 지금. */
const RELATIVE = /나중에|이전|지금/;
/** 방향 낱말·화살 칸에 금·청록 색이 붙었나 — CardRow dir 칸(`color:…">→`). */
const DIRECTION_COLOR = /color:var\(--accent-(gold|teal)\)">[→←]/;

const end = (familyId: string, instId: string, date: string | null, stars: string[], over: Partial<MoveEnd> = {}): MoveEnd =>
  ({ familyId, instId, thenId: instId, date, basis: "first_page", version: null, paperId: stars[0] ?? null, title: `${instId} paper`, stars, ...over });
const move = (slug: string, name: string, from: MoveEnd, to: MoveEnd, over: Partial<MoveEntry> = {}): MoveEntry =>
  ({ authorId: `id-${slug}`, authorSlug: slug, authorName: name, verified: true, from, to, coListed: false, year: to.date?.slice(0, 4) ?? null, asOfOnly: false, ...over });

function log(): MoveLog {
  const moves: MoveEntry[] = [
    move("ann", "Ann Lee", end("openai", "openai", "2020-05-28", ["gpt3"]), end("anthropic", "anthropic", "2021-12-01", ["hh"])),
    // Bob — 도착 쪽을 현 소속 확인으로만 안다(positions.ts): 옮김의 해가 없다(해 모름 칸)
    move("bob", "Bob Park", end("openai", "openai", "2020-05-28", ["gpt3"]), end("anthropic", "anthropic", "2026-11-02", [], { basis: "confirmed", paperId: null, title: "" }),
      { verified: false, year: null, asOfOnly: true }),
    move("kingma", "Diederik P. Kingma",
      end("uva", "uva", "2017-01-30", ["adam"], { basis: "later_page", version: "v9", paperId: "adam", title: "Adam: A Method for Stochastic Optimization" }),
      end("google", "gdm", "2020-11-26", ["sde"], { thenId: "brain", title: "Score-Based Generative Modeling" })),
  ];
  return {
    moves,
    coListings: [{
      authorId: "id-kingma", authorSlug: "kingma", authorName: "Diederik P. Kingma", familyId: "openai", instId: "openai", thenId: "openai", raw: "OpenAI",
      withFamilyId: "uva", withInstId: "uva", withThenId: "uva", date: "2017-01-30", version: "v9", paperId: "adam", title: "Adam: A Method for Stochastic Optimization",
    }],
    groups: {
      year: [
        { key: "2021:openai~anthropic", fromId: "openai", toId: "anthropic", year: "2021", people: 1, unknownYear: 0, moves: [0], span: [2020, 2021] },
        { key: "2020:university-of-amsterdam~google", fromId: "uva", toId: "google", year: "2020", people: 1, unknownYear: 0, moves: [2], span: [2017, 2020] },
        { key: "none:openai~anthropic", fromId: "openai", toId: "anthropic", year: null, people: 1, unknownYear: 1, moves: [1], span: [2020, 2020] },
      ],
      pair: [
        { key: "openai~anthropic", fromId: "openai", toId: "anthropic", year: null, people: 2, unknownYear: 1, moves: [0, 1], span: [2020, 2021] },
        { key: "university-of-amsterdam~google", fromId: "uva", toId: "google", year: null, people: 1, unknownYear: 0, moves: [2], span: [2017, 2020] },
      ],
    },
    institutions: {
      openai: { name: "OpenAI", slug: "openai" }, anthropic: { name: "Anthropic", slug: "anthropic" }, google: { name: "Google", slug: "google" },
      gdm: { name: "Google DeepMind", slug: "google-deepmind" }, uva: { name: "University of Amsterdam", slug: "university-of-amsterdam" },
      brain: { name: "Google Brain", slug: "google-brain" },
    },
  };
}
const list = (over: Partial<typeof MOVES_VIEW_DEFAULT> = {}, variant: "side" | "sheet" = "side") => renderToStaticMarkup(
  <MovesList log={log()} view={{ ...MOVES_VIEW_DEFAULT, ...over }} onView={noop} onLens={noop} onPickPaper={noop} loading={false} variant={variant} onClose={noop} />,
);

describe("MovesList — 무리 목록(해마다 | 쌍마다)", () => {
  it("렌즈 셋(기관 | 저자 | 오간 사람) · 머리 · 해마다 절 · 무리 줄 `OpenAI에서 Anthropic으로 · n명 · 사이 해` · 함께 적힘 절", () => {
    const html = list();
    for (const s of [">기관<", ">저자<", ">오간 사람<", "누가 어디서 어디로", "첫 쪽 주 소속이 바뀐 때", "해 = 도착 쪽 첫 인쇄 근거의 해(확인으로만 아는 옮김은 해 모름)"]) {
      expect(html).toContain(s);
    }
    expect(html).toMatch(/aria-pressed="true"[^>]*>오간 사람</);
    for (const s of ["2021년", "2020년", "해 모름 · 확인으로만", "OpenAI에서 Anthropic으로", "University of Amsterdam에서 Google로", "1명", "2020~2021년 사이", "2017~2020년 사이"]) {
      expect(html).toContain(s);
    }
    expect(html).not.toContain("2026년"); // 확인한 날(2026-11)은 옮긴 해가 아니다 — 해 모름 칸(감사 §4-8)
    expect(html.indexOf("2020년")).toBeLessThan(html.indexOf("해 모름 · 확인으로만")); // 해 모름은 끝
    expect(html).toContain("OpenAI에서 Anthropic으로 · 1명 · 2020~2021년 사이"); // 무리 한 줄(행 제목 풀이)
    expect(html).toContain("함께 적힘 · 옮김으로 세지 않음");
    expect(html).toContain("University of Amsterdam · OpenAI — Adam: A Method for Stochastic Optimization");
    expect(html).toContain("2017년 1월 v9 첫 쪽");
    expect(html).not.toMatch(RELATIVE);
    expect(html).not.toContain("accent-gold"); // 금은 쓰지 않는다(인용 방향 몫)
    expect(html).not.toContain("근거 37"); // 근거 번호는 시안 막대가 켤 때만
  });

  it("쌍마다 — 모든 해 한 절 · 사람 수 2명 · 근거를 켜면 참고 번호", () => {
    const html = list({ by: "pair", refs: true });
    expect(html).toContain("쌍마다 · 모든 해");
    expect(html).toContain("2명");
    expect(html).toContain("2020~2021년 사이"); // 사이 해는 인쇄 근거의 해만(Bob의 2026년 확인은 넣지 않는다)
    expect(html).toContain("근거 24·25");
    expect(html).toContain("근거 §4-6·9");
  });

  it("기관 거르기(ent) — 그 계열 무리만 · 전체 보기 · 폴드(시트)는 누르는 높이 44", () => {
    const html = list({ ent: "google-deepmind" }, "sheet");
    expect(html).toContain("Google 쪽 무리만");
    expect(html).toContain("전체 보기");
    expect(html).not.toContain("OpenAI에서 Anthropic으로");
    expect(html).toContain("University of Amsterdam에서 Google로");
    expect(html).toContain("min-height:44px");
  });
});

describe("MovesCard — 고른 무리의 사람", () => {
  it("사람 줄 = 누구 · 어디서 어디로(접기 전 기관) · 두 근거 사이 · 근거 줄(무엇의 날짜) · 링크 · 도착 쪽 서재 논문 없음 · 확인 전", () => {
    const l = log();
    const pick = pickOf(l, { ...MOVES_VIEW_DEFAULT, by: "pair", grp: "openai~anthropic" });
    const html = renderToStaticMarkup(<MovesCard log={l} pick={pick} view={{ ...MOVES_VIEW_DEFAULT, by: "pair" }} onView={noop} variant="side" onClose={noop} />);
    expect(html).toContain("OpenAI에서 Anthropic으로");
    expect(html).toContain("← 목록");
    expect(html).toContain("Ann Lee");
    expect(html).toContain("2020년 5월과 2021년 12월 사이");
    expect(html).toContain("출발 근거 · 2020년 5월 첫 쪽 · openai paper");
    expect(html).toContain("도착 근거 · 2026년 11월 확인"); // 확인 = 현 소속 확인한 날
    expect(html).toContain("도착 쪽 서재 논문 없음");
    expect(html).toContain("확인 전"); // 신원 검증 전(Bob)
    expect(html).toContain('href="/authors/ann');
    expect(html).toContain('href="/institutions/anthropic');
    expect(html).toContain("가운데 화살이 도착 쪽");
    expect(html).not.toMatch(RELATIVE);
    expect(html).not.toContain("accent-gold");
    expect(html).not.toMatch(DIRECTION_COLOR);
  });

  it("Kingma — Amsterdam에서 Google Brain으로(그때 이름) · 2017년 1월(v9 첫 쪽)과 2020년 11월 사이 · 함께 적힘 OpenAI(옮김 아님)", () => {
    const l = log();
    const pick = pickOf(l, { ...MOVES_VIEW_DEFAULT, grp: "2020:university-of-amsterdam~google" });
    const html = renderToStaticMarkup(<MovesCard log={l} pick={pick} view={MOVES_VIEW_DEFAULT} onView={noop} variant="sheet" onClose={noop} />);
    expect(html).toContain("University of Amsterdam에서 Google로"); // 무리(계열)
    expect(html).toContain("University of Amsterdam에서 Google Brain으로"); // 사람(그때 이름 — 2020년 첫 쪽의 Google Brain, 지금 기관 이름이 아니다)
    expect(html).not.toContain("University of Amsterdam에서 Google DeepMind로");
    expect(html).toContain("2017년 1월과 2020년 11월 사이");
    expect(html).toContain("출발 근거 · 2017년 1월 v9 첫 쪽 · Adam: A Method for Stochastic Optimization");
    expect(html).toContain("함께 적힘 · OpenAI — Adam: A Method for Stochastic Optimization 2017년 1월 v9 첫 쪽");
    expect(html).toContain("min-height:44px");
  });
});

describe("시안 막대 · 사람 카드의 오간 사람 줄", () => {
  it("MovesProtoBar — 시안 · 해마다|쌍마다(aria-pressed) · 근거 · 누르는 높이 44", () => {
    const html = renderToStaticMarkup(<MovesProtoBar view={{ ...MOVES_VIEW_DEFAULT, by: "pair" }} onView={noop} style={{ top: 8, left: 8 }} />);
    expect(html).toContain('aria-label="오간 사람 시안"');
    expect(html).toMatch(/aria-pressed="false"[^>]*>해마다</);
    expect(html).toMatch(/aria-pressed="true"[^>]*>쌍마다</);
    expect(html).toContain(">근거<");
    expect(html).toContain("min-height:44px");
  });

  it("PeopleCard(기관) — 오간 사람이 있는 기관 줄은 색 없이 화살과 낱말 · 오간 사람 렌즈로 가는 단추 · PeopleList 렌즈 셋", () => {
    const node = (id: string, name: string): EntityNode => ({
      id, kind: "institution", slug: id, name, papers: 2, fractional: 2, paperIds: ["p1"], years: [2021], medianYear: 2021, span: [2021, 2021],
      anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0,
    });
    const map: EntityMap = {
      lens: "institution", collapsed: true, others: { count: 0, list: [] }, years: { min: 2021, max: 2021, histogram: {} }, anchors: [],
      papers: { p1: { title: "P1", year: 2021, slug: "p1", anchorIdx: null } },
      nodes: [node("openai", "OpenAI"), node("anthropic", "Anthropic")],
      edges: [{ source: "openai", target: "anthropic", kind: "move", count: 7, weight: 7, norm: 1, shown: true, evidence: [] }],
      layouts: { time: {}, force: {} }, hulls: [],
    };
    const html = renderToStaticMarkup(
      <PeopleCard map={map} node={map.nodes[0]} nowYear={2026} onsky={1} onBack={noop} onClose={noop} onSelect={noop} onPickPaper={noop} onMoves={noop} variant="side" />,
    );
    const section = html.slice(html.indexOf("오간 사람이 있는 기관"), html.indexOf("서재 안에서 오간 인용"));
    expect(section).toContain("OpenAI에서 Anthropic으로");
    expect(section).toContain("7명");
    expect(section).not.toMatch(DIRECTION_COLOR);
    expect(section).toContain("오간 사람에서 OpenAI 보기 →");
    const listHtml = renderToStaticMarkup(<PeopleList map={map} lens="institution" onLens={noop} onSelect={noop} nowYear={2026} loading={false} variant="side" onClose={noop} />);
    expect(listHtml).toContain(">오간 사람<");
  });
});

describe("/institutions 그림 — 옮긴 사람 이름이 글로 보인다(호버 전용 아님 — sources §4-3)", () => {
  it("그림 아래 목록 = `A에서 B로 · n명` + 이름 · 줄마다 지도 `오간 사람` 렌즈(그 쌍 · 출발 기관으로 거름) · 머리의 지도에서 보기", () => {
    const nodes = [
      { id: "d", slug: "google-deepmind", name: "Google DeepMind", papers: 4 },
      { id: "m", slug: "meta", name: "Meta", papers: 2 },
    ];
    const raw = layoutMovementGraph(buildMovementGraph(nodes, [
      { fromId: "d", toId: "m", authorId: "a", authorName: "Alice A" }, { fromId: "d", toId: "m", authorId: "b", authorName: "Bob B" },
    ]));
    const html = renderToStaticMarkup(<MovementGraph raw={raw} collapsed={raw} familySlug={{ d: "google", m: "meta" }} />);
    expect(html).toContain("기관 사이를 오간 사람");
    expect(html).toContain("Google DeepMind에서 Meta로 · 2명");
    expect(html).toContain(">Alice A · Bob B</span>"); // <title> 밖의 글
    expect(html).toContain('href="/graph?mode=entity&amp;lens=moves&amp;moves=pair&amp;ent=google-deepmind&amp;grp=google%7Emeta"');
    expect(html).toContain('href="/graph?mode=entity&amp;lens=moves"');
    expect(html).toContain("min-height:44px");
    expect(html).not.toMatch(RELATIVE);
  });
});
