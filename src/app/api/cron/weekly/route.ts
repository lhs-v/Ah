import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { harvestBatch, harvestTopAuthors } from "@/ingest/harvest";
import { s2ById, s2References, s2CitationContexts, s2AuthorDetails } from "@/ingest/semantic-scholar";
import { harvestCwcBatch } from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit } from "@/ingest/github";
import { harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage, hfFilterArxiv } from "@/ingest/conferences";
import { buildCitationsForCorpus } from "@/citations/build";
import { rebuildAllEdges } from "@/graph/edges";
import { judgeBatch } from "@/citations/llm-judge";
import { evolutionProposals } from "@/classify/my-areas";
import { weeklyHandler } from "./logic";

export const dynamic = "force-dynamic";
// 최장 단계(S2 10편 × 3연쇄 × 1.1s 페이싱 + CWC 30편)를 감안해 상한을 늘린다(로컬 수동 실행 전제).
export const maxDuration = 300;

/**
 * 주간 갱신 루틴 (E-4 §7 확정 계약) — 수동 POST.
 *  ① CWC 재수확 오래된 순 30편  ② S2 계량 재수확 오래된 순 10편  ③ authors 갱신
 *  ④ citations rebuild(+edges 재파생)  ⑤ needsLlm 배치 20  ⑥ 진화 제안 재생성
 * 각 단계 try/catch 순차 — 부분 실패 허용(멱등), 결과 JSON에 단계별 카운트/에러 기록.
 * 하니스 크론 등록은 사용자 결정(보고서 옵션 제시). S2는 스로틀이면 failed 기록될 수 있음(정상).
 * 동시성 가드(I2): 로컬 단일 사용자 전제 — in-flight 중 재진입 시 409(인증은 플랜 5 Auth 몫).
 */
export async function POST() {
  const result = await weeklyHandler({
    cwc: () => harvestCwcBatch(db, { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount }, 30),
    github: () => harvestGithubStats(db, { fetchRepo: ghFetchRepo }, githubBatchLimit()),
    conferences: () => harvestConferences(db, { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage, filter: hfFilterArxiv }),
    s2: () => harvestBatch(db, { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs: 1100 }, 10),
    authors: () => harvestTopAuthors(db, s2AuthorDetails, 1100),
    rebuild: async () => {
      const report = await buildCitationsForCorpus(db);
      const edgesRebuilt = await rebuildAllEdges(db);
      return { ...report, edgesRebuilt };
    },
    judge: () => judgeBatch(db, 20),
    evolution: () => evolutionProposals(db),
  });
  return NextResponse.json(result.body, { status: result.status });
}
