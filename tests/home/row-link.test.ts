/**
 * 목록 줄의 링크는 화면에 들어올 때 미리 받지 않는다(src/app/row-link.tsx — 2026-11-26). 실측(1440 · 끝까지 넘김): 미리 받기 요청이
 * 스포트라이트 3,022건 · 서재 1,898건 · 저자 1,549건 · 기관 1,278건 · 벤치마크 987건 · 출처 622건 · 개념 404건이었다(링크 하나가 구획마다 따로 받아
 * 링크 수의 약 3배). 바깥(터널)에서는 넘길 때마다 회선과 서버를 붙잡는다 — 목록 줄은 누를 때 받는다. 규칙은 RowLink 한 자리, 목록 부품은 그것만 쓴다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (...p: string[]) => fs.readFileSync(path.join(process.cwd(), "src", ...p), "utf8");

/** 줄 수만큼 링크가 되풀이되는 목록 부품 — 새 목록 부품을 만들면 여기 더한다. */
const LIST_PARTS = [
  ["app", "library", "library-list.tsx"],
  ["app", "spotlight", "spotlight-table.tsx"],
  ["app", "authors", "profile-author-table.tsx"],
  ["app", "authors", "top-authors-section.tsx"],
  ["app", "anchor-sections.tsx"],
  ["app", "institutions", "institution-list-body.tsx"],
  ["app", "benchmarks", "benchmark-list-body.tsx"],
  ["app", "venues", "venue-list-body.tsx"],
  ["app", "concepts", "concept-list-body.tsx"],
  ["app", "tasks", "task-list-body.tsx"],
  ["app", "status", "change-log.tsx"],
  // 상세 화면의 줄 목록(같은 날 실측 — 개념 상세 363건 · 기관 상세 256건 · 분야 상세 185건 · 저자 상세 125건 · 벤치마크 상세 71건, 대부분 논문·사람 줄)
  ["app", "concepts", "concept-usage-timeline.tsx"],
  ["app", "concepts", "related-concepts-block.tsx"],
  ["app", "entity-sections-view.tsx"],
  ["app", "tasks", "[slug]", "page.tsx"],
  ["app", "benchmarks", "[slug]", "page.tsx"],
  ["app", "institutions", "institution-blocks.tsx"],
  ["app", "institutions", "institution-tables.tsx"],
  ["app", "position-parts.tsx"],
  ["app", "person-card.tsx"],
  // 논문 리더의 참고문헌·관계 탭 — 열면 줄마다 논문 링크
  ["app", "papers", "[id]", "references-tab.tsx"],
  ["app", "papers", "[id]", "relations-tab.tsx"],
];

describe("목록 줄 링크 = RowLink(미리 받지 않음)", () => {
  it("RowLink는 next/link에 prefetch={false}를 붙인 것 하나다(넘겨받은 prefetch로 덮지 못한다)", () => {
    const src = read("app", "row-link.tsx");
    expect(src).toContain('import Link from "next/link";');
    expect(src).toMatch(/<Link \{\.\.\.props\} prefetch=\{false\} \/>/);
  });
  it.each(LIST_PARTS.map((p) => [p.join("/"), p]))("%s — next/link를 직접 쓰지 않고 RowLink를 쓴다", (_name, p) => {
    const src = read(...(p as string[]));
    expect(src).not.toMatch(/import Link from "next\/link"/);
    expect(src).not.toMatch(/<Link[\s>]/);
    expect(src).toMatch(/import RowLink from "@\/app\/row-link"/);
  });
});
