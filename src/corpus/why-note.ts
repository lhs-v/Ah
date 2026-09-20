/**
 * "왜 보는가" 한 줄의 단일 원천(브리프 §5) — 정규화 규칙 + 쓰기 두 갈래.
 *
 * 이 텍스트는 **사람 소유**다(수집이 채우지 않는다). 구 분류 카드가 확인 시각과 함께 받던 값을
 * 카드 폐지 뒤 세 입구가 나눠 받는다: 업로드(POST /api/papers)·arXiv 추가(POST /api/papers/arxiv)·
 * 논문 페이지 헤더 편집(PATCH /api/papers/[id]/why). 규칙을 세 곳에 따로 적으면 같은 문장이
 * 입구마다 다르게 잘린다 — 그래서 정규화는 여기 한 벌이다.
 *
 * 규칙: trim → 300자 절단 → 빈 문자열은 **null**(DB에 빈 문자열을 남기지 않는다: 화면이
 * "왜 보나요? +" 링크를 보일지 말지를 null 하나로 판단한다). 300은 rejectSuggestion 사유 상한과
 * 같은 값이고 DB 제약이 아니라 API 검증이다(schema.ts why_note 도크).
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export const WHY_NOTE_MAX = 300;

/** 임의 입력 → 저장형(문자열 또는 null). 문자열이 아닌 값(누락·숫자·null)은 전부 null이다. */
export function normalizeWhyNote(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().slice(0, WHY_NOTE_MAX);
  return trimmed === "" ? null : trimmed;
}

/** 그대로 덮어쓴다(생성 직후·헤더 편집). null이면 지운다. */
export async function setWhyNote(db: Db, paperId: string, note: string | null): Promise<void> {
  await db.update(papers).set({ whyNote: note }).where(eq(papers.id, paperId));
}

/**
 * **비어 있을 때만** 채운다(arXiv 재추가 경로 — §5b). 같은 논문을 다시 넣는 사람은 보통 이유를
 * 다시 적을 뿐이지 예전 이유를 지우려는 것이 아니다. 빈 문자열도 "비어 있음"으로 친다(구 데이터).
 * 읽고-판단-쓰기가 아니라 한 UPDATE의 WHERE인 이유는 두 요청이 겹칠 때 서로를 덮지 않게 하기 위해서다.
 */
export async function fillWhyNoteIfEmpty(db: Db, paperId: string, note: string | null): Promise<void> {
  if (note === null) return;
  await db
    .update(papers)
    .set({ whyNote: note })
    .where(and(eq(papers.id, paperId), or(isNull(papers.whyNote), sql`btrim(${papers.whyNote}) = ''`)));
}
