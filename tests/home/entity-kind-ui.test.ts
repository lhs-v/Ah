/** entity-kind-ui.ts의 institution 칸(기관 사이클 §8·§9) — href 문법·마크다운 렌더러 선택의 런타임 핀. 전수성은 tsc. */
import { describe, it, expect } from "vitest";
import { ENTITY_PAGE_HREF, ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";

describe("entity-kind-ui — institution", () => {
  it("href는 /institutions/<slug> — 템플릿 리터럴 한 곳", () => {
    expect(ENTITY_PAGE_HREF.institution("google-deepmind")).toBe("/institutions/google-deepmind");
    expect(ENTITY_PAGE_HREF.author("ilya-sutskever")).toBe("/authors/ilya-sutskever"); // 기존 칸 무변
  });
  it("마크다운은 ConceptMarkdown(CWC 내부 링크 재작성 없음 — task만 TaskMarkdown)", () => {
    expect(ENTITY_MARKDOWN.institution).toBe(ConceptMarkdown);
    expect(ENTITY_MARKDOWN.task).toBe(TaskMarkdown);
  });
});
