/**
 * 피인용 탭 머리말(2026-11-26 — 인용 맥락 쓰임 점검 ②): 표본을 사실대로 말한다.
 * S2 인용 목록은 **최신순**이고 우리는 첫 쪽(S2_CITATIONS_PAGE편)만 본다 — 그 안에서 Highly Influential 먼저 문장을 고른다(semantic-scholar.ts
 * s2CitationContexts). 옛 머리말 "Highly Influential 우선 상위 N문장"은 전체 피인용에서 영향력 순으로 고른 것처럼 읽혔다(11-25 실측: 인용한 arXiv
 * 논문의 84%가 2026년). 받은 날은 절대 날짜로 — 꽉 찬 논문은 30일에 한 번만 다시 받는다(harvest.ts receptionWanted).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CitedByTab } from "@/app/papers/[id]/cited-by-tab";
import type { CitedByGroup } from "@/citations/reception-view";

const group = (title: string, sentences: string[], over: Partial<CitedByGroup> = {}): CitedByGroup => ({
  title, s2Id: `s2-${title}`, arxivId: null, url: null, isInfluential: false, intents: [], sentences, localId: null, ...over,
});
const GROUPS = [group("A", ["one", "two"], { isInfluential: true }), group("B", ["three"])];
const AT = new Date("2026-11-25T03:00:00Z"); // UTC·KST 모두 11-25(테스트 TZ=UTC · 운영 KST)
const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");

describe("피인용 탭 머리말", () => {
  it("피인용이 첫 쪽보다 많으면 — 최근에 나온 인용 논문 100편에서 고른 문장 · Highly Influential 먼저 · 출처 · 받은 날", () => {
    const t = text(renderToStaticMarkup(<CitedByTab groups={GROUPS} citationCount={201692} fetchedAt={AT} citingWindow={100} />));
    expect(t).toContain("전체 피인용 201,692편(S2 — 인용한 논문 수) 중 최근에 나온 인용 논문 100편에서 고른 3문장(Highly Influential 먼저) · 출처 2편(같은 논문끼리 묶음) · 2026-11-25에 받음.");
    expect(t).not.toContain("우선 상위");
  });

  it("피인용이 첫 쪽 이하면 — 전부에서 고른 문장", () => {
    const t = text(renderToStaticMarkup(<CitedByTab groups={GROUPS} citationCount={37} fetchedAt={AT} citingWindow={100} />));
    expect(t).toContain("전체 피인용 37편(S2 — 인용한 논문 수) 전부에서 고른 3문장(Highly Influential 먼저) · 출처 2편(같은 논문끼리 묶음) · 2026-11-25에 받음.");
  });

  it("피인용 수를 모르면 ? · 받은 시각이 없으면 날짜 꼬리 없음 · 문장이 없으면 빈 안내 그대로", () => {
    const t = text(renderToStaticMarkup(<CitedByTab groups={GROUPS} citationCount={null} fetchedAt={null} citingWindow={100} />));
    expect(t).toContain("전체 피인용 ?(S2 — 인용한 논문 수) 중 최근에 나온 인용 논문 100편에서 고른 3문장(Highly Influential 먼저) · 출처 2편(같은 논문끼리 묶음).");
    expect(t).not.toContain("받음");
    expect(text(renderToStaticMarkup(<CitedByTab groups={[]} citationCount={5} fetchedAt={null} citingWindow={100} />))).toContain("아직 수집된 피인용 문맥이 없습니다.");
  });
});
