/**
 * 여정 큐 로더(스펙 §6.1) — 목록 1방 + 단계 계산의 핀.
 *   ① 정렬은 단계 순(repair<confirm_meta<suggest) → createdAt 오름차순
 *   ② done이면서 노트 없음/구버전은 **items가 아니라 awaitingNotes**(남은 수 N에 안 센다)
 *   ③ 흡수 알림은 미확인(acknowledged_at null)만 ④ remaining === items.length
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { loadJourneyQueue } from "@/journey/queue";
import { papers, paperNotes, paperEvents, classifyInbox } from "@/db/schema";

const T = (iso: string) => new Date(iso);

describe("loadJourneyQueue — 정렬·남은 수", () => {
  it("단계 순 → 도착 순으로 줄을 세우고 done 논문은 빠진다", async () => {
    const db = await createTestDb();
    // 연결 제안 pending이 남아 있어도 단계는 done이다(개념 층 K6 — 인박스 행은 계보 원장일 뿐).
    const [ledger] = await db.insert(papers).values({
      title: "ledger", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id",
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending",
      payload: { paperId: ledger.id, slug: "x", reason: "", quotes: [], isNew: true },
    });
    const [meta] = await db.insert(papers).values({
      title: "meta", status: "ready", pdfPath: "/d.pdf", metaSource: "title_match", createdAt: T("2026-09-04T00:00:00Z"),
    }).returning();
    const [rep] = await db.insert(papers).values({
      title: "repair", status: "needs_review", createdAt: T("2026-09-05T00:00:00Z"),
    }).returning();
    await db.insert(papers).values({
      title: "done", status: "ready", pdfPath: "/e.pdf", metaSource: "arxiv_id",
      createdAt: T("2026-08-01T00:00:00Z"),
    });

    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => [i.paperId, i.stage])).toEqual([
      [rep.id, "repair"],
      [meta.id, "confirm_meta"],
    ]);
    expect(q.remaining).toBe(2);
    expect(q.items[0].title).toBe("repair");
  });
});

describe("loadJourneyQueue — 노트 대기(표시 전용 보조 상태)", () => {
  it("done이면서 노트가 없을 때만 awaitingNotes다(남은 수에는 안 센다)", async () => {
    const db = await createTestDb();
    const mk = async (title: string) =>
      (await db.insert(papers).values({
        title, status: "ready", pdfPath: `/${title}.pdf`, metaSource: "arxiv_id", fullText: "본문",
      }).returning())[0];
    const noNote = await mk("no-note");
    const stale = await mk("stale");
    const fresh = await mk("fresh");
    const base = { sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "p" };
    await db.insert(paperNotes).values({ paperId: stale.id, ...base, sourceHash: "h1", suggestVersion: "ancient" });
    await db.insert(paperNotes).values({ paperId: fresh.id, ...base, sourceHash: "h2", suggestVersion: "h1-6" });

    const q = await loadJourneyQueue(db);
    expect(q.items).toEqual([]);
    expect(q.remaining).toBe(0);
    // 개념 층 K6: 재실행분(낡은 suggest 버전)은 **사람에게 카드로 오지 않는다** — 전부 자동 승인이다.
    // 그래서 "노트 대기"는 노트가 아예 없는 논문만 말한다(stale은 기다릴 것이 없다).
    expect(q.awaitingNotes.map((a) => a.paperId)).toEqual([noNote.id]);
  });

  it("아직 여정 중인 논문은 노트가 없어도 awaitingNotes가 아니다(단계 카드가 먼저다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "meta", status: "ready", pdfPath: "/a.pdf", metaSource: "title_match", fullText: "본문",
    }).returning();
    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => i.paperId)).toEqual([p.id]);
    expect(q.awaitingNotes).toEqual([]);
  });

  /**
   * 최종 리뷰 M-1 — 수집 중(processing) 논문도 제안이 없으면 done으로 흘러 "노트 대기"에 통째로
   * 실렸다(09-20 실측 97편). 러너가 집지 못하는 논문을 "기다리는 중"이라고
   * 말하면 안 된다 — 술어를 select-targets의 candidates()와 맞춘다.
   */
  it("처리 중(processing)·본문 없음 논문은 노트 대기가 아니다(러너 대상 술어와 동일)", async () => {
    const db = await createTestDb();
    const common = {
      pdfPath: "/a.pdf", metaSource: "arxiv_id" as const,
    };
    await db.insert(papers).values({ title: "processing", status: "processing", fullText: "본문", ...common });
    await db.insert(papers).values({ title: "no-text", status: "ready", ...common });
    await db.insert(papers).values({ title: "shelved", status: "ready", fullText: "본문", mapStatus: "shelved", ...common });
    const [live] = await db.insert(papers).values({
      title: "ready", status: "ready", fullText: "본문", ...common,
    }).returning();

    const q = await loadJourneyQueue(db);
    expect(q.items).toEqual([]);            // 넷 다 단계는 done이라 큐에는 안 선다
    expect(q.awaitingNotes.map((a) => a.paperId)).toEqual([live.id]);
  });

  it("처리 중(processing)인 논문은 pdf가 없어도 큐에 서지 않는다 — 기계가 돌리는 중(인박스 H6) · 실패하면 다시 선다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "uploading", status: "processing" }).returning();
    expect((await loadJourneyQueue(db)).remaining).toBe(0);
    await db.update(papers).set({ status: "failed" }).where(eq(papers.id, p.id));
    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => [i.paperId, i.stage])).toEqual([[p.id, "repair"]]);
  });
});

describe("loadJourneyQueue — 흡수 알림", () => {
  it("미확인 absorbed_duplicate만 싣는다(닫은 것·다른 kind는 제외)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({
      title: "Survivor", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id", triageConfirmedAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [open] = await db.insert(paperEvents).values({
      paperId: p.id, kind: "absorbed_duplicate", title: "중복 흡수",
      detail: { uploadedAt: "2026-09-18T10:00:00.000Z", via: "arxiv_id" },
    }).returning();
    await db.insert(paperEvents).values({
      paperId: p.id, kind: "absorbed_duplicate", title: "이미 닫음",
      detail: { uploadedAt: "2026-09-17T10:00:00.000Z", via: "s2_id" }, acknowledgedAt: new Date(),
    });
    await db.insert(paperEvents).values({ paperId: p.id, kind: "venue_change", title: "게재처 변경" });

    const q = await loadJourneyQueue(db);
    expect(q.absorbedNotices).toEqual([
      { eventId: open.id, paperId: p.id, title: "Survivor", uploadedAt: new Date("2026-09-18T10:00:00.000Z") },
    ]);
  });
});
