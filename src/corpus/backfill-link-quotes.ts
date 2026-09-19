// 링크 quotes 승인분 백필(링크 quotes Task 2) — 승인된 인박스 카드(classify_inbox, approved)의
// payload.quotes를 링크 테이블(paper_tasks·paper_methods)로 옮기는 일회성·idempotent 작업.
// backfill-references.ts 선례(잡 큐 밖 — 여기선 LLM도 위키도 건드리지 않고 링크 행의 빈 칸만 채운다).
// 규칙은 쓰기 3경로(ingest-note 자동 적용·approve-suggestion 승인·재실행 coalesce)와 동일:
// **quotes IS NULL일 때만 채운다** — 있는 quotes는 절대 덮지 않는다.
import { and, eq, inArray, isNull } from "drizzle-orm";
import { classifyInbox, methods, tasks, paperMethods, paperTasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { KIND_OF } from "@/notes/ingest-note";

// 카드 payload(ingest-note 적립 + approve-suggestion 병합분). approvedAs는 E-1 교정 승인의 감사 기록 —
// 있으면 실제 링크는 원 slug가 아니라 **approvedAs.slug**에 있다(매칭은 approvedAs.slug ?? slug).
type BackfillPayload = { paperId?: string; slug?: string; quotes?: unknown; approvedAs?: { slug?: string } };

/** 집계 — 조용히 사라지는 카드가 없게 전 갈래를 센다(이 리포의 규율). */
export type BackfillLinkQuotesResult = {
  filled: number; // 채운 링크
  skippedHasQuotes: number; // 이미 quotes 있음(idempotent 재실행·note_auto 선충전)
  skippedEmpty: number; // 카드 quotes가 비어 건너뜀 — 링크는 null 유지(재실행 복구 기회 보존)
  noLink: number; // 링크 없음(수동 삭제·merged 개념 등)
};

/** payload quotes → 저장 값. 백필은 파서(parseSuggestOutput)를 거치지 않는 유일한 쓰기 경로라
 *  비문자열 원소를 여기서 직접 걸러야 한다. 걸러서 비면 null = **쓰지 않음** — []를 쓰면 coalesce가
 *  non-null로 보고 그 링크만 SUGGEST_PROMPT_VERSION 재실행 복구가 영구히 막힌다(approve-suggestion.ts
 *  quotesOf와 같은 null 의미론: null=저장 전, []를 만들지 않는다). */
function normalizeQuotes(quotes: unknown): string[] | null {
  if (!Array.isArray(quotes)) return null;
  const strings = quotes.filter((q): q is string => typeof q === "string");
  return strings.length > 0 ? strings : null;
}

export async function backfillLinkQuotes(db: Db): Promise<BackfillLinkQuotesResult> {
  const result: BackfillLinkQuotesResult = { filled: 0, skippedHasQuotes: 0, skippedEmpty: 0, noLink: 0 };

  // 엔티티 해소 맵 — 승인 경로와 같은 규칙: 개념은 active만(merged는 죽은 포인터 — 백필이 되살리지
  // 않는다), tasks는 status 컬럼이 없어 전량. 미해소는 링크도 없다는 뜻이라 noLink로 센다.
  const methodBySlug = new Map(
    (await db.select({ id: methods.id, slug: methods.slug }).from(methods).where(eq(methods.status, "active"))).map((m) => [m.slug, m.id] as const),
  );
  const taskBySlug = new Map(
    (await db.select({ id: tasks.id, slug: tasks.slug }).from(tasks)).map((t) => [t.slug, t.id] as const),
  );

  const cards = await db
    .select({ kind: classifyInbox.kind, payload: classifyInbox.payload })
    .from(classifyInbox)
    .where(and(inArray(classifyInbox.kind, [KIND_OF.task, KIND_OF.concept]), eq(classifyInbox.status, "approved")));

  for (const card of cards) {
    const payload = card.payload as BackfillPayload;
    const slug = payload.approvedAs?.slug ?? payload.slug; // E-1 교정 승인 — 실제 링크는 교정 slug에 있다
    const quotes = normalizeQuotes(payload.quotes);
    if (quotes === null) { result.skippedEmpty++; continue; } // 쓸 것이 없으면 링크를 건드리지 않는다
    if (card.kind === KIND_OF.concept) {
      const methodId = slug !== undefined ? methodBySlug.get(slug) : undefined;
      if (methodId === undefined || payload.paperId === undefined) { result.noLink++; continue; }
      const [link] = await db.select({ quotes: paperMethods.quotes }).from(paperMethods)
        .where(and(eq(paperMethods.paperId, payload.paperId), eq(paperMethods.methodId, methodId)));
      if (!link) { result.noLink++; continue; }
      if (link.quotes !== null) { result.skippedHasQuotes++; continue; }
      // WHERE에 isNull을 한 번 더 거는 이유: "null일 때만 채움"을 UPDATE 문 자체가 보증하게 —
      // 위 판독과 갱신 사이에 다른 쓰기 경로(승인·Pass B)가 끼어도 있는 quotes를 덮지 않는다.
      await db.update(paperMethods).set({ quotes })
        .where(and(eq(paperMethods.paperId, payload.paperId), eq(paperMethods.methodId, methodId), isNull(paperMethods.quotes)));
      result.filled++;
    } else {
      const taskId = slug !== undefined ? taskBySlug.get(slug) : undefined;
      if (taskId === undefined || payload.paperId === undefined) { result.noLink++; continue; }
      const [link] = await db.select({ quotes: paperTasks.quotes }).from(paperTasks)
        .where(and(eq(paperTasks.paperId, payload.paperId), eq(paperTasks.taskId, taskId)));
      if (!link) { result.noLink++; continue; }
      if (link.quotes !== null) { result.skippedHasQuotes++; continue; }
      await db.update(paperTasks).set({ quotes })
        .where(and(eq(paperTasks.paperId, payload.paperId), eq(paperTasks.taskId, taskId), isNull(paperTasks.quotes)));
      result.filled++;
    }
  }
  return result;
}
