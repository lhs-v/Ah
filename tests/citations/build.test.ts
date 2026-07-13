import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { buildCitationsForCorpus, surnameFromName } from "@/citations/build";
import { rebuildAllEdges } from "@/graph/edges";
import { loadGraph2 } from "@/graph/query2";
import { papers, citations, citationMentions, paperReferences, authors, paperAuthors, edges } from "@/db/schema";
import { eq, and } from "drizzle-orm";

const A = "11111111-1111-1111-1111-111111111111"; // 신논문 (인용자)
const B = "22222222-2222-2222-2222-222222222222"; // 구논문 (피인용)
const bodyA = [
  "1 Introduction",
  "Prior art exists.",
  "3 Method",
  "We adopt the attention of [2]. It scales.",
  "References",
  "[1] Someone. Other work. 2015.",
  "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
].join("\n");

describe("surnameFromName — 다어절 성(입자) 도출 (인계 1)", () => {
  it("소문자 입자가 선행하면 입자부터 끝까지 조인한다", () => {
    expect(surnameFromName("Laurens van der Maaten")).toBe("van der Maaten");
  });
  it("일반 이름은 마지막 토큰", () => {
    expect(surnameFromName("Ilya Sutskever")).toBe("Sutskever");
    expect(surnameFromName("I. Sutskever")).toBe("Sutskever");
  });
});

describe("buildCitationsForCorpus — 탐지→기록→마커→티어 (§2.1~2.4)", () => {
  it("arXiv ID 1층 키로 auto 확정 + 멘션·티어를 쓴다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    const report = await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row).toMatchObject({ status: "auto", origin: "local", tier: "load" }); // method 섹션 멘션 → 하중
    const mentions = await db.select().from(citationMentions).where(eq(citationMentions.citingId, A));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions[0].section).toBe("method");
    expect(report.auto).toBe(1);
  });

  it("S2 신호(isInfluential)가 로컬 미탐이어도 s2 origin으로 병합된다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: "no refs here" },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", s2Id: "s2B", arxivId: "1706.03762", status: "ready" },
    ]);
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intent: "methodology", intents: ["methodology"], isInfluential: true });
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row).toMatchObject({ origin: "s2", tier: "load", status: "auto" });
  });

  it("동월 쌍은 방향 미상 — citations를 만들지 않는다 (기존 원칙 유지)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "Same Month A", publicationDate: "2020-06", status: "ready", fullText: "References\n[1] Same Month B. arXiv:9999.00001, 2020." },
      { id: B, title: "Same Month B", publicationDate: "2020-06", arxivId: "9999.00001", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    expect(await db.select().from(citations)).toHaveLength(0);
  });

  it("재실행은 idempotent — 사용자 판정(approved/rejected)을 덮지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ status: "rejected" }).where(eq(citations.citingId, A));
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row.status).toBe("rejected"); // 거절 영구 억제 (§2.2)
  });

  it("퍼지(3층) 매치는 pending으로 적립된다 — 제안 큐 관통 (§2.2)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready",
        fullText: "References\nVaswani, A., et al. Attentlon is a1l you need (OCR). 2017." },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", status: "ready" },
    ]);
    // 1저자 성 시드 — 퍼지 3층은 성+연도 동반 필수
    const [au] = await db.insert(authors).values({ name: "Ashish Vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
    const report = await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row).toMatchObject({ status: "pending", origin: "local" });
    expect((row.signals as Record<string, unknown>).matchKey).toBe("fuzzy");
    expect((row.signals as any).excerpt).toBeTruthy();
    expect(report.pending).toBe(1);
  });
});

describe("라운드트립 — build→rebuildAllEdges→loadGraph2 관통 (인계·§2.7·§3.3)", () => {
  const C = "33333333-3333-3333-3333-333333333333"; // 인용자(최신)
  // 인용자 본문: A는 method 섹션에서 [2]로 언급(→load), B는 intro에서만 등장(→nominal).
  const bodyC = [
    "1 Introduction",
    "We build on prior work [1] and [2].",
    "3 Method",
    "Our block reuses the attention of [2] directly. It scales.",
    "References",
    "[1] Bahdanau et al. Neural machine translation. arXiv:1409.0473, 2015.",
    "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
  ].join("\n");

  it("certain(arXiv) 쌍이 cites 링크로 나타나고 tier·grade가 citations에서 승계된다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: C, title: "New Transformer LLM", publicationDate: "2020-06", status: "ready", fullText: bodyC },
      { id: A, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
      { id: B, title: "Neural Machine Translation by Jointly Learning", publicationDate: "2015-01", arxivId: "1409.0473", status: "ready" },
    ]);

    const report = await buildCitationsForCorpus(db);
    expect(report.auto).toBe(2); // 두 arXiv 쌍 모두 certain → auto

    const edgesRebuilt = await rebuildAllEdges(db);
    expect(edgesRebuilt).toBe(3);
    // citation 엣지가 실제로 파생됐는지 (rebuildAllEdges 관통 확인)
    expect((await db.select().from(edges).where(eq(edges.type, "citation"))).length).toBe(2);

    const graph = await loadGraph2(db);
    const cites = graph.links.filter((l) => l.type === "cites");
    expect(cites).toHaveLength(2);

    // C→A: method 멘션 → load, grade>=1 / C→B: intro만 → nominal, grade 0
    const cToA = cites.find((l) => l.source === C && l.target === A);
    const cToB = cites.find((l) => l.source === C && l.target === B);
    expect(cToA).toBeDefined();
    expect(cToA!.directed).toBe(true); // 신(2020)→구(2017) 방향 확정
    expect(cToA!.tier).toBe("load");
    expect(cToA!.grade).toBeGreaterThanOrEqual(1);
    expect(cToB).toBeDefined();
    expect(cToB!.tier).toBe("nominal");
    expect(cToB!.grade).toBe(0);

    // tier·grade가 citations 1급 진실과 일치하는지 교차 확인
    const [rowA] = await db.select().from(citations).where(and(eq(citations.citingId, C), eq(citations.citedId, A)));
    expect(cToA!.tier).toBe(rowA.tier);
    expect(cToA!.grade).toBe(rowA.grade);
  });
});
