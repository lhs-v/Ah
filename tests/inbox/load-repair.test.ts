/**
 * 수집 복구·메타 확인 흐름 로더(src/inbox/load-repair.ts) — 스펙 §2 repair 행.
 *   ① 순서·집합 = 여정 큐(대기 수 loadInboxCounts.repair와 같은 함수), 카드 재료 = 여정 카드 로더(여러 편)
 *   ② 옛 링크(?paper=·?expand=)의 논문이 맨 앞 — 큐에 없으면 순서 그대로
 *   ③ 앞 REPAIR_CARD_LIMIT장만, total은 전체 ④ 흡수 알림·노트 대기는 카드가 아니다(수 밖)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestDb } from "../helpers/db";
import { LeadMissingLine } from "@/app/inbox/stage-parts";
import { paperEvents, papers } from "@/db/schema";
import { REPAIR_CARD_LIMIT, loadRepairDeck, orderWithLead, type RepairDeckItem } from "@/inbox/load-repair";
import { loadInboxCounts } from "@/inbox/counts";

const T = (iso: string) => new Date(iso);
/** 여정 카드는 논문 id, 대화 포착 카드는 capture:원장 id(이 파일의 시드에는 포착이 없다 — tests/inbox/capture-card.test.tsx). */
const idOf = (c: RepairDeckItem): string => (c.stage === "capture" ? `capture:${c.capture.id}` : c.paper.id);

describe("orderWithLead", () => {
  it("lead를 맨 앞으로, 없거나 큐 밖이면 그대로", () => {
    expect(orderWithLead(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(orderWithLead(["a", "b"], null)).toEqual(["a", "b"]);
    expect(orderWithLead(["a", "b"], "zz")).toEqual(["a", "b"]);
  });
});

describe("loadRepairDeck", () => {
  it("큐 순서(복구 → 메타 확인)대로 카드, lead가 맨 앞, total = 대기 수, 흡수 알림·노트 대기는 따로", async () => {
    const db = await createTestDb();
    const [meta, rep, , absorbed] = await db.insert(papers).values([
      { title: "meta", status: "ready", pdfPath: "/m.pdf", metaSource: "title_match", createdAt: T("2026-09-01T00:00:00Z") },
      { title: "repair", status: "failed", createdAt: T("2026-09-02T00:00:00Z") },
      { title: "awaiting", status: "ready", pdfPath: "/w.pdf", metaSource: "arxiv_id", fullText: "body", mapStatus: "active" },
      { title: "absorbed", status: "ready", pdfPath: "/a.pdf", metaSource: "arxiv_id" },
    ]).returning();
    await db.insert(paperEvents).values({ paperId: absorbed.id, kind: "absorbed_duplicate", title: "흡수", detail: { uploadedAt: "2026-09-03T00:00:00Z" } });

    const deck = await loadRepairDeck(db);
    expect(deck.items.map((c) => [idOf(c), c.stage])).toEqual([[rep.id, "repair"], [meta.id, "confirm_meta"]]);
    expect(deck.total).toBe((await loadInboxCounts(db)).repair);
    expect(deck.absorbedNotices.map((n) => n.paperId)).toEqual([absorbed.id]);
    expect(deck.awaitingNotes).toBe(1); // awaiting — 본문 있고 노트 없는 ready 논문(판단 아님, 카드 아님)

    const led = await loadRepairDeck(db, meta.id);
    expect(led.items.map(idOf)).toEqual([meta.id, rep.id]);
    expect(led.leadMissing).toBe(false);
    expect(deck.leadMissing).toBe(false); // lead 없음
  });

  it("lead가 덱에 없으면(처리 중 — 큐가 세우지 않는다 · 이미 끝남) leadMissing — page가 무대 위에 한 줄로 알린다", async () => {
    const db = await createTestDb();
    const [proc, done, rep] = await db.insert(papers).values([
      { title: "fetching", status: "processing" },
      { title: "done", status: "ready", pdfPath: "/d.pdf", metaSource: "arxiv_id" },
      { title: "repair", status: "failed" },
    ]).returning();
    for (const id of [proc.id, done.id]) {
      const deck = await loadRepairDeck(db, id);
      expect(deck.leadMissing).toBe(true);
      expect(deck.items.map(idOf)).toEqual([rep.id]);
    }
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page).toContain("{lead && deck.leadMissing && <LeadMissingLine paperId={lead} />}");
  });

  it("안내 줄: 문구 + 실제 논문 페이지 링크(인박스 복귀)", () => {
    const html = renderToStaticMarkup(createElement(LeadMissingLine, { paperId: "p-1" }));
    expect(html).toContain("이 논문은 지금 판단할 것이 없습니다(처리 중이거나 끝남)");
    expect(html).toContain('href="/papers/p-1?from=%2Finbox%3Fstream%3Drepair"');
    expect(html).toContain("논문 페이지 →");
  });

  it(`앞 ${REPAIR_CARD_LIMIT}장만 싣고 total은 전체 — lead는 상한 밖이어도 맨 앞`, async () => {
    const db = await createTestDb();
    const rows = await db.insert(papers).values(
      Array.from({ length: REPAIR_CARD_LIMIT + 3 }, (_, i) => ({
        title: `p${i}`, status: "needs_review" as const, createdAt: new Date(Date.UTC(2026, 8, 1, 0, i)),
      })),
    ).returning();
    const last = rows[rows.length - 1];
    const deck = await loadRepairDeck(db, last.id);
    expect(deck.items).toHaveLength(REPAIR_CARD_LIMIT);
    expect(deck.total).toBe(REPAIR_CARD_LIMIT + 3);
    expect(idOf(deck.items[0])).toBe(last.id);
  });
});
