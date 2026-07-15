/**
 * M1: refineName 라우트 테스트 — 3케이스
 *   1. 없는 Area → 404
 *   2. Ollama 미가동 → 400 {error: "Ollama 미가동…"}
 *   3. 정상: 제안명 반환
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { myAreas, tasks, taskAreaMap } from "@/db/schema";
import { refineAreaName } from "@/app/api/classify/refine-name";
import type { LlmProvider } from "@/llm/types";

function mockProvider(name: string): LlmProvider {
  return async () => ({ text: JSON.stringify({ name }), provider: "mock", model: "mock" });
}

function failingProvider(): LlmProvider {
  return async () => { throw new Error("connection refused"); };
}

describe("M1 — refineAreaName", () => {
  it("없는 Area → 404 {error: '존재하지 않는 Area'}", async () => {
    const db = await createTestDb();
    const res = await refineAreaName(db, "00000000-0000-0000-0000-000000000000", mockProvider("테스트"));
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/존재하지 않는/);
  });

  it("Ollama 미가동(provider 주입 없음 = null) → 400 {error: 'Ollama 미가동…'}", async () => {
    const db = await createTestDb();
    const [area] = await db.insert(myAreas).values({ name: "Deep Learning", slug: "deep-learning", hue: "#4ececb" }).returning();
    const res = await refineAreaName(db, area.id, null);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Ollama.*미가동|미가동/i);
  });

  it("정상: 제안명이 body.suggestion에 반환된다", async () => {
    const db = await createTestDb();
    const [area] = await db.insert(myAreas).values({ name: "Deep Learning", slug: "deep-learning", hue: "#4ececb" }).returning();
    // 태스크 매핑도 시드
    const [task] = await db.insert(tasks).values({ name: "image-classification", slug: "image-classification", cwcId: "cwc-test-1" }).returning();
    await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "seed" });

    const prov = mockProvider("심층학습");
    const res = await refineAreaName(db, area.id, prov);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.suggestion).toBe("심층학습");
    expect(res.body.areaId).toBe(area.id);
    expect(res.body.current).toBe("Deep Learning");
  });
});
