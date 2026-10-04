/**
 * 기관 상세 /institutions/[slug] — 흡수된 기관은 흡수처로 redirect(개념 상세 status=merged와 같은 모양, 10-04 이월 정리).
 * 기법(tests/api 관례): 페이지 **실물**을 부른다. `@/db/client` 싱글턴은 PGlite 테스트 DB로, next/navigation의 redirect·notFound는
 * 던지는 목으로 바꾼다(Next 실물도 둘 다 던져 렌더를 끊는다 — 던진 값으로 목적지를 읽는다).
 */
import { describe, it, expect, vi } from "vitest";
import { seedInstitution } from "./fixture";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
}));

import InstitutionDetailPage from "@/app/institutions/[slug]/page";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    // 연쇄 병합: old → mid → top. alive는 흡수되지 않은 기관.
    const top = await seedInstitution(db, "top", { name: "Top" });
    const mid = await seedInstitution(db, "mid", { name: "Mid", mergedIntoId: top });
    await seedInstitution(db, "old", { name: "Old", mergedIntoId: mid });
    await seedInstitution(db, "alive", { name: "Alive" });
  })();
  return seeded;
}

async function open(slug: string): Promise<unknown> {
  await seed();
  return InstitutionDetailPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve({}) });
}

describe("기관 상세 — 흡수된 기관은 흡수처로", () => {
  it("흡수된 기관은 흡수처 slug로 redirect한다", async () => {
    await expect(open("mid")).rejects.toThrow("REDIRECT /institutions/top");
  });

  it("연쇄 병합은 한 칸씩 — 흡수처도 흡수됐으면 그 페이지가 다시 넘긴다(개념 상세와 같은 방식)", async () => {
    await expect(open("old")).rejects.toThrow("REDIRECT /institutions/mid");
    await expect(open("mid")).rejects.toThrow("REDIRECT /institutions/top");
  });

  it("흡수되지 않은 기관은 그대로 그린다 · 없는 slug는 404", async () => {
    await expect(open("alive")).resolves.toBeTruthy();
    await expect(open("top")).resolves.toBeTruthy();
    await expect(open("nope")).rejects.toThrow("NOT_FOUND");
  });
});
