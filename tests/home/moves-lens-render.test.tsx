/**
 * `오간 사람` 렌즈 정적 렌더(엔티티 지도 스펙 §9.6 · 기관 스펙 §17.4 지도 오간 사람 · 2단계) — 보기 전환 `옮긴 해별로 | 어디서 어디로`(실제 화면 ·
 * 시안 막대 없음) · 두 보기가 같은 묶음 행 · 해별 끝 칸 `옮긴 해를 모름 — 지금 소속 확인만 있음` · 고른 카드(제목에 두 기관 링크 한 번 · 사람마다 자리 줄 ·
 * 줄 끝 작은 글 링크 `저자 페이지` · 사람마다 되풀이하던 `→ OpenAI → Anthropic` 링크 없음) · §17.1 규칙 3 금지어 없음 · 방향에 금·청록 없음 ·
 * /institutions 오간 사람 절(같은 행 · 이름이 링크 · 지도 링크 하나).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MovesCard, MovesList, PeopleCard, PeopleList, moveLines } from "@/app/graph/people-view";
import { MOVES_VIEW_DEFAULT, groupRowSegs, pickOf } from "@/app/graph/moves-lens";
import { InstitutionMoves } from "@/app/institutions/institution-moves";
import type { EntityMap, EntityNode, MoveEnd, MoveEntry, MoveLine, MoveLog } from "@/entity-map/types";
import type { PersonCard } from "@/institutions/position-view";
import {
  AUTHOR_PAGE, IDENTITY_UNCHECKED, MAP_MOVES_TEXT, MOVES_BY_PAIR, MOVES_BY_YEAR, MOVE_YEAR_HELP, UNKNOWN_YEAR_SECTION, moveCardHelp,
} from "@/institutions/position-words";

const noop = () => {};
/** §17.1 규칙 3 — 화면에 쓰지 않는 내부 분류어(출처 칸 원문 · 판 링크 이름 밖). */
const FORBIDDEN = /이름으로|있었던|근거|첫 쪽|바이라인|계열|직접|확인 기준|유입|유출|무리|쌍|궤적|v1|v9|LLM|S2|정리됨|러너|잡 /;
/** 규칙 2 — 상대 시간어. */
const RELATIVE = /나중에|그 뒤|이후|최근|이전/;
/** 방향 낱말·화살 칸에 금·청록 색이 붙었나 — CardRow dir 칸(`color:…">→`). */
const DIRECTION_COLOR = /color:var\(--accent-(gold|teal)\)">[→←]/;
/** 태그를 걷은 글(규칙 검사는 보이는 글만 — title·href 속성 밖). */
const visible = (html: string) => html.replace(/<[^>]+>/g, " ");

const end = (familyId: string, instId: string, date: string | null, stars: string[], over: Partial<MoveEnd> = {}): MoveEnd =>
  ({ familyId, instId, thenId: instId, date, basis: "first_page", version: null, paperId: stars[0] ?? null, title: `${instId} paper`, stars, ...over });
const line = (over: Partial<MoveLine> = {}): MoveLine => ({
  fromYears: null, toYears: null, fromChecked: null, toChecked: null, fromThen: [], toThen: [], merged: [],
  ...over,
});
const BRAIN = { name: "Google Brain", into: "Google DeepMind", since: "2023-04-20" };
/** 사람 카드(재료는 position-view personCardOf — 여기선 꼴만) */
const cardOf = (name: string, slug: string): PersonCard => ({
  name, authorHref: `/authors/${slug}`, notes: [], merged: [],
  lines: [{ key: "0", cells: [[{ text: "OpenAI", href: "/institutions/openai", tone: "text" }], [{ text: "2020", tone: "muted" }]], source: { parts: [{ text: "2020년 5월 논문 " }, { text: "GPT-3", href: "/papers/gpt3" }, { text: "에 적힌 소속" }], quote: "OpenAI", links: [] }, more: 0, notes: [] }],
});
const move = (slug: string, name: string, from: MoveEnd, to: MoveEnd, over: Partial<MoveEntry> = {}): MoveEntry =>
  ({ authorId: `id-${slug}`, authorSlug: slug, authorName: name, verified: true, from, to, coListed: false, year: to.date?.slice(0, 4) ?? null, asOfOnly: false, line: line(), ...over });

function log(): MoveLog {
  const moves: MoveEntry[] = [
    move("ann", "Ann Lee", end("openai", "openai", "2020-05-28", ["gpt3"]), end("anthropic", "anthropic", "2021-12-01", ["hh"]),
      { line: line({ fromYears: ["2020", "2021"], toYears: ["2021", "2023"], fromThen: ["openai"], toThen: ["anthropic"] }) }),
    // Bob — 도착 쪽을 현 소속 확인으로만 안다(positions.ts): 옮긴 해가 없다(해 모름 칸) · 신원 검증 전
    move("bob", "Bob Park", end("openai", "openai", "2020-05-28", ["gpt3"]), end("anthropic", "anthropic", "2026-11-02", [], { basis: "confirmed", paperId: null, title: "" }),
      { verified: false, year: null, asOfOnly: true, line: line({ fromYears: ["2020", "2020"], toChecked: "2026-11-02", fromThen: ["openai"], toThen: ["anthropic"] }) }),
    move("kingma", "Diederik P. Kingma",
      end("uva", "uva", "2017-01-30", ["adam"], { basis: "later_page", version: "v9", paperId: "adam", title: "Adam: A Method for Stochastic Optimization" }),
      end("google", "gdm", "2020-11-26", ["sde"], { thenId: "brain", title: "Score-Based Generative Modeling" }),
      { line: line({ fromYears: ["2014", "2017"], toYears: ["2020", "2020"], fromThen: ["uva"], toThen: ["brain"], merged: [BRAIN] }) }),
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
    cards: { "id-ann": cardOf("Ann Lee", "ann"), "id-bob": cardOf("Bob Park", "bob") },
  };
}
const list = (over: Partial<typeof MOVES_VIEW_DEFAULT> = {}, variant: "side" | "sheet" = "side") => renderToStaticMarkup(
  <MovesList log={log()} view={{ ...MOVES_VIEW_DEFAULT, ...over }} onView={noop} onLens={noop} onPickPaper={noop} load="ready" onRetry={noop} variant={variant} onClose={noop} />,
);

describe("MovesList — 보기 전환 `옮긴 해별로 | 어디서 어디로` · 같은 묶음 행", () => {
  it("옮긴 해별로(기본) — 칸 = `YYYY년에 옮긴 사람 N명` · 끝 칸 = 옮긴 해를 모름 — 지금 소속 확인만 있음 · 행이 해를 되풀이하지 않는다 · 도움말 한 번", () => {
    const html = list();
    for (const s of [">기관<", ">저자<", ">오간 사람<", "누가 어디서 어디로", MOVE_YEAR_HELP, "2021년에 옮긴 사람 1명", "2020년에 옮긴 사람 1명", `${UNKNOWN_YEAR_SECTION} · 1명`]) {
      expect(html).toContain(s);
    }
    expect(html).toMatch(new RegExp(`role="radio" aria-checked="true"[^>]*>${MOVES_BY_YEAR}<`));
    expect(html).toMatch(new RegExp(`role="radio" aria-checked="false"[^>]*>${MOVES_BY_PAIR}<`));
    expect(html).not.toContain("2026년"); // 확인한 날(2026-11)은 옮긴 해가 아니다
    expect(html.indexOf("2020년에 옮긴 사람")).toBeLessThan(html.indexOf(UNKNOWN_YEAR_SECTION)); // 해 모름은 끝
    const text = visible(html);
    expect(text).toMatch(/OpenAI\s*→\s*Anthropic\s*·\s*1명/);
    expect(text).not.toMatch(/OpenAI\s*→\s*Anthropic\s*·\s*1명\s*·\s*2021/); // 칸 이름이 해를 말한다
    expect(text).not.toMatch(FORBIDDEN);
    expect(text).not.toMatch(RELATIVE);
    expect(html).not.toContain("accent-gold");
    expect(html).not.toContain("근거 37"); // 옛 시안 근거 번호
  });

  it("어디서 어디로 — 같은 행에 옮긴 해 범위 · `옮긴 해를 모름 N명` · 두 보기의 행 조각은 한 함수(groupRowSegs)", () => {
    const html = list({ by: "pair" });
    const text = visible(html);
    expect(text).toMatch(/OpenAI\s*→\s*Anthropic\s*·\s*2명\s*·\s*2021년/);
    expect(text).toMatch(/Ann Lee\s*·\s*Bob Park\s*·\s*옮긴 해를 모름 1명/);
    expect(text).toContain("오간 사람 3명");
    expect(html).toMatch(new RegExp(`role="radio" aria-checked="true"[^>]*>${MOVES_BY_PAIR}<`));
    expect(text).not.toMatch(FORBIDDEN);
    // 두 보기의 행이 같은 조각 함수 — 해 보기 행 = 같은 함수에서 해·해 모름만 끈 것
    const l = log();
    const a = groupRowSegs(l, l.groups.pair[0], { showYears: true, showUnknown: true, links: false });
    expect(a.first[0].text).toBe("OpenAI");
  });

  it("기관 거르기(ent) — `Google을 오간 사람만 · 모두 보기` · 폴드(시트)는 누르는 높이 44 · 두 기관이 함께 적힌 사람 절(논문 꼴 자리 줄과 같은 말)", () => {
    const html = list({ ent: "google-deepmind" }, "sheet");
    const text = visible(html);
    expect(text).toContain("Google을 오간 사람만");
    expect(text).toContain("모두 보기");
    expect(text).not.toMatch(/OpenAI\s*→\s*Anthropic/);
    expect(text).toMatch(/University of Amsterdam\s*→\s*Google/);
    expect(html).toContain("min-height:44px");
    const all = visible(list());
    expect(all).toContain("두 기관이 함께 적힌 사람 — 옮긴 것으로 세지 않음");
    expect(all).toMatch(/Diederik P\. Kingma\s*·\s*University of Amsterdam\s*·\s*2017년엔\s*OpenAI\s*에도 소속/);
  });
});

describe("MovesCard — 고른 묶음: 제목에 두 기관 링크 한 번 · 사람마다 자리 줄", () => {
  it("제목 `OpenAI → Anthropic`(기관 링크 한 번씩) · 사람 줄 `Ann Lee · 2020–2021 → 2021–2023 · 출처 ▾ · 저자 페이지` · 확인으로만 아는 사람은 확인 달 · 옛 되풀이 링크 없음", () => {
    const l = log();
    const pick = pickOf(l, { ...MOVES_VIEW_DEFAULT, by: "pair", grp: "openai~anthropic" });
    const html = renderToStaticMarkup(<MovesCard log={l} pick={pick} view={{ ...MOVES_VIEW_DEFAULT, by: "pair" }} onView={noop} variant="side" onClose={noop} />);
    const text = visible(html);
    // 두 기관 링크는 제목에 한 번씩 — 사람 줄마다 되풀이하던 `OpenAI →`·`Anthropic →` 링크는 없다
    expect((html.match(/href="\/institutions\/openai\?/g) ?? []).length).toBe(1);
    expect((html.match(/href="\/institutions\/anthropic\?/g) ?? []).length).toBe(1);
    expect(html).not.toContain("저자 페이지 →");
    expect(text).not.toMatch(/OpenAI에서 Anthropic으로/);
    expect(text).toContain("← 목록");
    expect(text).toMatch(/2명\s*·\s*2021년\s*·\s*옮긴 해를 모름 1명/);
    expect(text).toContain(moveCardHelp("OpenAI", "Anthropic"));
    expect(text).toMatch(/Ann Lee[\s\S]*2020–2021\s*→\s*2021–2023/);
    expect(text).toMatch(/Bob Park\s*확인 전[\s\S]*2020\s*→\s*\(2026년 11월 확인\)/); // 확인 달은 괄호 — 옮긴 달이 아니다(사용자 11-18)
    // 출처 ▾ 알약 대신 해 사슬이 사람 카드를 여는 단추(옆 카드는 글 높이 — pc-short) · 카드는 닫힌 채
    expect(html).not.toContain("출처 ▾");
    expect((html.match(/<button id="moves-tap-id-(ann|bob)" type="button" class="pc-tap pc-short pl-ctext" aria-expanded="false" aria-controls="moves-card-id-(ann|bob)" aria-haspopup="dialog">/g) ?? []).length).toBe(2);
    expect(html).not.toContain("role=\"dialog\"");
    expect(text).not.toContain("지금은");
    expect((html.match(new RegExp(`>${AUTHOR_PAGE}<`, "g")) ?? []).length).toBe(2);
    expect(html).toMatch(/href="\/authors\/ann\?from=[^"]*"[^>]*>저자 페이지</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Ann Lee</); // 이름 = 지도에서 그 사람의 선만(단추)
    expect(text).not.toMatch(FORBIDDEN);
    expect(text).not.toMatch(RELATIVE);
    expect(html).not.toContain("accent-gold");
    expect(html).not.toMatch(DIRECTION_COLOR);
  });

  it("Kingma — 사람 줄의 해 앞 이름은 그때 이름이 제목 이름과 다를 때만(`2014–2017 → Google Brain 2020`) · 시트는 누르는 높이 44 · 고른 사람은 밝힌 줄", () => {
    const l = log();
    const pick = pickOf(l, { ...MOVES_VIEW_DEFAULT, grp: "2020:university-of-amsterdam~google", who: "kingma" });
    const html = renderToStaticMarkup(<MovesCard log={l} pick={pick} view={{ ...MOVES_VIEW_DEFAULT, who: "kingma" }} onView={noop} variant="sheet" onClose={noop} />);
    const text = visible(html);
    expect(text).toMatch(/2014–2017\s*→\s*Google Brain\s*2020/);
    expect(text).not.toMatch(/→\s*Google DeepMind/); // 2020년에 없던 이름을 붙이지 않는다
    expect(text).not.toContain(IDENTITY_UNCHECKED); // 검증 지남
    expect(text).toContain("지도에 Diederik P. Kingma의 선만");
    expect(text).toContain("모든 사람 보기");
    expect(html).toContain('data-active="true"');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Diederik P\. Kingma</);
    expect(html).toContain("min-height:44px");
    const rows = moveLines(l, pick.people, "University of Amsterdam", "Google");
    expect(rows.map((r) => r.key)).toEqual(["id-kingma"]);
    expect([rows[0].merged, rows[0].card]).toEqual([[BRAIN], null]);
    // 합쳐진 기관은 카드 끝 덧말 한 번 — 기관이 주어 · 사람 줄에는 그때 이름(Google Brain)뿐
    expect((text.match(/Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다\./g) ?? []).length).toBe(1);
    expect(text).not.toContain("지금은");
    expect(html).not.toContain("pc-tap"); // 카드가 없는 사람(자리 책 밖)은 사슬이 글
  });
});

describe("/institutions 오간 사람 절 — 같은 묶음 행 · 이름이 링크 · 지도 링크 하나", () => {
  it("앞 8줄 뒤로 `어디서 어디로 N가지 모두 보기` · 이름(기관·저자)은 페이지 링크 · 끝에 `지도에서 오간 사람 보기 →` 하나", () => {
    const l = log();
    const rows = Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, segs: groupRowSegs(l, l.groups.pair[0], { showYears: true, showUnknown: true, links: true }) }));
    const html = renderToStaticMarkup(
      <InstitutionMoves title="기관 사이를 오간 사람" help="h" rows={rows} mapHref="/graph?mode=entity&lens=moves&moves=pair" mapText={MAP_MOVES_TEXT} from="/institutions" />,
    );
    expect(html).toContain("어디서 어디로 9가지 모두 보기");
    expect((html.match(/href="\/institutions\/openai\?from=%2Finstitutions"/g) ?? []).length).toBe(8);
    expect(html).toContain(`href="/authors/ann?from=${encodeURIComponent("/institutions")}"`);
    expect((html.match(/지도에서 오간 사람 보기 →/g) ?? []).length).toBe(1);
    expect(html).not.toContain("지도에서 보기 →"); // 옛 줄마다 단추꼴 링크
    expect(visible(html)).not.toMatch(FORBIDDEN);
  });
});

describe("사람 카드의 오간 사람 줄", () => {
  it("PeopleCard(기관) — 오간 사람이 있는 기관 줄은 색 없이 화살과 낱말 · 오간 사람 렌즈로 가는 단추 · PeopleList 렌즈 셋", () => {
    const node = (id: string, name: string): EntityNode => ({
      id, kind: "institution", slug: id, name, papers: 2, fractional: 2, paperIds: ["p1"], years: [2021], medianYear: 2021, span: [2021, 2021],
      anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0, citedBy: 0, citeRelations: [],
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
    const listHtml = renderToStaticMarkup(<PeopleList map={map} lens="institution" onLens={noop} onSelect={noop} nowYear={2026} load="ready" onRetry={noop} variant="side" onClose={noop} />);
    expect(listHtml).toContain(">오간 사람<");
  });
});
