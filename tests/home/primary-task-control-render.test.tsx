/**
 * 주 태스크 컨트롤(브리프 §4) 정적 렌더 — entity-lane-chips-render.test.tsx와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁, 신규 의존성 0). papers/[id]/page.tsx는 async
 * 서버 컴포넌트라 정적 렌더가 안 되므로, 클라 컴포넌트로 분리한 경계가 곧 테스트 경계다.
 *
 * 여기서 잡는 계약 셋:
 *   ① 드롭다운에 **이 논문의 링크 전부**가 서고 현재 primary가 선택돼 있다(바꾸기의 재료).
 *   ② [빼기]는 **자동 링크(source='note_auto')에만** 붙는다 — 수확·승인 링크에 붙이면 사람이
 *      안 본 것을 지우는 손잡이가 된다(POST /api/tasks/[id]/unlink unlinkAuto의 대상과 같은 집합).
 *   ③ 링크가 0이면 블록 자체가 없다(고를 것이 없는 자리에 빈 드롭다운을 세우지 않는다).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import PrimaryTaskControl, { type PrimaryTaskControlItem } from "@/app/papers/[id]/primary-task-control";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const render = (items: PrimaryTaskControlItem[]) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <PrimaryTaskControl paperId="p1" items={items} />
    </AppRouterContext.Provider>,
  );

const items: PrimaryTaskControlItem[] = [
  { taskId: "t1", name: "Language Modelling", isPrimary: true, source: "cwc" },
  { taskId: "t2", name: "Attention", isPrimary: false, source: "note_auto" },
];

describe("PrimaryTaskControl", () => {
  it("드롭다운에 링크 전부가 서고 현재 primary가 선택돼 있다", () => {
    const html = render(items);
    expect(html).toContain("주 태스크");
    expect(html).toContain("Language Modelling");
    expect(html).toContain("Attention");
    expect(html).toContain('value="t1"');          // React select는 defaultValue를 option에 표기한다
    expect(html).toContain('value="t2"');
    expect(html).toContain('selected=""');
  });

  it("[빼기]는 자동 링크 칩에만 붙는다(수확·승인 링크는 대상이 아니다)", () => {
    const html = render(items);
    expect(html).toContain("Attention 빼기");
    expect(html).not.toContain("Language Modelling 빼기");
  });

  it("링크가 0이면 아무것도 그리지 않는다", () => {
    expect(render([])).toBe("");
  });

  it("primary가 하나도 없으면 (없음) 자리를 둔다 — 없는 것을 있는 척 고르지 않는다", () => {
    const html = render([{ taskId: "t1", name: "Language Modelling", isPrimary: false, source: "cwc" }]);
    expect(html).toContain("(없음)");
  });
});
