/**
 * GET /api/papers/[id]/status 본체(Home 비율 설계 §3.2·§4) — 업로드 독이 3초마다 묻는 한 줄.
 *
 * 단계는 **getJourneyStage 한 원천**에서 나온다(스펙 §3.1 말미의 규율): 독이 "status==='ready'면
 * 끝"이라고 자기 규칙을 새로 적으면, 같은 논문을 두고 홈 독과 /inbox가 다른 말을 한다.
 *
 * uuid가 아닌 id도 404다(400이 아니라). 이 경로의 응답 표(§4)에 400이 없기도 하고, 독의 입장에서
 * "그런 논문 없음"과 "id가 이상함"은 같은 결말(폴링 중단)이라 두 갈래로 말할 이유가 없다.
 * 형식 검사를 먼저 하는 이유는 DB 쪽 uuid 비교가 형식 밖 문자열에 예외를 던지기 때문이다.
 */
import { and, count, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, classifyInbox, JOURNEY_SUGGEST_KINDS } from "@/db/schema";
import { getJourneyStage, type JourneyStage } from "@/journey/stage";
import { isUuid } from "@/app/api/authors/[id]/author-identity";

export type PaperStatusValue = {
  status: "processing" | "needs_review" | "ready" | "failed";
  title: string | null;
  stage: JourneyStage;
};
export type PaperStatusResult =
  | { ok: true; value: PaperStatusValue }
  | { ok: false; status: 404 };

export async function loadPaperStatus(db: Db, paperId: string): Promise<PaperStatusResult> {
  if (!isUuid(paperId)) return { ok: false, status: 404 };
  const [paper] = await db
    .select({
      status: papers.status, title: papers.title, pdfPath: papers.pdfPath,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
      triageConfirmedAt: papers.triageConfirmedAt,
    })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404 };

  // 그 논문의 pending 제안 수 — 여정 큐(queue.ts)의 group by와 같은 jsonb 경로, 한 편만 센다.
  const [row] = await db
    .select({ n: count() })
    .from(classifyInbox)
    .where(
      and(
        eq(classifyInbox.status, "pending"),
        inArray(classifyInbox.kind, [...JOURNEY_SUGGEST_KINDS]),
        sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
      ),
    );

  const stage = getJourneyStage({
    status: paper.status,
    pdfPath: paper.pdfPath,
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
    triageConfirmedAt: paper.triageConfirmedAt,
    pendingSuggestionCount: Number(row?.n ?? 0),
  });
  return { ok: true, value: { status: paper.status, title: paper.title, stage } };
}
