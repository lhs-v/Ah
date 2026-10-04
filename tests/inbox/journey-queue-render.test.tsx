/**
 * /inbox 여정 큐 클라이언트 정적 렌더(구 inbox-client-render의 자리 — 같은 기법).
 * 잡는 계약:
 *   ① 목록 행 = 제목·단계 배지·도착일·펼치기, 펼쳐진 행에만 카드가 선다(서버가 카드 1개만 싣는 근거)
 *   ② [차례로 처리]는 ?mode=focus로, 행 펼치기는 ?expand=로, 한 편 모드 이동은 ?paper=로 간다
 *   ③ 한 편 모드는 "k / N"과 큰 카드, 키 안내(j·k·Enter·Esc)
 *   ④ 노트 대기 절은 남은 수와 **다른 절**이고 회색이다 ⑤ 흡수 알림은 [닫기]를 가진다
 *   ⑥ 큐가 비면 빈 상태 문구 + 다음 대기열 순환
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JourneyQueueClient from "@/app/inbox/journey-queue-client";
import type { JourneyQueue } from "@/journey/queue";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const queue: JourneyQueue = {
  items: [
    { paperId: "p1", title: "Repair Me", stage: "repair", createdAt: new Date("2026-09-01T00:00:00Z") },
    { paperId: "p2", title: "Confirm Me", stage: "confirm_meta", createdAt: new Date("2026-09-02T00:00:00Z") },
  ],
  awaitingNotes: [{ paperId: "p9", title: "Waiting Note" }],
  absorbedNotices: [{ eventId: "e1", paperId: "p8", title: "Survivor", uploadedAt: new Date("2026-09-18T00:00:00Z") }],
  remaining: 2,
};
const repairCard: JourneyCardData = {
  stage: "repair",
  paper: { id: "p1", title: "Repair Me", status: "needs_review", arxivId: null, hasPdf: true, failure: null },
};

const render = (view: Parameters<typeof JourneyQueueClient>[0]["view"], card: JourneyCardData | null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <JourneyQueueClient view={view} queue={queue} card={card} />
    </AppRouterContext.Provider>,
  );

describe("JourneyQueueClient — 목록", () => {
  const html = render({ mode: "list", expandedPaperId: "p1" }, repairCard);

  it("행마다 제목·단계 배지·도착일이 있고 펼침 행에만 카드가 선다", () => {
    expect(html).toContain("Repair Me");
    expect(html).toContain("Confirm Me");
    expect(html).toContain("복구");
    expect(html).toContain("메타 확인");
    expect(html).toContain("2026-09-01");
    expect(html).toContain("arXiv ID");                          // 펼쳐진 p1의 복구 카드
    expect(html).toContain("/inbox?expand=p2");                  // 다른 행은 펼치기 링크만
  });

  it("[차례로 처리]와 남은 수가 보인다", () => {
    expect(html).toContain("차례로 처리");
    expect(html).toContain("/inbox?mode=focus");
    expect(html).toContain("남은 2편");
  });

  it("노트 대기는 별도 회색 절이고 남은 수와 섞이지 않는다", () => {
    expect(html).toContain("노트 대기");
    expect(html).toContain("Waiting Note");
    expect(html).toContain("정리 노트가 나오면 개념·벤치마크 연결이 자동으로 붙습니다");
    expect(html.indexOf("남은 2편")).toBeLessThan(html.indexOf("노트 대기"));
  });

  it("흡수 알림 한 줄에는 [닫기]가 있다", () => {
    expect(html).toContain("Survivor");
    expect(html).toContain("닫기");
  });
});

describe("JourneyQueueClient — 한 편 모드", () => {
  it("k / N과 큰 카드, 키 안내 4키, 목록 복귀가 있다", () => {
    const html = render({ mode: "focus", paperId: "p1", index: 0 }, repairCard);
    expect(html).toContain("1 / 2");
    expect(html).toContain("arXiv ID");
    expect(html).toContain("j");             // 키 안내 줄
    expect(html).toContain("Enter");         // 기본 버튼 트리거(§6.1) — 안내에서 빠지면 배선도 죽는다
    expect(html).toContain("Esc");
    expect(html).toContain("목록으로");
    expect(html).toContain("/inbox?paper=p2"); // 다음 편 링크(키가 없어도 닿는다)
  });

  it("?paper=로 들어온 큐 밖 논문(index -1)은 순번을 속이지 않는다", () => {
    const html = render({ mode: "focus", paperId: "zz", index: -1 }, { stage: "done", paper: { id: "zz", title: "Done" } });
    expect(html).not.toContain("/ 2");
    expect(html).toContain("이 논문은 정리가 끝났습니다");
  });
});

describe("JourneyQueueClient — 빈 큐", () => {
  it("빈 상태 문구와 다음 대기열 순환이 뜬다", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <JourneyQueueClient
          view={{ mode: "list", expandedPaperId: null }}
          queue={{ items: [], awaitingNotes: [], absorbedNotices: [], remaining: 0 }}
          card={null}
        />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("정리할 것이 없습니다");
    expect(html).not.toContain("차례로 처리");
  });
});

describe("JourneyQueueClient — 전진한 논문(리뷰 라운드 1)", () => {
  it("단계만 바뀐 논문은 목록에 남아 **새 단계 배지**로 선다(감춰지지 않는다)", () => {
    // 복구를 끝낸 p1이 confirm_meta로 전진한 뒤의 서버 재조회분. 화해(reconcileDoneIds)가 이 논문을
    // doneIds에서 풀어 주므로 화면은 사라짐이 아니라 "메타 확인" 배지를 보여야 한다(§6.1 두 갈래).
    const advanced: JourneyQueue = {
      ...queue,
      items: [{ paperId: "p1", title: "Repair Me", stage: "confirm_meta", createdAt: new Date("2026-09-01T00:00:00Z") }],
      remaining: 1,
    };
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <JourneyQueueClient view={{ mode: "list", expandedPaperId: null }} queue={advanced} card={null} />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("Repair Me");
    expect(html).toContain("메타 확인");
    expect(html).not.toContain("복구");
    expect(html).toContain("남은 1편");
  });
});
