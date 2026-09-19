/**
 * 허브 "제안" 탭(PaperSuggestionsTab) 정적 렌더 — 인박스 여정 §6.2 · RULINGS R4.
 *
 * 탭 본문은 이제 **여정 suggest 카드 한 장**이다. 구 NoteSuggestionCard 3섹션
 * (TASK/CONCEPT/BENCHMARK)은 폐지했다 — 같은 pending 재료를 두 벌의 화면 규칙으로 그리면
 * 승인·거절·해제가 갈린다(카드는 일괄 처리 API 한 곳을 쓴다).
 *
 * 잡는 계약: **탭 라벨의 수와 본문이 같은 술어를 쓴다**. 구 탭이 JSX 조건 가드로 막던 회귀는
 * "배지 '제안 N' + 빈 탭"이었는데, 이제 page.tsx의 라벨 수도 이 카드의 groups에서 나오므로
 * 단계가 suggest가 아니면 라벨도 0이고 본문도 빈 문구다(구조적으로 어긋날 수 없다).
 * 여기서 핀하는 것은 그 분기 둘 — suggest면 카드, 아니면 한 줄 — 이다.
 *
 * ⚠ renderToStaticMarkup은 이벤트를 붙이지도 실행하지도 않는다(vitest.config.ts environment: "node").
 * onDone의 router.refresh()가 실제로 불리는지는 여기서 못 잡는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PaperSuggestionsTab from "@/app/papers/[id]/paper-suggestions-tab";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const render = (journeyCard: JourneyCardData | null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <PaperSuggestionsTab journeyCard={journeyCard} from="/papers/p-1" />
    </AppRouterContext.Provider>,
  );

const suggestCard: JourneyCardData = {
  stage: "suggest",
  paper: { id: "p-1", title: "Attention Is All You Need" },
  groups: [
    {
      kind: "note_benchmark_link",
      items: [
        {
          id: "s-1", slug: "aime-2024", defaultName: "Aime 2024", reason: "평가에 사용",
          quotes: ["AIME 2024에서 92점"], isNew: true, similar: [],
          looksLikePaperName: false, siblingCount: 0,
        },
      ],
    },
  ],
  autoLinked: [],
};

describe("PaperSuggestionsTab — 여정 suggest 카드 흡수(§6.2 · R4)", () => {
  it("suggest 단계면 여정 카드가 서고 제안 항목(slug·근거)이 보인다", () => {
    const html = render(suggestCard);
    expect(html).toContain("aime-2024");
    expect(html).toContain("평가에 사용");
    expect(html).not.toContain("정리할 제안 없음");
  });

  it("suggest가 아니거나 카드가 없으면 빈 문구 한 줄뿐이다", () => {
    const done = render({ stage: "done", paper: { id: "p-1", title: "T" } });
    expect(done).toContain("정리할 제안 없음");
    expect(done).not.toContain("aime-2024");

    const none = render(null);
    expect(none).toContain("정리할 제안 없음");
  });
});
