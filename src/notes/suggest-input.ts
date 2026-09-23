// suggest 잡(정리 노트 없이 연결 제안만 재실행 — 노트 있음 ∧ suggestVersion 낡음)의 입력 복원 — 저장된 노트에서 연결 제안 프롬프트 재료를 꺼낸다.
//
// 왜 필요한가: Pass B는 paper_notes에 산출물을 쓰지 않는다(제안은 classify_inbox·paper_tasks/paper_methods).
// 즉 B의 입력(신호 + 섹션 요약)은 이미 Pass A가 DB에 남겨둔 것이라, B 프롬프트를 고쳤을 때 본문 전량을
// 다시 넣는 비싼 Pass A를 재실행할 이유가 없다. 이 함수가 그 "B만 다시 돌리는" 경로의 입력단이다.
//
// 요약(sectionsDigest)은 buildSectionsDigest를 그대로 호출한다 — 러너가 Pass A 직후 만드는 것과
// **같은 함수**여야 B 단독 실행이 연속 실행과 다른 입력을 만들지 않는다(tests/notes/suggest-input.test.ts가
// 저장 왕복 후에도 동일함을 실측으로 못박는다).
import { eq } from "drizzle-orm";
import { paperNotes } from "@/db/schema";
import type { Db } from "@/db/client";
import { buildSectionsDigest } from "./prompts";
import type { NoteSections, NoteSignals } from "./types";

export type SuggestInput = { signals: NoteSignals; sectionsDigest: string };

/** 저장된 노트 → Pass B 입력. 노트가 없으면 null(= A를 먼저 돌려야 한다 — 러너가 건너뛴다). */
export async function loadSuggestInput(db: Db, paperId: string): Promise<SuggestInput | null> {
  const [note] = await db
    .select({ sections: paperNotes.sections, signals: paperNotes.signals })
    .from(paperNotes)
    .where(eq(paperNotes.paperId, paperId));
  if (!note) return null;
  // signals는 Pass A 파서(parseNoteOutput)가 3키 문자열 배열로 정규화해 저장한 것이라 그대로 신뢰한다.
  // 다만 구 노트·손상 행을 대비해 키 누락은 빈 배열로 메운다(프롬프트에 undefined가 새는 것 방지).
  const s = (note.signals ?? {}) as Partial<NoteSignals>;
  return {
    signals: { concepts: s.concepts ?? [], methods: s.methods ?? [], problems: s.problems ?? [] },
    sectionsDigest: buildSectionsDigest(note.sections as NoteSections),
  };
}
