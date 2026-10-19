/**
 * POST /api/papers/arxiv { arxivId, whyNote? } 본체(Home 비율 설계 §3.2·§4 · 브리프 §5b) —
 * 업로드 독의 arXiv 경로.
 * route는 얇고 검증·쓰기는 여기(meta-confirm/logic.ts와 같은 두께).
 *
 * 서버가 parseArxivInput으로 **다시** 정규화하는 이유: 클라만 믿으면 이 API를 직접 부르는 쪽
 * (재시도 스크립트·다음 화면)이 아무 문자열로 external 행을 만들 수 있고, 그 행은 fetch_pdf가
 * 실패해 '복구' 단계에 영원히 서 있는 유령이 된다.
 *
 * 201과 200을 가르는 것은 **생성 여부**다(§3.2): 같은 arxiv_id가 이미 있으면 흡수가 아니라
 * 생성 자체를 안 한 것이므로 200 + existing으로 말하고, 독은 그 논문으로 가는 링크를 보인다.
 */
import type { Db } from "@/db/client";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { createExternalPaper } from "@/corpus/external-paper";
import { fillWhyNoteIfEmpty, normalizeWhyNote, setWhyNote } from "@/corpus/why-note";

export const ARXIV_INPUT_ERROR = "arXiv ID 또는 링크가 아닙니다 (예: 2312.11805 · arxiv.org/abs/2312.11805)";

export type ArxivPaperResponse = {
  status: 200 | 201 | 400;
  body: { id: string } | { id: string; existing: true } | { error: string };
};

export async function createArxivPaper(db: Db, body: unknown): Promise<ArxivPaperResponse> {
  const raw = (body as { arxivId?: unknown } | null)?.arxivId;
  const arxivId = typeof raw === "string" ? parseArxivInput(raw) : null;
  if (arxivId === null) return { status: 400, body: { error: ARXIV_INPUT_ERROR } };

  const whyNote = normalizeWhyNote((body as { whyNote?: unknown } | null)?.whyNote);
  const { id, existing } = await createExternalPaper(db, { arxivId, entry: { via: "dock_arxiv", by: "user" } });
  // 새 논문이면 그대로 붙이고, 이미 있던 논문이면 **비어 있을 때만** 채운다(§5b) — 같은 ID를 다시
  // 넣는 것은 생성이 아니라 조회이고, 그 자리에서 예전 이유를 지우는 것은 사람의 뜻이 아니다
  // (기존 행의 메타를 덮지 않는다는 createExternalPaper의 규율과 같은 판단).
  if (existing) await fillWhyNoteIfEmpty(db, id, whyNote);
  else if (whyNote !== null) await setWhyNote(db, id, whyNote);
  return existing ? { status: 200, body: { id, existing: true } } : { status: 201, body: { id } };
}
