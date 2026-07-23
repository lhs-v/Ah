import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes } from "@/db/schema";
import { selectNoteTargets } from "@/notes/select-targets";
import { sourceHashOf } from "@/notes/ingest-note";
import { PROMPT_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

describe("selectNoteTargets", () => {
  it("노트 없는 ready+active+fullText 논문만, pinned 우선, limit 적용", async () => {
    const mk = (t: string, extra: object = {}) =>
      db.insert(papers).values({ title: t, status: "ready", mapStatus: "active", fullText: "x", ...extra }).returning();
    const [plain] = await mk("plain");
    const [pinned] = await mk("pinned", { queueState: "pinned" });
    await mk("no-text", { fullText: null }); // 제외
    const [noted] = await mk("noted");
    await db.insert(paperNotes).values({
      paperId: noted.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: PROMPT_VERSION, sourceHash: sourceHashOf("x"),
    }); // 최신 노트 있음 — 제외
    const out = await selectNoteTargets(db, 10);
    expect(out.map((o) => o.id)).toEqual([pinned.id, plain.id]); // pinned 우선
    expect(await selectNoteTargets(db, 1)).toHaveLength(1);
  });

  it("sourceHash 불일치(원문 변경) 논문은 재생성 대상", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", mapStatus: "active", fullText: "new text" }).returning();
    await db.insert(paperNotes).values({
      paperId: p.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: PROMPT_VERSION, sourceHash: sourceHashOf("old text"),
    });
    expect((await selectNoteTargets(db, 10)).map((o) => o.id)).toEqual([p.id]);
  });
});
