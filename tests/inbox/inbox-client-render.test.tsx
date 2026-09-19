/**
 * /inbox 그룹 라벨·필터 해제 정적 렌더(entity-feed-render.test.tsx와 같은 기법 — renderToStaticMarkup
 * + AppRouterContext 스텁). 잡는 계약은 JSX 가드 셋이다:
 *   ① 그룹 라벨은 그룹당 1회 — 섹션마다 붙이면 같은 제목이 인박스에 3·2회 반복된다.
 *   ② ?paper= 필터 상태에는 전체 인박스로 돌아갈 출구가 있다(없으면 막다른 화면).
 *   ③ 그룹이 통째로 비면 라벨도 뜨지 않는다(빈 제목 금지 — paper-suggestions-tab-render와 같은 원칙).
 * 데이터 로더(inbox-filter.test.ts)만 핀되면 셋 다 렌더까지 가야 닫히는 회귀로 남는다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxClient from "@/app/inbox/inbox-client";
import { filterInboxPayloadForPaper, type InboxPayload } from "@/app/inbox/inbox-filter";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const payload: InboxPayload = {
  unmapped: [{ id: "u1", taskId: "t1", taskName: "T1", taskSlug: "t1" }],
  unmappedHiddenOrphans: 0,
  unclassified: [
    { id: "c1", paperId: "p1", title: "Paper 1", candidateTaskId: null, candidateTaskName: null, signal: null },
    { id: "c2", paperId: "p2", title: "Paper 2", candidateTaskId: null, candidateTaskName: null, signal: null },
  ],
  evolution: [{ id: "e1", kind: "split_proposal", areaSlug: "ml", reason: "too large", neighborSlug: null }],
  // 재개 대기는 운영 그룹이지만 논문 단위라 필터에서 살아남는다 — p2에는 없다(③의 재료).
  stalled: [{ id: "p1", title: "Paper 1", status: "needs_review", arxivId: null, hasPdf: false }],
  areaChoices: [{ id: "a1", slug: "ml", name: "ML", hue: "#fff" }],
  taskOptions: [{ id: "t1", name: "T1", slug: "t1" }],
  totalPending: 6,
  noteTaskLinks: [{ id: "n1", paperId: "p1", paperTitle: "Paper 1", slug: "task", reason: "r", quotes: [], isNew: true }],
  noteConceptLinks: [{ id: "n2", paperId: "p2", paperTitle: "Paper 2", slug: "concept", reason: "r", quotes: [], isNew: true }],
  noteBenchmarkLinks: [],
};

function render(initial: InboxPayload, filteredPaperId: string | null = null) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <InboxClient initial={initial} filteredPaperId={filteredPaperId} />
    </AppRouterContext.Provider>,
  );
}

const countOf = (html: string, needle: string) => html.split(needle).length - 1;

describe("InboxClient — 그룹 라벨·필터 해제", () => {
  it("그룹 라벨은 섹션 수와 무관하게 그룹당 1회만 뜬다", () => {
    const html = render(payload);
    // 운영 그룹 3섹션(미매핑·진화 제안·재개 대기), 개인 그룹 2섹션(미분류·정리 노트 제안).
    expect(countOf(html, "운영·코퍼스 처리")).toBe(1);
    expect(countOf(html, "개인 연구 작업")).toBe(1);
    expect(html).toContain("미매핑 태스크");
    expect(html).toContain("진화 제안");
    expect(html).toContain("재개 대기");
    expect(html).toContain("미분류 논문");
    expect(html).toContain("정리 노트 제안");
    // 그룹 라벨이 자기 그룹을 이끌도록 섹션이 그룹 순서대로 모여 있다.
    // (섹션 제목은 상단 설명문에도 나오므로 순서는 섹션 고유 hint 문구로 본다.)
    const stalledHint = "메타 해소에 실패했거나";
    const unclassifiedHint = "태스크가 아직 붙지 않은";
    expect(html.indexOf("운영·코퍼스 처리")).toBeLessThan(html.indexOf(stalledHint));
    expect(html.indexOf(stalledHint)).toBeLessThan(html.indexOf("개인 연구 작업"));
    expect(html.indexOf("개인 연구 작업")).toBeLessThan(html.indexOf(unclassifiedHint));
  });

  it("필터 상태에는 전체 인박스로 돌아가는 해제 링크가 있고, 필터 없으면 없다", () => {
    const filtered = render(filterInboxPayloadForPaper(payload, "p1"), "p1");
    expect(filtered).toContain("전체 인박스 보기");
    expect(filtered).toContain('href="/inbox');
    expect(render(payload)).not.toContain("전체 인박스 보기");
  });

  it("필터로 통째로 빈 그룹은 라벨도 생략한다", () => {
    // 필터가 운영 섹션을 **전부** 비우는 것은 아니다 — 재개 대기는 논문 단위라 살아남는다.
    // p2는 그 재개 대기가 없는 논문이라 운영 3섹션이 모두 비고, 그때만 라벨이 사라진다.
    const html = render(filterInboxPayloadForPaper(payload, "p2"), "p2");
    expect(html).not.toContain("운영·코퍼스 처리");
    expect(countOf(html, "개인 연구 작업")).toBe(1);
    expect(html).toContain("미분류 논문");
    expect(html).toContain("Paper 2");
  });
});
