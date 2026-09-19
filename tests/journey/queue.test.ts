/**
 * 여정 큐 로더(스펙 §6.1) — 목록 1방 + 단계 계산의 핀.
 *   ① 정렬은 단계 순(repair<confirm_meta<classify<suggest) → createdAt 오름차순
 *   ② done이면서 노트 없음/구버전은 **items가 아니라 awaitingNotes**(남은 수 N에 안 센다)
 *   ③ 흡수 알림은 미확인(acknowledged_at null)만 ④ remaining === items.length
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { loadJourneyQueue } from "@/journey/queue";
import { papers, paperNotes, paperEvents, classifyInbox } from "@/db/schema";
// 구 심볼을 그대로 쓴다(이름 정리는 T7 단독) — T7의 일괄 치환이 이 import와 아래 사용처를
// SUGGEST_PROMPT_VERSION으로 바꾼다. 값(h1-6→h1-7 상향)은 상수를 참조하므로 이 테스트에 무해하다.
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

const T = (iso: string) => new Date(iso);

describe("loadJourneyQueue — 정렬·남은 수", () => {
  it("단계 순 → 도착 순으로 줄을 세우고 done 논문은 빠진다", async () => {
    const db = await createTestDb();
    const [sug] = await db.insert(papers).values({
      title: "suggest", status: "ready", pdfPath: "/a.pdf", triageConfirmedAt: T("2026-09-01T00:00:00Z"),
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending", payload: { paperId: sug.id, slug: "x", reason: "", quotes: [], isNew: true },
    });
    const [cls1] = await db.insert(papers).values({
      title: "classify-old", status: "ready", pdfPath: "/b.pdf", createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();
    const [cls2] = await db.insert(papers).values({
      title: "classify-new", status: "ready", pdfPath: "/c.pdf", createdAt: T("2026-09-03T00:00:00Z"),
    }).returning();
    const [meta] = await db.insert(papers).values({
      title: "meta", status: "ready", pdfPath: "/d.pdf", metaSource: "title_match", createdAt: T("2026-09-04T00:00:00Z"),
    }).returning();
    const [rep] = await db.insert(papers).values({
      title: "repair", status: "needs_review", createdAt: T("2026-09-05T00:00:00Z"),
    }).returning();
    await db.insert(papers).values({
      title: "done", status: "ready", pdfPath: "/e.pdf", metaSource: "arxiv_id",
      triageConfirmedAt: T("2026-09-01T00:00:00Z"), createdAt: T("2026-08-01T00:00:00Z"),
    });

    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => [i.paperId, i.stage])).toEqual([
      [rep.id, "repair"],
      [meta.id, "confirm_meta"],
      [cls1.id, "classify"],
      [cls2.id, "classify"],
      [sug.id, "suggest"],
    ]);
    expect(q.remaining).toBe(5);
    expect(q.items[0].title).toBe("repair");
  });
});

describe("loadJourneyQueue — 노트 대기(표시 전용 보조 상태)", () => {
  it("done이면서 노트가 없거나 suggest 버전이 낡으면 awaitingNotes로만 보이고 남은 수에 안 센다", async () => {
    const db = await createTestDb();
    const mk = async (title: string) =>
      (await db.insert(papers).values({
        title, status: "ready", pdfPath: `/${title}.pdf`, metaSource: "arxiv_id", fullText: "본문",
        triageConfirmedAt: T("2026-09-01T00:00:00Z"),
      }).returning())[0];
    const noNote = await mk("no-note");
    const stale = await mk("stale");
    const fresh = await mk("fresh");
    const base = { sections: {}, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "p" };
    await db.insert(paperNotes).values({ paperId: stale.id, ...base, sourceHash: "h1", suggestVersion: "ancient" });
    await db.insert(paperNotes).values({ paperId: fresh.id, ...base, sourceHash: "h2", suggestVersion: SUGGEST_PROMPT_VERSION });

    const q = await loadJourneyQueue(db);
    expect(q.items).toEqual([]);
    expect(q.remaining).toBe(0);
    expect(q.awaitingNotes.map((a) => a.paperId).sort()).toEqual([noNote.id, stale.id].sort());
    expect(q.awaitingNotes.some((a) => a.paperId === fresh.id)).toBe(false);
  });

  it("아직 여정 중인 논문은 노트가 없어도 awaitingNotes가 아니다(단계 카드가 먼저다)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "classify", status: "ready", pdfPath: "/a.pdf" }).returning();
    const q = await loadJourneyQueue(db);
    expect(q.items.map((i) => i.paperId)).toEqual([p.id]);
    expect(q.awaitingNotes).toEqual([]);
  });

  /**
   * 최종 리뷰 M-1 — 수집 중(processing) 논문은 분류 규칙(status='ready')을 못 지나 done으로 흘러
   * "노트 대기"에 통째로 실렸다(09-20 실측 97편). 러너가 집지 못하는 논문을 "기다리는 중"이라고
   * 말하면 안 된다 — 술어를 select-targets의 candidates()와 맞춘다.
   */
  it("처리 중(processing)·본문 없음 논문은 노트 대기가 아니다(러너 대상 술어와 동일)", async () => {
    const db = await createTestDb();
    const common = {
      pdfPath: "/a.pdf", metaSource: "arxiv_id" as const, triageConfirmedAt: T("2026-09-01T00:00:00Z"),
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
