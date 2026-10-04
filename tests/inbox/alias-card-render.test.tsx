/**
 * 인박스 무대 + 소속 표기 흐름 카드 정적 렌더(스펙 §2 alias 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 질문 · i / N · 근거(표기 · 층 · 시도 수 · 붙은 서재 논문 제목 3 + 외 N) · "판단하면" 줄
 *   ② 행동 1 기관 고르기(강조) · 2 새 기관 · 3 기관 아님 · 4 다시 자동 처리("되돌릴 수 없음"은 4번만)
 *   ③ 재지정 폼 = /institutions 표기 표와 같은 컴포넌트(기관 select + 새 기관… · [적용]) — 새 기관 칸은 2번을 누른 뒤에 열린다
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import type { AliasItem } from "@/inbox/load-alias";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const options = [{ value: "g", label: "Google" }, { value: "__new__", label: "새 기관…" }];
const labX: AliasItem = {
  raw: "Lab X, Somewhere", layer: "author_affiliation", decidedAt: null, verifyAttempts: 3,
  papers: [{ id: "p1", title: "First" }, { id: "p2", title: "Second" }, { id: "p3", title: "Third" }], paperCount: 5, options,
};
const lone: AliasItem = { ...labX, raw: "Lone", layer: "current_affiliation", papers: [], paperCount: 0 };

describe("InboxStage — 소속 표기 카드", () => {
  const html = render(<InboxStage stream="alias" from={null} mode="cards" items={[labX, lone]} />);

  it("질문 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.alias.question);
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.alias.effect);
  });
  it("근거: 표기 · 층 · 시도 수 · 붙은 서재 논문(제목 3 + 외 N — 논문 페이지, 인박스 복귀)", () => {
    expect(html).toContain("Lab X, Somewhere");
    expect(html).toContain("논문 소속 · 자동 처리 3회 실패");
    expect(html).toContain("이 표기가 붙은 서재 논문 5편");
    expect(html).toContain(`href="/papers/p1?from=%2Finbox%3Fstream%3Dalias"`);
    expect(html).toContain("Third");
    expect(html).toContain("외 2편");
  });
  it("행동 1 기관 고르기(강조) · 2 새 기관 · 3 기관 아님 · 4 다시 자동 처리 — 되돌릴 수 없음은 4번만", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>기관 고르기<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>새 기관<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>3<\/kbd>기관 아님<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>4<\/kbd>다시 자동 처리<\/button><span[^>]*>되돌릴 수 없음<\/span>/);
    expect(html.match(/되돌릴 수 없음/g)).toHaveLength(1);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
  });
  it("재지정 폼 — 기관 select(기존 + 새 기관…) · [적용] · 새 기관 칸은 아직 닫혀 있다", () => {
    expect(html).toContain('aria-label="재지정할 기관"');
    expect(html).toContain("기관 고르기…");
    expect(html).toContain('<option value="g">Google</option>');
    expect(html).toContain('<option value="__new__">새 기관…</option>');
    expect(html).toMatch(/>적용<\/button>/);
    expect(html).not.toContain('placeholder="새 기관 이름"');
  });
});

describe("소속 표기 카드 — 갈래", () => {
  it("붙은 서재 논문이 없으면 그렇게 적는다", () => {
    const html = render(<InboxStage stream="alias" from={null} mode="cards" items={[lone]} />);
    expect(html).toContain("현재 소속 · 자동 처리 3회 실패");
    expect(html).toContain("붙은 서재 논문 없음");
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote", () => {
    const html = render(<InboxStage stream="alias" from={null} mode="cards" items={[]} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.alias.emptyNote);
  });
  it("표기 표와 같은 API·클라 래퍼·폼 컴포넌트를 쓴다(복제 금지)", () => {
    const card = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/alias-card.tsx"), "utf8");
    const table = fs.readFileSync(path.join(process.cwd(), "src/app/institutions/alias-table.tsx"), "utf8");
    for (const src of [card, table]) {
      expect(src).toContain('from "@/app/institutions/institution-client"');
      expect(src).toContain('from "@/app/institutions/alias-reassign-form"');
      expect(src).not.toMatch(/["'`]\/api\/institutions\/aliases/); // 주소 리터럴은 래퍼 한 곳에만(주석의 언급은 무관)
    }
  });
});
