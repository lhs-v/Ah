/**
 * §10 상태 탭 데이터 — 신선도 카드·이력·대기열 잔량의 단일 로더.
 *
 * 대기열(③): 인용 확인·분류 인박스·needsLlm·형식 미인식·venue 수동 확정 후보. 각 화면 딥링크.
 *  - unrecognizedStyle은 rebuild 결과라 매 렌더 재계산이 부담 → 가장 최근 rebuild job_run.summary에서
 *    읽는다(§8 "주간 영속 기록은 §10 job_runs" 그대로 — job_runs가 이 값의 영속 저장소).
 */
import { and, count, desc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { citations, classifyInbox, papers, jobRuns } from "@/db/schema";
import { buildFreshnessCards, type FreshnessCard } from "./schedule";
import { recentRuns, lastOkBySource, type JobRunRow } from "./job-runs";

/** venue 수동 확정 후보 여부(§9): 정본 미연결 + 원문 문자열이 유의미(arXiv/저장소류 아님). 순수. */
export function isVenueCandidate(venueId: string | null, venue: string | null): boolean {
  if (venueId != null) return false; // 이미 정본 연결됨
  const v = (venue ?? "").trim().toLowerCase();
  if (v === "") return false; // 미게재(문자열 없음) — 후보 아님
  if (v.startsWith("arxiv") || v.includes("arxiv.org")) return false; // 프리프린트 저장소는 게재처 아님
  return true;
}

export type StatusQueue = {
  citations: number; // 인용 확인 pending
  classify: number; // 분류 인박스 pending
  needsLlm: number; // signals.needsLlm && !llmJudged
  unrecognizedStyle: number; // 최근 rebuild가 보고한 형식 미인식 논문 수
  venueCandidates: number; // 정본 미연결 + 유의미 venue 문자열
};

export type StatusData = {
  freshness: FreshnessCard[];
  runs: JobRunRow[];
  queue: StatusQueue;
};

export async function loadStatusData(db: Db, now: number = Date.now()): Promise<StatusData> {
  const lastOk = await lastOkBySource(db);
  const freshness = buildFreshnessCards(lastOk, now);
  const runs = await recentRuns(db, 20);

  const [citPending] = await db.select({ n: count() }).from(citations).where(eq(citations.status, "pending"));
  const [clsPending] = await db.select({ n: count() }).from(classifyInbox).where(eq(classifyInbox.status, "pending"));

  // needsLlm: llm-judge.ts와 술어 완전 일치 — status in (auto,pending) 사전 필터 + signals 검사.
  // status 필터 없으면 rejected 회색지대 인용(거절해도 signals.needsLlm 잔존 — decide.ts)이 과다
  // 계상되어, judge가 절대 손대지 않는 건까지 "판정 대기"로 부풀린다(07-19 리뷰).
  const sigRows = await db
    .select({ signals: citations.signals })
    .from(citations)
    .where(or(eq(citations.status, "auto"), eq(citations.status, "pending")));
  const needsLlm = sigRows.filter((r) => {
    const s = (r.signals ?? {}) as Record<string, unknown>;
    return s.needsLlm === true && s.llmJudged !== true;
  }).length;

  // venue 후보: venueId null 행만 읽어 원문 문자열로 판정(순수 술어).
  const venueRows = await db
    .select({ venue: papers.venue })
    .from(papers)
    .where(isNull(papers.venueId));
  const venueCandidates = venueRows.filter((r) => isVenueCandidate(null, r.venue)).length;

  // unrecognizedStyle: 최근 rebuild job_run.summary.unrecognizedStyle 배열 길이(없으면 0).
  const [lastRebuild] = await db
    .select({ summary: jobRuns.summary })
    .from(jobRuns)
    .where(and(eq(jobRuns.job, "rebuild"), eq(jobRuns.ok, true)))
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  const us = (lastRebuild?.summary as Record<string, unknown> | undefined)?.unrecognizedStyle;
  const unrecognizedStyle = Array.isArray(us) ? us.length : 0;

  return {
    freshness,
    runs,
    queue: {
      citations: Number(citPending?.n ?? 0),
      classify: Number(clsPending?.n ?? 0),
      needsLlm,
      unrecognizedStyle,
      venueCandidates,
    },
  };
}
