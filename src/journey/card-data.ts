/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계를 먼저 계산하고 **그 단계가 쓰는 것만** 투영한다.
 *
 * 왜 단계별 분기인가: 카드는 서로 다른 재료를 쓴다(복구=상태·arXiv / 메타=서지·본문 추정 제목).
 * 한 덩어리로 전부 싣으면 논문 페이지·Home·인박스가 매번 곱절을 읽는다. 단계 규칙은 여기 적지
 * 않는다 — getJourneyStage(T1) 한 원천.
 * 2026-09-20 개념 층 K6 — 정리 카드가 폐지돼 로더는 두 단계만 투영한다.
 *
 * 로더는 **아무것도 쓰지 않는다**: 구 분류 단계의 후보 행 생성(멱등 제안)은 그 카드와 함께
 * 폐지됐다(2026-09-20 — 주 태스크 자동 결정).
 *
 * 서버 전용(drizzle 값 import). 클라 카드(app/journey/*)는 여기서 **타입만** 가져간다.
 */
import { asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperAuthors, authors } from "@/db/schema";
import { getJourneyStage } from "@/journey/stage";
import { guessTitle } from "@/ingest/firstpage";
import { yearStr } from "@/lib/year";

export type JourneyCardData =
  | { stage: "repair"; paper: { id: string; title: string | null; status: "needs_review" | "failed"; arxivId: string | null; hasPdf: boolean } }
  | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
  | { stage: "done"; paper: { id: string; title: string | null } };

export async function loadJourneyCardData(db: Db, paperId: string): Promise<JourneyCardData | null> {
  const [paper] = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath,
      arxivId: papers.arxivId, s2Id: papers.s2Id, venue: papers.venue, publicationDate: papers.publicationDate,
      firstPage: papers.firstPage,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
    })
    .from(papers)
    .where(eq(papers.id, paperId));
  if (!paper) return null;

  const stage = getJourneyStage({
    status: paper.status,
    pdfPath: paper.pdfPath,
    metaSource: paper.metaSource,
    metaConfirmedAt: paper.metaConfirmedAt,
  });

  if (stage === "repair") {
    return {
      stage: "repair",
      paper: {
        id: paper.id, title: paper.title,
        // repair는 status 둘 외에 "ready인데 pdf가 없는" 갈래도 포함한다(§3.1) — 카드 어휘는 둘뿐이라
        // failed가 아니면 "메타 미해소"로 내린다(구 inbox-client ④ 행의 표기와 같은 뜻).
        status: paper.status === "failed" ? "failed" : "needs_review",
        arxivId: paper.arxivId, hasPdf: paper.pdfPath != null,
      },
    };
  }

  if (stage === "confirm_meta") {
    const authorRows = await db
      .select({ name: authors.name, position: paperAuthors.position })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(asc(paperAuthors.position));
    return {
      stage: "confirm_meta",
      paper: {
        id: paper.id, title: paper.title,
        authors: authorRows.slice(0, 3).map((r) => r.name),
        year: yearStr(paper.publicationDate),
        // venue는 **원문 문자열**이다(정본 약칭이 아니라): 이 카드가 묻는 것은 "붙은 메타가 이 논문의
        // 것인가"이고, 그 판단 재료는 방금 붙은 원문이다(venueLabel은 확정 뒤 화면들의 몫).
        venue: paper.venue,
        arxivId: paper.arxivId, s2Id: paper.s2Id,
        guessedTitle: paper.firstPage ? guessTitle(paper.firstPage) : null,
      },
    };
  }

  return { stage: "done", paper: { id: paper.id, title: paper.title } };
}
