/**
 * "왜 보는가" 한 줄의 **서버 쓰기**(브리프 §5) — 두 갈래(덮어쓰기·빈 자리만 채우기).
 *
 * 이 텍스트는 **사람 소유**다(수집이 채우지 않는다). 구 분류 카드가 확인 시각과 함께 받던 값을
 * 카드 폐지 뒤 세 입구가 나눠 받는다: 업로드(POST /api/papers)·arXiv 추가(POST /api/papers/arxiv)·
 * 논문 페이지 헤더 편집(PATCH /api/papers/[id]/why).
 *
 * 정규화 규칙(앞뒤 trim·WHY_NOTE_MAX자·빈 문자열→null)은 여기 없다 — **클라도 쓰는 순수 조각**이라
 * `./why-note-rules`에 산다(클라 번들 규율: "use client" 모듈이 drizzle 실물을 끌고 오지 않게).
 * 여기서 재수출하므로 서버 쪽 호출부는 이 파일 하나만 import하면 된다.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export { WHY_NOTE_MAX, normalizeWhyNote } from "./why-note-rules";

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
