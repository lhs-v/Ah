/**
 * 하늘의 앵커 순서 저장(src/anchors/sky-order-store.ts · 표 anchor_sky_order — 마이그레이션 0077) — PGlite.
 * 안정: 앵커 집합이 같으면 인용이 바뀌어도 저장 순서 그대로(쓰지 않는다) · 집합이 바뀌면 다시 정해 앞 순서를 previous로 남긴다 ·
 * 표가 없거나 쓰기가 막혀도 계산한 순서를 낸다(화면은 깨지지 않는다).
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { anchors, anchorSkyOrder, tasks } from "@/db/schema";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadSkyOrder, SKY_SLOT } from "@/anchors/sky-order-store";
import type { Db } from "@/db/client";

async function seedAnchor(db: TestDb, name: string, position: number): Promise<{ id: string; name: string }> {
  const [t] = await db.insert(tasks).values({ name, slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${randomUUID()}` }).returning();
  const [a] = await db.insert(anchors).values({ kind: "task", entityId: t.id, position }).returning();
  return { id: a.id, name };
}
const cite = (s: string, t: string) => ({ source: s, target: t, type: "cites", tier: "load" });

describe("loadSkyOrder", () => {
  it("처음 — 인용 기준으로 정해 저장하고, 알릴 바뀜은 없다", async () => {
    const db = await createTestDb();
    const a = await seedAnchor(db, "Agents", 0), b = await seedAnchor(db, "Reasoning", 1), c = await seedAnchor(db, "Image generation", 2);
    const papers = [{ id: "p1", anchorId: a.id }, { id: "p2", anchorId: b.id }, { id: "p3", anchorId: c.id }, { id: "p4", anchorId: null }];
    // 이웃이어야 하는 쌍: c–a(3) · a–b(1)
    const links = [cite("p1", "p3"), cite("p1", "p3"), cite("p1", "p3"), cite("p2", "p1")];
    const v = await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers, links }, new Date("2026-11-18T03:00:00Z"));
    expect(Math.abs(v.ids.indexOf(c.id) - v.ids.indexOf(a.id))).toBe(1);
    expect(Math.abs(v.ids.indexOf(a.id) - v.ids.indexOf(b.id))).toBe(1);
    expect(v.change).toBeNull();
    const [row] = await db.select().from(anchorSkyOrder);
    expect(row).toMatchObject({ slot: SKY_SLOT, anchorIds: v.ids, previous: null });
    expect(row.names).toEqual(v.ids.map((id) => [a, b, c].find((x) => x.id === id)!.name));
  });

  it("안정 — 앵커 집합이 그대로면 인용이 바뀌어도 순서를 바꾸지 않는다(다시 쓰지 않는다)", async () => {
    const db = await createTestDb();
    const a = await seedAnchor(db, "Agents", 0), b = await seedAnchor(db, "Reasoning", 1), c = await seedAnchor(db, "Image generation", 2);
    const papers = [{ id: "p1", anchorId: a.id }, { id: "p2", anchorId: b.id }, { id: "p3", anchorId: c.id }, { id: "p4", anchorId: null }];
    const first = await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers, links: [cite("p1", "p3"), cite("p1", "p3"), cite("p2", "p1")] });
    const [before] = await db.select().from(anchorSkyOrder);
    // 인용이 정반대로 바뀌었다 — 그래도 같은 순서
    const flipped = [cite("p2", "p3"), cite("p2", "p3"), cite("p2", "p3"), cite("p2", "p3"), cite("p1", "p2")];
    const again = await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers, links: flipped }, new Date("2030-01-01T00:00:00Z"));
    expect(again.ids).toEqual(first.ids);
    const [after] = await db.select().from(anchorSkyOrder);
    expect(after.computedAt.getTime()).toBe(before.computedAt.getTime());
    // 색 순서(position)만 바꿔도 하늘 순서는 그대로다
    await db.update(anchors).set({ position: 9 }).where(eq(anchors.id, a.id));
    expect((await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers, links: flipped })).ids).toEqual(first.ids);
  });

  it("앵커를 올리면 다시 정한다 — 앞 순서를 previous로 남기고 바뀜(날짜)을 알린다", async () => {
    const db = await createTestDb();
    const a = await seedAnchor(db, "Agents", 0), b = await seedAnchor(db, "Reasoning", 1);
    const papers = [{ id: "p1", anchorId: a.id }, { id: "p2", anchorId: b.id }, { id: "p9", anchorId: null }];
    const first = await loadSkyOrder(db as unknown as Db, { anchors: [a, b], papers, links: [cite("p1", "p2")] });
    const c = await seedAnchor(db, "Speaker Diarization", 2);
    const at = new Date("2026-11-19T01:00:00Z");
    const next = await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers: [...papers, { id: "p3", anchorId: c.id }], links: [cite("p1", "p2"), cite("p3", "p2")] }, at);
    expect(next.ids).toHaveLength(3);
    expect(next.change).toEqual({ at: at.toISOString(), before: first.ids.map((id) => ({ id, name: [a, b].find((x) => x.id === id)!.name })), after: next.ids.map((id) => ({ id, name: [a, b, c].find((x) => x.id === id)!.name })) });
    // 그다음 읽기도 같은 바뀜을 알린다(행이 서 있는 동안 — 닫기는 화면이 기억한다)
    const third = await loadSkyOrder(db as unknown as Db, { anchors: [a, b, c], papers, links: [] });
    expect(third.ids).toEqual(next.ids);
    expect(third.change?.at).toBe(at.toISOString());
  });

  it("표가 없거나(0077 적용 전) 쓰기가 막혀도 계산한 순서를 낸다", async () => {
    const db = await createTestDb();
    const a = await seedAnchor(db, "Agents", 0), b = await seedAnchor(db, "Reasoning", 1);
    const real = db as unknown as Db;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = new Proxy(real, {
      get(target, prop, recv) {
        if (prop === "insert") return () => { throw new Error("cannot execute INSERT in a read-only transaction"); };
        if (prop === "select") {
          return (...args: unknown[]) => {
            const q = (target.select as (...a: unknown[]) => { from: (t: unknown) => unknown })(...args);
            return new Proxy(q as object, {
              get(qt, qp, qr) {
                if (qp === "from") return (t: unknown) => { if (t === anchorSkyOrder) throw new Error('relation "anchor_sky_order" does not exist'); return (qt as { from: (x: unknown) => unknown }).from(t); };
                return Reflect.get(qt, qp, qr);
              },
            });
          };
        }
        return Reflect.get(target, prop, recv);
      },
    });
    const v = await loadSkyOrder(broken, { anchors: [a, b], papers: [{ id: "p1", anchorId: a.id }], links: [] });
    expect([...v.ids].sort()).toEqual([a.id, b.id].sort());
    expect(v.change).toBeNull();
    warn.mockRestore();
  });
});
