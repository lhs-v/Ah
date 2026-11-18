/**
 * 저자 상세 /authors/[slug] — 합쳐진 행(저자 스펙 §17.2)은 정본 페이지로 redirect(기관 상세의 흡수처 redirect와 같은 기법: 페이지 실물 ·
 * `@/db/client`는 PGlite · redirect·notFound는 던지는 목). 사슬은 끝까지 한 번에 간다(합친 행의 S2 id를 받는 resolveAuthor와 같은 사슬 끝).
 */
import { describe, it, expect, vi } from "vitest";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));

import AuthorDetailPage from "@/app/authors/[slug]/page";
import { authors } from "@/db/schema";
import { mergeAuthors } from "@/authors/merge";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    const ins = async (name: string, slug: string) => (await db.insert(authors).values({ name, slug }).returning({ id: authors.id }))[0].id;
    const top = await ins("Amanda Askell", "amanda-askell");
    const mid = await ins("A. Askell", "a-askell");
    const old = await ins("Askell A", "askell-a");
    await mergeAuthors(db, { absorbedId: old, canonicalId: mid, source: "user", evidence: {} });
    await mergeAuthors(db, { absorbedId: mid, canonicalId: top, source: "user", evidence: {} });
  })();
  return seeded;
}

async function open(slug: string, from?: string): Promise<unknown> {
  await seed();
  return AuthorDetailPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(from ? { from } : {}) });
}

describe("저자 상세 — 합쳐진 행은 정본으로", () => {
  it("합쳐진 행은 사슬 끝 정본으로 · ?from=을 잇는다", async () => {
    await expect(open("a-askell")).rejects.toThrow("REDIRECT /authors/amanda-askell");
    await expect(open("askell-a")).rejects.toThrow("REDIRECT /authors/amanda-askell");
    await expect(open("a-askell", "/inbox?stream=author")).rejects.toThrow(`REDIRECT /authors/amanda-askell?from=${encodeURIComponent("/inbox?stream=author")}`);
  });
  it("없는 slug는 404", async () => {
    await expect(open("nope")).rejects.toThrow("NOT_FOUND");
  });
});
