/**
 * listProposals·applyProposal·dismissProposal — 큐레이터 제안(개념 층 스펙 §3.2 "제안만"·§5 표 2행).
 * 병합·개명은 자동 적용(T5)이고 **분리·폐기는 손실이 커서** 사람이 /status 카드에서 [적용]·[무시]한다.
 *
 * 목록은 status='proposed' **전부**다(action 4종) — §3.2의 강등된 merge·rename 제안(사용자 흔적·cwc 쌍)도
 * 같은 카드에서 사람이 [적용]한다. 적용은 **가드 없이** 실행한다: 안전장치가 물은 것은 "자동으로 해도 되나"였고
 * 사람이 누른 것이 그 질문의 답이다(K3). merge 적용은 evidence를 applied 행 형상으로 적어 되돌리기를 열어 둔다.
 */
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import {
  CONCEPT_NOT_ACTIVE_ERROR, EMPTY_SPLIT_ERROR, MERGE_TARGET_GONE_ERROR, MERGE_TARGET_INVALID, NOT_DISMISSED_ERROR, NOT_PROPOSED_ERROR,
  PROPOSAL_NOT_FOUND, RENAME_NAME_MISSING,
  applyProposal, dismissProposal, listProposals, undismissProposal,
} from "@/curate/proposals";
import { revertMethodRevision } from "@/curate/revert";

const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

async function seedPaper(db: TestDb, title: string) {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}
async function seedMethod(db: TestDb, slug: string, name: string) {
  const [m] = await db.insert(methods).values({ slug, name }).returning();
  return m;
}
const methodRow = async (db: TestDb, id: string) =>
  (await db.select().from(methods).where(eq(methods.id, id)))[0];
const linksOf = (db: TestDb, id: string) =>
  db.select().from(paperMethods).where(eq(paperMethods.methodId, id));

describe("listProposals", () => {
  it("proposed 4종 전부를 개념 이름과 함께 최신순으로 — applied·dismissed 행만 빠진다", async () => {
    const db = await createTestDb();
    const a = await seedMethod(db, "attention", "Attention");
    const b = await seedMethod(db, "rope", "RoPE");
    const [split] = await db.insert(methodRevisions).values({
      methodId: a.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [] }] }, reason: "두 개념이 섞였다", createdAt: at(10),
    }).returning();
    const [demotedMerge] = await db.insert(methodRevisions).values({
      methodId: a.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: b.id, toName: "RoPE" }, evidence: { guard: "user_touched" },
      reason: "사용자 흔적 — 강등", createdAt: at(11),
    }).returning();
    const [discard] = await db.insert(methodRevisions).values({
      methodId: b.id, action: "discard", status: "proposed", actor: "llm",
      after: {}, reason: "논문 이름이다", createdAt: at(12), // discard의 after는 빈 객체다(R8) — 사유는 reason이 든다
    }).returning();
    await db.insert(methodRevisions).values([
      { methodId: b.id, action: "rename", status: "applied", actor: "llm", reason: "적용됨", createdAt: at(13) },
      { methodId: b.id, action: "split", status: "dismissed", actor: "llm", reason: "무시됨", createdAt: at(14) },
    ]);

    const rows = await listProposals(db);
    expect(rows.map((r) => r.revisionId)).toEqual([discard.id, demotedMerge.id, split.id]); // 최신순
    expect(rows[0]).toMatchObject({ methodId: b.id, methodName: "RoPE", action: "discard", reason: "논문 이름이다" });
    expect(rows[1]).toMatchObject({ methodId: a.id, methodName: "Attention", action: "merge" });
    expect(rows[1].after).toEqual({ to: b.id, toName: "RoPE" });
    expect(rows[2].after).toEqual({ into: [{ name: "Self-Attention", paperIds: [] }] });
    expect(rows[0].createdAt).toEqual(at(12));

    // guard(R15) — "왜 자동이 아니었나"가 카드까지 닿는다. 강등분만 값이 있고, 애초에 자동이 아닌 갈래는 null.
    expect(rows[1].guard).toBe("user_touched");
    expect(rows[0].guard).toBeNull(); // discard — evidence 없음
    expect(rows[2].guard).toBeNull(); // split — evidence 없음
  });

  it("evidence.guard가 어휘 밖이거나 evidence가 배열·문자열이면 guard는 null(카드가 엉뚱한 문구를 쓰지 않는다)", async () => {
    const db = await createTestDb();
    const a = await seedMethod(db, "attention", "Attention");
    const b = await seedMethod(db, "rope", "RoPE"); // merge 제안의 흡수처 — 살아 있어야 카드에 선다
    await db.insert(methodRevisions).values([
      { methodId: a.id, action: "merge", status: "proposed", actor: "llm",
        after: { to: b.id }, evidence: { guard: "cwc_pair" }, reason: "CWC 쌍 — 강등", createdAt: at(12) },
      { methodId: a.id, action: "rename", status: "proposed", actor: "llm",
        after: { name: "N", aliases: [] }, evidence: { guard: "무언가" }, reason: "r", createdAt: at(11) },
      { methodId: a.id, action: "rename", status: "proposed", actor: "llm",
        after: { name: "N", aliases: [] }, evidence: ["guard"], reason: "r", createdAt: at(10) },
    ]);

    expect((await listProposals(db)).map((r) => r.guard)).toEqual(["cwc_pair", null, null]);
  });
});

describe("listProposals — 묵은 제안은 싣지 않는다", () => {
  it("대상 개념이 merged·discarded면 빠진다 · merge 제안은 흡수처(after.to)가 죽어도·없어도 빠진다", async () => {
    const db = await createTestDb();
    const live = await seedMethod(db, "live", "Live");
    const dead = await seedMethod(db, "dead", "Dead");
    const gone = await seedMethod(db, "gone", "Gone");
    const deadTo = await seedMethod(db, "dead-to", "DeadTo");
    await db.update(methods).set({ status: "merged", mergedIntoId: live.id }).where(eq(methods.id, dead.id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, gone.id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, deadTo.id));

    const [alive] = await db.insert(methodRevisions).values({
      methodId: live.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "X", paperIds: [] }] }, reason: "살아 있는 카드", createdAt: at(14),
    }).returning();
    await db.insert(methodRevisions).values([
      // 대상 개념이 이미 병합·폐기된 제안 — [적용]을 눌러도 할 일이 없다.
      { methodId: dead.id, action: "split", status: "proposed", actor: "llm", reason: "대상이 merged", createdAt: at(13) },
      { methodId: gone.id, action: "discard", status: "proposed", actor: "llm", reason: "대상이 discarded", createdAt: at(12) },
      // merge 제안인데 흡수처가 폐기됐다·실재하지 않는다·키가 아예 없다 — 적용은 409 MERGE_TARGET_INVALID다.
      { methodId: live.id, action: "merge", status: "proposed", actor: "llm",
        after: { to: deadTo.id, toName: "DeadTo" }, reason: "흡수처 discarded", createdAt: at(11) },
      { methodId: live.id, action: "merge", status: "proposed", actor: "llm",
        after: { to: "00000000-0000-0000-0000-000000000000" }, reason: "흡수처 없음", createdAt: at(10) },
      { methodId: live.id, action: "merge", status: "proposed", actor: "llm",
        after: {}, reason: "to 키 없음", createdAt: at(9) },
      // uuid가 아닌 to 한 개가 섞여도 질의가 터지지 않는다(jsonb 방어적 독해 — SQL 캐스팅을 쓰지 않는 이유).
      { methodId: live.id, action: "merge", status: "proposed", actor: "llm",
        after: { to: "예전 초안이 남긴 이름" }, reason: "to가 uuid가 아니다", createdAt: at(8) },
    ]);

    expect((await listProposals(db)).map((r) => r.revisionId)).toEqual([alive.id]);
  });
});

describe("applyProposal — split", () => {
  it("into 각각을 새 개념으로(origin auto·createdBy user) · 링크를 source·quotes째 옮긴다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const p2 = await seedPaper(db, "P2");
    const p3 = await seedPaper(db, "P3");
    const src = await seedMethod(db, "attention", "Attention");
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: src.id, source: "note", quotes: ["근거 1"] },
      { paperId: p2.id, methodId: src.id, source: "cwc", quotes: null },
      { paperId: p3.id, methodId: src.id, source: "note_auto", quotes: ["근거 3"] },
    ]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [
        { name: "Self-Attention", paperIds: [p1.id] },
        { name: "Cross Attention!", paperIds: [p2.id] },
      ] },
      reason: "두 개념이 섞였다", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    const all = await db.select().from(methods);
    const self = all.find((m) => m.name === "Self-Attention")!;
    const cross = all.find((m) => m.name === "Cross Attention!")!;
    expect(self.slug).toBe("self-attention");
    expect(cross.slug).toBe("cross-attention"); // 비영숫자는 대시·양끝 정리
    expect(self).toMatchObject({ origin: "auto", createdBy: "user", status: "active" });
    expect(self.createdReason).toBe(`분리 제안 적용 #${rev.id}`);

    expect((await linksOf(db, self.id))[0]).toMatchObject({ paperId: p1.id, source: "note", quotes: ["근거 1"] });
    expect((await linksOf(db, cross.id))[0]).toMatchObject({ paperId: p2.id, source: "cwc", quotes: null });

    // 원 개념은 남은 링크(p3)가 있으므로 active 유지
    expect((await linksOf(db, src.id)).map((l) => l.paperId)).toEqual([p3.id]);
    expect((await methodRow(db, src.id)).status).toBe("active");

    const [after] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(after).toMatchObject({ status: "applied", actor: "user" });
  });

  it("링크가 0이 되면 원 개념은 discarded · slug 충돌은 -2로 · 없는 링크는 건너뛴다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const gone = await seedPaper(db, "링크 없는 논문");
    await seedMethod(db, "self-attention", "먼저 있던 개념"); // slug 선점
    const src = await seedMethod(db, "attention", "Attention");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: src.id, source: "note", quotes: null });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [p1.id, gone.id] }] },
      reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    const created = (await db.select().from(methods)).find((m) => m.name === "Self-Attention")!;
    expect(created.slug).toBe("self-attention-2");
    expect((await linksOf(db, created.id)).map((l) => l.paperId)).toEqual([p1.id]); // gone은 링크가 없어 건너뜀
    expect(await linksOf(db, src.id)).toHaveLength(0);
    expect((await methodRow(db, src.id)).status).toBe("discarded");
  });

  it("조각 이름이 예약 slug(proposals — /concepts/proposals 정적 경로)가 되면 충돌 사다리로 -2", async () => {
    const db = await createTestDb();
    const src = await seedMethod(db, "attention", "Attention");
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Proposals", paperIds: [] }] }, reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect((await db.select().from(methods)).find((m) => m.name === "Proposals")!.slug).toBe("proposals-2");
  });

  it("into가 비어 있으면 409 — 무쓰기", async () => {
    const db = await createTestDb();
    const src = await seedMethod(db, "attention", "Attention");
    const [rev] = await db.insert(methodRevisions).values({
      methodId: src.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [] }, reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: false, status: 409, error: EMPTY_SPLIT_ERROR });
    expect(await db.select().from(methods)).toHaveLength(1);
    expect((await db.select().from(methodRevisions))[0].status).toBe("proposed");
  });
});

describe("applyProposal — discard · dismissProposal · 거절", () => {
  it("discard 적용 — 링크 전량 삭제 + status discarded + 원장 applied/user", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const m = await seedMethod(db, "flashattention-2-paper", "FlashAttention-2");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id, source: "note", quotes: ["근거"] });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm",
      after: {}, reason: "논문 이름이다", createdAt: at(10), // R8 — discard의 after는 빈 객체(applyProposal은 읽지 않는다)
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await linksOf(db, m.id)).toHaveLength(0);
    expect((await methodRow(db, m.id)).status).toBe("discarded");
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id)))[0])
      .toMatchObject({ status: "applied", actor: "user" });
  });

  it("무시 — status dismissed(개념·링크 무접촉) · 강등된 merge 제안도 치울 수 있다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const m = await seedMethod(db, "rope", "RoPE");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id, source: "note", quotes: null });
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "X", paperIds: [p1.id] }] }, reason: "r", createdAt: at(10),
    }).returning();
    const [demoted] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", reason: "사용자 흔적 — 강등", createdAt: at(11),
    }).returning();

    expect(await dismissProposal(db, split.id)).toEqual({ ok: true });
    expect(await dismissProposal(db, demoted.id)).toEqual({ ok: true }); // action을 가리지 않는다
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("dismissed");
    expect(await listProposals(db)).toEqual([]);
    expect((await methodRow(db, m.id)).status).toBe("active");
    expect(await linksOf(db, m.id)).toHaveLength(1);
    expect(await db.select().from(methods)).toHaveLength(1); // 새 개념이 생기지 않았다
  });

  it("없는 행·uuid 형식 밖 404 · 두 번째 적용 409 · 적용된 행의 무시 409", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "rope", "RoPE");
    const [discard] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "r", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, "00000000-0000-0000-0000-000000000000"))
      .toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect(await applyProposal(db, "not-a-uuid")).toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect(await applyProposal(db, discard.id)).toEqual({ ok: true });
    expect(await applyProposal(db, discard.id)).toEqual({ ok: false, status: 409, error: NOT_PROPOSED_ERROR });
    expect(await dismissProposal(db, discard.id)).toEqual({ ok: false, status: 409, error: NOT_PROPOSED_ERROR });
  });
});

describe("applyProposal — 강등된 merge·rename 제안(R1: 사람이 누르면 가드 없이 적용)", () => {
  it("merge 적용 — mergeMethod 실행 + evidence는 **실제로 옮겨진 것만** → 그 행을 그대로 되돌릴 수 있다", async () => {
    const db = await createTestDb();
    const p1 = await seedPaper(db, "P1");
    const p2 = await seedPaper(db, "P2");
    const from = await seedMethod(db, "flashattn", "Flash Attn");
    const to = await seedMethod(db, "flash-attention", "FlashAttention");
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: from.id, source: "note", quotes: ["근거 1"] },
      { paperId: p2.id, methodId: from.id, source: "note", quotes: null },
      { paperId: p2.id, methodId: to.id, source: "cwc", quotes: null }, // to가 이미 갖던 링크(이관 아님)
    ]);
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from의 쓰임", actor: "llm" },
      { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from의 정의", actor: "llm" },
      { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to의 정의", actor: "llm" }, // 충돌 키(to 우선)
    ]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: to.id, toName: "FlashAttention" }, reason: "사용자 흔적 — 강등", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });

    expect(await methodRow(db, from.id)).toMatchObject({ status: "merged", mergedIntoId: to.id });
    const [applied] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(applied).toMatchObject({ status: "applied", actor: "user" });
    // R8 형상(applied merge) + D-T6-9(값은 **적용 시점**의 실제 값 — 제안 적립 시점의 것이 아니다)
    expect(applied.before).toEqual({ fromName: "Flash Attn", fromSlug: "flashattn", toName: "FlashAttention" });
    expect(applied.after).toEqual({ to: to.id, toName: "FlashAttention" }); // toName은 적용 시점의 to 이름으로 굳힌다
    expect(applied.evidence).toEqual({
      paperIds: [p1.id],            // p2는 to가 이미 갖고 있었다 — 되돌리기가 to의 링크를 끌어가면 안 된다
      sectionKeys: ["usage"],       // definition은 충돌로 버려졌다(이관 아님)
      aliasesAdded: ["flashattn", "Flash Attn"],
    });

    // R1의 요구 — 되돌리기가 그대로 열린다
    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, from.id)).toMatchObject({ status: "active", mergedIntoId: null });
    expect((await linksOf(db, from.id)).map((l) => l.paperId)).toEqual([p1.id]);
    expect((await linksOf(db, to.id)).map((l) => l.paperId)).toEqual([p2.id]);
    expect((await methodRow(db, to.id)).aliases).toEqual([]);
    const backSecs = await db.select().from(entitySections)
      .where(and(eq(entitySections.entityKind, "method"), eq(entitySections.entityId, from.id)));
    expect(backSecs.map((s) => s.sectionKey)).toEqual(["usage"]);
  });

  it("rename 적용 — after의 name·aliases 적용 · before는 적용 시점 실제 값 · 되돌리면 원상", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "moe", "MoE");
    await db.update(methods).set({ aliases: ["moe"] }).where(eq(methods.id, m.id));
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "proposed", actor: "llm",
      after: { name: "Mixture-of-Experts (MoE)", aliases: ["MoE", "moe"] },
      reason: "사용자 개명 이력 — 강등", createdAt: at(10),
    }).returning();

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    // 별칭은 자동 경로와 같은 계산(m2 — renameAliases): 현재 aliases ∪ 현재 이름 ∪ after.aliases − 새 이름.
    expect(await methodRow(db, m.id)).toMatchObject({ name: "Mixture-of-Experts (MoE)", aliases: ["moe", "MoE"] });
    const [applied] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, rev.id));
    expect(applied).toMatchObject({ status: "applied", actor: "user" });
    expect(applied.before).toEqual({ name: "MoE", aliases: ["moe"] }); // R8 형상(applied rename) · 적용 시점의 값

    expect(await revertMethodRevision(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, m.id)).toMatchObject({ name: "MoE", aliases: ["moe"] });
  });

  // 최종 리뷰 m2 — 구 코드는 after.aliases를 **그대로** 박았다. 제안은 적립 시점의 사진이라, 그 사이
  // 사람이 붙인 별칭과 **옛 이름**이 적용 한 번에 통째로 사라진다(딥링크가 죽고 다음 회차 큐레이터가
  // 같은 개명을 다시 제안한다). 자동 경로(T5)는 처음부터 합집합 규칙이었고, 두 경로가 같은 개명에서
  // 다른 결과를 내면 안 된다 — 계산을 한 벌로 공유하는 것이 그 계약이다.
  it("rename 적용의 별칭은 합집합 — 적립 뒤 사람이 붙인 별칭과 옛 이름이 살아남는다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "moe", "MoE");
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "proposed", actor: "llm",
      after: { name: "Mixture-of-Experts", aliases: ["Mixture-of-Experts"] }, // 자기 자신은 별칭이 아니다
      reason: "표기 정규화", createdAt: at(10),
    }).returning();
    // 적립 뒤 사람이 손수 붙인 별칭.
    await db.update(methods).set({ aliases: ["사람이 붙인 별칭"] }).where(eq(methods.id, m.id));

    expect(await applyProposal(db, rev.id)).toEqual({ ok: true });
    expect(await methodRow(db, m.id)).toMatchObject({
      name: "Mixture-of-Experts",
      aliases: ["사람이 붙인 별칭", "MoE"], // 사람 별칭 + 옛 이름 · 새 이름 자신은 빠진다
    });
  });

  it("after.to가 없거나·자기 자신·실재하지 않거나·이미 병합된 개념이면 409 · rename에 이름이 없으면 409 — 무쓰기", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "a", "A");
    const dead = await seedMethod(db, "dead", "Dead"); // 이미 흡수된 개념 — 병합 대상이 될 수 없다
    const live = await seedMethod(db, "live", "Live");
    await db.update(methods).set({ status: "merged", mergedIntoId: live.id }).where(eq(methods.id, dead.id));
    const [noTarget] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", after: null, reason: "r", createdAt: at(10),
    }).returning();
    const [selfMerge] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm", after: { to: m.id }, reason: "r", createdAt: at(11),
    }).returning();
    const [ghost] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: "00000000-0000-0000-0000-000000000000" }, reason: "r", createdAt: at(9),
    }).returning();
    const [deadTarget] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: dead.id, toName: "Dead" }, reason: "r", createdAt: at(8),
    }).returning();
    const [noName] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "proposed", actor: "llm", after: {}, reason: "r", createdAt: at(12),
    }).returning();

    expect(await applyProposal(db, noTarget.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, selfMerge.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    // 이 둘은 collectMergeEvidence(T5)가 아니라 **applyProposal이 먼저** 가른다 — 그 함수는 null을 내지 않는다(D-T6-10).
    expect(await applyProposal(db, ghost.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, deadTarget.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, noName.id)).toEqual({ ok: false, status: 409, error: RENAME_NAME_MISSING });
    expect((await methodRow(db, m.id)).status).toBe("active");
    expect((await db.select().from(methodRevisions)).every((r) => r.status === "proposed")).toBe(true);
  });

  // 최종 리뷰 M1 — 구 가드는 to의 `merged`만 봤고 대상(from)의 상태는 아예 안 봤다. 목록
  // (listProposals)이 그 둘을 걸러 내지만 적용은 라우트에서 revisionId로 바로 불릴 수 있어(카드가
  // 화면에 뜬 뒤 다른 탭에서 병합·폐기가 일어난 창) 여기서도 같은 판정을 해야 한다.
  it("대상·흡수처가 active가 아니면 409 — discarded to도, 폐기된 대상도 막힌다(무쓰기)", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "from", "From");
    const goneFrom = await seedMethod(db, "gone-from", "GoneFrom");
    const to = await seedMethod(db, "to", "To");
    const goneTo = await seedMethod(db, "gone-to", "GoneTo");
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, goneFrom.id));
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, goneTo.id));

    const [discardedTo] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: goneTo.id, toName: "GoneTo" }, reason: "r", createdAt: at(10),
    }).returning();
    const [discardedFrom] = await db.insert(methodRevisions).values({
      methodId: goneFrom.id, action: "merge", status: "proposed", actor: "llm",
      after: { to: to.id, toName: "To" }, reason: "r", createdAt: at(11),
    }).returning();

    expect(await applyProposal(db, discardedTo.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    expect(await applyProposal(db, discardedFrom.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_INVALID });
    // 폐기 결정이 병합으로 조용히 번복되지 않았다 — status도 원장도 그대로다.
    expect((await methodRow(db, goneFrom.id)).status).toBe("discarded");
    expect((await methodRow(db, goneFrom.id)).mergedIntoId).toBeNull();
    expect((await methodRow(db, goneTo.id)).status).toBe("discarded");
    expect((await db.select().from(methodRevisions)).every((r) => r.status === "proposed")).toBe(true);
  });
});

// 2026-10-04 인박스 스펙 §2 concept 행 — "무시 → 되돌림(신설)". 인박스 최근 결정의 [되돌리기]가 부른다.
describe("undismissProposal — 무시 되돌리기(dismissed → proposed)", () => {
  it("무시한 제안을 다시 제안으로 — 목록에 다시 선다", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "attention", "Attention");
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "proposed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [] }] }, reason: "r",
    }).returning();
    expect(await dismissProposal(db, split.id)).toEqual({ ok: true });
    expect(await listProposals(db)).toEqual([]);

    expect(await undismissProposal(db, split.id)).toEqual({ ok: true });
    expect((await listProposals(db)).map((r) => r.revisionId)).toEqual([split.id]);
  });

  it("dismissed가 아니면 409(제안·적용·이미 되살린 행) · 없는 행·uuid 밖 404 — 무쓰기", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "attention", "Attention");
    const [proposed] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "discard", status: "proposed", actor: "llm", reason: "r",
    }).returning();
    const [applied] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm", reason: "r",
    }).returning();
    expect(await undismissProposal(db, proposed.id)).toEqual({ ok: false, status: 409, error: NOT_DISMISSED_ERROR });
    expect(await undismissProposal(db, applied.id)).toEqual({ ok: false, status: 409, error: NOT_DISMISSED_ERROR });
    expect(await undismissProposal(db, "00000000-0000-0000-0000-000000000000")).toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect(await undismissProposal(db, "x")).toEqual({ ok: false, status: 404, error: PROPOSAL_NOT_FOUND });
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, applied.id)))[0].status).toBe("applied");
  });

  it("그 사이 개념이 active가 아니게 됐으면 409 — 행은 dismissed 그대로", async () => {
    const db = await createTestDb();
    const m = await seedMethod(db, "attention", "Attention");
    const [split] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "split", status: "dismissed", actor: "llm",
      after: { into: [{ name: "Self-Attention", paperIds: [] }] }, reason: "r",
    }).returning();
    await db.update(methods).set({ status: "discarded" }).where(eq(methods.id, m.id));
    expect(await undismissProposal(db, split.id)).toEqual({ ok: false, status: 409, error: CONCEPT_NOT_ACTIVE_ERROR });
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, split.id)))[0].status).toBe("dismissed");
  });

  it("병합 제안은 흡수처도 active여야 — 아니면 409(유령 제안을 되살리지 않는다), 살아 있으면 목록에 다시 선다", async () => {
    const db = await createTestDb();
    const from = await seedMethod(db, "from", "From");
    const to = await seedMethod(db, "to", "To");
    const gone = await seedMethod(db, "gone", "Gone");
    await db.update(methods).set({ status: "merged", mergedIntoId: to.id }).where(eq(methods.id, gone.id));
    const [toGone] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "dismissed", actor: "llm", after: { to: gone.id, toName: "Gone" }, reason: "r",
    }).returning();
    const [toAlive] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "dismissed", actor: "llm", after: { to: to.id, toName: "To" }, reason: "r",
    }).returning();

    expect(await undismissProposal(db, toGone.id)).toEqual({ ok: false, status: 409, error: MERGE_TARGET_GONE_ERROR });
    expect((await db.select().from(methodRevisions).where(eq(methodRevisions.id, toGone.id)))[0].status).toBe("dismissed");
    expect(await undismissProposal(db, toAlive.id)).toEqual({ ok: true });
    expect((await listProposals(db)).map((r) => r.revisionId)).toEqual([toAlive.id]);
  });
});
