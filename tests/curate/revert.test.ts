/**
 * revertMethodRevision — 큐레이터 원장 되돌리기(개념 층 스펙 §3.3). 저자 identity-revert·기관 alias revert의
 * 동형이되 되돌릴 것이 네 갈래다(링크·별칭·절·status): merge 되돌리기는 mergeMethod의 **역연산**이다.
 *
 * 규율 셋을 여기서 못박는다.
 *   ① **최신 applied 행만**(저자 스택 규율) — 옛 행만 되감으면 원장이 현실과 갈라진다.
 *   ② **그 사이 사람이 지운 링크는 건너뛴다**(스펙 §3.3) — 되돌리기가 사람의 삭제를 되살리지 않는다.
 *   ③ **이력(entity_revisions)은 이관된 채 둔다** — 인과는 되쓰지 않는다(스펙 §3.3 "이관 이력은 두 곳에 남긴 채").
 * 절은 "to에 아직 있는 키만" 되돌린다(to 우선 규칙과 대칭) — from에 같은 키가 다시 생겼으면 무접촉(PK 충돌 회피).
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import {
  NEWER_APPLIED_FIRST, NOT_APPLIED_ERROR, RESTORE_MISSING, REVERT_OF_REVERT_ERROR,
  REVISION_NOT_FOUND, UNSUPPORTED_ACTION_ERROR, revertMethodRevision,
} from "@/curate/revert";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedPaper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}

/** T5 apply가 mergeMethod를 부른 **직후** 상태를 손으로 만든다(링크·별칭·절이 to에 있고 from은 merged). */
async function seedMergedPair(db: TestDb) {
  const p1 = await seedPaper(db, "FlashAttention");
  const p2 = await seedPaper(db, "FlashAttention-2");
  const [to] = await db.insert(methods).values({
    slug: "flash-attention", name: "FlashAttention",
    aliases: ["fa", "flashattn", "Flash Attn"], // fa = to가 원래 갖고 있던 별칭(병합 전)
  }).returning();
  const [from] = await db.insert(methods).values({
    slug: "flashattn", name: "Flash Attn", status: "merged", mergedIntoId: to.id,
  }).returning();

  // 이관된 링크 2건(원래 from의 것) — source·quotes는 옮겨진 그대로
  await db.insert(paperMethods).values([
    { paperId: p1.id, methodId: to.id, source: "note", quotes: ["근거 인용"] },
    { paperId: p2.id, methodId: to.id, source: "cwc", quotes: null },
  ]);
  // 절: to 자신의 definition + from에서 이관된 usage(잠긴 사용자 절)
  await db.insert(entitySections).values([
    { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 정의", actor: "llm" },
    { entityKind: "method", entityId: to.id, sectionKey: "usage", text: "from에서 온 쓰임", actor: "user", lockedAt: at(1) },
  ]);
  // 이관된 절 이력 1행(되돌려도 to에 남아야 한다 — 규율 ③)
  await db.insert(entityRevisions).values({
    entityKind: "method", entityId: to.id, sectionKey: "usage", action: "user_edit", actor: "user",
  });

  const [rev] = await db.insert(methodRevisions).values({
    methodId: from.id, action: "merge", status: "applied", actor: "llm",
    // R8 정본 형상 — applied merge는 before={fromName,fromSlug,toName} · after={to,toName}. `mergedIntoId` 키는 금지다.
    before: { fromName: "Flash Attn", fromSlug: "flashattn", toName: "FlashAttention" },
    after: { to: to.id, toName: "FlashAttention" },
    reason: "같은 방법의 표기 변형",
    evidence: { paperIds: [p1.id, p2.id], sectionKeys: ["usage"], aliasesAdded: ["flashattn", "Flash Attn"] },
    createdAt: at(10),
  }).returning();
  return { from, to, p1, p2, rev };
}

const sectionsOf = (db: TestDb, id: string) =>
  db.select().from(entitySections).where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, id)));
const linksOf = (db: TestDb, id: string) =>
  db.select().from(paperMethods).where(eq(paperMethods.methodId, id));
const methodRow = async (db: TestDb, id: string) =>
  (await db.select().from(methods).where(eq(methods.id, id)))[0];

describe("revertMethodRevision — merge 왕복", () => {
  it("링크·별칭·절이 from으로 돌아오고 from이 다시 active(원장은 reverted + revert 2행)", async () => {
    const db = await createTestDb();
    const { from, to, p1, p2, rev } = await seedMergedPair(db);

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    // ① status·포인터
    const fromRow = await methodRow(db, from.id);
    expect(fromRow.status).toBe("active");
    expect(fromRow.mergedIntoId).toBeNull();

    // ② 링크 — source·quotes까지 그대로 from으로(update 이동이라 열이 보존된다)
    const back = await linksOf(db, from.id);
    expect(back.map((l) => l.paperId).sort()).toEqual([p1.id, p2.id].sort());
    expect(back.find((l) => l.paperId === p1.id)).toMatchObject({ source: "note", quotes: ["근거 인용"] });
    expect(back.find((l) => l.paperId === p2.id)).toMatchObject({ source: "cwc", quotes: null });
    expect(await linksOf(db, to.id)).toHaveLength(0);

    // ③ 별칭 — 흡수한 것만 빠지고 to가 원래 갖던 것은 남는다
    expect((await methodRow(db, to.id)).aliases).toEqual(["fa"]);

    // ④ 절 — 이관된 usage만 from으로(잠금·actor 보존), to의 definition은 무접촉
    const fromSecs = await sectionsOf(db, from.id);
    expect(fromSecs).toHaveLength(1);
    expect(fromSecs[0]).toMatchObject({ sectionKey: "usage", text: "from에서 온 쓰임", actor: "user" });
    expect(fromSecs[0].lockedAt).toEqual(at(1)); // 이동은 편집이 아니다
    expect((await sectionsOf(db, to.id)).map((s) => s.sectionKey)).toEqual(["definition"]);

    // ⑤ 이력은 이관된 채 둔다(규율 ③)
    const hist = await db.select().from(entityRevisions);
    expect(hist).toHaveLength(1);
    expect(hist[0].entityId).toBe(to.id);

    // ⑥ 원장 — revertedBy의 **방향**을 여기서 못박는다(R21): 포인터는 원 행 → 새 revert 행이다.
    const rows = await db.select().from(methodRevisions).where(eq(methodRevisions.methodId, from.id));
    expect(rows).toHaveLength(2);
    const revertRow = rows.find((r) => r.id !== rev.id)!;
    expect(revertRow).toMatchObject({
      action: "revert", status: "applied", actor: "user",
      revertedBy: null, // 되돌리기 행 자신은 아직 아무것에도 무효화되지 않았다
      reason: `사용자 되돌리기 #${rev.id}`,
    });
    expect(rows.find((r) => r.id === rev.id)).toMatchObject({
      status: "reverted",
      revertedBy: revertRow.id, // "이 행은 무엇에 의해 무효가 됐나"(기관 원장 reverted_by_id 동형)
    });
  });

  it("그 사이 사람이 to에서 지운 링크는 건너뛴다 · from에 다시 생긴 절 키는 무접촉(PK 충돌 회피)", async () => {
    const db = await createTestDb();
    const { from, to, p1, p2, rev } = await seedMergedPair(db);
    // 사람이 to에서 p2 링크를 뺐다(개념 페이지 [자동 링크 빼기] — T3 unlink).
    await db.delete(paperMethods).where(and(eq(paperMethods.paperId, p2.id), eq(paperMethods.methodId, to.id)));
    // from에 usage 절이 다시 생겼다(찢어진 원장 방어 — 그대로 update하면 PK 위반).
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from이 새로 쓴 쓰임", actor: "llm",
    });

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    expect((await linksOf(db, from.id)).map((l) => l.paperId)).toEqual([p1.id]); // p2는 되살아나지 않는다
    const fromSecs = await sectionsOf(db, from.id);
    expect(fromSecs).toHaveLength(1);
    expect(fromSecs[0].text).toBe("from이 새로 쓴 쓰임"); // from 쪽이 이긴다(무접촉)
    expect((await sectionsOf(db, to.id)).map((s) => s.sectionKey).sort()).toEqual(["definition", "usage"]);
  });
});

describe("revertMethodRevision — rename 왕복", () => {
  it("before의 name·aliases를 복원하고 원장에 revert 행을 남긴다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({
      slug: "moe", name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "mixture-of-experts"],
    }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "MoE", aliases: ["moe"] },
      after: { name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "mixture-of-experts"] },
      reason: "정식 표기로", evidence: { oldName: "MoE" }, createdAt: at(11),
    }).returning();

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });

    const row = await methodRow(db, m.id);
    expect(row.name).toBe("MoE");
    expect(row.aliases).toEqual(["moe"]);
    expect(row.status).toBe("active"); // rename 되돌리기는 status·포인터를 안 건드린다
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id)))[0].status).toBe("reverted");
  });

  it("before에 이름이 없는 rename 행은 409(복원할 값 없음) — 무쓰기", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "x", name: "X" }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: null, after: { name: "X" }, reason: "r", createdAt: at(11),
    }).returning();

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: RESTORE_MISSING });
    expect((await methodRow(db, m.id)).name).toBe("X");
    expect(await db.select().from(methodRevisions)).toHaveLength(1); // revert 행이 생기지 않았다
  });
});

describe("revertMethodRevision — 거절 5종(무쓰기)", () => {
  it("없는 행·uuid 형식 밖은 404", async () => {
    const db = await createTestDb();
    expect(await revertMethodRevision(db, "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: REVISION_NOT_FOUND });
    expect(await revertMethodRevision(db, "not-a-uuid"))
      .toEqual({ ok: false, status: 404, error: REVISION_NOT_FOUND }); // DB에 묻지 않는다(계약에 400이 없다)
  });

  it("되돌리기의 되돌리기 · status≠applied는 409", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "a", name: "A" }).returning();
    const [rv] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "revert", status: "applied", actor: "user", reason: "r", createdAt: at(12),
    }).returning();
    const [proposed] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm", reason: "r", createdAt: at(9),
    }).returning();

    expect(await revertMethodRevision(db, rv.id)).toEqual({ ok: false, status: 409, error: REVERT_OF_REVERT_ERROR });
    expect(await revertMethodRevision(db, proposed.id)).toEqual({ ok: false, status: 409, error: NOT_APPLIED_ERROR });
  });

  it("같은 개념에 더 최신 applied 행이 있으면 409 — 무쓰기(스택 규율)", async () => {
    const db = await createTestDb();
    const { from, to, rev } = await seedMergedPair(db);
    await db.insert(methodRevisions).values({
      methodId: from.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Flash Attn", aliases: [] }, after: { name: "Flash Attention", aliases: [] },
      reason: "정식 표기", createdAt: at(12),
    });

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: NEWER_APPLIED_FIRST });
    expect((await methodRow(db, from.id)).status).toBe("merged"); // 무쓰기
    expect(await linksOf(db, to.id)).toHaveLength(2);
    expect(await db.select().from(methodRevisions)).toHaveLength(2); // revert 행이 생기지 않았다
  });

  it("연쇄 병합 — to가 다시 다른 개념으로 병합됐으면 409(빈 부활 방지) · 폐기된 to도 409 — 무쓰기", async () => {
    const db = await createTestDb();
    const { from, to, p1, p2, rev } = await seedMergedPair(db);
    // A→B는 적립됐고, 그 뒤 사람이 B를 C로 다시 병합했다. B의 최신 행은 methodId=B라 A의 스택 검사에 걸리지 않는다 —
    // 그대로 되감으면 evidence가 가리키는 링크·절·별칭이 이미 C로 가 있어 A는 **빈 껍데기로 부활**한다.
    const [c] = await db.insert(methods).values({ slug: "c", name: "C" }).returning();
    await db.update(methods).set({ status: "merged", mergedIntoId: c.id }).where(eq(methods.id, to.id));

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: RESTORE_MISSING });
    expect((await methodRow(db, from.id)).status).toBe("merged"); // 무쓰기
    expect((await linksOf(db, to.id)).map((l) => l.paperId).sort()).toEqual([p1.id, p2.id].sort());
    expect(await db.select().from(methodRevisions)).toHaveLength(1); // revert 행이 생기지 않았다

    // 폐기된 to도 같다 — 되돌려 받을 곳이 카탈로그에서 내려갔다.
    await db.update(methods).set({ status: "discarded", mergedIntoId: null }).where(eq(methods.id, to.id));
    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: false, status: 409, error: RESTORE_MISSING });
    expect((await methodRow(db, from.id)).status).toBe("merged");
  });

  it("split·discard applied 행은 409 — 되돌리기는 병합·개명만(스펙 §3.3)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ slug: "b", name: "B", status: "discarded" }).returning();
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "applied", actor: "user", reason: "r", createdAt: at(12),
    }).returning();

    expect(await revertMethodRevision(db, rev.id))
      .toEqual({ ok: false, status: 409, error: UNSUPPORTED_ACTION_ERROR });
    expect((await methodRow(db, m.id)).status).toBe("discarded"); // 무쓰기
  });
});
