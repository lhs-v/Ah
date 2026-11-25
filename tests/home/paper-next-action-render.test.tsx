/**
 * 다음 행동 CTA의 **요소 선택** 정적 렌더(entity-lane-chips-render.test.tsx와 같은 기법).
 *
 * 잡는 계약(리뷰 라운드 2): 노트 단계는 같은 라우트 안의 **탭 전환**이라 링크로는 닿지 않는다 —
 * 다음 행동은 탭 바 위 헤더(모든 탭 공통)에 있고 노트 절은 개요 탭 패널 안에만 렌더되므로,
 * `#note-sec-…` 링크는 개요 밖 탭에서 리마운트도 대상 요소도 없이 조용히 무동작이 된다.
 * 그래서 anchor가 붙은 단계만 <button>(revealNoteSection 브리지 호출)으로 서야 한다.
 * 순수 규칙(paper-next-action.test.ts)만 핀되면 이 분기가 링크로 되돌아가도 전량 초록이다.
 *
 * 인박스 여정 §6.2 추가: 헤더 자리는 **단계에 따라 통째로 갈린다** — repair·confirm_meta면
 * 접힌 여정 카드, done이면 기존 배지. 판정이 page.tsx(서버, 렌더 불가)에 있으면 이 회귀를
 * 테스트로 잡을 수 없어 `PaperHeaderAction` 한 곳으로 내렸다 — 여기가 그 분기의 유일한 핀이다.
 *
 * ⚠ onClick이 브리지를 부르는지는 여기서 못 잡는다 — renderToStaticMarkup은 이벤트를 붙이지도
 * 실행하지도 않고, 저장소에 jsdom 환경이 없다(vitest.config.ts environment: "node").
 * 잡는 것은 "어떤 요소로 서는가"까지다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PaperNextAction, { PaperHeaderAction } from "@/app/papers/[id]/paper-next-action";
import { getPaperNextAction, type PaperNextActionInput } from "@/insights/paper-next-action";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const base: Omit<PaperNextActionInput, "readingProgress"> = {
  paperId: "paper-1",
  paperStatus: "ready",
  pdfPath: "/papers/paper-1.pdf",
  noPdfReason: null,
  // 여정 단계 입력(스펙 §3.1) — 분류 단계 폐지(2026-09-20). 기본은 "도착이 끝난 논문".
  metaSource: "arxiv_id",
  metaConfirmedAt: null,
  highlightCount: 0,
  hasNoteSummary: false,
  from: "/library",
};

const render = (over: Partial<PaperNextActionInput>) => {
  const input = { ...base, readingProgress: null, ...over };
  return renderToStaticMarkup(<PaperNextAction base={input} initialAction={getPaperNextAction(input)} />);
};

describe("PaperNextAction — CTA 요소", () => {
  it("노트 단계는 링크가 아니라 버튼으로 선다(해시 링크는 탭 밖에서 무동작)", () => {
    const html = render({ hasNoteSummary: true });
    expect(html).toContain("정리 노트 보기");
    expect(html).toContain("<button");
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("note-sec-"); // 해시로 닿으려 하지 않는다
    // 라운드 3: 버튼 리셋이 CTA 타이포를 먹지 않는다 — `font:inherit` 단축 속성은 뒤에 오면
    // font-size·font-weight를 되돌려 노트 CTA만 작아진다. fontFamily로 좁히고 순서도 앞이어야 한다.
    const style = /<button[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(style).toContain("font-size:13px"); // FS[0](4묶음 — 옛 12)
    expect(style).toContain("font-weight:700");
    expect(style).not.toMatch(/font:[^;]*inherit/);
    expect(style.indexOf("font-family:inherit")).toBeLessThan(style.indexOf("font-size:13px"));
  });

  // 2026-10-20 /review 은퇴: 회수 단계도 같은 페이지 하이라이트 탭 전환(revealHighlights 브리지)이라 노트 단계와 같은 버튼.
  it("회수 단계(하이라이트)는 버튼으로 선다 — /review로 나가지 않는다", () => {
    const review = render({ highlightCount: 1 });
    expect(review).toContain("정리·재검토");
    expect(review).toContain("<button");
    expect(review).not.toContain("<a ");
    expect(review).not.toContain("/review");
  });

  it("링크로 닿는 단계는 그대로 <a>다", () => {
    const explore = render({});
    expect(explore).toContain("<a ");
    expect(explore).not.toContain("<button");
  });
});

// ── 인박스 여정 §6.2 — 헤더 자리 치환 ─────────────────────────────────
const NEXT_ACTION_LABEL = "이 논문의 다음 행동"; // PaperNextAction <section aria-label>

const metaCard: JourneyCardData = {
  stage: "confirm_meta",
  paper: {
    id: "paper-1", title: "Attention Is All You Need", authors: ["A"], year: "2017",
    venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: null,
  },
};
const doneCard: JourneyCardData = {
  stage: "done",
  paper: { id: "paper-1", title: "Attention Is All You Need" },
};

const header = (journeyCard: JourneyCardData | null) => {
  const input = { ...base, readingProgress: null };
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <PaperHeaderAction
        journeyCard={journeyCard}
        base={input}
        initialAction={getPaperNextAction(input)}
        from="/papers/paper-1"
      />
    </AppRouterContext.Provider>,
  );
};

describe("PaperHeaderAction — 여정 단계에 따른 헤더 치환(§6.2)", () => {
  it("여정 진행 중(confirm_meta)이면 배지 대신 접힌 여정 카드가 선다", () => {
    const html = header(metaCard);
    expect(html).not.toContain(NEXT_ACTION_LABEL); // 배지는 자리를 내준다(둘이 겹치면 헤더가 두 번 말한다)
    expect(html).toContain("Attention Is All You Need"); // collapsed = 제목 줄 + 펼치기
  });

  it("done이면 기존 다음 행동 배지가 그대로 선다", () => {
    const html = header(doneCard);
    expect(html).toContain(NEXT_ACTION_LABEL);
    expect(html).toContain("다음 논문 찾기"); // base 입력의 explore 단계
  });

  it("카드 데이터가 없으면(로드 실패·미지 논문) 기존 배지로 조용히 떨어진다", () => {
    const html = header(null);
    expect(html).toContain(NEXT_ACTION_LABEL);
  });
});
