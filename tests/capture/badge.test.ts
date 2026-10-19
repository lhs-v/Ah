/**
 * 논문 페이지 머리말 입장 배지(2026-10-19 사용자 결정 — 구 "대화에서" 배지의 일반화, papers.entry_via 0068).
 * 대화 포착 갈래의 글자(captureBadgeLabel) · 최신 원장 행 고르기(latestCaptureOf — 되돌린 행도 들어온 경로의 기록) ·
 * 입장 배지 6갈래(entryBadge — 날짜는 created_at) · 페이지 배선(저자·메타 줄 꼬리, 원장은 chat_capture일 때만 읽는다).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { paperCaptures, papers } from "@/db/schema";
import { latestCaptureOf } from "@/capture/ledger";
import { captureBadgeLabel } from "@/capture/badge";
import { entryBadge } from "@/app/display-helpers";

describe("대화에서 배지(입장 배지의 대화 포착 갈래)", () => {
  it("최신 원장 행의 출처·날짜 → 대화에서(앱·10-19) · 출처 없으면 날짜만 · 원장 없으면 null", async () => {
    const db = await createTestDb();
    const [p, q, none] = await db.insert(papers).values([{ title: "P" }, { title: "Q" }, { title: "None" }]).returning();
    await db.insert(paperCaptures).values([
      { paperId: p.id, refRaw: "P", resolvedBy: "title", why: "a", surface: "code", capturedAt: new Date(Date.UTC(2026, 9, 12, 3)) },
      { paperId: p.id, refRaw: "P", resolvedBy: "title", why: "b", surface: "app", capturedAt: new Date(Date.UTC(2026, 9, 19, 3)), undoneAt: new Date(Date.UTC(2026, 9, 19, 4)) },
      { paperId: q.id, refRaw: "Q", resolvedBy: "title", why: "c", capturedAt: new Date(Date.UTC(2026, 9, 1, 3)) },
    ]);
    const latest = await latestCaptureOf(db, p.id);
    expect(latest).toEqual({ surface: "app", capturedAt: new Date(Date.UTC(2026, 9, 19, 3)) });
    expect(captureBadgeLabel(latest!)).toBe("대화에서(앱·10-19)"); // vitest TZ=UTC — 로컬 날짜 = UTC 날짜
    expect(captureBadgeLabel({ surface: "web", capturedAt: new Date(Date.UTC(2026, 9, 19, 3)) })).toBe("대화에서(웹·10-19)");
    expect(captureBadgeLabel((await latestCaptureOf(db, q.id))!)).toBe("대화에서(10-01)");
    expect(await latestCaptureOf(db, none.id)).toBeNull();
  });
});

describe("입장 배지 entryBadge — 6갈래", () => {
  const at = new Date(Date.UTC(2026, 9, 19, 3)); // created_at
  it("시드 · PDF 업로드 · arXiv 입력 · 인용 빈틈 수집 · 경로 미상 — 이름(MM-DD)", () => {
    expect(entryBadge({ entryVia: "seed", createdAt: new Date(Date.UTC(2026, 8, 1, 3)) }, null)).toBe("시드(09-01)");
    expect(entryBadge({ entryVia: "dock_pdf", createdAt: at }, null)).toBe("PDF 업로드(10-19)");
    expect(entryBadge({ entryVia: "dock_arxiv", createdAt: at }, null)).toBe("arXiv 입력(10-19)");
    expect(entryBadge({ entryVia: "gap_collect", createdAt: at }, null)).toBe("인용 빈틈 수집(10-19)");
    expect(entryBadge({ entryVia: null, createdAt: at }, null)).toBe("경로 미상(10-19)");
  });

  it("대화 포착 — 기존 문구 그대로, 출처는 원장 최신 행(있으면) · 날짜는 들어온 날(created_at — 포착 시각 아님)", () => {
    const later = { surface: "app" as const, capturedAt: new Date(Date.UTC(2026, 9, 25, 3)) }; // 재포착이 뒤에 와도
    expect(entryBadge({ entryVia: "chat_capture", createdAt: at }, later)).toBe("대화에서(앱·10-19)");
    expect(entryBadge({ entryVia: "chat_capture", createdAt: at }, { surface: null })).toBe("대화에서(10-19)");
    expect(entryBadge({ entryVia: "chat_capture", createdAt: at }, null)).toBe("대화에서(10-19)");
  });

  it("페이지 배선 — 원장은 chat_capture일 때만 읽고, 입장 배지는 저자·메타 줄 꼬리에 늘 선다", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");
    expect(page).toContain('const capture = paper.entryVia === "chat_capture" ? await latestCaptureOf(db, id).catch(() => null) : null;');
    expect(page).toMatch(/metaTail\.push\(\s*<span key="entry-via"[^>]*>\s*\{entryBadge\(paper, capture\)\}/);
    expect(page).not.toContain("captureBadgeLabel"); // 구 배지는 entryBadge 안으로 들어갔다(두 배지가 같이 서지 않는다)
  });
});
