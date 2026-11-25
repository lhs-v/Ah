/**
 * 여정 카드 데이터 로더(스펙 §4) — 단계를 먼저 계산하고 **그 단계가 쓰는 것만** 투영한다.
 *
 * 왜 단계별 분기인가: 카드는 서로 다른 재료를 쓴다(복구=상태·arXiv·실패 사유 / 메타=서지·본문 추정 제목).
 * 한 덩어리로 전부 싣으면 논문 페이지·Home·인박스가 매번 곱절을 읽는다. 단계 규칙은 여기 적지
 * 않는다 — getJourneyStage(T1) 한 원천.
 * 2026-09-20 개념 층 K6 — 정리 카드가 폐지돼 로더는 두 단계만 투영한다.
 *
 * 두 입구, 한 몸: loadJourneyCardData(한 편 — 논문 페이지·Home 정리 블록)와 loadJourneyCardsData(여러 편 — 인박스 수집 복구
 * 흐름의 앞 N장, 2026-10-04). 여러 편은 논문마다 따로 묻지 않는다 — papers 1방 + (메타 확인 편의) 저자 1방 + (실패 편의)
 * 실패 잡 1방, 질의 수가 편수와 무관하다. 한 편 입구는 여러 편 입구에 id 하나를 넘긴다(투영 규칙 한 벌).
 *
 * 로더는 **아무것도 쓰지 않는다**: 구 분류 단계의 후보 행 생성(멱등 제안)은 그 카드와 함께
 * 폐지됐다(2026-09-20 — 주 태스크 자동 결정).
 *
 * 서버 전용(drizzle 값 import). 클라 카드(app/journey/* · app/inbox/repair-card.tsx)는 여기서 **타입만** 가져간다.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperAuthors, authors, ingestJobs } from "@/db/schema";
import { getJourneyStage } from "@/journey/stage";
import type { RepairStatus } from "@/journey/repair-mode";
import { guessTitle } from "@/ingest/firstpage";
import { yearStr } from "@/lib/year";

/** 복구 카드의 "왜 못 들어왔나" — 가장 최근 실패 잡의 스텝·오류(status=failed 논문만. 오류는 앞 200자).
 *  "최근"은 잡 생성 순(created_at)이다: ingest_jobs에 실패·갱신 시각 칸이 없다(run_after는 백오프 예약 시각이라 실패 시각이 아니다).
 *  재시도는 같은 잡 행을 다시 돌리므로(retryPaper) 한 논문의 실패 잡은 대개 스텝마다 한 행이고, 생성 순이 곧 사슬 순서다. */
export type JourneyFailure = { step: string; error: string | null };

export type JourneyCardData =
  | { stage: "repair"; paper: { id: string; title: string | null; status: RepairStatus; arxivId: string | null; hasPdf: boolean; failure: JourneyFailure | null } }
  | { stage: "confirm_meta"; paper: { id: string; title: string | null; authors: string[]; year: string | null; venue: string | null; arxivId: string | null; s2Id: string | null; guessedTitle: string | null } }
  | { stage: "done"; paper: { id: string; title: string | null } };

const FAILURE_ERROR_MAX = 200;

export async function loadJourneyCardData(db: Db, paperId: string): Promise<JourneyCardData | null> {
  return (await loadJourneyCardsData(db, [paperId]))[0] ?? null;
}

/** 여러 편 — 넘긴 id 순서대로, 없는 논문은 빠진다. */
export async function loadJourneyCardsData(db: Db, paperIds: string[]): Promise<JourneyCardData[]> {
  if (paperIds.length === 0) return [];
  const rows = await db
    .select({
      id: papers.id, title: papers.title, status: papers.status, pdfPath: papers.pdfPath, noPdfReason: papers.noPdfReason,
      arxivId: papers.arxivId, s2Id: papers.s2Id, venue: papers.venue, publicationDate: papers.publicationDate,
      firstPage: papers.firstPage,
      metaSource: papers.metaSource, metaConfirmedAt: papers.metaConfirmedAt,
    })
    .from(papers)
    .where(inArray(papers.id, paperIds));
  const staged = rows.map((paper) => ({
    paper,
    stage: getJourneyStage({
      status: paper.status,
      pdfPath: paper.pdfPath,
      noPdfReason: paper.noPdfReason,
      metaSource: paper.metaSource,
      metaConfirmedAt: paper.metaConfirmedAt,
    }),
  }));

  const metaIds = staged.filter((s) => s.stage === "confirm_meta").map((s) => s.paper.id);
  const authorsOf = new Map<string, string[]>();
  if (metaIds.length > 0) {
    const authorRows = await db
      .select({ paperId: paperAuthors.paperId, name: authors.name })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(inArray(paperAuthors.paperId, metaIds))
      .orderBy(asc(paperAuthors.position));
    for (const r of authorRows) authorsOf.set(r.paperId, [...(authorsOf.get(r.paperId) ?? []), r.name]);
  }

  const failedIds = staged.filter((s) => s.stage === "repair" && s.paper.status === "failed").map((s) => s.paper.id);
  const failureOf = new Map<string, JourneyFailure>();
  if (failedIds.length > 0) {
    const jobRows = await db
      .select({ paperId: ingestJobs.paperId, step: ingestJobs.step, error: ingestJobs.error })
      .from(ingestJobs)
      .where(and(inArray(ingestJobs.paperId, failedIds), eq(ingestJobs.status, "failed")))
      .orderBy(desc(ingestJobs.createdAt));
    for (const j of jobRows) {
      if (failureOf.has(j.paperId)) continue; // 최근 것이 먼저 온다
      failureOf.set(j.paperId, { step: j.step, error: j.error ? j.error.slice(0, FAILURE_ERROR_MAX) : null });
    }
  }

  const byId = new Map(staged.map((s) => [s.paper.id, s] as const));
  const out: JourneyCardData[] = [];
  for (const id of paperIds) {
    const s = byId.get(id);
    if (!s) continue;
    const paper = s.paper;
    if (s.stage === "repair") {
      out.push({
        stage: "repair",
        paper: {
          id: paper.id, title: paper.title,
          // repair는 status 둘 외에 "ready인데 pdf가 없는" 갈래와 "처리 중인데 pdf가 아직 없는" 갈래도 포함한다(§3.1).
          // 처리 중은 그대로 processing(기계 차례 — 카드가 행동 없이 "처리 중"이라 적는다, repair-mode). 그 밖은 failed가
          // 아니면 "메타 미해소"로 내린다(구 inbox-client ④ 행의 표기와 같은 뜻).
          status: paper.status === "failed" ? "failed" : paper.status === "processing" ? "processing" : "needs_review",
          arxivId: paper.arxivId, hasPdf: paper.pdfPath != null,
          failure: failureOf.get(paper.id) ?? null,
        },
      });
    } else if (s.stage === "confirm_meta") {
      out.push({
        stage: "confirm_meta",
        paper: {
          id: paper.id, title: paper.title,
          authors: (authorsOf.get(paper.id) ?? []).slice(0, 3),
          year: yearStr(paper.publicationDate),
          // venue는 **원문 문자열**이다(정본 약칭이 아니라): 이 카드가 묻는 것은 "붙은 메타가 이 논문의
          // 것인가"이고, 그 판단 재료는 방금 붙은 원문이다(venueLabel은 확정 뒤 화면들의 몫).
          venue: paper.venue,
          arxivId: paper.arxivId, s2Id: paper.s2Id,
          guessedTitle: paper.firstPage ? guessTitle(paper.firstPage) : null,
        },
      });
    } else {
      out.push({ stage: "done", paper: { id: paper.id, title: paper.title } });
    }
  }
  return out;
}
