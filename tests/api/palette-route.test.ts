/**
 * GET /api/palette — ⌘K 소스(audit A26·A27). 라우트 **실물**을 부른다(tests/api 관례: `@/db/client`를 PGlite로 mock).
 * A26: 개념 항목은 /concepts 목록과 같은 원천(conceptList — 1편 이상 · active만)이다. 구 "2편+" 문턱과
 *      merged·discarded 누수가 없어야 한다.
 * A27: 논문은 created_at 내림(최근 먼저) — 빈 질의가 "최근 논문"을 약속하므로 힙 순서면 안 된다.
 */
import { describe, it, expect, vi } from "vitest";
import { methods, paperMethods, papers } from "@/db/schema";
import { conceptList } from "@/classify/lens-queries";
import type { PaletteItem } from "@/app/api/palette/route";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET } from "@/app/api/palette/route";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    // 힙 순서(삽입 순)와 created_at 순서를 일부러 어긋나게 둔다.
    const [older, newest, middle] = await db.insert(papers).values([
      { title: "Older", status: "ready", createdAt: new Date("2026-01-01T00:00:00Z") },
      { title: "Newest", status: "ready", createdAt: new Date("2026-03-01T00:00:00Z") },
      { title: "Middle", status: "ready", createdAt: new Date("2026-02-01T00:00:00Z") },
    ]).returning({ id: papers.id });
    const [single, double, merged, discarded] = await db.insert(methods).values([
      { slug: "single", name: "Single" },
      { slug: "double", name: "Double" },
      { slug: "merged-one", name: "Merged One", status: "merged" },
      { slug: "discarded-one", name: "Discarded One", status: "discarded" },
    ]).returning({ id: methods.id });
    await db.insert(paperMethods).values([
      { paperId: older.id, methodId: single.id },
      { paperId: older.id, methodId: double.id },
      { paperId: newest.id, methodId: double.id },
      { paperId: older.id, methodId: merged.id },
      { paperId: newest.id, methodId: merged.id },
      { paperId: middle.id, methodId: discarded.id },
      { paperId: newest.id, methodId: discarded.id },
    ]);
  })();
  return seeded;
}

async function items(): Promise<PaletteItem[]> {
  await seed();
  const res = await GET();
  return ((await res.json()) as { items: PaletteItem[] }).items;
}

describe("GET /api/palette", () => {
  it("A26: 개념 항목 = conceptList와 같은 집합(1편 개념 포함 · merged·discarded 제외)", async () => {
    const got = (await items()).filter((i) => i.type === "concept");
    const expected = await conceptList(await dbPromise);
    expect(got.map((i) => i.id).sort()).toEqual(expected.map((c) => `concept:${c.slug}`).sort());
    expect(got.map((i) => i.id).sort()).toEqual(["concept:double", "concept:single"]);
    expect(got.find((i) => i.id === "concept:single")?.sub).toBe("개념 · 1편");
    expect(got.find((i) => i.id === "concept:double")?.sub).toBe("개념 · 2편");
  });

  it("A27: 논문은 created_at 내림(최근 먼저)", async () => {
    const got = (await items()).filter((i) => i.type === "paper").map((i) => i.label);
    expect(got).toEqual(["Newest", "Middle", "Older"]);
  });

  it("A96: 잡 관리(/status/jobs)가 페이지 항목에 있다", async () => {
    const page = (await items()).find((i) => i.id === "page:/status/jobs");
    expect(page).toMatchObject({ type: "page", label: "Jobs", href: "/status/jobs" });
    expect(page?.alias).toContain("잡 관리");
  });
});
