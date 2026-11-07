/**
 * unresolved 포착 행의 자동 연결(2026-10-19 실사고 — 제목으로 온 포착이 unresolved로 남았는데 같은 논문이 뒤에 arXiv ID로 들어와 손으로
 * 이었다). 인입 metadata 단계(src/ingest/steps.ts)가 제목을 확정한 **직후** 부른다: 원장 중 `paper_id null ∧ undone_at null ∧
 * resolved_by 'none'`이고 ref 원문을 정규화한 것이 확정 제목을 정규화한 것과 같은 행을 이 논문에 잇는다(paper_id·resolved_by 'title').
 * 이어진 행은 인박스 수집 복구 카드에서 저절로 내려간다(카드·카운트 술어 UNRESOLVED_CAPTURE가 paper_id null만 본다 — ledger.ts).
 * 되돌린(무시한) 행은 잇지 않는다 — 사람이 버린 포착이다. 정규화는 중복 판정과 같은 normalizeTitle 한 벌(capture.ts).
 * ref 끝의 출처 꼬리("(저자, 연도)" — 미해결 제목 ref의 절반 이상)는 포착과 같은 refTitleKeys로 뗀 것도 본다(안 그러면 그 행은 같은 논문이 들어와도 영영 안 이어진다).
 * 비교는 **완전 일치**로 둔다 — 포착의 유사도 대조(refMatchesTitle)는 S2 응답을 걸러 내는 문이고, 여기는 사람 확인 없이 원장 행을 논문에 못 박는 자리라
 * 더 엄해야 한다(대조 문턱은 표기 차이를 받는다).
 * 쓰기는 src/capture/* 한 곳 규율 그대로 여기 있다(ARCHITECTURE 소유권 표 paper_captures 줄).
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import { appendWhyNote, normalizeTitle, refTitleKeys } from "./capture";

/** 순수 — 후보 행 중 ref 원문(끝의 출처 꼬리를 뗀 것 포함)이 제목과 (정규화해) 같은 것의 id. 제목이 비면(정규화 뒤 빈 문자열) 아무것도 고르지 않는다. */
export function capturesMatchingTitle(rows: { id: string; refRaw: string }[], title: string | null): string[] {
  const want = title ? normalizeTitle(title) : "";
  if (want === "") return [];
  return rows.filter((r) => refTitleKeys(r.refRaw).includes(want)).map((r) => r.id);
}

/** 제목이 확정된 논문에 같은 제목의 unresolved 포착 행을 잇는다 — 이은 행 수. 조건부 UPDATE라 그 사이 사람이 재시도·무시한 행은 덮지 않는다.
 *  이은 행의 이유는 논문의 why_note에 이어 쓴다(appendWhyNote — 포착·인박스 재시도와 같은 규칙; 안 하면 제목으로 온 포착의 이유만
 *  논문에 안 남는다 — 구현 리뷰 우려 1). */
export async function linkUnresolvedCaptures(db: Db, paperId: string, title: string | null, now: Date = new Date()): Promise<number> {
  if (!title || normalizeTitle(title) === "") return 0;
  const open = and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt), eq(paperCaptures.resolvedBy, "none"));
  const rows = await db.select({ id: paperCaptures.id, refRaw: paperCaptures.refRaw }).from(paperCaptures).where(open);
  const ids = capturesMatchingTitle(rows, title);
  if (ids.length === 0) return 0;
  const linked = await db.update(paperCaptures).set({ paperId, resolvedBy: "title" })
    .where(and(inArray(paperCaptures.id, ids), open))
    .returning({ id: paperCaptures.id, why: paperCaptures.why });
  for (const r of linked) await appendWhyNote(db, paperId, r.why, now);
  return linked.length;
}
