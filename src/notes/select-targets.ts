// 생성 대상 선정(H-1 §3) — "노트 없는(또는 무효화된) ready 논문"이 곧 큐: 무저장 파생(가드레일 ④).
// 우선순위: pinned(주력 — §4-1) → 최신 추가순. promptVersion 불일치도 무효화로 친다(§7).
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { papers, paperNotes } from "@/db/schema";
import type { Db } from "@/db/client";
import { sourceHashOf } from "./ingest-note";
import { PROMPT_VERSION } from "./prompts";

export type NoteTarget = { id: string; title: string };

export async function selectNoteTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteHash: paperNotes.sourceHash, notePv: paperNotes.promptVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(and(eq(papers.status, "ready"), eq(papers.mapStatus, "active"), isNotNull(papers.fullText)))
    .orderBy(desc(papers.createdAt));
  return rows
    .filter((r) => r.noteHash == null || r.noteHash !== sourceHashOf(r.fullText) || r.notePv !== PROMPT_VERSION)
    // JS sort는 stable — createdAt desc 순서가 pinned 정렬 후에도 그룹 내에서 유지된다.
    .sort((a, b) => (a.queueState === "pinned" ? 0 : 1) - (b.queueState === "pinned" ? 0 : 1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title ?? "(무제)" }));
}
