/**
 * 논문 페이지 메타 줄의 들임 줄(2026-10-19 입장 배지 → 2026-11-18 쉬운 말, papers.entry_via 0068).
 * 최신 원장 행 고르기(latestCaptureOf — 되돌린 행도 들어온 경로의 기록) · 들임 줄 6갈래(entryLine — 날짜는 created_at) ·
 * 페이지 배선(메타 줄 꼬리, 원장은 chat_capture일 때만 읽는다). 옛 "대화에서(앱·10-19)" 글자(captureBadgeLabel)는 들임 줄로 들어가 지웠다.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { paperCaptures, papers } from "@/db/schema";
import { latestCaptureOf } from "@/capture/ledger";
import { entryLine } from "@/app/display-helpers";

describe("최신 원장 행(들임 줄의 대화 포착 갈래가 읽는다)", () => {
  it("되돌린 행도 들어온 경로의 기록 — 가장 늦은 행의 출처·시각 · 원장 없으면 null", async () => {
    const db = await createTestDb();
    const [p, q, none] = await db.insert(papers).values([{ title: "P" }, { title: "Q" }, { title: "None" }]).returning();
    await db.insert(paperCaptures).values([
      { paperId: p.id, refRaw: "P", resolvedBy: "title", why: "a", surface: "code", capturedAt: new Date(Date.UTC(2026, 9, 12, 3)) },
      { paperId: p.id, refRaw: "P", resolvedBy: "title", why: "b", surface: "app", capturedAt: new Date(Date.UTC(2026, 9, 19, 3)), undoneAt: new Date(Date.UTC(2026, 9, 19, 4)) },
      { paperId: q.id, refRaw: "Q", resolvedBy: "title", why: "c", capturedAt: new Date(Date.UTC(2026, 9, 1, 3)) },
    ]);
    const latest = await latestCaptureOf(db, p.id);
    expect(latest).toEqual({ surface: "app", capturedAt: new Date(Date.UTC(2026, 9, 19, 3)) });
    expect(await latestCaptureOf(db, q.id)).toEqual({ surface: null, capturedAt: new Date(Date.UTC(2026, 9, 1, 3)) });
    expect(await latestCaptureOf(db, none.id)).toBeNull();
  });
});

describe("들임 줄 entryLine — 6갈래(2026-11-18 쉬운 말 — 옛 \"시드(09-20)\")", () => {
  const at = new Date(Date.UTC(2026, 9, 19, 3)); // created_at
  it("처음 목록 · PDF · arXiv 번호 · 인용 빈틈 · 추천 · 길 모름 — `YYYY년 M월 D일 [길] 서재에 들임`(처음 목록·길 모름은 길을 말하지 않는다)", () => {
    expect(entryLine({ entryVia: "seed", createdAt: new Date(Date.UTC(2026, 8, 1, 3)) }, null)).toBe("2026년 9월 1일 서재에 들임");
    expect(entryLine({ entryVia: "dock_pdf", createdAt: at }, null)).toBe("2026년 10월 19일 PDF로 서재에 들임");
    expect(entryLine({ entryVia: "dock_arxiv", createdAt: at }, null)).toBe("2026년 10월 19일 arXiv 번호로 서재에 들임");
    expect(entryLine({ entryVia: "gap_collect", createdAt: at }, null)).toBe("2026년 10월 19일 인용 빈틈에서 서재에 들임");
    expect(entryLine({ entryVia: "recommend", createdAt: at }, null)).toBe("2026년 10월 19일 추천에서 서재에 들임");
    expect(entryLine({ entryVia: null, createdAt: at }, null)).toBe("2026년 10월 19일 서재에 들임");
  });

  it("대화 포착 — 출처는 원장 최신 행(있으면 앱·Code·웹) · 날짜는 들어온 날(created_at — 포착 시각 아님)", () => {
    const later = { surface: "app" as const, capturedAt: new Date(Date.UTC(2026, 9, 25, 3)) }; // 재포착이 뒤에 와도
    expect(entryLine({ entryVia: "chat_capture", createdAt: at }, later)).toBe("2026년 10월 19일 앱 대화에서 서재에 들임");
    expect(entryLine({ entryVia: "chat_capture", createdAt: at }, { surface: null })).toBe("2026년 10월 19일 대화에서 서재에 들임");
    expect(entryLine({ entryVia: "chat_capture", createdAt: at }, null)).toBe("2026년 10월 19일 대화에서 서재에 들임");
  });

  it("페이지 배선 — 원장은 chat_capture일 때만 읽고, 들임 줄은 메타 줄 꼬리에 늘 선다(호버 문구 없음)", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");
    expect(page).toContain('const capture = paper.entryVia === "chat_capture" ? await latestCaptureOf(db, id).catch(() => null) : null;');
    expect(page).toMatch(/metaTail\.push\(\s*<span key="entry-via"[^>]*>\s*\{entryLine\(paper, capture\)\}/);
    expect(page).not.toContain("captureBadgeLabel");
    expect(page).not.toContain("entryBadge");
  });
});
