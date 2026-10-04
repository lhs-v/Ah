/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계 계산 뒤 **그 단계 데이터만** 투영한다는 계약의 핀.
 * 단계 규칙 자체는 getJourneyStage(T1 tests/journey/stage.test.ts)가 지킨다 — 여기는 투영만 본다:
 *   ① 없는 논문 → null ② repair 필드(+ 실패 논문은 최근 실패 잡의 단계·오류) ③ confirm_meta의 저자 앞 3명·guessedTitle(firstPage)
 *   ④ 제안 pending이 남아 있어도 done(K6) ⑤ done ⑥ 여러 편 입구(인박스) — 같은 투영·넘긴 순서.
 * (구 ④ classify 투영은 2026-09-20 결정으로 단계와 함께 폐지 — 로더는 더 이상 아무것도 쓰지 않는다.)
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadJourneyCardData, loadJourneyCardsData } from "@/journey/card-data";
import { papers, classifyInbox, authors, paperAuthors, ingestJobs } from "@/db/schema";

const NIL = "00000000-0000-4000-8000-000000000000";

describe("loadJourneyCardData — 없는 논문", () => {
  it("null을 돌려준다(404 판단은 호출부 몫)", async () => {
    const db = await createTestDb();
    expect(await loadJourneyCardData(db, NIL)).toBeNull();
  });
});

describe("loadJourneyCardData — repair", () => {
  it("needs_review 논문은 복구 카드 필드만 싣는다(실패 잡 없음 → failure null)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Stalled", status: "needs_review", arxivId: "2401.00001", pdfPath: null,
    }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data).toEqual({
      stage: "repair",
      paper: { id: p.id, title: "Stalled", status: "needs_review", arxivId: "2401.00001", hasPdf: false, failure: null },
    });
  });

  it("failed 논문은 가장 최근 실패 잡의 단계·오류를 싣는다(왜 못 들어왔나 — 인박스 복구 카드)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Failed", status: "failed", pdfPath: "/f.pdf" }).returning();
    await db.insert(ingestJobs).values([
      { paperId: p.id, step: "extract", status: "failed", error: "old", createdAt: new Date("2026-09-01T00:00:00Z") },
      { paperId: p.id, step: "metadata", status: "failed", error: "x".repeat(500), createdAt: new Date("2026-09-02T00:00:00Z") },
      { paperId: p.id, step: "embed", status: "done", createdAt: new Date("2026-09-03T00:00:00Z") },
    ]);
    const data = await loadJourneyCardData(db, p.id);
    if (data?.stage !== "repair") throw new Error("unreachable");
    expect(data.paper.failure).toEqual({ step: "metadata", error: "x".repeat(200) });
  });

  it("pdf 없는 failed 논문도 repair다(status는 failed로 내려간다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Broken", status: "failed", pdfPath: null }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("repair");
    if (data?.stage !== "repair") throw new Error("unreachable");
    expect(data.paper.status).toBe("failed");
    expect(data.paper.hasPdf).toBe(false);
  });

  it("pdf 없이 처리 중인 논문(다시 시도 직후 등)은 status processing으로 내려간다 — 카드가 행동 없이 '처리 중'(최종 리뷰 S1)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "Fetching", status: "processing", pdfPath: null }).returning();
    const data = await loadJourneyCardData(db, p.id);
    if (data?.stage !== "repair") throw new Error("unreachable");
    expect(data.paper.status).toBe("processing");
  });
});

describe("loadJourneyCardData — confirm_meta", () => {
  it("제목 검색으로 붙은 미확인 메타는 저자 앞 3명·본문 추정 제목을 함께 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Attention Is All You Need", status: "ready", pdfPath: "/x.pdf",
      metaSource: "title_match", metaConfirmedAt: null,
      publicationDate: "2017-06-12", venue: "NeurIPS", arxivId: "1706.03762", s2Id: "s2-1",
      firstPage: "Attention Is All You Need\nAshish Vaswani et al.",
    }).returning();
    const names = ["A", "B", "C", "D"];
    for (let i = 0; i < names.length; i++) {
      // authors.slug는 NOT NULL이다(브리프 초안 픽스처가 빠뜨린 칸 — 스키마가 정본).
      const [a] = await db.insert(authors).values({ name: names[i], slug: names[i].toLowerCase() }).returning();
      await db.insert(paperAuthors).values({ paperId: p.id, authorId: a.id, position: i });
    }
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("confirm_meta");
    if (data?.stage !== "confirm_meta") throw new Error("unreachable");
    expect(data.paper.authors).toEqual(["A", "B", "C"]); // 앞 3명만(§4.B)
    expect(data.paper.year).toBe("2017");
    expect(data.paper.venue).toBe("NeurIPS");
    expect(data.paper.s2Id).toBe("s2-1");
    expect(data.paper.guessedTitle).toBe("Attention Is All You Need"); // guessTitle(firstPage)
  });
});

describe("loadJourneyCardData — 제안 pending은 단계를 바꾸지 않는다(개념 층 K6)", () => {
  it("인박스 pending이 3채널 다 있어도 done 카드다(계보 원장일 뿐 카드가 아니다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Titans: Learning to Memorize", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id",
    }).returning();
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "test-time-train", reason: "본문 주장", quotes: ["q1"], isNew: true } },
      { kind: "note_benchmark_link", status: "pending", payload: { paperId: p.id, slug: "aime-2024", reason: "평가", quotes: [], isNew: true } },
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "titans", reason: "논문 이름", quotes: [], isNew: true } },
    ]);

    expect(await loadJourneyCardData(db, p.id)).toEqual({
      stage: "done",
      paper: { id: p.id, title: "Titans: Learning to Memorize" },
    });
  });
});

describe("loadJourneyCardData — done", () => {
  it("두 단계 다 아니면 done(제목만)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Finished", status: "ready", pdfPath: "/x.pdf",
      metaSource: "arxiv_id",
    }).returning();
    expect(await loadJourneyCardData(db, p.id)).toEqual({ stage: "done", paper: { id: p.id, title: "Finished" } });
  });
});

// 여러 편 입구(2026-10-04 인박스 수집 복구 흐름 — 앞 N장). 한 편 입구와 같은 투영, 넘긴 순서대로, 없는 id는 빠진다.
describe("loadJourneyCardsData — 여러 편", () => {
  it("넘긴 순서대로 단계별 투영, 저자는 논문마다 앞 3명, 없는 논문은 빠진다", async () => {
    const db = await createTestDb();
    const [m1, rep, m2, done] = await db.insert(papers).values([
      { title: "M1", status: "ready", pdfPath: "/1.pdf", metaSource: "title_match" },
      { title: "R", status: "needs_review" },
      { title: "M2", status: "ready", pdfPath: "/2.pdf", metaSource: "title_match" },
      { title: "D", status: "ready", pdfPath: "/3.pdf", metaSource: "arxiv_id" },
    ]).returning();
    const as = await db.insert(authors).values(["a", "b", "c", "d", "e"].map((n) => ({ name: n.toUpperCase(), slug: n }))).returning();
    await db.insert(paperAuthors).values([
      ...as.slice(0, 4).map((a, i) => ({ paperId: m1.id, authorId: a.id, position: i })),
      { paperId: m2.id, authorId: as[4].id, position: 0 },
    ]);

    const cards = await loadJourneyCardsData(db, [m2.id, NIL, rep.id, m1.id, done.id]);

    expect(cards.map((c) => [c.paper.id, c.stage])).toEqual([
      [m2.id, "confirm_meta"], [rep.id, "repair"], [m1.id, "confirm_meta"], [done.id, "done"],
    ]);
    const authorsOf = (c: (typeof cards)[number]) => (c.stage === "confirm_meta" ? c.paper.authors : null);
    expect(authorsOf(cards[0])).toEqual(["E"]);
    expect(authorsOf(cards[2])).toEqual(["A", "B", "C"]);
    // 한 편 입구와 같은 값
    expect(cards[2]).toEqual(await loadJourneyCardData(db, m1.id));
  });

  it("빈 목록은 질의 없이 빈 배열", async () => {
    const db = await createTestDb();
    expect(await loadJourneyCardsData(db, [])).toEqual([]);
  });
});
