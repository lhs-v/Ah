import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { areas, tasks, methods } from "@/db/schema";
import { syncCwcTaxonomy, seedCwcMethods } from "@/ingest/harvest-cwc";
import type { CwcArea, CwcTask, CwcMethod } from "@/ingest/cwc";

const AREA: CwcArea = { cwcId: "6", name: "Audio", description: "d" };
const TASK: CwcTask = {
  cwcId: "259", name: "Audio Classification", slug: "audio-classification",
  description: "d", areaCwcId: "6", parentCwcId: null, level: 0, cwcPaperCount: 63,
};
const METHOD: CwcMethod = {
  cwcId: "12", name: "1x1 Convolution", slug: "1x1-convolution", fullName: "1x1 Convolution",
  description: "d", areaCwcId: "1", introducedYear: 2013, sourcePaperArxivId: "1312.4400",
  codeSnippetUrl: null, imageUrl: null,
};

describe("syncCwcTaxonomy — upsert 멱등 (E-1 §2)", () => {
  it("두 번 돌려도 1행씩, 이름 변경은 갱신된다", async () => {
    const db = await createTestDb();
    await syncCwcTaxonomy(db, async () => ({ areas: [AREA], tasks: [TASK] }));
    await syncCwcTaxonomy(db, async () => ({
      areas: [{ ...AREA, name: "Audio2" }],
      tasks: [{ ...TASK, cwcPaperCount: 64 }],
    }));
    const as = await db.select().from(areas);
    expect(as).toHaveLength(1);
    expect(as[0].name).toBe("Audio2");
    const ts = await db.select().from(tasks);
    expect(ts).toHaveLength(1);
    expect(ts[0].cwcPaperCount).toBe(64);
  });
});

describe("seedCwcMethods — 페이지네이션·upsert", () => {
  it("전 페이지를 소진하고 멱등이다", async () => {
    const db = await createTestDb();
    const pages: Record<number, { methods: CwcMethod[]; nextPage: number | null }> = {
      1: { methods: [METHOD], nextPage: 2 },
      2: { methods: [{ ...METHOD, cwcId: "13", slug: "conv-13" }], nextPage: null },
    };
    const fetchPage = async (p: number) => pages[p];
    expect(await seedCwcMethods(db, fetchPage)).toBe(2);
    expect(await seedCwcMethods(db, fetchPage)).toBe(2); // 재실행에도 2행 유지
    const ms = await db.select().from(methods);
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.origin === "cwc" && m.status === "active")).toBe(true);
  });
});
