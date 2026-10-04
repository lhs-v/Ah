/**
 * 홈 **정리** 블록(§6.3 — 1~3편일 때 TriageChip이 펼치는 카드) — 정적 렌더(renderToStaticMarkup + AppRouterContext 스텁).
 * 잡는 계약 넷:
 *   ① 흡수 알림은 카드가 아니라 한 줄이고 [닫기]가 붙는다(무음 흡수를 사람이 알 유일한 자리).
 *   ② 여정 큐 첫 논문은 펼쳐진 inline 카드로 선다(홈에서 바로 한 편이 끝난다).
 *   ③ 나머지는 "남은 N편 → 차례로 처리"(인박스 repair 흐름 — /inbox?stream=repair) 링크 하나로만 — 목록을 홈에 펴지 않는다.
 *   ④ 0편이면 "정리할 것 없음" 한 줄(빈 껍데기·가짜 할 일 금지).
 * 카드 내부 문법은 T4(JourneyCard) 소유라 여기서 검사하지 않는다 — 제목이 실렸는지까지다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import TriageBlock from "@/app/home/triage-block";
import type { AbsorbedNotice } from "@/app/home/absorbed-notice";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const firstCard: JourneyCardData = {
  stage: "confirm_meta",
  paper: {
    id: "p1", title: "Attention Is All You Need", authors: ["A"], year: "2017",
    venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: null,
  },
};

const notices: AbsorbedNotice[] = [
  { eventId: "e1", paperId: "p9", title: "Deep Residual Learning", uploadedAt: new Date("2026-09-18T04:00:00Z") },
];

const render = (props: { notices: AbsorbedNotice[]; first: JourneyCardData | null; remaining: number }) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <TriageBlock {...props} />
    </AppRouterContext.Provider>,
  );

describe("TriageBlock — 정리 블록(§6.3)", () => {
  it("흡수 알림은 제목 한 줄 + [닫기]로 선다", () => {
    const html = render({ notices, first: firstCard, remaining: 3 });
    expect(html).toContain("Deep Residual Learning");
    expect(html).toContain("닫기");
    expect(html).toContain("흡수"); // 무슨 일이 있었는지 한 마디로 말한다
  });

  it("첫 논문은 펼쳐진 카드로, 나머지는 '남은 N편 → 차례로 처리' 링크로만 선다", () => {
    const html = render({ notices: [], first: firstCard, remaining: 3 });
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("남은 2편"); // remaining 3 - 화면에 선 1편
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?stream=repair");
  });

  it("남은 편이 없으면(1편뿐) 편수 없이 링크만", () => {
    const html = render({ notices: [], first: firstCard, remaining: 1 });
    expect(html).toContain("차례로 처리");
    expect(html).not.toContain("남은 0편");
    expect(html).not.toMatch(/남은 \d+편/);
  });

  it("카드 조회가 비어도 남은 편이 있으면 /inbox 진입점은 남는다(리뷰 라운드 1)", () => {
    // first == null은 "큐가 비었다"가 아니다: loadJourneyCardData가 null을 돌려줄 수 있고(그 사이
    // 논문이 지워졌거나 단계가 done으로 넘어간 경우), 그때 빈 문구만 뜨면 홈에서 /inbox로 가는 길이
    // 통째로 사라진다(하단 신호 줄의 인박스 링크는 §6.3이 지웠다). 빈 문구의 술어는 remaining 0뿐이다.
    const html = render({ notices: [], first: null, remaining: 2 });
    expect(html).not.toContain("정리할 것 없음");
    expect(html).toContain("정리할 2편"); // 화면에 선 카드가 없으므로 총수 그대로
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?stream=repair");
  });

  it("0편이면 '정리할 것 없음' 한 줄 — 카드도 링크도 없다", () => {
    const html = render({ notices: [], first: null, remaining: 0 });
    expect(html).toContain("정리할 것 없음");
    expect(html).not.toContain("차례로 처리");
    expect(html).not.toContain("stream=repair");
  });

  it("블록 라벨은 terms.ts 단일 원천(Triage(정리))", () => {
    expect(render({ notices: [], first: null, remaining: 0 })).toContain("Triage(정리)");
  });
});
