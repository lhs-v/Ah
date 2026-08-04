// 생성 대상 선정(H-1 §3) — "노트 없는(또는 무효화된) ready 논문"이 곧 큐: 무저장 파생(가드레일 ④).
// 우선순위: pinned(주력 — §4-1) → 최신 추가순. 프롬프트 버전 불일치도 무효화로 친다(§7).
//
// Pass A/B로 대상이 갈린다(비용이 다르기 때문 — prompts.ts의 버전 분리 주석 참조):
//   A 대상 = 노트 없음 | sourceHash 불일치(원문 변경) | promptVersion 불일치  → 본문 전량 재투입(비쌈)
//   B 대상 = 노트 있음 & passBVersion 불일치(null 포함)                      → 저장된 노트만 재투입(쌈)
// 후보 질의·pinned 우선·limit은 두 경로가 공유한다(술어만 갈린다 — 정렬 규칙이 두 벌이 되면 드리프트).
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { papers, paperNotes } from "@/db/schema";
import type { Db } from "@/db/client";
import { sourceHashOf } from "./ingest-note";
import { PASS_A_VERSION, PASS_B_VERSION } from "./prompts";

export type NoteTarget = { id: string; title: string };

type CandidateRow = {
  id: string; title: string | null; fullText: string | null; queueState: string | null;
  noteId: string | null; noteHash: string | null; notePv: string | null; passBVersion: string | null;
};

/** 후보 질의 — 노트 대상이 될 수 있는 논문 전량(ready·active·본문 있음) + 노트 상태 좌조인. */
async function candidates(db: Db): Promise<CandidateRow[]> {
  return db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteId: paperNotes.paperId, noteHash: paperNotes.sourceHash,
      notePv: paperNotes.promptVersion, passBVersion: paperNotes.passBVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(and(eq(papers.status, "ready"), eq(papers.mapStatus, "active"), isNotNull(papers.fullText)))
    .orderBy(desc(papers.createdAt));
}

/** 공통 순위·절단 — pinned 우선, 그룹 내부는 createdAt desc 유지(JS sort는 stable). */
function rank(rows: CandidateRow[], limit: number): NoteTarget[] {
  return rows
    .sort((a, b) => (a.queueState === "pinned" ? 0 : 1) - (b.queueState === "pinned" ? 0 : 1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title ?? "(무제)" }));
}

/** Pass A(본문 → 노트) 대상. 기존 selectNoteTargets의 규칙 그대로 — 노트 없음·원문 변경·A 버전 불일치. */
export async function selectPassATargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(
    rows.filter((r) => r.noteId == null || r.noteHash !== sourceHashOf(r.fullText) || r.notePv !== PASS_A_VERSION),
    limit,
  );
}

/** Pass B(노트 → 분류 제안) 대상. 노트가 있어야 하고(입력이 그 노트다), 그 노트를 현행 B가 아직 처리하지
 *  않았을 때만. passBVersion=null(신규 노트·A 재실행으로 무효화)도 `!==`로 자연히 잡힌다. */
export async function selectPassBTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(rows.filter((r) => r.noteId != null && r.passBVersion !== PASS_B_VERSION), limit);
}
