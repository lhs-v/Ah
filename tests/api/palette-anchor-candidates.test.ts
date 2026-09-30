/**
 * GET /api/palette?q=&scope=anchor — /anchors 후보 검색(앵커 공간 3부). ⌘K 항목 형상(PaletteItem)의 개념·태스크만,
 * entityId(uuid)를 싣고 이미 앵커인 것은 뺀다. 개념은 ⌘K와 같은 술어(active · 1편 이상 — conceptList), 태스크는 전부.
 * 2자 미만은 빈 결과. scope 없는 ?q=는 그대로 저자 검색이다(⌘K 계약 불변).
 */
import { describe, it, expect, vi } from "vitest";
import { anchors, methods, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import type { PaletteItem } from "@/app/api/palette/route";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET } from "@/app/api/palette/route";

let seeded: Promise<Record<string, string>> | null = null;
function seed() {
  seeded ??= (async () => {
    const db = await dbPromise;
    const [p1, p2] = await db.insert(papers).values([{ title: "P1", status: "ready" }, { title: "P2", status: "ready" }]).returning();
    const [reason, reasonAnch, lonely] = await db.insert(tasks).values([
      { slug: "reasoning", name: "Reasoning" }, { slug: "reason-anchored", name: "Reason Anchored" }, { slug: "reason-zero", name: "Reason Zero" },
    ]).returning();
    const [cot, merged, unlinked] = await db.insert(methods).values([
      { slug: "reason-cot", name: "Chain of Reason" }, { slug: "reason-old", name: "Reason Old", status: "merged" }, { slug: "reason-bare", name: "Reason Bare" },
    ]).returning();
    await db.insert(paperTasks).values([{ paperId: p1.id, taskId: reason.id }, { paperId: p2.id, taskId: reason.id }, { paperId: p1.id, taskId: reasonAnch.id }]);
    await db.insert(paperMethods).values([{ paperId: p1.id, methodId: cot.id }, { paperId: p1.id, methodId: merged.id }]);
    await db.insert(anchors).values({ kind: "task", entityId: reasonAnch.id, position: 0 });
    void unlinked;
    return { reason: reason.id, lonely: lonely.id, cot: cot.id };
  })();
  return seeded;
}

async function search(qs: string): Promise<PaletteItem[]> {
  await seed();
  const res = await GET(new Request(`http://localhost/api/palette?${qs}`));
  return ((await res.json()) as { items: PaletteItem[] }).items;
}

describe("GET /api/palette?q=&scope=anchor", () => {
  it("개념·태스크만 · entityId · 이미 앵커 제외 · 개념은 active·1편 이상 · 편수 내림", async () => {
    const { reason, lonely, cot } = await seed();
    const got = await search("q=reason&scope=anchor");
    expect(got.map((i) => [i.type, i.label, i.entityId])).toEqual([
      ["task", "Reasoning", reason], ["task", "Reason Zero", lonely], ["concept", "Chain of Reason", cot],
    ]);
    expect(got[0]).toMatchObject({ id: "task:reasoning", sub: "태스크 · 2편", href: "/tasks/reasoning" });
    expect(got[2]).toMatchObject({ id: "concept:reason-cot", sub: "개념 · 1편", href: "/concepts/reason-cot" });
  });

  it("slug로도 찾는다 · 2자 미만은 빈 결과 · scope 없는 ?q=는 저자 검색(개념·태스크 없음)", async () => {
    expect((await search("q=chain&scope=anchor")).map((i) => i.label)).toEqual(["Chain of Reason"]);
    expect((await search("q=reason-c&scope=anchor")).map((i) => i.label)).toEqual(["Chain of Reason"]);
    expect(await search("q=r&scope=anchor")).toEqual([]);
    expect((await search("q=reason")).filter((i) => i.type !== "author")).toEqual([]);
  });
});
