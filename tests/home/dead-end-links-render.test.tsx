/**
 * 막다른 페이지 해소(감사 B5 항목 5 — A107·A108·A109) 정적 렌더.
 *   빈틈 표(옛 /gaps — 2026-10-21부터 /recommend 원천별 보기): 제목 → 외부 원문(arXiv 우선·S2) · "N편" → 근거 논문 펼침(?from=/recommend)
 *   지도 출처 카드: 서재 필터·출처 목록 링크 · 저자·기관 상세: "지도에서 보기 →"(엔티티 지도 렌즈)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { GapEvidence, GapTitle } from "@/app/recommend/gap-cells";
import { externalPaperUrl } from "@/app/display-helpers";
import { VenueDetailCard, VenueSimpleCard } from "@/app/graph/venue-card";
import { EntityMapLink } from "@/app/entity-map-link";
import type { VenueCard } from "@/insights/venue-card";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const noop = () => {};

describe("빈틈 표 칸(/recommend 원천별 보기 — 옛 /gaps)", () => {
  it("externalPaperUrl — arXiv 우선, 없으면 S2, 둘 다 없으면 null", () => {
    expect(externalPaperUrl({ arxivId: "2301.00001", s2Id: "abc" })).toBe("https://arxiv.org/abs/2301.00001");
    expect(externalPaperUrl({ arxivId: null, s2Id: "abc" })).toBe("https://www.semanticscholar.org/paper/abc");
    expect(externalPaperUrl({ arxivId: null, s2Id: null })).toBeNull();
  });

  it("GapTitle — 식별자가 있으면 새 탭 외부 링크, 없으면 글자만", () => {
    const linked = wrap(<GapTitle title="Attention" year={2017} arxivId="1706.03762" s2Id={null} />);
    expect(linked).toContain('href="https://arxiv.org/abs/1706.03762"');
    expect(linked).toContain('target="_blank"');
    expect(linked).toContain("(2017)");
    const plain = wrap(<GapTitle title="Orphan" year={null} arxivId={null} s2Id={null} />);
    expect(plain).not.toContain("href=");
    expect(plain).toContain("Orphan");
  });

  it("GapEvidence — N편을 펼치면 근거 논문 링크(?from=/recommend)", () => {
    const html = wrap(<GapEvidence papers={[{ id: "p1", title: "Mine A" }, { id: "p2", title: null }]} />);
    expect(html).toContain("<details>");
    expect(html).toContain(">2편</summary>");
    expect(html).toContain('href="/papers/p1?from=%2Frecommend"');
    expect(html).toContain("Mine A");
    expect(html).toContain("(제목 없음)");
  });
});

describe("지도 출처 카드", () => {
  const card: VenueCard = {
    slug: "neurips", shortName: "NeurIPS", count: 3, yearMin: 2019, yearMax: 2021,
    earliest: { id: "a", title: "A" }, latest: { id: "b", title: "B" }, topPapers: [], inflow: [], outflow: [],
    loadShare: 0, areaBreakdown: [],
  } as unknown as VenueCard;

  it("상세 카드 — 서재에서 이 출처(?venue=slug) · 출처 목록", () => {
    const html = wrap(<VenueDetailCard card={card} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />);
    expect(html).toContain('href="/library?venue=neurips"');
    expect(html).toContain('href="/venues"');
  });

  it("간이 카드 — minor는 목록만, 미게재는 예약 키로 서재 필터", () => {
    const base = { title: "기타", count: 2, yearMin: null, yearMax: null, members: [], topPapers: [] };
    const minor = wrap(<VenueSimpleCard card={{ ...base, kind: "minor" }} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />);
    expect(minor).not.toContain("/library?venue=");
    expect(minor).toContain('href="/venues"');
    const unpub = wrap(<VenueSimpleCard card={{ ...base, kind: "unpublished" }} onClose={noop} onSelectPaper={noop} onHoverPaper={noop} />);
    expect(unpub).toContain('href="/library?venue=none"');
  });
});

describe("엔티티 상세 → 엔티티 지도", () => {
  it("저자 렌즈 · 기관 렌즈(기본값 생략 — entityUrl) + ?from=상세", () => {
    expect(wrap(<EntityMapLink lens="author" from="/authors/jane" />))
      .toContain('href="/graph?mode=entity&amp;lens=author&amp;from=%2Fauthors%2Fjane"');
    const inst = wrap(<EntityMapLink lens="institution" from="/institutions/mit" />);
    expect(inst).toContain('href="/graph?mode=entity&amp;from=%2Finstitutions%2Fmit"');
    expect(inst).toContain("지도에서 보기 →");
  });
});
