/**
 * 논문 페이지 머리말 "대화에서" 배지(2026-10-19 MCP 커넥터 포착 §5) — 원장 최신 행 하나 → "대화에서(앱·10-19)".
 * 글자(captureBadgeLabel) · 최신 행 고르기(latestCaptureOf — 되돌린 행도 들어온 경로의 기록) · 페이지 배선(저자·메타 줄 꼬리).
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { paperCaptures, papers } from "@/db/schema";
import { latestCaptureOf } from "@/capture/ledger";
import { captureBadgeLabel } from "@/capture/badge";

describe("대화에서 배지", () => {
  it("최신 원장 행의 출처·날짜 → 대화에서(앱·10-19) · 출처 없으면 날짜만 · 원장 없으면 배지 없음 · 페이지 머리말 꼬리에 선다", async () => {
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

    const page = fs.readFileSync(path.join(process.cwd(), "src/app/papers/[id]/page.tsx"), "utf8");
    expect(page).toContain("const capture = await latestCaptureOf(db, id).catch(() => null);");
    expect(page).toMatch(/metaTail\.push\(\s*<span key="chat-capture"[^>]*>\s*\{captureBadgeLabel\(capture\)\}/);
  });
});
