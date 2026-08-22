import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, methods, tasks, paperMethods, entitySections, entityRevisions } from "@/db/schema";
import { mergeMethod } from "@/notes/merge-method";

describe("merge-method", () => {
  it("from 개념을 to로 병합 — paper_methods 재지정·alias 흡수·from merged", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const [from] = await db.insert(methods).values({ name: "Multi-latent Attention", slug: "multi-latent-attention", origin: "promoted", aliases: ["mla-old"] }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: from.id, source: "note" });

    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    // paper_methods가 to로 재지정
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id));
    expect(links).toHaveLength(1);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(0);
    // from의 slug·name·aliases가 to.aliases로 흡수
    const [toAfter] = await db.select().from(methods).where(eq(methods.id, to.id));
    expect(toAfter.aliases).toContain("multi-latent-attention");
    expect(toAfter.aliases).toContain("mla-old");
    // from은 merged
    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
  });

  it("이미 to에 링크가 있으면 중복 삽입 없이 재지정(onConflictDoNothing)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values([{ paperId: p.id, methodId: to.id, source: "cwc" }, { paperId: p.id, methodId: from.id, source: "note" }]);
    const res = await mergeMethod(db, from.id, to.id);
    expect(res.ok).toBe(true);
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id))).toHaveLength(1);
  });

  it("from==to 또는 미존재는 error", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    expect((await mergeMethod(db, m.id, m.id)).ok).toBe(false);
    expect((await mergeMethod(db, m.id, "00000000-0000-0000-0000-000000000000")).ok).toBe(false);
  });

  // ── 절·이력 이관(S-Task A1 · 위험 대장 R1) ─────────────────────────────────
  // merge-method.ts 머리주석의 "Pass D가 붙기 시작하면 from의 절도 to로 옮겨야 한다"가 이미 참이
  // 됐는데 이관이 없어, 병합마다 죽은 from 행에 절(사용자 잠금 절 포함)·이력이 남아 화면에서
  // 소실되던 활성 결함. 계약: 절은 "to에 그 sectionKey가 이미 있으면 to 유지(사람 값 불가침 정신 —
  // from 절은 버리되 이력은 이관해 흔적 보존), 없으면 from 절 이동(lockedAt 보존)". 이력은 전량
  // entityId 재지정(인과 보존 — LLM 기준선·사용자 편집 흔적이 to의 이력으로 이어진다).
  describe("절·이력 이관", () => {
    it("to에 없는 절은 from에서 이동한다 — 잠긴 절(lockedAt)·본문·actor 보존", async () => {
      const db = await createTestDb();
      const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
      const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
      const lockedAt = new Date("2026-08-10T00:00:00Z");
      await db.insert(entitySections).values([
        { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "사용자가 잠근 정의", actor: "user", lockedAt },
        { entityKind: "method", entityId: from.id, sectionKey: "usage", text: "LLM이 쓴 용법", actor: "llm", lockedAt: null },
      ]);

      expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
      const moved = await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, to.id)));
      expect(moved).toHaveLength(2);
      const def = moved.find((s) => s.sectionKey === "definition")!;
      expect(def.text).toBe("사용자가 잠근 정의");
      expect(def.actor).toBe("user");
      expect(def.lockedAt?.getTime()).toBe(lockedAt.getTime()); // 잠금 보존 — 큐레이션이 병합을 건너 산다
      // 죽은 from 행에는 절이 남지 않는다(남으면 화면 밖에서 영영 소실).
      expect(await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, from.id)))).toHaveLength(0);
    });

    it("to에 같은 sectionKey 절이 있으면 to 유지 — from 절은 버리되 이력은 이관한다", async () => {
      const db = await createTestDb();
      const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
      const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
      await db.insert(entitySections).values([
        { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 정의(불가침)", actor: "user", lockedAt: new Date("2026-08-01T00:00:00Z") },
        { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from의 정의(패자)", actor: "llm", lockedAt: null },
      ]);
      // from 절을 만든 이력 — 절은 져도 이 흔적은 to로 넘어와야 한다(인과 보존).
      await db.insert(entityRevisions).values({
        entityKind: "method", entityId: from.id, sectionKey: "definition",
        action: "create", actor: "llm", after: "from의 정의(패자)", reviewedPaperIds: ["p-1"], passDVersion: "d1-0",
      });

      expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
      const sections = await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, to.id)));
      expect(sections).toHaveLength(1);
      expect(sections[0].text).toBe("to의 정의(불가침)"); // to 우선 — from이 덮지 않는다
      expect(await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, from.id)))).toHaveLength(0);
      // 이력은 절의 승패와 무관하게 전량 to로.
      const revs = await db.select().from(entityRevisions)
        .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, to.id)));
      expect(revs).toHaveLength(1);
      expect(revs[0].after).toBe("from의 정의(패자)");
      expect(revs[0].reviewedPaperIds).toEqual(["p-1"]);
    });

    // to 우선의 비대칭 코너(리뷰 minor 1) — 규칙은 actor·잠금을 **보지 않는다**. from의 사용자
    // 큐레이션이 절에서는 사라지는 의도된 트레이드오프(merge-method.ts 머리주석)라, 병합 전 from의
    // 잠긴 절 확인은 사람 몫이고 사후 복구는 이관된 이력(user_edit의 after)에서만 가능하다.
    it("from의 사용자 잠금 절도 to의 LLM 비잠금 절에 진다 — to 유지·이력만 이관", async () => {
      const db = await createTestDb();
      const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
      const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
      await db.insert(entitySections).values([
        { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 LLM 정의", actor: "llm", lockedAt: null },
        { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from의 사용자 잠금 정의", actor: "user", lockedAt: new Date("2026-08-10T00:00:00Z") },
      ]);
      // 그 사용자 큐레이션의 유일한 생존 경로 — 이관된 이력의 after.
      await db.insert(entityRevisions).values({
        entityKind: "method", entityId: from.id, sectionKey: "definition",
        action: "user_edit", actor: "user", after: "from의 사용자 잠금 정의", passDVersion: null,
      });

      expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
      const sections = await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, to.id)));
      expect(sections).toHaveLength(1);
      expect(sections[0].text).toBe("to의 LLM 정의"); // actor·잠금 무관 to 우선
      expect(sections[0].actor).toBe("llm");
      expect(sections[0].lockedAt).toBeNull(); // from의 잠금이 to 절로 옮겨 붙지도 않는다
      const revs = await db.select().from(entityRevisions)
        .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, to.id)));
      expect(revs).toHaveLength(1);
      expect(revs[0].after).toBe("from의 사용자 잠금 정의"); // 발굴 복구의 재료는 남는다
    });

    it("이력은 전량 entityId 재지정 — llm·user 행 모두, from에는 0행", async () => {
      const db = await createTestDb();
      const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
      const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
      await db.insert(entityRevisions).values([
        { entityKind: "method", entityId: from.id, sectionKey: "definition", action: "create", actor: "llm", passDVersion: "d1-0" },
        { entityKind: "method", entityId: from.id, sectionKey: "definition", action: "user_edit", actor: "user", passDVersion: null },
        { entityKind: "method", entityId: from.id, sectionKey: "usage", action: "no_change", actor: "llm", passDVersion: "d1-1" },
        { entityKind: "method", entityId: to.id, sectionKey: "definition", action: "create", actor: "llm", passDVersion: "d1-1" },
      ]);

      expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
      expect(await db.select().from(entityRevisions)
        .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, from.id)))).toHaveLength(0);
      expect(await db.select().from(entityRevisions)
        .where(and(eq(entityRevisions.entityKind, "method"), eq(entityRevisions.entityId, to.id)))).toHaveLength(4);
    });

    it("다형 테이블이라 kind를 건다 — 같은 uuid의 task 절·이력은 건드리지 않는다", async () => {
      const db = await createTestDb();
      const [to] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
      const [from] = await db.insert(methods).values({ name: "A2", slug: "a2", origin: "promoted" }).returning();
      await db.insert(tasks).values({ id: from.id, name: "동일 uuid 분야", slug: "t-same" });
      await db.insert(entitySections).values({
        entityKind: "task", entityId: from.id, sectionKey: "definition", text: "task의 절", actor: "llm", lockedAt: null,
      });
      await db.insert(entityRevisions).values({
        entityKind: "task", entityId: from.id, sectionKey: "definition", action: "create", actor: "llm", passDVersion: "d1-1",
      });

      expect((await mergeMethod(db, from.id, to.id)).ok).toBe(true);
      // task 쪽은 그대로 — kind 필터가 빠지면 여기가 빨개진다(entity-description.ts 로더와 같은 계약).
      expect(await db.select().from(entitySections)
        .where(and(eq(entitySections.entityKind, "task"), eq(entitySections.entityId, from.id)))).toHaveLength(1);
      expect(await db.select().from(entityRevisions)
        .where(and(eq(entityRevisions.entityKind, "task"), eq(entityRevisions.entityId, from.id)))).toHaveLength(1);
    });
  });

  it("이미 merged인 from 또는 to로는 병합 불가", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [c] = await db.insert(methods).values({ name: "C", slug: "c", origin: "promoted", status: "merged" }).returning();
    expect((await mergeMethod(db, c.id, a.id)).ok).toBe(false); // from이 이미 merged
    expect((await mergeMethod(db, a.id, c.id)).ok).toBe(false); // to가 이미 merged(dead target)
  });
});
