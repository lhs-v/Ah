/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계 계산 뒤 **그 단계 데이터만** 투영한다는 계약의 핀.
 * 단계 규칙 자체는 getJourneyStage(T1 tests/journey/stage.test.ts)가 지킨다 — 여기는 투영만 본다:
 *   ① 없는 논문 → null ② repair 4필드 ③ confirm_meta의 저자 앞 3명·guessedTitle(firstPage)
 *   ④ 제안 pending이 남아 있어도 done(K6) ⑤ done.
 * (구 ④ classify 투영은 2026-09-20 결정으로 단계와 함께 폐지 — 로더는 더 이상 아무것도 쓰지 않는다.)
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadJourneyCardData } from "@/journey/card-data";
import { papers, classifyInbox, authors, paperAuthors } from "@/db/schema";

const NIL = "00000000-0000-4000-8000-000000000000";

describe("loadJourneyCardData — 없는 논문", () => {
  it("null을 돌려준다(404 판단은 호출부 몫)", async () => {
    const db = await createTestDb();
    expect(await loadJourneyCardData(db, NIL)).toBeNull();
  });
});

describe("loadJourneyCardData — repair", () => {
  it("needs_review 논문은 복구 카드 4필드만 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Stalled", status: "needs_review", arxivId: "2401.00001", pdfPath: null,
    }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data).toEqual({
      stage: "repair",
      paper: { id: p.id, title: "Stalled", status: "needs_review", arxivId: "2401.00001", hasPdf: false },
    });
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
