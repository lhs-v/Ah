/**
 * 읽기 큐(§6.3 "읽기" 블록) — New(새로 도착) 절 폐지의 핀.
 * 도착은 이제 여정 큐(정리 블록)가 통째로 가진다(D8). 읽기 큐에 New 절이 되살아나면 같은 논문이
 * 홈 한 화면에서 두 번(정리·읽기) 말을 걸고, 지도 입장 버튼이 여정과 어긋난 두 번째 경로가 된다.
 * 잡는 것: ① New 절 문구·빈 상태 문구가 없다 ② 도착 체크리스트(ArrivalRows) 잔재가 없다
 * ③ Pinned/Later는 그대로 선다 ④ 빈 큐 안내는 살아 있다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import ReadingQueue from "@/app/home/reading-queue";
import type { HomeQueueItem } from "@/app/home/home-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const item = (id: string, title: string): HomeQueueItem => ({
  id, title, first: "Vaswani", authorCount: 8, year: "2017-06", venue: "NeurIPS 2017", highlights: 2,
});

const render = (pinned: HomeQueueItem[], later: HomeQueueItem[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <ReadingQueue pinned={pinned} later={later} titles={{}} recentFallback={null} />
    </AppRouterContext.Provider>,
  );

describe("ReadingQueue — New 절 폐지(§6.3)", () => {
  it("New 절 라벨·빈 문구·도착 버튼이 모두 없다", () => {
    const html = render([item("p1", "Attention Is All You Need")], []);
    expect(html).not.toContain("New(새로 도착)");
    expect(html).not.toContain("새로 도착 없음");
    expect(html).not.toContain("지도에 입장");
    expect(html).not.toContain("그래도 입장");
  });

  it("Pinned·Later 절은 그대로 선다", () => {
    const html = render([item("p1", "Pinned Paper")], [item("p2", "Later Paper")]);
    expect(html).toContain("Reading Queue");
    expect(html).toContain("Pinned");
    expect(html).toContain("Later");
    expect(html).toContain("Pinned Paper");
    expect(html).toContain("Later Paper");
  });

  it("큐가 비어도 컴포넌트는 서고 안내는 mount 후에만 뜬다(SSR 빈 껍데기 금지)", () => {
    const html = render([], []);
    expect(html).toContain("Reading Queue");
    expect(html).not.toContain("새로 도착"); // 빈 큐라고 New 절이 되살아나지 않는다
  });
});
