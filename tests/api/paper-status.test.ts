/**
 * GET /api/papers/[id]/status(스펙 §4) — 업로드 독이 3초마다 묻는 한 줄. 단계는 getJourneyStage
 * 한 원천에서 나온다(독이 자기 규칙을 새로 적으면 홈과 /inbox가 다른 단계를 말한다).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, classifyInbox } from "@/db/schema";
import { loadPaperStatus } from "@/app/api/papers/[id]/status/logic";

describe("loadPaperStatus", () => {
  it("PDF 없는 새 external 행 → processing · repair(수집 전)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ kind: "external", status: "processing", title: null, arxivId: "2312.11805" })
      .returning();

    const r = await loadPaperStatus(db, p.id);

    expect(r.ok).toBe(true);
    expect(r.ok && r.value).toEqual({ status: "processing", title: null, stage: "repair" });
  });

  it("ready + 미분류 → classify(제목을 함께 준다 — 독이 '도착: 제목'을 쓴다)", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", title: "Attention Is All You Need", pdfPath: "/tmp/a.pdf" })
      .returning();

    const r = await loadPaperStatus(db, p.id);

    expect(r.ok && r.value).toEqual({
      status: "ready", title: "Attention Is All You Need", stage: "classify",
    });
  });

  it("사람 할 일이 끝나면 done — 독이 링크로 바뀌는 신호", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", title: "T", pdfPath: "/tmp/a.pdf", triageConfirmedAt: new Date() })
      .returning();
    const r = await loadPaperStatus(db, p.id);
    expect(r.ok && r.value.stage).toBe("done");
  });

  it("pending 제안이 있으면 suggest — classify_inbox 집계가 단계에 반영된다", async () => {
    const db = await createTestDb();
    const [p] = await db
      .insert(papers)
      .values({ status: "ready", title: "T", pdfPath: "/tmp/a.pdf", triageConfirmedAt: new Date() })
      .returning();
    await db.insert(classifyInbox).values({ kind: "note_concept_link", payload: { paperId: p.id }, status: "pending" });
    await db.insert(classifyInbox).values({ kind: "note_task_link", payload: { paperId: "other" }, status: "pending" });

    const r = await loadPaperStatus(db, p.id);

    expect(r.ok && r.value.stage).toBe("suggest");
  });

  it("없는 논문·uuid 아닌 id → 404(DB에 묻기 전에 형식으로 끊는다)", async () => {
    const db = await createTestDb();
    expect(await loadPaperStatus(db, "00000000-0000-0000-0000-000000000000")).toEqual({ ok: false, status: 404 });
    expect(await loadPaperStatus(db, "not-a-uuid")).toEqual({ ok: false, status: 404 });
  });
});
