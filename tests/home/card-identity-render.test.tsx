/**
 * 지도 카드 정체 칸의 정적 렌더(지도 UX 스펙 §12 · 2026-11-26) — 요약·소개 한 칸(LeadText 시안 셋) · 논문 카드 저자·기관 줄 ·
 * 저자 카드 소속(페이지 머리·소속 이력 그대로) · 기관 카드 사람(페이지 사람 표 첫 보기 그대로) · 저자 목록 줄의 소속 한 마디.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadText } from "@/app/graph/lead-text";
import { PaperIdentityLines } from "@/app/graph/lineage-card";
import { AuthorAffiliation, InstitutionPeople, PeopleList } from "@/app/graph/people-view";
import { parseLeadMode } from "@/graph/lead-mode";
import type { EntityMap, EntityNode } from "@/entity-map/types";

const visible = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const LEAD = "Transformer는 attention만으로 구성한 모델이다. RNN의 순차 계산 한계를 풀었다.";

describe("LeadText — 시안 셋(?card=first|full|fold, 기본 first)", () => {
  it("주소 값 읽기 — 모르는 값·없음은 first", () => {
    expect([parseLeadMode("full"), parseLeadMode("fold"), parseLeadMode("first"), parseLeadMode("x"), parseLeadMode(undefined)]).toEqual(["full", "fold", "first", "first", "first"]);
  });
  it("first = 첫 문장 + `더 보기`(나머지는 아직 없다) · 한 문장뿐이면 단추 없음", () => {
    const t = visible(renderToStaticMarkup(<LeadText head="요약 · 정리 노트" text={LEAD} mode="first" />));
    expect(t).toBe("요약 · 정리 노트 Transformer는 attention만으로 구성한 모델이다. 더 보기");
    expect(visible(renderToStaticMarkup(<LeadText head="소개" text="한 문장뿐이다." mode="first" />))).toBe("소개 한 문장뿐이다.");
  });
  it("full = 전부 · 단추 없음", () => {
    expect(visible(renderToStaticMarkup(<LeadText head="요약" text={LEAD} mode="full" />))).toBe(`요약 ${LEAD}`);
  });
  it("fold = 머리 한 줄(▸)만 — 본문은 펼 때", () => {
    const html = renderToStaticMarkup(<LeadText head="요약" text={LEAD} mode="fold" />);
    expect(visible(html)).toBe("요약 ▸");
    expect(html).toContain('aria-expanded="false"');
  });
});

describe("논문 카드 정체 두 줄 — 저자 · 기관", () => {
  it("넷 이상 = 앞 2명 … 끝 저자 · 저자 N명(이름 = 저자 페이지 링크, from 붙음) · 기관 = 기관 페이지 링크, slug 없는 이름은 글만", () => {
    const html = renderToStaticMarkup(
      <PaperIdentityLines
        from="/graph"
        identity={{
          teaser: null, authorCount: 31,
          authors: [{ name: "Tom B. Brown", slug: "tom-b-brown" }, { name: "Benjamin Mann", slug: "benjamin-mann" }],
          lastAuthor: { name: "Dario Amodei", slug: "dario-amodei" },
          institutions: [{ name: "OpenAI", slug: "openai" }, { name: "Some Lab", slug: null }],
        }}
      />,
    );
    expect(visible(html)).toBe("Tom B. Brown · Benjamin Mann … Dario Amodei · 저자 31명 OpenAI · Some Lab");
    expect(html).toContain(`href="/authors/dario-amodei?from=${encodeURIComponent("/graph")}"`);
    expect(html).toContain(`href="/authors/tom-b-brown?from=${encodeURIComponent("/graph")}"`);
    expect(html).toContain(`href="/institutions/openai?from=${encodeURIComponent("/graph")}"`);
    expect(html).not.toContain("/institutions/null");
  });
});

describe("기관·저자 카드 — 소속 · 사람", () => {
  const segs = (text: string, href?: string) => [{ text, ...(href ? { href } : {}) }];
  it("저자 — 지금 소속 한 줄 + 소속 이력(→로 잇는다) · 앞 줄이 더 있으면 저자 페이지로", () => {
    const html = renderToStaticMarkup(
      <AuthorAffiliation
        from="/graph" pageHref="/authors/alice?from=%2Fgraph"
        card={{
          kind: "author", intro: null, now: { segs: segs("지금 소속: 확인된 기록 없음"), checked: false }, historyMore: 2,
          history: [{ key: "a", cells: [segs("Google", "/institutions/google"), segs("2020–2021")] }, { key: "b", cells: [segs("OpenAI", "/institutions/openai"), segs("2022")] }],
        }}
      />,
    );
    expect(visible(html)).toBe("지금 소속: 확인된 기록 없음 소속 이력 Google 2020–2021 → OpenAI 2022 · 앞 2줄은 저자 페이지 →");
    expect(html).toContain('href="/authors/alice?from=%2Fgraph"');
  });
  it("기관 — 페이지 사람 표 첫 보기의 머리 글 · 이름과 해·편수 · 전체가 더 많으면 기관 페이지로", () => {
    const html = renderToStaticMarkup(
      <InstitutionPeople
        from="/graph" pageHref="/institutions/openai?from=%2Fgraph" touch={false}
        card={{
          kind: "institution", intro: null, peopleHead: "논문에 OpenAI 소속으로 적힌 사람 101명", peopleTotal: 101,
          people: [{ key: "r", cells: [segs("Alec Radford", "/authors/alec-radford"), segs("2017–2022 · 6편")] }],
        }}
      />,
    );
    expect(visible(html)).toBe("사람 적힌 논문 많은 순 논문에 OpenAI 소속으로 적힌 사람 101명 Alec Radford 2017–2022 · 6편 101명 모두 — 기관 페이지 →");
  });
});

describe("저자 목록 줄 — 이름 아래 소속 한 마디", () => {
  it("확인된 지금 소속은 기관만 · 아니면 논문에 적힌 마지막 소속과 해 · 소속 재료가 없으면 줄 없음", () => {
    const node = (id: string, name: string, affiliation?: EntityNode["affiliation"]): EntityNode => ({
      id, kind: "author", slug: id, name, papers: 3, fractional: 1, paperIds: [`${id}1`, `${id}2`, `${id}3`], years: [2020, 2021, 2022], medianYear: 2021, span: [2020, 2022],
      anchorShare: [], dominant: null, parentId: null, hullGroup: null, selfCites: 0, inLoad: 0, outLoad: 0, citedBy: 0, citeRelations: [],
      ...(affiliation ? { affiliation } : {}),
    });
    const paper = (year: number) => ({ title: "t", year, slug: "s", anchorIdx: 0 });
    const map: EntityMap = {
      lens: "author", collapsed: true, others: { count: 0, list: [] }, years: { min: 2020, max: 2022, histogram: {} },
      anchors: [{ id: "a0", name: "Agents", hue: "#6f9dff" }],
      papers: Object.fromEntries(["a", "b", "c"].flatMap((x) => [1, 2, 3].map((i) => [`${x}${i}`, paper(2019 + i)]))),
      nodes: [
        node("a", "Ann", { name: "OpenAI", years: null, checked: true }),
        node("b", "Ben", { name: "Google", years: "2017–2022", checked: false }),
        node("c", "Cat"),
      ],
      edges: [], layouts: { time: {}, force: {} }, hulls: [],
    };
    const html = renderToStaticMarkup(<PeopleList map={map} lens="author" onLens={() => {}} onSelect={() => {}} nowYear={2026} loading={false} variant="side" onClose={() => {}} />);
    const t = visible(html);
    expect(t).toMatch(/Ann OpenAI 이 앵커 3편/);
    expect(t).toMatch(/Ben Google 2017–2022 이 앵커 3편/);
    expect(t).toMatch(/Cat 이 앵커 3편/);
    expect(html).toContain('title="지금 소속 — 확인된 기록(저자 페이지 머리와 같은 말)"');
  });
});

describe("논문 카드 정체 — 저자 셋 이하", () => {
  it("모두 적고 끝 저자·전체 수 꼬리는 없다", () => {
    const html = renderToStaticMarkup(
      <PaperIdentityLines from="/graph" identity={{ teaser: null, authorCount: 2, authors: [{ name: "A", slug: "a" }, { name: "B", slug: "b" }], lastAuthor: null, institutions: [] }} />,
    );
    expect(visible(html)).toBe("A · B");
  });
});
