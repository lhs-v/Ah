/**
 * 정리 칩(스펙 §3.3 · 결정 H1 "정리는 메인이 아니다") — 분기 술어가 이 기능의 전부다.
 *   0편 → 침묵(카드도 칩도 "정리할 것 없음"도 없다 — 할 일이 없으면 자리도 차지하지 않는다)
 *   1~3편 → 현행 TriageBlock(카드 1장) — 몇 편 안 되면 지금 끝내는 것이 칩보다 싸다
 *   4편+ → 칩 한 줄(우하단 마지막 고정점 — 계열 위치 효과로 "끝에 본 것"이 잡무로 남는다)
 * 흡수 알림은 어느 분기에서도 사라지지 않는다 — 무음 흡수를 사람이 알 유일한 자리다(§6.3 D3).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import TriageChip, { triageMode } from "@/app/home/triage-chip";
import { CHIP_MIN_H, TRIAGE_INLINE_MAX } from "@/app/home/home-scale";
import type { AbsorbedNotice } from "@/app/home/absorbed-notice";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const firstCard: JourneyCardData = {
  stage: "classify",
  paper: { id: "p1", title: "Attention Is All You Need" },
  tasks: [], candidate: null, taskOptions: [],
};
const notices: AbsorbedNotice[] = [
  { eventId: "e1", paperId: "p9", title: "Deep Residual Learning", uploadedAt: new Date("2026-09-18T04:00:00Z") },
];

const render = (props: { notices: AbsorbedNotice[]; first: JourneyCardData | null; remaining: number }) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <TriageChip {...props} />
    </AppRouterContext.Provider>,
  );

describe("triageMode — 분기 술어", () => {
  it("0은 침묵 · 1~3은 인라인 · 4부터 칩", () => {
    expect(triageMode(0)).toBe("silent");
    for (let n = 1; n <= TRIAGE_INLINE_MAX; n++) expect(triageMode(n)).toBe("inline");
    expect(triageMode(TRIAGE_INLINE_MAX + 1)).toBe("chip");
    expect(triageMode(97)).toBe("chip");
  });

  it("음수·비정상 입력도 침묵으로 착지한다(화면이 깨지는 것보다 조용한 편이 낫다)", () => {
    expect(triageMode(-1)).toBe("silent");
  });
});

describe("TriageChip — 렌더 3분기", () => {
  it("0편이면 아무것도 그리지 않는다", () => {
    expect(render({ notices: [], first: null, remaining: 0 })).toBe("");
  });

  it("0편이어도 흡수 알림은 남는다 — 단 '정리할 것 없음'은 말하지 않는다", () => {
    const html = render({ notices, first: null, remaining: 0 });
    expect(html).toContain("Deep Residual Learning");
    expect(html).not.toContain("정리할 것 없음");
  });

  it("1~3편이면 현행 카드 1장(TriageBlock) 그대로", () => {
    const html = render({ notices: [], first: firstCard, remaining: 3 });
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?mode=focus");
  });

  it("4편 이상이면 카드 없이 칩 한 줄 — 클릭 영역 32px", () => {
    const html = render({ notices: [], first: firstCard, remaining: 7 });
    expect(html).not.toContain("Attention Is All You Need"); // 카드를 펴지 않는다
    expect(html).toContain("정리 대기 7편");
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?mode=focus");
    expect(html).toContain(`min-height:${CHIP_MIN_H}px`);
  });

  it("칩 분기에서도 흡수 알림은 칩 위에 선다", () => {
    const html = render({ notices, first: firstCard, remaining: 9 });
    const noticeAt = html.indexOf("Deep Residual Learning");
    const chipAt = html.indexOf("정리 대기 9편");
    expect(noticeAt).toBeGreaterThanOrEqual(0);
    expect(chipAt).toBeGreaterThan(noticeAt);
  });
});
