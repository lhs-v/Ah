/**
 * §10 주간 스텝 조립 — route.ts와 헤드리스 러너가 공유하는 단일 원천.
 *
 * 조립(어떤 함수를 어떤 인자로)은 여기 한 곳. weeklyHandler(logic.ts)는 순수하게 두고,
 * job_runs 기록은 이 계층에서 각 스텝·전체를 recordRun으로 감싸 얹는다(logic 불변·이력만 추가).
 */
import type { Db } from "@/db/client";
import { harvestBatch, harvestTopAuthors } from "@/ingest/harvest";
import { s2ById, s2References, s2CitationContexts, s2AuthorDetails } from "@/ingest/semantic-scholar";
import { harvestCwcBatch, seedCwcBenchmarks } from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit } from "@/ingest/github";
import { harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage, hfFilterArxiv } from "@/ingest/conferences";
import { buildCitationsForCorpus } from "@/citations/build";
import { judgeBatch } from "@/citations/llm-judge";
import { evolutionProposals } from "@/classify/my-areas";
import type { WeeklySteps } from "@/app/api/cron/weekly/logic";
import { recordRun } from "./job-runs";

/** 실제 수확·판정 스텝 조립(부수효과 진입점 — route.ts에서 옮겨온 단일 원천). */
export function buildWeeklySteps(db: Db): WeeklySteps {
  return {
    cwc: async () => {
      const report = await harvestCwcBatch(db, { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount }, 30);
      // 벤치마크 시드(§4-1) — 방금 수확이 papers.benchmark_dataset에 실은 문자열을 엔티티+링크로
      // 승격. 여기(주간 스텝)가 정규 배선이다: /api/harvest cwcSync 분기의 호출은 수동 재시드 전용이라
      // 그것만으로는 신규 벤치마크가 영영 시드되지 않는다. 멱등·로컬 DB만 읽음(외부 콜 0).
      const benchmarkSeed = await seedCwcBenchmarks(db);
      return { ...report, benchmarkSeed };
    },
    github: () => harvestGithubStats(db, { fetchRepo: ghFetchRepo }, githubBatchLimit()),
    conferences: () => harvestConferences(db, { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage, filter: hfFilterArxiv }),
    s2: () => harvestBatch(db, { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs: 1100 }, 10),
    authors: () => harvestTopAuthors(db, s2AuthorDetails, 1100),
    // 07-18 단일 원천화: 엣지 재파생 폐지 — 지도는 citations를 직접 읽는다.
    rebuild: () => buildCitationsForCorpus(db),
    judge: () => judgeBatch(db, 20),
    evolution: () => evolutionProposals(db),
  };
}

/**
 * 각 스텝을 recordRun으로 감싼 버전 — 개별 잡 이력(신선도 원천)을 남긴다.
 * authors/evolution은 logic.ts가 반환을 {updated}/{ok}로 감싸므로 그 전 단계(원 반환)를 기록한다.
 * recordRun이 예외를 재던지고 logic.ts의 try/catch가 그것을 잡아 result에 남긴다(부분 실패 유지).
 */
export function recordedWeeklySteps(db: Db, base: WeeklySteps = buildWeeklySteps(db)): WeeklySteps {
  return {
    cwc: () => recordRun(db, "cwc", base.cwc),
    github: () => recordRun(db, "github", base.github),
    conferences: () => recordRun(db, "conferences", base.conferences),
    s2: () => recordRun(db, "s2", base.s2),
    authors: () => recordRun(db, "authors", base.authors),
    rebuild: () => recordRun(db, "rebuild", base.rebuild),
    judge: () => recordRun(db, "judge", base.judge),
    evolution: () => recordRun(db, "evolution", base.evolution),
  };
}
