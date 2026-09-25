/**
 * 개념 층 0049(스펙 §2.2·§3.1·§3.3) — methods 계보 5컬럼·method_embeddings·method_revisions가
 * 실제 DDL로 PGlite에 먹히는가 + 백필 2문이 실제로 값을 채우는가. createTestDb가 drizzle/*.sql을
 * 파일명 정렬로 전량 돌리므로(tests/helpers/db.ts:7-17) 여기가 0049의 실증이다.
 *
 * created_at을 따로 못박는 이유: methods에는 지금까지 생성 시각이 **없었다**(drizzle/0012 CREATE TABLE
 * 확인). T4 후보 선별의 (a)갈래("지난 큐레이션 이후 생긴 개념")가 이 컬럼 하나에 걸려 있어, 이 컬럼이
 * 빠지면 큐레이터는 영영 새 개념을 못 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { eq, sql } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  papers, methods, methodEmbeddings, methodRevisions, curatePairVerdicts, jobRuns, classifyInbox,
  METHOD_REVISION_ACTIONS, METHOD_REVISION_STATUSES, SECTION_KEYS,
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

  it("SECTION_KEYS 4개 — 순서가 곧 개념 페이지의 절 순서다(정의 → 역사 → 쓰임 → 관련)", () => {
    expect([...SECTION_KEYS]).toEqual(["definition", "history", "usage", "related"]);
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
    const [run] = await db.insert(jobRuns).values({ job: "curate", status: "ok", ok: true, summary: { merged: 2 } }).returning();
    expect(run.job).toBe("curate");
  });
});

/**
 * 백필은 **마이그레이션 안에서만** 도는 문장이라 createTestDb(빈 DB) 경로에서는 아무 일도 하지 않는다.
 * 그래서 시드를 심은 뒤 그 문장들만 다시 돌려 계약을 확인한다 — 문장을 테스트에 **복사하지 않고**
 * 파일에서 마커로 뽑는 것이 핵심이다(복사하면 SQL을 고쳐도 테스트는 옛 문장을 계속 통과시킨다).
 */
const BACKFILL_MARK = "backfill(0049)";

async function runBackfill(db: TestDb): Promise<void> {
  const file = fs.readFileSync(path.join(process.cwd(), "drizzle", "0049_concept_layer.sql"), "utf8");
  const stmts = file.split("--> statement-breakpoint").filter((s) => s.includes(BACKFILL_MARK));
  expect(stmts).toHaveLength(2); // 마커가 사라지거나 문장이 늘면 여기서 먼저 깨진다
  for (const s of stmts) await db.execute(sql.raw(s));
}

describe("0049 백필", () => {
  it("promoted 개념은 created_by='user' — cwc 시드는 그대로", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { name: "Mention Promoted", slug: "mention-promoted", origin: "promoted" },
      { name: "CWC Seed", slug: "cwc-seed", origin: "cwc" },
    ]);
    await runBackfill(db);
    const rows = await db.select().from(methods).orderBy(methods.slug);
    expect(rows.map((r) => [r.slug, r.createdBy])).toEqual([
      ["cwc-seed", "cwc"], ["mention-promoted", "user"],
    ]);
  });

  it("first_paper_id = 그 slug의 인박스 approved 행 중 **최초**(created_at) paperId", async () => {
    const db = await createTestDb();
    const [first] = await db.insert(papers).values({ title: "먼저 나온 논문" }).returning();
    const [later] = await db.insert(papers).values({ title: "나중 논문" }).returning();
    const [other] = await db.insert(papers).values({ title: "거절된 제안의 논문" }).returning();
    const [m] = await db.insert(methods).values({ name: "RAG", slug: "rag", origin: "promoted" }).returning();
    // 삽입 순서를 일부러 뒤집는다 — 판정 축이 created_at임을 못박는다(행 순서가 아니다).
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", createdAt: new Date("2026-03-01T00:00:00Z"),
        payload: { paperId: later.id, slug: "rag", reason: "r2", quotes: [], isNew: true } },
      { kind: "note_concept_link", status: "approved", createdAt: new Date("2026-02-01T00:00:00Z"),
        payload: { paperId: first.id, slug: "rag", reason: "r1", quotes: ["근거"], isNew: true } },
      // rejected는 계보가 아니다(승인되지 않은 제안은 그 개념을 만들지 않았다).
      { kind: "note_concept_link", status: "rejected", createdAt: new Date("2026-01-01T00:00:00Z"),
        payload: { paperId: other.id, slug: "rag", reason: "r0", quotes: [], isNew: true } },
      // 다른 채널은 개념 계보가 아니다.
      { kind: "note_task_link", status: "approved", createdAt: new Date("2026-01-02T00:00:00Z"),
        payload: { paperId: other.id, slug: "rag", reason: "r0", quotes: [], isNew: true } },
    ]);

    await runBackfill(db);

    const [after] = await db.select().from(methods).where(eq(methods.id, m.id));
    expect(after.firstPaperId).toBe(first.id);
  });

  it("payload가 쓰레기거나 논문이 사라진 행은 건너뛴다(마이그레이션이 던지면 실DB 적용이 멈춘다)", async () => {
    const db = await createTestDb();
    const [gone] = await db.insert(papers).values({ title: "지워질 논문" }).returning();
    await db.insert(methods).values({ name: "Ghost", slug: "ghost", origin: "promoted" });
    await db.insert(methods).values({ name: "NoRow", slug: "no-row", origin: "cwc" });
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", payload: { paperId: "논문이-아님", slug: "ghost" } },
      { kind: "note_concept_link", status: "approved", payload: { slug: "ghost" } },           // paperId 없음
      { kind: "note_concept_link", status: "approved", payload: { paperId: gone.id } },        // slug 없음
      { kind: "note_concept_link", status: "approved", payload: { paperId: gone.id, slug: "ghost" } },
      // approvedAs가 객체가 아니면(문자열·null) 교정 slug 추출이 **던지지 않고** null로 착지해야 한다 —
      // 던지면 마이그레이션 전체가 멈춘다. COALESCE가 payload.slug로 떨어진다.
      { kind: "note_concept_link", status: "approved", payload: { paperId: gone.id, slug: "ghost", approvedAs: "문자열" } },
    ]);
    await db.delete(papers).where(eq(papers.id, gone.id)); // 삭제된 논문을 가리키는 행

    await expect(runBackfill(db)).resolves.toBeUndefined();

    const rows = await db.select().from(methods).orderBy(methods.slug);
    expect(rows.every((r) => r.firstPaperId === null)).toBe(true);
    expect(rows.map((r) => r.createdBy)).toEqual(["ghost", "no-row"].map((s) => (s === "ghost" ? "user" : "cwc")));
  });

  /**
   * 교정 승인(E-1) — 사람이 카드의 slug를 고쳐 승인하면 실제로 만들어진 개념은 `payload.approvedAs.slug`
   * 쪽이고 `payload.slug`는 LLM이 처음 낸(버려진) 제안이다. 선례(09-25 은퇴한 승인분 백필
   * corpus/backfill-link-quotes)가 같은 우선순위를 썼다: `payload.approvedAs?.slug ?? payload.slug`.
   * 이 우선순위가 없으면 교정된 카드가 **엉뚱한 개념**에 계보를 건다 — 그게 이 테스트의 부정 단언이다.
   */
  it("slug는 approvedAs를 먼저 본다 — 교정 승인은 교정된 개념에만 계보를 건다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "교정 승인된 카드의 논문" }).returning();
    await db.insert(methods).values([
      { name: "Wrong", slug: "wrong-slug", origin: "promoted" },      // LLM이 처음 낸 제안 — 계보가 가면 안 된다
      { name: "Corrected", slug: "corrected", origin: "promoted" },   // 사람이 고른 진짜 개념
    ]);
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "approved",
      payload: { paperId: p.id, slug: "wrong-slug", approvedAs: { slug: "corrected" }, reason: "r", quotes: [] },
    });

    await runBackfill(db);

    const rows = await db.select().from(methods).orderBy(methods.slug);
    expect(rows.map((r) => [r.slug, r.firstPaperId])).toEqual([
      ["corrected", p.id], ["wrong-slug", null],
    ]);
  });

  /**
   * CWC 시드 개념은 인박스가 만든 것이 아니다 — 같은 slug의 승인 카드가 있어도 그것은 **링크**의 근거지
   * 생성의 근거가 아니므로 계보는 null이 사실이다(지어내지 않는다). 그래서 백필 ②는 origin='cwc'를 뺀다.
   */
  it("CWC 시드(origin='cwc')는 승인 카드가 있어도 계보가 비어 있다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "시드 개념을 언급한 논문" }).returning();
    const [seed] = await db.insert(methods).values({ name: "Attention", slug: "attention", origin: "cwc" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "approved",
      payload: { paperId: p.id, slug: "attention", reason: "r", quotes: [], isNew: false },
    });

    await runBackfill(db);

    const [after] = await db.select().from(methods).where(eq(methods.id, seed.id));
    expect(after.firstPaperId).toBeNull();
    expect(after.createdBy).toBe("cwc");
  });
});

/**
 * 0050(큐레이터 묶음 분리) — 쌍 "다르다" 기억(`curate_pair_verdicts`)과 카드 노출 기록
 * (`methods.curated_at`). 둘 다 **굶김 방지**의 재료다: 판정이 남지 않으면 같은 쌍이 매주
 * 상한을 먹고(그 뒤의 새 개념·단일이 영영 못 들어온다), 노출 기록이 없으면 "이번 주에 카드에
 * 못 실린 새 개념"이 다음 주엔 fresh가 아니게 되어 조용히 사라진다.
 */
describe("큐레이터 묶음 분리(0050)", () => {
  it("methods.curated_at은 기본 null — '아직 한 번도 카드에 안 실렸다'가 fresh의 정의다", async () => {
    const db = await createTestDb();
    const [m] = await db.insert(methods).values({ name: "LoRA", slug: "lora" }).returning();
    expect(m.curatedAt).toBeNull();
    const when = new Date("2026-09-21T00:00:00Z");
    await db.update(methods).set({ curatedAt: when }).where(eq(methods.id, m.id));
    const [after] = await db.select().from(methods).where(eq(methods.id, m.id));
    expect(after.curatedAt).toEqual(when);
  });

  it("쌍 판정은 (a_id,b_id) 한 행 — 같은 쌍을 두 번 쌓지 않는다(pk)", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    const [b] = await db.insert(methods).values({ name: "B", slug: "b" }).returning();
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    const [row] = await db.insert(curatePairVerdicts).values({
      aId: lo, bId: hi, textHashA: "ha", textHashB: "hb", verdict: "distinct",
    }).returning();
    expect(row.verdict).toBe("distinct");
    expect(row.createdAt).toBeInstanceOf(Date);
    await expect(
      db.insert(curatePairVerdicts).values({ aId: lo, bId: hi, textHashA: "ha2", textHashB: "hb2", verdict: "distinct" }),
    ).rejects.toThrow();
  });

  it("개념이 사라지면 그 쌍 판정도 사라진다(cascade) — 죽은 개념의 '다르다'가 남아 있을 이유가 없다", async () => {
    const db = await createTestDb();
    const [a] = await db.insert(methods).values({ name: "A", slug: "a" }).returning();
    const [b] = await db.insert(methods).values({ name: "B", slug: "b" }).returning();
    const [lo, hi] = a.id < b.id ? [a.id, b.id] : [b.id, a.id];
    await db.insert(curatePairVerdicts).values({ aId: lo, bId: hi, textHashA: "ha", textHashB: "hb", verdict: "distinct" });
    await db.delete(methods).where(eq(methods.id, a.id));
    expect(await db.select().from(curatePairVerdicts)).toEqual([]);
  });
});
