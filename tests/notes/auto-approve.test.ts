/**
 * 새 개념 자동 승인 3갈래(개념 층 §2.1·K2) — 인박스 pending 대기를 없앤 대신 인박스 행이
 * **계보 원장**이 된다(status만 갈리고 reason·quotes·paperId는 보존). 여기서 고정하는 것은
 * 3갈래의 경계다: ① 논문 고유 이름 → rejected(rejectReason "paper_name") ② Jaccard 1위가
 * AUTO_FOLD_MIN_SCORE 이상 → 기존 개념으로 fold ③ 그 밖 → origin "auto" 생성.
 * 인입 루프와의 배선(재상정 가드·같은 배치 어휘 편입)은 tests/notes/ingest-note.test.ts가 맡는다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, methods, paperMethods, classifyInbox } from "@/db/schema";
import { AUTO_FOLD_MIN_SCORE, autoApproveConcept, loadActiveConcepts } from "@/notes/auto-approve";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const seedPaper = async (title: string | null) =>
  (await db.insert(papers).values({ title, status: "ready" }).returning())[0];

describe("auto-approve", () => {
  it("① 논문 고유 이름 제안은 rejected 원장만 남기고 개념도 링크도 만들지 않는다", async () => {
    const p = await seedPaper("DeepSeek-V3 Technical Report");
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "DeepSeek-V3 Technical Report", slug: "deepseek-v3",
      reason: "논문 이름", quotes: ["DeepSeek-V3"], existing: [],
    });
    expect(out).toEqual({ kind: "rejected_paper_name" });
    expect(await db.select().from(methods)).toHaveLength(0); // 카탈로그 오염 차단(되돌리려면 merge가 필요하다)
    expect(await db.select().from(paperMethods)).toHaveLength(0);
    const [row] = await db.select().from(classifyInbox);
    expect(row.kind).toBe("note_concept_link");
    expect(row.status).toBe("rejected");
    // 계보 원장 — 사유·인용·논문이 보존된다(다음 회차 재상정 가드의 기억이기도 하다).
    expect(row.payload).toMatchObject({
      paperId: p.id, slug: "deepseek-v3", reason: "논문 이름", quotes: ["DeepSeek-V3"],
      isNew: true, rejectReason: "paper_name",
    });
  });

  it("② Jaccard 1위가 문턱 이상이면 새 개념을 만들지 않고 기존 개념에 링크한다(payload.foldedInto)", async () => {
    const p = await seedPaper("P");
    const [m] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation" })
      .returning();
    const existing = await loadActiveConcepts(db);
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
      reason: "같은 것의 표기 변형", quotes: ["RAG"], existing,
    });
    expect(out).toEqual({ kind: "folded", methodId: m.id, score: 0.75, ledgered: true }); // {r,a,g,rag} ∩ {r,a,g} = 3/4
    expect(await db.select().from(methods)).toHaveLength(1); // 파편이 생기지 않는다
    const [link] = await db.select().from(paperMethods);
    expect(link.methodId).toBe(m.id);
    expect(link.source).toBe("note_auto");
    expect(link.quotes).toEqual(["RAG"]);
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("approved");
    expect(row.payload).toMatchObject({
      slug: "retrieval-augmented-generation-rag", // 원 제안 slug는 보존된다(계보)
      foldedInto: { slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation", score: 0.75 },
      approvedAs: { slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation" },
    });
  });

  it("② 문턱은 이상(≥) — 정확히 0.6이면 접는다", async () => {
    const p = await seedPaper("P");
    const [m] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Sparse Mixture of Experts", slug: "sparse-mixture-of-experts" })
      .returning();
    const existing = await loadActiveConcepts(db);
    // {mixture,of,experts,routing} ∩ {sparse,mixture,of,experts} = 3, 합집합 5 → 정확히 0.6
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "mixture-of-experts-routing", reason: "r", quotes: ["q"], existing,
    });
    expect(out).toEqual({ kind: "folded", methodId: m.id, score: AUTO_FOLD_MIN_SCORE, ledgered: true });
  });

  it("② 문턱 미만은 접지 않고 새 개념을 만든다(일반어 한 토큰 공유는 접기 근거가 못 된다)", async () => {
    const p = await seedPaper("P");
    await db.insert(methods).values({ cwcId: "m1", name: "Contrastive Learning", slug: "contrastive-learning" });
    const existing = await loadActiveConcepts(db);
    // {curriculum,learning} ∩ {contrastive,learning} = 1/3 — 오접기는 카탈로그에 영구히 남는다.
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "curriculum-learning", reason: "r", quotes: ["q"], existing,
    });
    expect(out.kind).toBe("created");
    expect((await db.select().from(methods)).map((m) => m.slug).sort())
      .toEqual(["contrastive-learning", "curriculum-learning"]);
  });

  it("② fold 대상이 그 사이 active가 아니게 됐으면 접지 않고 ③ 생성으로 내려간다", async () => {
    const p = await seedPaper("P");
    // existing은 호출자가 넘긴 **스냅숏**이다 — 그 사이 병합됐으면 dead pointer라 fold 대상이 못 된다.
    await db.insert(methods).values({
      name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation",
      origin: "promoted", status: "merged",
    });
    const stale = [{ slug: "retrieval-augmented-generation", name: "Retrieval Augmented Generation", aliases: [] as string[] }];
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
      reason: "r", quotes: ["q"], existing: stale,
    });
    expect(out.kind).toBe("created");
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("approved");
    expect(row.payload).not.toHaveProperty("foldedInto");
  });

  // 코디네이터 판정 R14 — fold 멱등. 재상정 가드(seen, ingest-note.ts §5d)는 pending·rejected 원장만
  // 보고, fold는 **접힌 대상의 slug**로 링크가 가 linkedEntitySlugs도 원 제안 slug를 못 잡는다(생성·
  // 거절 갈래는 각각 링크 존재·rejected 기억이 재상정을 막는데 fold만 못 막는다). 그 결과
  // SUGGEST_PROMPT_VERSION 재실행마다 같은 논문·같은 제안 slug가 다시 fold되어 원장 행이 무한히
  // 쌓인다 — 이 테스트가 그 회귀를 막는다.
  it("같은 논문·같은 slug 재실행 시 원장 행이 늘지 않는다(R14 — fold 멱등)", async () => {
    const p = await seedPaper("P");
    const [m] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation" })
      .returning();
    const existing = await loadActiveConcepts(db);
    const input = {
      paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
      reason: "같은 것의 표기 변형", quotes: ["RAG"], existing,
    };
    // 1회차 — 평범한 fold(맨 위 첫 ② 테스트와 동형 입력).
    const first = await autoApproveConcept(db, input);
    expect(first).toEqual({ kind: "folded", methodId: m.id, score: 0.75, ledgered: true }); // 원장 1행을 썼다
    expect(await db.select().from(classifyInbox)).toHaveLength(1);
    // 2회차 — 같은 논문·같은 제안 slug·같은 existing 스냅숏으로 재호출(재상정 시뮬레이션). 결과는
    // 재현되어야 하되 원장 행도 링크도 더 늘면 안 된다.
    const second = await autoApproveConcept(db, input);
    expect(second).toEqual({ kind: "folded", methodId: m.id, score: 0.75, ledgered: false }); // 되읽기 — 쓴 행이 없다
    expect(await db.select().from(classifyInbox)).toHaveLength(1); // 원장 행이 늘지 않는다
    const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
    expect(links).toHaveLength(1); // 링크도 중복되지 않는다
  });

  // 최종 리뷰 m1 — R14 재현은 원장만 보고 "folded"를 돌려줬다. 그 사이 사람이 개념 페이지에서
  // [자동 링크 빼기](§5)로 그 링크를 뺐으면 재현은 "아직 접혀 있다"는 거짓을 말하고(호출부는 그 말을
  // 믿고 아무것도 더 하지 않는다), 그 논문의 이 제안은 재실행마다 조용히 사라진다. 링크가 없으면
  // 재현을 포기하되 **그 개념으로 다시 접지도 않는다**(사람이 뺀 링크를 되살리는 셈이므로).
  it("R14 재현은 그 링크가 살아 있을 때만 — 사람이 뺐으면 그 개념을 빼고 새로 판정한다", async () => {
    const p = await seedPaper("P");
    const [m] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Retrieval Augmented Generation", slug: "retrieval-augmented-generation" })
      .returning();
    const existing = await loadActiveConcepts(db);
    const input = {
      paperId: p.id, paperTitle: "P", slug: "retrieval-augmented-generation-rag",
      reason: "같은 것의 표기 변형", quotes: ["RAG"], existing,
    };
    expect(await autoApproveConcept(db, input)).toEqual({ kind: "folded", methodId: m.id, score: 0.75, ledgered: true });
    // 사람이 개념 페이지에서 자동 링크를 뺐다.
    await db.delete(paperMethods).where(and(eq(paperMethods.paperId, p.id), eq(paperMethods.methodId, m.id)));

    const again = await autoApproveConcept(db, input);
    expect(again.kind).toBe("created"); // 접지 않고 원 제안 slug로 새로 만든다(③)
    expect((await db.select().from(methods)).map((x) => x.slug).sort())
      .toEqual(["retrieval-augmented-generation", "retrieval-augmented-generation-rag"]);
    // 사람이 뺀 링크는 되살아나지 않았다 — 새 개념 쪽으로만 붙는다.
    const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
    expect(links).toHaveLength(1);
    expect(links[0].methodId).not.toBe(m.id);
  });

  it("③ 그 밖의 새 개념은 origin auto로 생성하고 note_auto 링크 + approved 원장", async () => {
    const p = await seedPaper("A Study of Curriculum");
    const existing = [{ slug: "contrastive-learning", name: "Contrastive Learning", aliases: [] as string[] }];
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "A Study of Curriculum", slug: "curriculum-learning",
      reason: "핵심 개념", quotes: ["curriculum learning"], existing,
    });
    expect(out.kind).toBe("created");
    const [m] = await db.select().from(methods).where(eq(methods.slug, "curriculum-learning"));
    expect(m.name).toBe("Curriculum Learning"); // labelFromSlug — 승인 경로와 같은 표시명 관례
    expect(m.origin).toBe("auto");
    expect(m.status).toBe("active");
    // 계보 컬럼(§2.2) — "누가·어느 논문에서·왜" 생겼는지가 행 자체에 남는다.
    expect(m.createdBy).toBe("auto");
    expect(m.firstPaperId).toBe(p.id);
    expect(m.createdReason).toBe("핵심 개념");
    const [link] = await db.select().from(paperMethods);
    expect(link.methodId).toBe(m.id);
    expect(link.source).toBe("note_auto"); // 개념 페이지 [자동 링크 빼기](T3 unlink)의 대상 집합
    expect(link.quotes).toEqual(["curriculum learning"]);
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("approved");
    // approvedAs는 감사 기록이자 계보 좌표다(소비처는 approvedAs.slug ?? slug로 링크를 찾는다).
    expect(row.payload).toMatchObject({ approvedAs: { slug: "curriculum-learning", name: "Curriculum Learning" } });
  });

  it("quotes가 비면 링크 quotes는 []가 아니라 null(빈 배열이 이후 재충전을 막지 않게)", async () => {
    const p = await seedPaper("P");
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "speculative-decoding", reason: "r", quotes: [], existing: [],
    });
    expect(out.kind).toBe("created");
    const [link] = await db.select().from(paperMethods);
    expect(link.quotes).toBeNull();
  });

  // 최종 리뷰 M3 — 구 설계는 비active 점유를 **전부** pending 원장 한 행으로 넘겼는데, 개념 채널은
  // 이미 사람 대기열을 떠나(§2.1) 그 카드를 받을 화면이 없다: 아무도 안 보는 행이 남고 재상정
  // 가드가 다음 회차를 막아 그 논문의 그 개념은 영영 링크 없이 끝났다. 이제 점유자의 상태로 갈린다.
  it("slug를 merged 개념이 점유하면 merged_into_id를 따라 살아 있는 흡수처로 fold한다", async () => {
    const p = await seedPaper("P");
    const [heir] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Mixture of Experts", slug: "mixture-of-experts" }).returning();
    await db.insert(methods).values({
      name: "Dead", slug: "ghost-concept", origin: "promoted", status: "merged", mergedIntoId: heir.id,
    });

    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "ghost-concept", reason: "r", quotes: ["q"], existing: [],
    });
    // 점수는 1 — 제안 slug와 점유 개념의 slug가 글자 그대로 같다(SLUG_TAKEN_FOLD_SCORE).
    expect(out).toEqual({ kind: "folded", methodId: heir.id, score: 1, ledgered: true });
    const [link] = await db.select().from(paperMethods);
    expect(link.methodId).toBe(heir.id);
    expect(link.source).toBe("note_auto");
    expect(link.quotes).toEqual(["q"]);
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("approved");
    expect(row.payload).toMatchObject({
      slug: "ghost-concept", // 원 제안 slug는 보존된다(계보)
      foldedInto: { slug: "mixture-of-experts", name: "Mixture of Experts", score: 1 },
      approvedAs: { slug: "mixture-of-experts", name: "Mixture of Experts" },
    });
    expect(await db.select().from(methods)).toHaveLength(2); // 파편이 생기지 않는다
  });

  it("병합의 병합(A→B→C)도 사슬 끝의 활성 개념까지 따라간다", async () => {
    const p = await seedPaper("P");
    const [c] = await db.insert(methods).values({ cwcId: "m1", name: "C", slug: "c" }).returning();
    const [b] = await db.insert(methods)
      .values({ name: "B", slug: "b", origin: "auto", status: "merged", mergedIntoId: c.id }).returning();
    await db.insert(methods)
      .values({ name: "A", slug: "a", origin: "auto", status: "merged", mergedIntoId: b.id });

    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "a", reason: "r", quotes: ["q"], existing: [],
    });
    expect(out).toEqual({ kind: "folded", methodId: c.id, score: 1, ledgered: true });
  });

  it("slug를 discarded 개념이 점유하면 링크 없이 rejected 원장(rejectReason slug_taken)", async () => {
    const p = await seedPaper("P");
    await db.insert(methods).values({ name: "Gone", slug: "gone-concept", origin: "auto", status: "discarded" });
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "gone-concept", reason: "r", quotes: ["q"], existing: [],
    });
    expect(out).toEqual({ kind: "rejected_slug_taken" });
    const [row] = await db.select().from(classifyInbox);
    // 사람이 카탈로그에서 내린 이름이다 — 되살리지 않고, 이 행이 다음 회차 재상정 가드의 기억이 된다.
    expect(row.status).toBe("rejected");
    expect(row.payload).toMatchObject({ paperId: p.id, slug: "gone-concept", rejectReason: "slug_taken" });
    expect(await db.select().from(paperMethods)).toHaveLength(0);
    expect((await db.select().from(methods)).every((m) => m.status === "discarded")).toBe(true); // 폐기 번복 없음
  });

  it("예약 slug(proposals — /concepts/proposals 정적 경로)는 점유된 slug와 같은 갈래 — 개념 없이 rejected slug_taken", async () => {
    const p = await seedPaper("P");
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "proposals", reason: "r", quotes: ["q"], existing: [],
    });
    expect(out).toEqual({ kind: "rejected_slug_taken" });
    expect(await db.select().from(methods)).toHaveLength(0); // 만들었다면 그 개념 페이지는 정적 경로에 가려진다
    expect(await db.select().from(paperMethods)).toHaveLength(0);
    const [row] = await db.select().from(classifyInbox);
    expect(row.payload).toMatchObject({ slug: "proposals", rejectReason: "slug_taken" });
  });

  it("merged 점유인데 흡수처가 그 사이 폐기됐으면 되살릴 곳이 없다 — rejected", async () => {
    const p = await seedPaper("P");
    const [dead] = await db.insert(methods)
      .values({ name: "DeadHeir", slug: "dead-heir", origin: "auto", status: "discarded" }).returning();
    await db.insert(methods).values({
      name: "Ghost", slug: "ghost-concept", origin: "promoted", status: "merged", mergedIntoId: dead.id,
    });
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "ghost-concept", reason: "r", quotes: ["q"], existing: [],
    });
    expect(out).toEqual({ kind: "rejected_slug_taken" });
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });

  it("loadActiveConcepts는 active만 slug 순으로 싣는다(fold 대조 어휘 = dedup 어휘와 같은 집합)", async () => {
    await db.insert(methods).values([
      { cwcId: "c1", name: "Attention", slug: "attention" },
      { name: "Dead", slug: "dead-concept", origin: "promoted", status: "merged" },
    ]);
    expect((await loadActiveConcepts(db)).map((m) => m.slug)).toEqual(["attention"]);
  });

  it("AUTO_FOLD_MIN_SCORE는 0.6(정본 — 스펙 §2.1)", () => {
    expect(AUTO_FOLD_MIN_SCORE).toBe(0.6);
  });
});
