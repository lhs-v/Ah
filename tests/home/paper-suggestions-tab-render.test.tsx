/**
 * 허브 "제안" 탭(PaperSuggestionsTab) 정적 렌더 — entity-feed-render.test.tsx와 같은 기법
 * (renderToStaticMarkup — 이 트리는 useRouter 미사용이라 라우터 스텁도 불요).
 *
 * 잡는 계약은 BENCHMARK 섹션의 **JSX 조건 가드**다(리뷰 확정 2): 데이터 로더
 * (paper-suggestions.test.ts)만 핀되면 가드가 죽어도 전량 초록인데, page.tsx가 benchmarkLinks를
 * suggestionCount에 합산하므로 그 회귀는 "배지 '제안 1' + 빈 탭" — Task 4 리뷰가 찾은 구멍의
 * 무성 재발이 된다. JSX 가드는 렌더까지 봐야 닫힌다(entity-sections-view-render.test.tsx 헤더 원칙).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import PaperSuggestionsTab from "@/app/papers/[id]/paper-suggestions-tab";
import type { NoteSuggestionRow } from "@/app/papers/[id]/paper-suggestions-data";

const benchRow: NoteSuggestionRow = {
  id: "s-1", paperId: "p-1", paperTitle: null,
  slug: "aime-2024", reason: "평가에 사용", quotes: ["AIME 2024에서 92점"], isNew: true,
};

describe("PaperSuggestionsTab — BENCHMARK 섹션", () => {
  it("벤치마크 제안이 있으면 BENCHMARK 섹션 헤더와 카드(벤치마크 연결·slug)가 선다", () => {
    const html = renderToStaticMarkup(
      <PaperSuggestionsTab taskLinks={[]} conceptLinks={[]} benchmarkLinks={[benchRow]} />,
    );
    expect(html).toContain("BENCHMARK");
    expect(html).toContain("벤치마크 연결"); // NoteSuggestionCard kind="benchmark" 라벨 3분기
    expect(html).toContain("aime-2024");
    expect(html).toContain("평가에 사용");
  });

  it("벤치마크 0건이면 BENCHMARK 섹션이 없다(다른 섹션이 있어도) — 빈 헤더 금지", () => {
    const taskRow: NoteSuggestionRow = {
      id: "s-2", paperId: "p-1", paperTitle: null,
      slug: "language-modelling", reason: "LM", quotes: [], isNew: false,
    };
    const html = renderToStaticMarkup(
      <PaperSuggestionsTab taskLinks={[taskRow]} conceptLinks={[]} benchmarkLinks={[]} />,
    );
    expect(html).toContain("TASK");
    expect(html).not.toContain("BENCHMARK");
  });

  it("세 목록 모두 0건이면 빈 상태 문구뿐이다 — 벤치마크가 빈 판정에 참여한다", () => {
    const html = renderToStaticMarkup(
      <PaperSuggestionsTab taskLinks={[]} conceptLinks={[]} benchmarkLinks={[]} />,
    );
    expect(html).toContain("제안 없음");
    expect(html).not.toContain("BENCHMARK");
  });
});
