/**
 * POST /api/classify { seed: true } — **seedMyAreas만** 남는다(스펙 §6.1 폐지 목록).
 * 존재 이유: mapAllTasks·proposeTasksForUnclassified·evolutionProposals 호출이 남아 있으면
 * 화면에서 지운 카드(미매핑·분화·병합)가 시드 버튼 한 번에 **다시 적립된다** — 화면만 끊고
 * 생산을 안 끊으면 뱃지·총량이 조용히 되살아난다. 승인 분기 3종(split·merge·unmapped)의 제거도
 * 같은 이유로 여기서 관통 확인한다(라우트가 400으로 정직하게 거절한다).
 */
import { describe, it, expect, vi } from "vitest";
import { eq } from "drizzle-orm";
import { classifyInbox, myAreas, tasks } from "@/db/schema";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/classify/route";

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/classify", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));

describe("POST /api/classify { seed: true }", () => {
  it("Area만 시드하고 인박스 카드를 하나도 적립하지 않는다", async () => {
    const db = await dbPromise;
    // 미매핑 후보가 될 태스크(구 mapAllTasks라면 unmapped_task 카드를 냈을 입력)
    await db.insert(tasks).values({ cwcId: "seed-1", name: "benchmark evaluation", slug: "benchmark-eval", level: 0 });
    const res = await post({ seed: true });
    expect(res.status).toBe(200);
    expect((await db.select().from(myAreas)).length).toBeGreaterThan(0);
    expect(await db.select().from(classifyInbox)).toEqual([]);
  });
});

describe("POST /api/classify — 폐지된 승인 분기", () => {
  it("split_proposal·merge_proposal·unmapped_task 승인은 400으로 거절한다(실행기 없음)", async () => {
    const db = await dbPromise;
    for (const kind of ["split_proposal", "merge_proposal", "unmapped_task"] as const) {
      const [row] = await db.insert(classifyInbox).values({ kind, status: "pending", payload: { areaSlug: "x", taskId: "t" } }).returning();
      const res = await post({ approve: row.id });
      expect(res.status).toBe(400);
      // 행은 pending 그대로 — 조용히 approved로 삼키지 않는다
      const [after] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, row.id));
      expect(after.status).toBe("pending");
    }
  });
});
