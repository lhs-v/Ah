/**
 * JourneyCard 정적 렌더(entity-feed-render.test.tsx 기법 — renderToStaticMarkup + AppRouterContext 스텁).
 * 잡는 계약:
 *   ① 단계 2종이 각자 카드를 그린다(라우팅 표가 죽으면 빈 카드가 조용히 뜬다)
 *   ② variant 2종 — collapsed는 제목 줄 + 펼치기만, inline은 펼친 카드(구 focus는 인박스 무대가 대신 — 2026-10-04)
 * 상호작용(클릭) 자체는 node 환경이라 재현하지 않는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JourneyCard from "@/app/journey/journey-card";
import { STAGE_LABEL } from "@/app/journey/card-style";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const render = (data: JourneyCardData, variant: "inline" | "collapsed") =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <JourneyCard data={data} variant={variant} from="/inbox" />
    </AppRouterContext.Provider>,
  );

const repair: JourneyCardData = {
  stage: "repair",
  paper: { id: "p1", title: "Stalled Paper", status: "needs_review", arxivId: null, hasPdf: true, failure: null },
};
const repairNoPdf: JourneyCardData = {
  stage: "repair",
  paper: { id: "p0", title: "No Body", status: "needs_review", arxivId: null, hasPdf: false, failure: null },
};
const meta: JourneyCardData = {
  stage: "confirm_meta",
  paper: {
    id: "p2", title: "Attention Is All You Need", authors: ["A", "B", "C"], year: "2017",
    venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: "Attention Is All You Need",
  },
};

describe("JourneyCard — 단계 2종", () => {
  it("repair: 본문이 있으면 재해소 손잡이(arXiv 입력)가 선다", () => {
    const html = render(repair, "inline");
    expect(html).toContain("Stalled Paper");
    expect(html).toContain("메타 미해소");
    expect(html).toContain("arXiv ID");
  });

  it("repair: 본문이 없으면 업로드만 낸다(재해소로는 풀리지 않는다)", () => {
    // pdf_path가 없는 논문은 status가 ready여도 repair다(§3.1). 그 상태에서 재해소를 누르면
    // 실패 잡이 없어 404가 돌아온다 — 화면이 아예 그 손잡이를 내지 않는 것이 정답이다.
    const html = render(repairNoPdf, "inline");
    expect(html).toContain("본문(PDF)이 없습니다");
    expect(html).toContain("PDF 업로드");
    expect(html).not.toContain("arXiv ID");
    expect(html).not.toContain("멈춘 단계");
  });

  it("repair: 실패 논문은 멈춘 단계·오류를 근거로 낸다(인박스 복구 카드와 같은 표시부)", () => {
    const html = render({
      stage: "repair",
      paper: { id: "p3", title: "Broken", status: "failed", arxivId: null, hasPdf: true, failure: { step: "metadata", error: "S2 429" } },
    }, "inline");
    expect(html).toContain("실패");
    expect(html).toMatch(/멈춘 단계: <span[^>]*>메타데이터<\/span>/);
    expect(html).toContain("S2 429");
  });

  it("repair: 실패 논문은 [다시 시도](실패 잡 재실행)·PDF 업로드 — 서버가 쓰지 않는 arXiv 입력·제목 재검색은 없다", () => {
    const html = render({
      stage: "repair",
      paper: { id: "p4", title: "Broken", status: "failed", arxivId: null, hasPdf: true, failure: { step: "embed", error: null } },
    }, "inline");
    expect(html).toContain("다시 시도하면 실패한 단계(임베딩)를 다시 돌린다");
    expect(html).toMatch(/>다시 시도<\/button>/);
    expect(html).toContain("PDF 업로드");
    expect(html).not.toContain("arXiv ID");
    expect(html).not.toContain("제목 재검색");
    expect(html).not.toContain("메타를 해소하면");
  });

  it("repair: 처리 중(본문 없이 기계가 돌리는 중)은 '처리 중 — 끝나면 사라진다'만, 손잡이 없음(최종 리뷰 S1)", () => {
    const html = render({
      stage: "repair",
      paper: { id: "p5", title: "Fetching", status: "processing", arxivId: "2401.00001", hasPdf: false, failure: null },
    }, "inline");
    expect(html).toContain("처리 중 — 끝나면 사라진다");
    expect(html).not.toContain("PDF 업로드");
    expect(html).not.toContain("다시 시도");
    expect(html).not.toContain("arXiv ID");
  });

  it("confirm_meta: 서지 + 본문 추정 제목 + [맞음]·[다른 논문]", () => {
    const html = render(meta, "inline");
    expect(html).toContain("A, B, C");
    expect(html).toContain("2017");
    expect(html).toContain("NeurIPS");
    expect(html).toContain("본문 추정 제목");
    expect(html).toContain("맞음");
    expect(html).toContain("다른 논문");
  });

  // (구 classify 카드 렌더 계약은 2026-09-20 결정으로 카드와 함께 폐지 — 주 태스크는 자동 결정이고
  //  바꾸기·빼기 손잡이는 논문 페이지 칩 옆이다.)
});

describe("JourneyCard — variant 2종", () => {
  it("collapsed는 제목 줄과 펼치기만이다(본문 손잡이 없음)", () => {
    const html = render(meta, "collapsed");
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("펼치기");
    expect(html).not.toContain("맞음");
  });

  it("inline은 제목 머리줄과 본문 손잡이를 편다(collapsed와 다른 화면)", () => {
    const html = render(meta, "inline");
    expect(html).toContain("Attention Is All You Need");
    expect(html).toContain("맞음");
    expect(html).not.toContain("펼치기");
  });

  it("collapsed의 인박스 링크는 그 논문을 가리킨다(인박스가 그 카드를 맨 앞에 세운다)", () => {
    expect(render(meta, "collapsed")).toContain('href="/inbox?paper=p2&amp;from=%2Finbox"');
    expect(render(repair, "collapsed")).toContain("인박스에서 →");
  });

  it("collapsed: 처리 중 논문은 인박스 링크를 내지 않는다(큐에 서지 않아 그 논문이 없는 덱에 떨어진다)", () => {
    const html = render({
      stage: "repair",
      paper: { id: "p6", title: "Fetching", status: "processing", arxivId: null, hasPdf: false, failure: null },
    }, "collapsed");
    expect(html).toContain("Fetching");
    expect(html).toContain("펼치기");
    expect(html).not.toContain("인박스에서");
    expect(html).not.toContain("/inbox?paper=");
  });

  it("done 단계는 아무것도 그리지 않는다(큐에서 사라진 논문)", () => {
    expect(render({ stage: "done", paper: { id: "p9", title: "F" } }, "inline")).toBe("");
  });
});

describe("STAGE_LABEL — 단계 어휘 전수(개념 층 K6)", () => {
  it("복구·메타 확인 둘뿐이다(정리 라벨은 카드와 함께 사라졌다)", () => {
    expect(Object.entries(STAGE_LABEL)).toEqual([["repair", "복구"], ["confirm_meta", "메타 확인"]]);
  });
});
