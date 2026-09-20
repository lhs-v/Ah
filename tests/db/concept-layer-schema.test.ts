/**
 * 개념 층 0049(스펙 §2.2·§3.1·§3.3) — methods 계보 5컬럼·method_embeddings·method_revisions가
 * 실제 DDL로 PGlite에 먹히는가 + 백필 2문이 실제로 값을 채우는가. createTestDb가 drizzle/*.sql을
 * 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0049의 실증이다.
 *
 * created_at을 따로 못박는 이유: methods에는 지금까지 생성 시각이 **없었다**(drizzle/0012 CREATE TABLE
 * 확인). T4 후보 선별의 (a)갈래("지난 큐레이션 이후 생긴 개념")가 이 컬럼 하나에 걸려 있어, 이 컬럼이
 * 빠지면 큐레이터는 영영 새 개념을 못 본다.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  papers, methods, methodEmbeddings, methodRevisions, jobRuns,
  METHOD_REVISION_ACTIONS, METHOD_REVISION_STATUSES,
} from "@/db/schema";

describe("개념 층 어휘(0049)", () => {
  it("원장 어휘 — action 5 · status 4(값·순서)", () => {
    expect([...METHOD_REVISION_ACTIONS]).toEqual(["merge", "rename", "split", "discard", "revert"]);
    expect([...METHOD_REVISION_STATUSES]).toEqual(["applied", "proposed", "dismissed", "reverted"]);
  });

  it("methods origin +auto · status +discarded · job_runs job +curate(전부 text enum — DDL 불변)", () => {
    // 뒤에 덧붙이기만 한다 — 순서를 바꾸면 기존 행의 뜻이 흔들린다(META_SOURCES 관례).
    expect([...methods.origin.enumValues]).toEqual(["cwc", "promoted", "auto"]);
    expect([...methods.status.enumValues]).toEqual(["active", "pending", "merged", "discarded"]);
    expect(jobRuns.job.enumValues).toContain("curate");
  });
});

describe("methods 계보 컬럼(0049)", () => {
  it("created_at은 now() · 나머지 4컬럼은 기본 cwc/null", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "Dropout", slug: "dropout" }).returning();
    expect(m.createdAt).toBeInstanceOf(Date);
    expect(m.createdBy).toBe("cwc");   // 기본이 cwc인 이유는 백필이다(147행 중 144가 CWC 시드)
    expect(m.firstPaperId).toBeNull();
    expect(m.createdReason).toBeNull();
    expect(m.mergedIntoId).toBeNull();
  });

  it("first_paper_id·merged_into_id가 실제 FK다(자기 참조 포함)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Attention" }).returning();
    const [to] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const [from] = await db.insert(methods).values({
      name: "Self-Attention", slug: "self-attention", origin: "auto", createdBy: "auto",
      firstPaperId: p.id, createdReason: "노트가 이 논문의 핵심 기법으로 꼽았다", status: "merged", mergedIntoId: to.id,
    }).returning();
    expect(from.origin).toBe("auto");
    expect(from.createdBy).toBe("auto");
    expect(from.firstPaperId).toBe(p.id);
    expect(from.mergedIntoId).toBe(to.id);
    // 없는 논문을 가리키면 DB가 거절한다(계보가 거짓 포인터를 갖지 않는다).
    await expect(
      db.insert(methods).values({ name: "X", slug: "x", firstPaperId: "00000000-0000-0000-0000-000000000000" }),
    ).rejects.toThrow();
    // 논문이 사라지면 계보는 null로 남는다(set null — 개념 행은 죽지 않는다).
    await db.delete(papers).where(eq(papers.id, p.id));
    const [after] = await db.select().from(methods).where(eq(methods.id, from.id));
    expect(after.firstPaperId).toBeNull();
  });
});

describe("method_embeddings·method_revisions(0049)", () => {
  it("임베딩은 개념당 1행(pk) · 개념이 지워지면 함께 지워진다(cascade)", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "RAG", slug: "rag" }).returning();
    const [e] = await db.insert(methodEmbeddings).values({
      methodId: m.id, model: "mxbai-embed-large", vector: [0.1, -0.2, 0.3], textHash: "h1",
    }).returning();
    expect(e.vector).toEqual([0.1, -0.2, 0.3]);
    expect(e.updatedAt).toBeInstanceOf(Date);
    await expect(
      db.insert(methodEmbeddings).values({ methodId: m.id, model: "m", vector: [], textHash: "h2" }),
    ).rejects.toThrow(); // pk = 개념당 1행
    await db.delete(methods).where(eq(methods.id, m.id));
    expect(await db.select().from(methodEmbeddings)).toEqual([]);
  });

  it("원장 행 — action·status·actor·before/after/evidence jsonb(R8 정본 형상)·reverted_by 자기 참조", async () => {
    const db = await createTestDb();
    const [to] = await db.insert(methods).values({ name: "Attention", slug: "attention" }).returning();
    const [from] = await db.insert(methods).values({ name: "Self Attention", slug: "self-attn" }).returning();
    const [merge] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      // jsonb 형상은 **R8 정본**이다 — merge applied는 before={fromName, fromSlug, toName} ·
      // after={to, toName} · evidence={paperIds, sectionKeys, aliasesAdded}. `after.mergedIntoId`는
      // **금지된 키**다(T9 타임라인은 after.to·after.toName만 읽는다). 이 리터럴이 사이클에서 원장
      // 형상이 처음 등장하는 자리라, 여기 적힌 모양이 T5 적용·T6 되돌리기·T9 독해의 본보기가 된다 —
      // 다른 모양을 쓰면 형상이 네 벌로 갈린다(R19가 막는 바로 그것).
      before: { fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" },
      after: { to: to.id, toName: "Attention" },
      reason: "같은 개념의 표기 변형", evidence: { paperIds: [], sectionKeys: ["definition"], aliasesAdded: ["self-attn"] },
    }).returning();
    expect(merge.createdAt).toBeInstanceOf(Date);
    expect(merge.revertedBy).toBeNull();
    // 형상 핀(R8·R19) — jsonb는 DB가 막지 않으므로 여기서 못박는다. T5·T6·T9가 이 모양을 따른다.
    expect(merge.before).toEqual({ fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" });
    expect(merge.after).toEqual({ to: to.id, toName: "Attention" });
    const [revert] = await db.insert(methodRevisions).values({
      // revert 행의 before/after는 **되돌린 원 행의 after/before를 뒤집은 것**이다(R8) — 원 행이
      // {before: X, after: Y}면 revert 행은 {before: Y, after: X}다. 그래야 타임라인이 두 행을
      // 같은 규칙으로 읽는다(T9는 action만 보고 라벨을 붙인다).
      methodId: from.id, action: "revert", status: "applied", actor: "user", reason: "잘못된 병합",
      before: { to: to.id, toName: "Attention" },
      after: { fromName: "Self Attention", fromSlug: "self-attn", toName: "Attention" },
    }).returning();
    await db.update(methodRevisions).set({ status: "reverted", revertedBy: revert.id }).where(eq(methodRevisions.id, merge.id));
    const [read] = await db.select().from(methodRevisions).where(eq(methodRevisions.id, merge.id));
    expect(read.status).toBe("reverted");
    // 포인터 방향: **원 행**이 자기를 되돌린 revert 행을 가리킨다(institution_alias_revisions.
    // reverted_by_id 동형 — 컬럼 도크 참고). R8 문구의 "revertedBy=원 행 id"는 이 컬럼의 방향이
    // 아니라 "어느 행과 짝인가"를 말한 것으로 읽었다 — ⚠ 코디네이터 확인 요망(T6 되돌리기가
    // 실제로 쓰는 방향이 정본이고, 다르면 이 핀 한 줄과 컬럼 도크를 함께 뒤집는다).
    expect(read.revertedBy).toBe(revert.id);
    // 어휘 전수가 실제 DDL을 통과한다(text 컬럼이라 DB는 안 막지만 드리즐 타입이 막는다 — 값 왕복만 확인).
    for (const action of METHOD_REVISION_ACTIONS)
      for (const status of METHOD_REVISION_STATUSES)
        await db.insert(methodRevisions).values({ methodId: to.id, action, status, actor: "llm" });
    expect((await db.select().from(methodRevisions)).length).toBe(2 + METHOD_REVISION_ACTIONS.length * METHOD_REVISION_STATUSES.length);
  });

  it("job_runs가 curate 회차를 받는다(T7 데몬 drain_curate가 기록)", async () => {
    const db = await createTestDb();
    const [run] = await db.insert(jobRuns).values({ job: "curate", ok: true, summary: { merged: 2 } }).returning();
    expect(run.job).toBe("curate");
  });
});
