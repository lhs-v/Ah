/**
 * 인박스 무대 + 개념 제안 흐름 카드 정적 렌더(스펙 §2 concept 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 질문 · i / N · 근거(동작 · 무엇에서 → 무엇으로 · 사유 전문 · guard · 영향 논문 수 · 개념 페이지 링크) · "판단하면" 줄
 *   ② 행동 1 적용(강조) · 2 무시 — 분리·폐기의 적용만 "되돌릴 수 없음"
 *   ③ 동작별 before → after 문장(병합 "B에 합침" · 개명 "옛 → 새" · 분리 조각 목록 · 폐기 "개념에서 뺀다") · 빈 흐름
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import type { ConceptItem } from "@/inbox/load-concept";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const merge: ConceptItem = {
  revisionId: "r-merge", methodId: "m-1", methodName: "Self Attn", pageHref: "/concepts/self-attn",
  action: "merge", reason: "같은 개념을 두 이름으로 적었다.\n둘째 줄", guard: "user_touched",
  after: { kind: "merge", toName: "Attention", toHref: "/concepts/attention" }, paperCount: 5, movedCount: 3,
};
const rename: ConceptItem = {
  ...merge, revisionId: "r-rename", methodName: "RoPEE", action: "rename", guard: null, reason: "오타",
  after: { kind: "rename", name: "RoPE" }, paperCount: 2, movedCount: null,
};
const split: ConceptItem = {
  ...merge, revisionId: "r-split", methodName: "Mixed", action: "split", guard: null, reason: "섞였다",
  after: { kind: "split", parts: [{ name: "Part A", paperCount: 2 }, { name: "Part B", paperCount: 1 }] }, paperCount: 3, movedCount: null,
};
const discard: ConceptItem = {
  ...merge, revisionId: "r-discard", methodName: "Paper Name", action: "discard", guard: null, reason: "논문 이름이다",
  after: { kind: "discard" }, paperCount: 4, movedCount: null,
};
const one = (it: ConceptItem) => render(<InboxStage stream="concept" from={null} items={[it]} />);

describe("InboxStage — 개념 제안 카드(병합)", () => {
  const html = render(<InboxStage stream="concept" from={null} items={[merge, rename]} />);

  it("질문 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.concept.question);
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.concept.effect);
  });
  it("근거: 동작 · A → B에 합침(흡수처 링크) · 사유 전문 · guard · 영향 · 개념 페이지(인박스 복귀)", () => {
    expect(html).toContain(">병합</span>");
    expect(html).toContain("Self Attn");
    expect(html).toContain(`href="/concepts/attention?from=%2Finbox%3Fstream%3Dconcept"`);
    expect(html).toMatch(/Attention<\/a>에 합침/);
    expect(html).toContain("같은 개념을 두 이름으로 적었다.\n둘째 줄");
    expect(html).toContain("사용자가 손댄 개념이라");
    expect(html).toContain("연결 논문 5편 — 흡수처로 옮겨 갈 논문 3편");
    expect(html).toContain(`href="/concepts/self-attn?from=%2Finbox%3Fstream%3Dconcept"`);
  });
  it("행동 1 적용(강조) · 2 무시 — 병합 적용은 되돌릴 수 있다", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>적용<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>무시<\/button>/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).not.toContain("되돌릴 수 없음");
  });
});

describe("개념 제안 카드 — 동작별", () => {
  it("개명: 옛 이름 → 새 이름 · 되돌릴 수 있다", () => {
    const html = one(rename);
    expect(html).toContain(">개명</span>");
    expect(html).toMatch(/RoPEE<\/span><span[^>]*> → <\/span><span[^>]*>RoPE<\/span>/);
    expect(html).toContain("링크는 그대로, 이름만 바뀐다");
    expect(html).not.toContain("되돌릴 수 없음");
  });
  it("분리: 조각 목록(옮겨 갈 수) · 적용은 되돌릴 수 없음", () => {
    const html = one(split);
    expect(html).toContain("2개로 나눔");
    expect(html).toContain("<strong>Part A</strong>");
    expect(html).toContain("옮겨 갈 논문 2편");
    expect(html).toContain("조각으로 옮겨 갈 논문 3편(원 개념은 카탈로그에서 내린다)");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>적용<\/button><span[^>]*>되돌릴 수 없음<\/span>/);
    expect(html.match(/되돌릴 수 없음/g)).toHaveLength(1); // 무시는 되돌릴 수 있다
  });
  it("분리: 원 개념에 남는 논문이 있으면 '카탈로그에서 내린다'를 적지 않는다(조각 중복은 로더가 한 번만 센다)", () => {
    const html = one({ ...split, after: { kind: "split", parts: [{ name: "A", paperCount: 1 }, { name: "B", paperCount: 0 }] }, paperCount: 2 });
    expect(html).toContain("조각으로 옮겨 갈 논문 1편");
    expect(html).not.toContain("카탈로그에서 내린다");
  });
  it("guard: cwc_pair 라벨 · 분리·폐기는 guard 라벨이 없다", () => {
    expect(one({ ...rename, guard: "cwc_pair" })).toContain("CWC 개념끼리라 자동으로 하지 않고 제안으로 넘겼다");
    for (const it of [split, discard]) {
      const html = one(it);
      expect(html).not.toContain("자동으로 하지 않고 제안으로 넘겼다");
    }
  });
  it("폐기: 개념에서 뺀다 · 끊길 링크 수 · 적용은 되돌릴 수 없음", () => {
    const html = one(discard);
    expect(html).toContain("개념에서 뺀다");
    expect(html).toContain("연결 논문 4편의 링크가 끊긴다");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>적용<\/button><span[^>]*>되돌릴 수 없음<\/span>/);
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote", () => {
    const html = render(<InboxStage stream="concept" from={null} items={[]} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.concept.emptyNote);
  });
});
