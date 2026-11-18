/**
 * 논문 페이지 헤더의 "왜 보는가" 한 줄(브리프 §5) 정적 렌더 — page.tsx는 async 서버 컴포넌트라
 * 정적 렌더가 안 되므로 클라 컴포넌트 경계가 곧 테스트 경계다(entity-lane-chips-render와 같은 기법).
 *
 * 여기서 잡는 계약 둘:
 *   ① 적어 둔 이유가 있으면 그 문장이 헤더에 보이고 [고치기]가 붙는다.
 *   ② 비어 있으면 **빈 입력칸이 아니라** "왜 보나요? +" 링크형 한 줄만 — 평시 침묵의 규율.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import WhyNoteEdit, { whyParagraphs } from "@/app/papers/[id]/why-note-edit";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;

const render = (initial: string | null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <WhyNoteEdit paperId="p1" initial={initial} />
    </AppRouterContext.Provider>,
  );

describe("WhyNoteEdit", () => {
  it("이유가 있으면 한 줄로 보이고 고칠 손잡이가 붙는다", () => {
    const html = render("장기 기억 축으로 본다");
    expect(html).toContain("왜 보는가: 장기 기억 축으로 본다");
    expect(html).toContain("고치기");
    expect(html).not.toContain("왜 보나요? +");
  });

  it("비어 있으면 링크형 한 줄만 — 입력칸을 상시 펼쳐 두지 않는다", () => {
    const html = render(null);
    expect(html).toContain("왜 보나요? +");
    expect(html).not.toContain("<input");
    expect(html).not.toContain("<textarea");
    expect(html).not.toContain("저장");
  });

  it("여러 문단 이유(대화 포착이 이어 쓴 문단)는 문단마다 새 줄 — 빈 줄은 그리지 않는다 · 두 줄까지 보이고 `더 보기` · 고치기는 그대로(사용자 11-18)", () => {
    const html = render("첫 이유\n\n[2026-10-19 대화] 둘째 이유");
    expect(html).toContain('<div style="white-space:pre-line">왜 보는가: 첫 이유</div><div style="white-space:pre-line">[2026-10-19 대화] 둘째 이유</div>');
    expect(html).toMatch(/id="why-p1-text"[^>]*style="max-height:\d+px;overflow:hidden"/);
    expect(html).toMatch(/aria-expanded="false" aria-controls="why-p1-text"[^>]*>더 보기</);
    expect(html).toContain("고치기");
    expect(whyParagraphs("a\n\n\n b \n\n")).toEqual(["a", "b"]);
    expect(whyParagraphs("a\nb")).toEqual(["a\nb"]); // 한 줄 바꿈은 문단 안(pre-line)
  });

  // 편집 상태는 클릭 뒤에만 열려 정적 렌더로 닿지 않는다 — 소스로 못박는다(줄바꿈을 지우던 한 줄 input으로 돌아가지 않게).
  it("편집칸은 textarea(3행 · 상한 WHY_NOTE_MAX 한 상수) — 한 줄 input이 아니다", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/papers/[id]/why-note-edit.tsx"), "utf8");
    expect(src).toMatch(/<textarea[\s\S]*?maxLength=\{WHY_NOTE_MAX\}[\s\S]*?rows=\{3\}/);
    expect(src).not.toMatch(/<input\b/);
  });
});
