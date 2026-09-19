/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계 계산 뒤 **그 단계 데이터만** 투영한다는 계약의 핀.
 * 단계 규칙 자체는 getJourneyStage(T1 tests/journey/stage.test.ts)가 지킨다 — 여기는 투영만 본다:
 *   ① 없는 논문 → null ② repair 4필드 ③ confirm_meta의 저자 앞 3명·guessedTitle(firstPage)
 *   ④ classify의 paper_tasks 칩·후보 행·taskOptions 전체 + **후보 행이 없으면 proposeForPaper(멱등)로 만든다**
 *   ⑤ suggest의 묶음 순서·similar(concept만)·siblingCount(타 논문)·looksLikePaperName·autoLinked 3표 ⑥ done.
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { loadJourneyCardData } from "@/journey/card-data";
import {
  papers, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks,
  classifyInbox, authors, paperAuthors,
} from "@/db/schema";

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

describe("loadJourneyCardData — classify", () => {
  it("현재 태스크 칩·후보 행·태스크 선택지 전체를 싣는다", async () => {
    const db = await createTestDb();
    const [t1] = await db.insert(tasks).values({ cwcId: "c1", name: "Language Modelling", slug: "language-modelling", level: 0 }).returning();
    const [t2] = await db.insert(tasks).values({ cwcId: "c2", name: "Attention", slug: "attention", level: 0 }).returning();
    const [p] = await db.insert(papers).values({
      title: "P", status: "ready", pdfPath: "/x.pdf", triageConfirmedAt: null,
    }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t1.id, isPrimary: true, source: "cwc" });
    const [card] = await db.insert(classifyInbox).values({
      kind: "unclassified_paper", status: "pending",
      payload: { paperId: p.id, candidateTaskId: t2.id, signal: "paper_methods" },
    }).returning();

    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    expect(data.tasks).toEqual([{ id: t1.id, name: "Language Modelling", slug: "language-modelling", isPrimary: true }]);
    expect(data.candidate).toEqual({ inboxId: card.id, taskId: t2.id, taskName: "Attention", signal: "paper_methods" });
    // taskOptions = 전체 태스크(datalist 검색용, 이름 오름차순 — 구 inbox-data 로직의 이전)
    expect(data.taskOptions.map((t) => t.name)).toEqual(["Attention", "Language Modelling"]);
  });

  it("후보 행이 없으면 proposeForPaper로 만들어 싣는다(§4.C — 멱등이라 두 번 열어도 한 행)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", pdfPath: "/x.pdf" }).returning();
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    // 수집 중 예외로 unclassified_paper 행이 없던 논문도 카드가 후보를 갖는다 —
    // 없으면 [확인]이 400을 받아 [건너뛰기]밖에 못 하는 막다른 카드가 된다.
    expect(data.candidate).not.toBeNull();
    expect(data.candidate?.signal).toBe("fields_of_study");   // paperMethods 0 → fieldsOfStudy 신호
    expect(data.tasks).toEqual([]);
    await loadJourneyCardData(db, p.id);
    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "unclassified_paper"));
    expect(rows.length).toBe(1);
  });

  it("이미 처리한(pending 아닌) 후보 행이 있으면 다시 만들지 않고 candidate는 null이다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", pdfPath: "/x.pdf" }).returning();
    await db.insert(classifyInbox).values({
      kind: "unclassified_paper", status: "rejected",
      payload: { paperId: p.id, candidateTaskId: null, signal: "fields_of_study" },
    });
    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("classify");
    if (data?.stage !== "classify") throw new Error("unreachable");
    expect(data.candidate).toBeNull();
    // proposeForPaper의 중복 가드는 status를 보지 않는다 — 거절한 후보를 되살리지 않는다.
    expect((await db.select().from(classifyInbox)).length).toBe(1);
  });
});

describe("loadJourneyCardData — suggest", () => {
  it("묶음 셋(개념·벤치마크·태스크)·유사 후보·형제 수·논문명 경고·자동 연결됨을 싣는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Titans: Learning to Memorize", status: "ready", pdfPath: "/x.pdf", triageConfirmedAt: new Date(),
    }).returning();
    const [other] = await db.insert(papers).values({
      title: "Other", status: "ready", pdfPath: "/y.pdf", triageConfirmedAt: new Date(),
    }).returning();
    // 유사 후보의 재료(active 개념 어휘)
    await db.insert(methods).values({ name: "Test Time Training", slug: "test-time-training", status: "active", origin: "cwc" });
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "pending", payload: { paperId: p.id, slug: "test-time-train", reason: "본문 주장", quotes: ["q1", "q2"], isNew: true } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: other.id, slug: "test-time-train", reason: "다른 논문도", quotes: [], isNew: true } },
      { kind: "note_benchmark_link", status: "pending", payload: { paperId: p.id, slug: "aime-2024", reason: "평가", quotes: [], isNew: true } },
      { kind: "note_task_link", status: "pending", payload: { paperId: p.id, slug: "titans", reason: "논문 이름", quotes: [], isNew: true } },
    ]);
    // 자동 연결됨(source='note_auto') 3표
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "LM", slug: "lm", level: 0 }).returning();
    const [m] = await db.insert(methods).values({ name: "Adam", slug: "adam", status: "active", origin: "cwc" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", status: "active", origin: "cwc" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: false, source: "note_auto" });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id, source: "note_auto" });
    await db.insert(paperBenchmarks).values({ paperId: p.id, benchmarkId: b.id, source: "note_auto" });
    // source가 note_auto가 아닌 링크는 "자동 연결됨"이 아니다(해제 대상 아님)
    const [m2] = await db.insert(methods).values({ name: "SGD", slug: "sgd", status: "active", origin: "cwc" }).returning();
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m2.id, source: "cwc" });

    const data = await loadJourneyCardData(db, p.id);
    expect(data?.stage).toBe("suggest");
    if (data?.stage !== "suggest") throw new Error("unreachable");
    // 묶음 순서 고정: 개념 → 벤치마크 → 태스크(§4.D). 빈 묶음은 싣지 않는다.
    expect(data.groups.map((g) => g.kind)).toEqual(["note_concept_link", "note_benchmark_link", "note_task_link"]);
    const concept = data.groups[0].items[0];
    expect(concept.defaultName).toBe("Test Time Train");   // labelFromSlug 기본
    expect(concept.quotes).toEqual(["q1", "q2"]);
    expect(concept.similar.map((s) => s.slug)).toContain("test-time-training");
    expect(concept.siblingCount).toBe(1);                  // 같은 kind+slug pending의 **타 논문** 수
    expect(concept.looksLikePaperName).toBe(false);
    // 개념 외 채널은 similar를 붙이지 않는다(구 로더 판단 계승)
    expect(data.groups[1].items[0].similar).toEqual([]);
    expect(data.groups[1].items[0].siblingCount).toBe(0);
    // 논문 고유 이름 경고 — slug 토큰이 제목 첫 단어와 일치(T3 looksLikePaperName)
    expect(data.groups[2].items[0].looksLikePaperName).toBe(true);
    expect([...data.autoLinked].sort((a, b) => a.kind.localeCompare(b.kind))).toEqual([
      { kind: "benchmark", entityId: b.id, slug: "mmlu", name: "MMLU" },
      { kind: "concept", entityId: m.id, slug: "adam", name: "Adam" },
      { kind: "task", entityId: t.id, slug: "lm", name: "LM" },
    ]);
  });
});

describe("loadJourneyCardData — done", () => {
  it("네 단계 다 아니면 done(제목만)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Finished", status: "ready", pdfPath: "/x.pdf",
      metaSource: "arxiv_id", triageConfirmedAt: new Date(),
    }).returning();
    expect(await loadJourneyCardData(db, p.id)).toEqual({ stage: "done", paper: { id: p.id, title: "Finished" } });
  });
});
