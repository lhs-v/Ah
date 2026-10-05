/**
 * 큐레이터 적용(개념 층 스펙 §3.2·§3.3) — PGlite 왕복.
 *
 * 잡는 계약: ① merge·rename 자동 적용이 실제로 DB를 바꾸고 applied 원장 **한 행**을 남기는가
 * ② merge evidence(collectMergeEvidence — R11의 한 벌)가 **병합 전**의 **실제로 이관될** 것만 담는가
 * — 병합 뒤에 읽으면 from에는 아무것도 남지 않아 T6 되돌리기가 복원할 좌표를 잃고, 넓게 실으면
 * 되돌릴 때 to의 원래 자산이 from으로 끌려간다 ③ split·discard는 사용자 흔적이 없어도 항상 제안인가
 * (K3) ④ 안전장치 4종이 자동 적용을 제안으로 강등하는가 ⑤ 원장 jsonb가 R8 형상인가.
 */
import { describe, it, expect } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { entitySections, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import { applyCurateDecision } from "@/curate/apply";
import type { CurateDecision } from "@/curate/parse";

const decision = (over: Partial<CurateDecision>): CurateDecision =>
  ({ merge: [], rename: [], split: [], discard: [], ...over });

describe("applyCurateDecision — merge", () => {
  it("자동 적용: mergeMethod 효과 + applied 원장 1행(R8 형상) + evidence(이관 논문·옮긴 절·추가 별칭)", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ cwcId: "c1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const [from] = await db.insert(methods).values({ name: "MLA", slug: "mla", origin: "auto", aliases: ["mla-old"] }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // shared는 **양쪽에 이미 링크**된 논문 — 병합해도 옮겨지는 것이 아니라 from 행이 버려질 뿐이라
    // evidence에 실리면 안 된다(R11 "from 링크 − to 기존 링크"). 되돌리기가 이것을 from으로 끌어가면
    // to가 원래 갖고 있던 링크를 잃는다.
    const [shared] = await db.insert(papers).values({ title: "S", status: "ready" }).returning();
    await db.insert(paperMethods).values([
      { paperId: p.id, methodId: from.id, source: "note_auto" },
      { paperId: shared.id, methodId: from.id, source: "note_auto" },
      { paperId: shared.id, methodId: to.id, source: "cwc" },
    ]);
    await db.insert(entitySections).values([
      { entityKind: "method", entityId: from.id, sectionKey: "definition", text: "from 정의", actor: "llm" },
      { entityKind: "method", entityId: from.id, sectionKey: "usage", text: "from 쓰임", actor: "llm" },
      { entityKind: "method", entityId: to.id, sectionKey: "definition", text: "to 정의", actor: "llm" },
    ]);

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "같은 것의 약어" }] }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [] });

    const [fromAfter] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(fromAfter.status).toBe("merged");
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, to.id))).toHaveLength(2); // p 이관 + shared 원래 것
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(0);

    const rows = await db.select().from(methodRevisions);
    expect(rows).toHaveLength(1);
    const rev = rows[0];
    expect([rev.methodId, rev.action, rev.status, rev.actor]).toEqual([from.id, "merge", "applied", "llm"]);
    expect(rev.reason).toBe("같은 것의 약어");
    // R8 정본 형상 — before는 사라지는 쪽의 이름·slug(되돌리기가 페이지를 되살릴 좌표)와 to 이름,
    // after는 대상 id + 이름(T9 라벨이 읽는다. `after.mergedIntoId`는 금지된 키다).
    expect(rev.before).toEqual({ fromName: "MLA", fromSlug: "mla", toName: "Multi-latent Attention (MLA)" });
    expect(rev.after).toEqual({ to: to.id, toName: "Multi-latent Attention (MLA)" });
    // 병합 **전에** 모은, **실제로 이관될** 사실만 — definition은 to가 이겨 옮겨지지 않았고(to 우선 규칙과
    // 대칭), shared는 to가 이미 갖고 있어 이관이 아니다.
    expect(rev.evidence).toEqual({ paperIds: [p.id], sectionKeys: ["usage"], aliasesAdded: ["mla", "MLA", "mla-old"] });
  });

  it("거절: 개념 행 없음은 missing · mergeMethod가 거절하면 그 사유가 skipped에 실리고 원장은 비어 있다", async () => {
    const db = await createTestDb();
    const [dead] = await db.insert(methods).values({ name: "D", slug: "d", origin: "auto", status: "merged" }).returning();
    const [alive] = await db.insert(methods).values({ name: "A", slug: "a", origin: "auto" }).returning();
    const missing = "00000000-0000-0000-0000-000000000000";

    const report = await applyCurateDecision(db, decision({ merge: [
      { from: missing, to: alive.id, reason: "없는 개념" },
      { from: alive.id, to: dead.id, reason: "죽은 대상" },
    ] }));
    expect(report.merged).toBe(0);
    expect(report.skipped).toEqual([
      { id: missing, why: "missing" },
      { id: alive.id, why: "merge_failed:to가 active가 아님(status=merged)" },
    ]);
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });

  it("한 회차에 병합 체인은 서지 않는다 — A→B 뒤의 B→C는 round_duplicate(A→B·C→B는 무영향)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ name: "A", slug: "a", origin: "auto" }).returning();
    const [b] = await db.insert(methods).values({ name: "B", slug: "b", origin: "auto" }).returning();
    const [cc] = await db.insert(methods).values({ name: "C", slug: "c", origin: "auto" }).returning();

    // 체인: 방금 정본이 된 B를 같은 회차에 다시 죽이면, 앞 병합의 되돌리기가 전제한 "B는 살아 있다"가
    // 깨진다(B를 되살려도 그 B는 이미 C로 옮겨간 뒤다).
    const report = await applyCurateDecision(db, decision({ merge: [
      { from: a.id, to: b.id, reason: "첫 병합" },
      { from: b.id, to: cc.id, reason: "체인 — 다음 회차에 다시 묻는다" },
    ] }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [{ id: b.id, why: "round_duplicate" }] });
    const [aAfter] = await db.select().from(methods).where(eq(methods.id, a.id));
    expect([aAfter.status, aAfter.mergedIntoId]).toEqual(["merged", b.id]);
    expect((await db.select().from(methods).where(eq(methods.id, b.id)))[0].status).toBe("active");
    expect(await db.select().from(methodRevisions)).toHaveLength(1);

    // 막는 것은 "이번에 to였던 것이 다시 from이 되는 것"뿐 — 여러 파편을 한 정본으로 모으는
    // A→Z·C→Z는 같은 회차에도 둘 다 선다(to는 세지 않는다).
    const [x] = await db.insert(methods).values({ name: "X", slug: "x", origin: "auto" }).returning();
    const [y] = await db.insert(methods).values({ name: "Y", slug: "y", origin: "auto" }).returning();
    const [z] = await db.insert(methods).values({ name: "Z", slug: "z", origin: "auto" }).returning();
    const r2 = await applyCurateDecision(db, decision({ merge: [
      { from: x.id, to: z.id, reason: "파편 1" },
      { from: y.id, to: z.id, reason: "파편 2" },
    ] }));
    expect(r2).toEqual({ merged: 2, renamed: 0, proposed: 0, skipped: [] });
  });

  it("to가 사람 손댄 개념이어도 merge는 자동이다 — 게이트는 사라지는 쪽(from)만 본다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();
    // to는 사람이 정의를 쓰고 잠근 **잘 큐레이션된 정본**이다. 여기에 파편을 못 붙이면 수확이 막힌다 —
    // to는 이 병합으로 아무것도 잃지 않는다(절은 to 우선 규칙으로 그대로 남는다).
    await db.insert(entitySections).values({
      entityKind: "method", entityId: to.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "파편" }] }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [] });
    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status]).toEqual(["merge", "applied"]);
    // to의 잠긴 절은 그대로다(옮겨진 것이 없으니 evidence의 절 키도 비어 있다).
    expect(rev.evidence).toEqual({ paperIds: [], sectionKeys: [], aliasesAdded: ["f", "F"] });
    const [locked] = await db.select().from(entitySections).where(eq(entitySections.entityId, to.id));
    expect([locked.text, locked.actor]).toEqual(["내가 쓴 정의", "user"]);
  });
});

describe("applyCurateDecision — rename·split·discard", () => {
  it("rename 자동 적용: 이름 교체 + 옛 이름을 aliases에 보존 + applied 원장", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "mla", slug: "mla", origin: "auto", aliases: ["mla-old"] }).returning();

    const report = await applyCurateDecision(db, decision({ rename: [
      { id: m.id, name: "Multi-latent Attention (MLA)", aliases: ["MLA", "Multi-latent Attention (MLA)"], reason: "표준 표기" },
    ] }));
    expect(report).toEqual({ merged: 0, renamed: 1, proposed: 0, skipped: [] });

    const [after] = await db.select().from(methods).where(eq(methods.id, m.id));
    expect(after.name).toBe("Multi-latent Attention (MLA)");
    // 옛 이름 → 별칭. LLM이 새 이름을 aliases에 되풀이해도 자기 별칭은 만들지 않는다.
    expect(after.aliases).toEqual(["mla-old", "mla", "MLA"]);

    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status, rev.actor]).toEqual(["rename", "applied", "llm"]);
    expect(rev.before).toEqual({ name: "mla", aliases: ["mla-old"] });
    expect(rev.after).toEqual({ name: "Multi-latent Attention (MLA)", aliases: ["mla-old", "mla", "MLA"] });
    expect(rev.evidence).toEqual({}); // R8 — applied는 빈 evidence(강등 행만 {guard})
  });

  it("이름이 이미 같은 rename은 rename_noop — 원장에 빈 변경을 남기지 않는다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "MLA", slug: "mla", origin: "auto" }).returning();
    const report = await applyCurateDecision(db, decision({ rename: [{ id: m.id, name: "MLA", aliases: [], reason: "그대로" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 0, skipped: [{ id: m.id, why: "rename_noop" }] });
    expect(await db.select().from(methodRevisions)).toHaveLength(0);
  });

  it("split·discard는 사용자 흔적이 없어도 **항상** 제안 — proposed 2행, 개념 행은 무변(K3)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ name: "A", slug: "a", origin: "auto" }).returning();
    const [b] = await db.insert(methods).values({ name: "Titans", slug: "titans", origin: "auto" }).returning();
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2", status: "ready" }).returning();
    await db.insert(paperMethods).values([
      { paperId: p1.id, methodId: a.id, source: "note" }, { paperId: p2.id, methodId: a.id, source: "note" },
    ]);

    const report = await applyCurateDecision(db, decision({
      // R3: paperIds는 파서가 이미 후보의 논문 집합으로 걸러 넘긴 값이다 — 적용기는 다시 검사하지 않고
      // after에 그대로 싣는다(재배분의 실행과 그때의 재검사는 T6 applyProposal의 몫).
      split: [{ id: a.id, into: [{ name: "가", paperIds: [p1.id] }, { name: "나", paperIds: [p2.id] }], reason: "두 뜻" }],
      discard: [{ id: b.id, reason: "논문 고유 이름" }],
    }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 2, skipped: [] });

    const rows = await db.select().from(methodRevisions).orderBy(asc(methodRevisions.action));
    expect(rows.map((r) => [r.action, r.status, r.actor])).toEqual([
      ["discard", "proposed", "llm"],
      ["split", "proposed", "llm"],
    ]);
    expect(rows[1].after).toEqual({ into: [{ name: "가", paperIds: [p1.id] }, { name: "나", paperIds: [p2.id] }] });
    expect(rows[0].before).toEqual({ name: "Titans", status: "active" });
    // R8 — discard의 after는 빈 객체다(폐기라는 사실은 action, 근거는 reason. T6 applyProposal은
    // discard에서 after를 읽지 않는다).
    expect(rows[0].after).toEqual({});
    // 이 두 갈래는 강등이 아니라 **처음부터** 제안이다 — evidence에 guard가 실리면 "사람 손길 때문에
    // 제안이 됐다"는 거짓이 원장에 남는다(T7 제안 카드가 그 값으로 문구를 고른다).
    expect(rows[0].evidence).toEqual({});
    expect(rows[1].evidence).toEqual({});
    // 제안일 뿐 — 개념은 살아 있다.
    expect((await db.select().from(methods).where(eq(methods.id, b.id)))[0].status).toBe("active");
    expect((await db.select().from(methods).where(eq(methods.id, a.id)))[0].name).toBe("A");
  });
});

/**
 * 적용 시점 active 가드(코디네이터 추가 — 묶음 분리 사이클). 회차가 호출 **여러 번**으로 갈리면서
 * 생긴 자리다: 앞 호출(쌍)이 병합해 죽인 개념이 뒤 호출(fresh·recheck)의 카드에 남아 있을 수 있고,
 * 그 카드로 온 rename·split·discard는 **이미 없는 개념**에 대한 결정이다. merge는 `mergeMethod`가
 * 이미 거절하지만(`merge_failed:…`) 나머지 셋에는 문지기가 없어 죽은 개념을 개명하고 원장에
 * applied 행을 남겼다 — 개념 페이지는 그 개명을 영영 보여 주지 않는다(merged는 리다이렉트다).
 */
describe("applyCurateDecision — 적용 시점 active 가드(not_active)", () => {
  it("merged·discarded 개념의 rename·split·discard는 skipped:not_active — 원장 행도 남지 않는다", async () => {
    const db = await createTestDb();
    const [merged] = await db.insert(methods).values({ name: "Merged", slug: "merged-one", origin: "auto", status: "merged" }).returning();
    const [dropped] = await db.insert(methods).values({ name: "Dropped", slug: "dropped-one", origin: "auto", status: "discarded" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: dropped.id, source: "note" });

    const report = await applyCurateDecision(db, decision({
      rename: [{ id: merged.id, name: "새 이름", aliases: [], reason: "표기 정규화" }],
      split: [{ id: dropped.id, into: [{ name: "가", paperIds: [p.id] }, { name: "나", paperIds: [] }], reason: "두 가지" }],
      discard: [{ id: merged.id, reason: "개념이 아니다" }],
    }));

    // discard의 merged는 rename이 이미 집은 id라 round_duplicate가 먼저 걸린다(첫 동작만 — §3.2).
    expect(report.merged + report.renamed + report.proposed).toBe(0);
    expect(report.skipped).toEqual([
      { id: merged.id, why: "not_active" },
      { id: dropped.id, why: "not_active" },
      { id: merged.id, why: "round_duplicate" },
    ]);
    expect(await db.select().from(methodRevisions)).toEqual([]);
    // 죽은 개념의 이름은 그대로다 — 되돌리기가 복원할 좌표(원장 before)가 이 값이다.
    expect((await db.select().from(methods).where(eq(methods.id, merged.id)))[0].name).toBe("Merged");
  });

  it("pending 개념도 자동 경로 밖이다 — active만 통과한다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "Pending", slug: "pending-one", origin: "auto", status: "pending" }).returning();
    const report = await applyCurateDecision(db, decision({ discard: [{ id: m.id, reason: "개념이 아니다" }] }));
    expect(report.skipped).toEqual([{ id: m.id, why: "not_active" }]);
    expect(await db.select().from(methodRevisions)).toEqual([]);
  });
});

describe("applyCurateDecision — 안전장치 4(스펙 §3.2 K5)", () => {
  it("① 사용자가 잠근 절이 있는 from의 merge는 제안 — 병합은 일어나지 않는다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: from.id, source: "note" });
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "합치자" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 1, skipped: [] });
    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status]).toEqual(["merge", "proposed"]);
    expect(rev.evidence).toEqual({ guard: "user_touched" });
    // 강등 행도 applied와 **같은 R8 형상** — T6 applyProposal이 after.to로 재계산 없이 적용한다
    // (강등은 지연이지 다른 동작이 아니다).
    expect(rev.before).toEqual({ fromName: "F", fromSlug: "f", toName: "T" });
    expect(rev.after).toEqual({ to: to.id, toName: "T" });
    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");
    expect(await db.select().from(paperMethods).where(eq(paperMethods.methodId, from.id))).toHaveLength(1);
  });

  it("② 사람이 개명한 개념의 rename은 제안 — 이름은 그대로", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "내가 고친 이름", slug: "m", origin: "auto" }).returning();
    // 픽스처도 R8 형상으로 심는다(rename before/after = {name, aliases}) — 리포에 남는 리터럴이
    // 다음 구현자의 본보기가 된다.
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "user",
      before: { name: "옛", aliases: [] }, after: { name: "내가 고친 이름", aliases: [] },
      reason: "사람이 개명", evidence: {},
    });

    const report = await applyCurateDecision(db, decision({ rename: [{ id: m.id, name: "LLM 이름", aliases: [], reason: "정규화" }] }));
    expect(report).toEqual({ merged: 0, renamed: 0, proposed: 1, skipped: [] });
    expect((await db.select().from(methods).where(eq(methods.id, m.id)))[0].name).toBe("내가 고친 이름");
    const proposed = await db.select().from(methodRevisions).where(eq(methodRevisions.status, "proposed"));
    expect(proposed).toHaveLength(1);
    expect(proposed[0].after).toEqual({ name: "LLM 이름", aliases: ["내가 고친 이름"] });
    expect(proposed[0].evidence).toEqual({ guard: "user_touched" });
  });

  it("③ cwc 개념끼리의 merge는 제안 — CWC 어휘는 우리 것이 아니다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ cwcId: "c1", name: "A", slug: "a" }).returning();
    const [to] = await db.insert(methods).values({ cwcId: "c2", name: "B", slug: "b" }).returning();

    const report = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: to.id, reason: "비슷하다" }] }));
    expect(report.proposed).toBe(1);
    const [rev] = await db.select().from(methodRevisions);
    expect([rev.action, rev.status]).toEqual(["merge", "proposed"]);
    expect(rev.evidence).toEqual({ guard: "cwc_pair" });
    expect((await db.select().from(methods).where(eq(methods.id, from.id)))[0].status).toBe("active");

    // 한쪽이라도 cwc가 아니면 자동이다(강등은 **둘 다** cwc일 때만).
    const [auto] = await db.insert(methods).values({ name: "C", slug: "c", origin: "auto" }).returning();
    const r2 = await applyCurateDecision(db, decision({ merge: [{ from: auto.id, to: to.id, reason: "파편" }] }));
    expect(r2.merged).toBe(1);
  });

  it("④ 같은 개념이 한 회차에 두 동작이면 첫 동작만 — 둘째는 round_duplicate", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();

    const report = await applyCurateDecision(db, decision({
      merge: [{ from: from.id, to: to.id, reason: "첫 동작" }],
      discard: [{ id: from.id, reason: "둘째 동작 — 버려진다" }],
    }));
    expect(report).toEqual({ merged: 1, renamed: 0, proposed: 0, skipped: [{ id: from.id, why: "round_duplicate" }] });
    expect(await db.select().from(methodRevisions)).toHaveLength(1);
  });

  it("같은 강등을 두 회차에 걸쳐 내도 제안 행은 1 — 둘째는 already_proposed(카드가 쌓이지 않는다)", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    const same = decision({ merge: [{ from: from.id, to: to.id, reason: "합치자" }] });

    // 강등 조건(사람 손길)은 사람이 치우기 전까지 바뀌지 않으므로, 큐레이터는 회차마다 같은 판정을
    // 낸다 — 그때마다 행을 쌓으면 /status 제안 카드가 같은 내용으로 한 장씩 늘어난다.
    expect(await applyCurateDecision(db, same)).toEqual({ merged: 0, renamed: 0, proposed: 1, skipped: [] });
    expect(await applyCurateDecision(db, same)).toEqual({
      merged: 0, renamed: 0, proposed: 0, skipped: [{ id: from.id, why: "already_proposed" }],
    });
    expect(await db.select().from(methodRevisions)).toHaveLength(1);

    // 대상이 다르면 같은 제안이 아니다 — 구별자는 (methodId, action, after.to)다.
    const [other] = await db.insert(methods).values({ name: "U", slug: "u", origin: "auto" }).returning();
    const r3 = await applyCurateDecision(db, decision({ merge: [{ from: from.id, to: other.id, reason: "이쪽으로" }] }));
    expect(r3.proposed).toBe(1);
    expect(await db.select().from(methodRevisions)).toHaveLength(2);
  });

  // 최종 리뷰 m3 — [무시]는 "이 제안은 하지 마라"는 사람의 답이다. proposed만 대조하던 구 코드는
  // 다음 회차에 같은 제안을 그대로 다시 냈고(강등 조건은 사람이 치우기 전까지 안 바뀐다), 그래서
  // 카드가 치워도 치워도 돌아왔다.
  it("무시한 제안은 영구 억제 — dismissed 행도 already_proposed로 막는다", async () => {
    const db = await createTestDb();
    const [from] = await db.insert(methods).values({ name: "F", slug: "f", origin: "auto" }).returning();
    const [to] = await db.insert(methods).values({ name: "T", slug: "t", origin: "auto" }).returning();
    await db.insert(entitySections).values({
      entityKind: "method", entityId: from.id, sectionKey: "definition",
      text: "내가 쓴 정의", actor: "user", lockedAt: new Date("2026-09-01T00:00:00Z"),
    });
    const same = decision({ merge: [{ from: from.id, to: to.id, reason: "합치자" }] });

    expect((await applyCurateDecision(db, same)).proposed).toBe(1);
    const [row] = await db.select().from(methodRevisions);
    await db.update(methodRevisions).set({ status: "dismissed" }).where(eq(methodRevisions.id, row.id)); // 사람이 [무시]

    expect(await applyCurateDecision(db, same)).toEqual({
      merged: 0, renamed: 0, proposed: 0, skipped: [{ id: from.id, why: "already_proposed" }],
    });
    expect(await db.select().from(methodRevisions)).toHaveLength(1); // 무시한 카드가 되살아나지 않는다
  });
});
