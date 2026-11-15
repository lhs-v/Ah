/**
 * 논문 허브 기관 레인(InstitutionLane · 기관 스펙 §15 — 칩은 논문 첫 쪽에 적힌 소속) 정적 렌더 — entity-lane-chips-render.test.tsx와 같은 기법.
 * 잡는 계약: ① 칩은 링크가 아니라 펼침 버튼(aria-expanded·aria-controls)이고 저자 수를 칩 안에 단다(바이라인 칩처럼 저자 줄이 없으면
 * 수도 없다) ② 처음엔 펼친 칸이 없다(툴팁에 필수 정보를 두지 않고, 누를 때만 저자가 선다) ③ 레인 아래 기준 한 마디 ④ 빈 레인은 생략.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { InstitutionLane } from "@/app/papers/[id]/institution-lane";
import type { PaperInstitutionChip } from "@/app/papers/[id]/paper-hub-data";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const chip = (over: Partial<PaperInstitutionChip>): PaperInstitutionChip => ({
  key: "i1", slug: "princeton-university", name: "Princeton University",
  authorCount: 2, emptyNote: null,
  authors: [
    { id: "a1", slug: "carlos-e-jimenez", name: "Carlos E. Jimenez", source: "printed", note: "1Princeton University", now: null, profile: null },
    { id: "a2", slug: "ofir-press", name: "Ofir Press", source: "printed", note: "1Princeton University", now: null, profile: "University of Washington" },
  ],
  ...over,
});

function render(items: PaperInstitutionChip[], basis = "논문 첫 쪽에 적힌 소속") {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <InstitutionLane label="기관" from="/papers/p1" items={items} basis={basis} />
    </AppRouterContext.Provider>,
  );
}

describe("InstitutionLane — 칩을 누르면 저자가 펼쳐지는 기관 레인", () => {
  it("칩은 펼침 버튼이고 저자 수를 달며, 처음엔 펼친 칸이 없다 · 레인 아래 기준 한 마디", () => {
    const chicago = chip({
      key: "i2", slug: "university-of-chicago", name: "University of Chicago",
      authorCount: 1, authors: [chip({}).authors[0]],
    });
    const html = render([chip({}), chicago], "논문 첫 쪽에 적힌 소속 · 첫 쪽에서 소속을 못 찾은 저자 1명");
    expect(html).toContain('<button type="button" aria-expanded="false" aria-controls="inst-panel-i1"');
    expect(html).toContain("Princeton University");
    expect(html).toMatch(/University of Chicago<span[^>]*>1<\/span>/);
    expect(html).not.toContain('role="region"');
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("title="); // 호버 전용 문구가 없다 — 근거는 누르면 펼친 칸이 말한다(칩 title 칸은 뺐다)
    expect(html).toContain("논문 첫 쪽에 적힌 소속 · 첫 쪽에서 소속을 못 찾은 저자 1명");
  });
  it("바이라인 칩(저자 줄 없음)은 수를 달지 않는다", () => {
    const html = render([chip({
      key: "q", slug: "qwen-team", name: "Qwen Team", authorCount: 0, authors: [],
      emptyNote: "첫 쪽 바이라인 · 저자별 표시 없이 적힌 소속 · Qwen Team",
    })]);
    expect(html).toMatch(/Qwen Team<span aria-hidden="true"[^>]*>▾<\/span><\/button>/);
  });
  it("첫 쪽 읽기 상태가 바뀐 논문의 기준 한 마디도 레인 아래 그대로 선다(다시 읽는 중 · 지난 첫 쪽 값)", () => {
    const html = render([chip({})], "저자 목록이 바뀌어 첫 쪽 소속을 다시 읽는 중 · 지난 첫 쪽 값");
    expect(html).toContain("저자 목록이 바뀌어 첫 쪽 소속을 다시 읽는 중 · 지난 첫 쪽 값");
  });
  it("빈 레인은 블록 자체를 생략한다", () => {
    expect(render([])).toBe("");
  });
});
