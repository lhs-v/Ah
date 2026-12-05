/**
 * 저자 상세 /authors/[slug] 머리 끝 — 소개 한 칸(2026-12-06 멈춤 — 호출 종류 설계 §4.3·§4.4). 기관 페이지는 tests/institutions/detail-page-positions.test.tsx.
 * 페이지 **실물**을 그린다(tests/authors/detail-page-redirect.test.ts와 같은 기법: `@/db/client`는 PGlite · redirect·notFound는 던지는 목):
 *   - 저장된 '내 서재에서'(사람이 고쳐 잠근 글)는 머리에 서지 않는다 — 소개 한 칸뿐이고 때 줄("서재 기준 …")도 없다.
 *   - 그 글은 관리(▸) 안 절 보기에서 본문 · ✎ · 잠금이 그대로 보인다(저장된 글은 지우지 않는다 — 설계 §4.4).
 *   - 소개가 없는 저자는 머리에 왜 없는지 한 줄만 한 칸으로 선다(저장된 '내 서재에서'가 있어도 · 빈 두 칸 틀 없음).
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/authors/ilya-sutskever",
  useSearchParams: () => new URLSearchParams(),
}));

import AuthorDetailPage from "@/app/authors/[slug]/page";
import { AUTHOR_ENTITY_MIN_PAPERS, entityRevisions, entitySections } from "@/db/schema";
import { introNoneText } from "@/institutions/position-words";
import { seedAuthorRow } from "../institutions/fixture";

const EDITED_AT = new Date("2026-11-21T00:00:00Z");
const USAGE_TEXT = "서재에서는 GPT 계열의 첫 저자다(서재 논문).";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    // 소개 있음 + 사람이 고쳐 잠근 '내 서재에서'
    const ilya = await seedAuthorRow(db, "ilya-sutskever", { name: "Ilya Sutskever" });
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: ilya, sectionKey: "definition", text: "Ilya는 OpenAI 공동창업자다([홈페이지](https://ilya.example)).", actor: "llm" },
      { entityKind: "author", entityId: ilya, sectionKey: "usage", text: USAGE_TEXT, actor: "user", lockedAt: EDITED_AT },
    ]);
    await db.insert(entityRevisions).values({
      entityKind: "author", entityId: ilya, sectionKey: "usage", action: "user_edit", actor: "user",
      before: null, after: USAGE_TEXT, createdAt: EDITED_AT,
    });
    // 소개 없음 + LLM이 쓴 '내 서재에서'만 저장돼 있음
    const kyle = await seedAuthorRow(db, "kyle-lo", { name: "Kyle Lo" });
    await db.insert(entitySections).values({
      entityKind: "author", entityId: kyle, sectionKey: "usage", text: "2020년 TLDR에 참여했다(서재 논문).", actor: "llm",
    });
  })();
  return seeded;
}

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
async function page(slug: string): Promise<string> {
  await seed();
  const el = await AuthorDetailPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el as ReactElement}</AppRouterContext.Provider>);
}
const plain = (html: string) => html.replace(/<[^>]+>/g, "");
/** 읽는 흐름(관리 ▸ 앞)과 관리 안으로 나눈다. */
const split = (html: string) => ({ head: html.slice(0, html.indexOf('id="manage"')), manage: html.slice(html.indexOf('id="manage"')) });

describe("저자 상세 — 머리 끝은 소개 한 칸", () => {
  it("저장된 내 서재에서(사람이 고쳐 잠근 글)는 머리에 없고 관리 안에서 본문 · ✎ · 잠금이 보인다", async () => {
    const html = await page("ilya-sutskever");
    const { head, manage } = split(html);
    // 머리: 소개 한 칸 — 원문 링크가 산다
    expect(plain(head)).toContain("소개Ilya는 OpenAI 공동창업자다(홈페이지).");
    expect(head).toContain('href="https://ilya.example"');
    expect(head.match(/data-lead-text/g)).toHaveLength(1);
    // 머리에는 '내 서재에서' 글도 때 줄도 두 칸 틀도 없다
    for (const gone of ["entity-leads-grid two", "내 서재에서", "서재에서는 GPT", "서재 기준", "다시 쓰지 않습니다"]) {
      expect({ gone, has: head.includes(gone) }).toEqual({ gone, has: false });
    }
    // 관리 안 절 보기: 저장된 글이 본문 · ✎ · 잠금 · 출처와 함께 그대로 보인다(한 번만)
    const usage = manage.slice(manage.indexOf(">내 서재에서<"));
    expect(manage).toContain(">내 서재에서<");
    expect(usage).toContain(USAGE_TEXT);
    expect(usage).toContain("✎");
    expect(usage).toContain("잠금 해제");
    expect(usage).toContain("내가 수정 · 잠김");
    expect((plain(html).match(/서재에서는 GPT 계열의 첫 저자다/g) ?? []).length).toBe(1);
    expect(html.indexOf("<h1")).toBeLessThan(html.indexOf('class="entity-leads"'));
  });

  it("소개가 없는 저자 — 저장된 내 서재에서가 있어도 머리에는 왜 없는지 한 줄만 한 칸으로 선다(빈 두 칸 틀 없음)", async () => {
    const html = await page("kyle-lo");
    const { head, manage } = split(html);
    expect(plain(head)).toContain(`소개${introNoneText(0, AUTHOR_ENTITY_MIN_PAPERS)}`);
    expect(head.match(/data-lead-text/g)).toHaveLength(1);
    expect(head).not.toContain("entity-leads-grid two");
    expect(head).not.toContain("TLDR에 참여했다");
    expect(manage).toContain("2020년 TLDR에 참여했다(서재 논문).");
  });
});
