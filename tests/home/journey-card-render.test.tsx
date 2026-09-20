/**
 * JourneyCard 정적 렌더(entity-feed-render.test.tsx 기법 — renderToStaticMarkup + AppRouterContext 스텁).
 * 잡는 계약:
 *   ① 단계 4종이 각자 카드를 그린다(라우팅 표가 죽으면 빈 카드가 조용히 뜬다)
 *   ② variant 3종 — collapsed는 제목 줄 + 펼치기만, focus는 큰 카드, inline은 펼친 카드
 *   ③ 제안 카드의 표시 요소 전부(체크박스 기본 켬·표시명·이유·유사 칩·경고·형제 수·자동 연결됨·버튼 라벨)
 *   ④ [정리 완료]가 보내는 **본문**(순수 buildSuggestionBatchBody) — 체크 해제는 아무것도 안 보내고,
 *      유사 칩 override는 approve 항목의 slug로 간다(§4.D).
 * 상호작용(클릭) 자체는 node 환경이라 재현하지 않는다 — 그래서 본문 조립을 순수 함수로 갈라 둔다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import JourneyCard from "@/app/journey/journey-card";
import SuggestCard from "@/app/journey/suggest-card";
import { buildSuggestionBatchBody, initialSuggestState, toggleItem, setOverrideSlug, setDisplayName, checkedCount } from "@/app/journey/suggest-body";
import type { JourneyCardData } from "@/journey/card-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const render = (data: JourneyCardData, variant: "inline" | "focus" | "collapsed") =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <JourneyCard data={data} variant={variant} from="/inbox" />
    </AppRouterContext.Provider>,
  );

const repair: JourneyCardData = {
  stage: "repair",
  paper: { id: "p1", title: "Stalled Paper", status: "needs_review", arxivId: null, hasPdf: true },
};
const repairNoPdf: JourneyCardData = {
  stage: "repair",
  paper: { id: "p0", title: "No Body", status: "needs_review", arxivId: null, hasPdf: false },
};
const meta: JourneyCardData = {
  stage: "confirm_meta",
  paper: {
    id: "p2", title: "Attention Is All You Need", authors: ["A", "B", "C"], year: "2017",
    venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: "Attention Is All You Need",
  },
};
const classify: JourneyCardData = {
  stage: "classify",
  paper: { id: "p3", title: "P3" },
  tasks: [{ id: "t1", name: "Language Modelling", slug: "language-modelling", isPrimary: true }],
  candidate: { inboxId: "i1", taskId: "t2", taskName: "Attention", signal: "paper_methods" },
  taskOptions: [{ id: "t1", name: "Language Modelling", slug: "language-modelling" }, { id: "t2", name: "Attention", slug: "attention" }],
};
const suggest: JourneyCardData = {
  stage: "suggest",
  paper: { id: "p4", title: "Titans: Learning to Memorize" },
  groups: [
    {
      kind: "note_concept_link",
      items: [{
        id: "s1", slug: "test-time-train", defaultName: "Test Time Train", reason: "본문 주장",
        quotes: ["첫째 인용", "둘째 인용"], isNew: true,
        similar: [{ slug: "test-time-training", name: "Test Time Training" }],
        looksLikePaperName: false, siblingCount: 2,
      }],
    },
    {
      kind: "note_task_link",
      items: [{
        id: "s2", slug: "titans", defaultName: "Titans", reason: "논문 이름", quotes: [], isNew: true,
        similar: [], looksLikePaperName: true, siblingCount: 0,
      }],
    },
  ],
  autoLinked: [{ kind: "concept", entityId: "m1", slug: "adam", name: "Adam" }],
};

describe("JourneyCard — 단계 4종", () => {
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

  it("classify: 현재 태스크 라디오·후보·왜 보는가 한 줄·[확인]·[건너뛰기]", () => {
    const html = render(classify, "inline");
    expect(html).toContain("P3");            // 펼친 카드도 머리에 논문 제목(논문 페이지 링크) — 카드 한 장만 서는 Home·한 편 모드용
    expect(html).toContain("/papers/p3");
    expect(html).toContain("Language Modelling");
    expect(html).toContain("Attention");     // 후보 + datalist
    expect(html).toContain("왜 보는가");
    expect(html).toContain("확인");
    expect(html).toContain("건너뛰기");
  });

  it("suggest: 표시 요소 전부(§4.D)", () => {
    const html = render(suggest, "inline");
    expect(html).toContain("test-time-train");
    expect(html).toContain('value="Test Time Train"');       // 표시명 입력 기본값
    expect(html).toContain("checked=\"\"");                   // 체크박스 기본 켬
    expect(html).toContain("본문 주장");
    expect(html).toContain("첫째 인용");
    expect(html).not.toContain("둘째 인용");                   // 인용 1개, 펼쳐야 2개
    expect(html).toContain("test-time-training");             // 유사 칩
    expect(html).toContain("논문 고유 이름으로 보임");            // 경고
    expect(html).toContain("다른 논문 2편도 제안");
    // 자동 연결됨은 **기본 접힘**(§4.D) — 요약 줄로 존재만 알리고 해제 손잡이는 펼쳐야 나온다.
    expect(html).toContain("자동 연결됨 1");
    expect(html).not.toContain("해제");
    expect(html).toContain("정리 완료(체크 2)");
    expect(html).toContain("같은 제안을 낸 다른 논문도 함께");    // withSiblings 체크(기본 켬)
  });
});

describe("SuggestCard — 자동 연결됨 절", () => {
  const suggestData = suggest as Extract<JourneyCardData, { stage: "suggest" }>;

  it("펼치면 각 항목의 [해제]가 나온다(묻지 않고 붙은 링크를 되돌리는 유일한 자리 — §4.D)", () => {
    const html = renderToStaticMarkup(
      <AppRouterContext.Provider value={routerStub}>
        <SuggestCard data={suggestData} initialAutoLinkedOpen />
      </AppRouterContext.Provider>,
    );
    expect(html).toContain("자동 연결됨 1");
    expect(html).toContain("adam");
    expect(html).toContain("해제");
  });
});

describe("JourneyCard — variant 3종", () => {
  it("collapsed는 제목 줄과 펼치기만이다(본문 손잡이 없음)", () => {
    const html = render(classify, "collapsed");
    expect(html).toContain("P3");
    expect(html).toContain("펼치기");
    expect(html).not.toContain("왜 보는가");
  });

  it("focus는 큰 카드로 본문을 편다(collapsed와 다른 화면)", () => {
    const html = render(classify, "focus");
    expect(html).toContain("P3");            // focus도 제목 머리줄
    expect(html).toContain("왜 보는가");
    expect(html).not.toContain("펼치기");
  });

  it("done 단계는 아무것도 그리지 않는다(큐에서 사라진 논문)", () => {
    expect(render({ stage: "done", paper: { id: "p9", title: "F" } }, "inline")).toBe("");
  });
});

describe("buildSuggestionBatchBody — [정리 완료]가 보내는 본문", () => {
  const state0 = initialSuggestState(suggest);

  it("기본(전부 체크·override 없음): approve 2건, reject·unlink 0건, withSiblings 켬", () => {
    expect(checkedCount(state0)).toBe(2);
    expect(buildSuggestionBatchBody(suggest, state0)).toEqual({
      paperId: "p4",
      approve: [{ id: "s1" }, { id: "s2" }],
      reject: [],
      unlink: [],
      withSiblings: true,
    });
  });

  it("체크 해제한 항목은 본문에서 통째로 빠진다(pending 유지 — 거절 아님)", () => {
    const body = buildSuggestionBatchBody(suggest, toggleItem(state0, "s2"));
    expect(body.approve).toEqual([{ id: "s1" }]);
    expect(body.reject).toEqual([]);
  });

  it("유사 칩 override와 표시명 수정은 approve 항목의 slug·name으로 간다(기본값과 같으면 안 보낸다)", () => {
    const s1 = setOverrideSlug(state0, "s1", "test-time-training");
    expect(buildSuggestionBatchBody(suggest, s1).approve[0]).toEqual({ id: "s1", slug: "test-time-training" });
    const s2 = setDisplayName(s1, "s1", "테스트 타임 훈련");
    expect(buildSuggestionBatchBody(suggest, s2).approve[0]).toEqual({
      id: "s1", slug: "test-time-training", name: "테스트 타임 훈련",
    });
    // 기본값 그대로면 override 키를 싣지 않는다(구 카드의 "바이트 단위 동일" 관례 계승)
    expect(buildSuggestionBatchBody(suggest, setDisplayName(state0, "s2", "Titans")).approve[1]).toEqual({ id: "s2" });
  });

  it("자동 연결 해제는 unlink로, 명시 거절은 reject로 간다(둘은 다른 손잡이다)", () => {
    const s = { ...state0, unlink: ["m1"], rejected: { s2: "논문 이름" } };
    const body = buildSuggestionBatchBody(suggest, s);
    expect(body.unlink).toEqual([{ kind: "concept", entityId: "m1" }]);
    expect(body.reject).toEqual([{ id: "s2", reason: "논문 이름" }]);
    expect(body.approve).toEqual([{ id: "s1" }]); // 거절한 항목은 승인에서 빠진다
  });
});
