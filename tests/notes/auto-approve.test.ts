/**
 * 새 개념 자동 승인 3갈래(개념 층 §2.1·K2) — 인박스 pending 대기를 없앤 대신 인박스 행이
 * **계보 원장**이 된다(status만 갈리고 reason·quotes·paperId는 보존). 여기서 고정하는 것은
 * 3갈래의 경계다: ① 논문 고유 이름 → rejected(rejectReason "paper_name") ② Jaccard 1위가
 * AUTO_FOLD_MIN_SCORE 이상 → 기존 개념으로 fold ③ 그 밖 → origin "auto" 생성.
 * 인입 루프와의 배선(재상정 가드·같은 배치 어휘 편입)은 tests/notes/ingest-note.test.ts가 맡는다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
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
    // approvedAs는 감사 기록이자 백필 좌표다(corpus/backfill-link-quotes.ts는 approvedAs.slug ?? slug로 링크를 찾는다).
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

  it("slug를 비active 행이 점유하면 생성도 fold도 못 한다 — pending 원장으로 사람에게 넘긴다", async () => {
    const p = await seedPaper("P");
    await db.insert(methods).values({ name: "Dead", slug: "ghost-concept", origin: "promoted", status: "merged" });
    const out = await autoApproveConcept(db, {
      paperId: p.id, paperTitle: "P", slug: "ghost-concept", reason: "r", quotes: ["q"], existing: [],
    });
    expect(out).toEqual({ kind: "skipped", why: "slug_taken" });
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("pending"); // 죽은 포인터를 자동으로 되살리지 않는다 — 다음 회차는 재상정 가드가 막는다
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
