/**
 * 입장 경로 0068(2026-10-19 사용자 결정) — papers.entry_via·entry_by 두 칸(nullable·기본값 없음)과 같은 파일 끝의 한 번만 도는 백필.
 * 백필은 0067까지 돌린 PGlite에 옛 행을 심고 0068을 돌려 실증한다(createTestDb는 빈 표에 전량을 돌리므로 백필 가지가 안 보인다).
 * 우선순위: ① corpus_axis → seed/job ② kind uploaded → dock_pdf/user ③ 포착 원장 행 → chat_capture/agent ④ 나머지 → dock_arxiv/user(추정).
 */
import { describe, it, expect } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers, ENTRY_VIAS, ENTRY_BYS } from "@/db/schema";

const DIR = path.join(process.cwd(), "drizzle");

async function applyFiles(pg: PGlite, files: string[]): Promise<void> {
  for (const file of files) {
    const sql = fs.readFileSync(path.join(DIR, file), "utf8");
    for (const stmt of sql.split("--> statement-breakpoint")) await pg.exec(stmt);
  }
}

describe("입장 경로 0068", () => {
  it("어휘(값·순서) — 뒤에 덧붙이기만 한다", () => {
    // recommend = 추천 묶음 "+ 수집"(2026-10-21 · 0069 — 백필 없음, 뒤에 덧붙였다)
    expect([...ENTRY_VIAS]).toEqual(["seed", "dock_pdf", "dock_arxiv", "gap_collect", "chat_capture", "recommend"]);
    expect([...ENTRY_BYS]).toEqual(["user", "agent", "job"]);
  });

  it("새 행의 두 칸은 기본 null — 기본값이 새 행의 경로를 속이지 않는다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "T" }).returning();
    expect(p.entryVia).toBeNull();
    expect(p.entryBy).toBeNull();
  });

  it("백필 — 시드 > 업로드 PDF > 대화 포착 > 나머지(arXiv 입력 추정)", async () => {
    const pg = new PGlite();
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
    const idx = files.indexOf("0068_paper_entry_via.sql");
    expect(idx).toBeGreaterThan(0);
    await applyFiles(pg, files.slice(0, idx));
    const ids = {
      seed: "00000000-0000-4000-8000-000000000001",
      seedCaptured: "00000000-0000-4000-8000-000000000002",
      uploaded: "00000000-0000-4000-8000-000000000003",
      captured: "00000000-0000-4000-8000-000000000004",
      rest: "00000000-0000-4000-8000-000000000005",
    };
    await pg.exec(`
      INSERT INTO papers (id, kind, corpus_axis) VALUES ('${ids.seed}', 'external', 'impact'), ('${ids.seedCaptured}', 'external', 'award');
      INSERT INTO papers (id, kind) VALUES ('${ids.uploaded}', 'uploaded'), ('${ids.captured}', 'external'), ('${ids.rest}', 'external');
      INSERT INTO paper_captures (paper_id, ref_raw, resolved_by, why) VALUES
        ('${ids.seedCaptured}', 'x', 'arxiv', 'w'), ('${ids.captured}', 'y', 'arxiv', 'w'), (NULL, 'z', 'none', 'w');
    `);
    await applyFiles(pg, files.slice(idx, idx + 1));
    const { rows } = await pg.query<{ id: string; entry_via: string; entry_by: string }>(
      "SELECT id, entry_via, entry_by FROM papers ORDER BY id",
    );
    expect(rows.map((r) => [r.id, r.entry_via, r.entry_by])).toEqual([
      [ids.seed, "seed", "job"],
      [ids.seedCaptured, "seed", "job"], // 시드 논문을 뒤에 대화에서 다뤄도 들어온 경로는 시드다
      [ids.uploaded, "dock_pdf", "user"],
      [ids.captured, "chat_capture", "agent"],
      [ids.rest, "dock_arxiv", "user"],
    ]);
  });
});
