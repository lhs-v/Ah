/**
 * §10 주간 스텝 조립 — 진입점(헤드리스 러너·/api/ops/run)이 공유하는 단일 원천.
 *
 * 조립(어떤 함수를 어떤 인자로)은 여기 한 곳. weeklyHandler(weekly-handler.ts)는 순수하게 두고,
 * job_runs 기록은 이 계층에서 각 스텝·전체를 recordRun으로 감싸 얹는다(logic 불변·이력만 추가).
 *
 * S-Task B1(위험 R2): 수확 함수별 실전 deps도 아래 상수/함수 한 벌뿐이다 — 수동 진입점
 * (/api/harvest)이 독자 조립을 유지하다 conferences filter를 빠뜨린 표류가 실재해(08-22 실측),
 * 두 진입점 모두 여기 조립만 쓰도록 모았다. 동일성 핀: tests/api/harvest-route.test.ts.
 * 스코프의 정직 기록: "한 벌뿐"은 **배치 진입점 2곳(주간·수동) 한정** — 논문별 인제스트의
 * cwc 스텝(steps.ts) deps는 makeSteps 주입 체계가 별도 관할이라 여기 통합 대상이 아니다.
 */
import type { Db } from "@/db/client";
import {
  harvestBatch, harvestAuthorProfiles, fillS2ForFallbackPapers,
  type HarvestDeps, type AuthorHarvestDeps, type S2FillDeps,
} from "@/ingest/harvest";
import { applySeedAliases } from "@/institutions/seed";
import { s2ById, s2ByArxivId, s2References, s2CitationContexts, s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";
import {
  harvestCwcBatch, seedCwcBenchmarks, syncCwcTaxonomy, seedCwcMethods, logCwcDescriptionChanges,
  type CwcHarvestDeps,
} from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit, type GithubDeps } from "@/ingest/github";
import {
  harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage, hfFilterArxiv, type ConfDeps,
} from "@/ingest/conferences";
import { buildCitationsForCorpus } from "@/citations/build";
import { judgeBatch } from "@/citations/llm-judge";
import type { WeeklySteps } from "./weekly-handler";
import { recordRun, type RebuildRunSummary, type JudgeRunSummary } from "./job-runs";

// ─── 수확 deps 조립 단일 원천(S-Task B1) ────────────────────────────────────────
// 진입점(주간 buildWeeklySteps · 수동 /api/harvest)은 아래를 그대로 넘긴다 — 진입점에서
// deps를 다시 조립하지 말 것(한쪽만 배선이 갱신되는 표류의 재발 경로).

/** S2 수확 3연쇄 fetch 조립. paceMs는 운영 노브라 진입점이 정한다(주간 1100 고정 · 수동 body.paceMs). */
export function s2HarvestDeps(paceMs: number): HarvestDeps {
  return { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs };
}
/** 폴백 논문(메타 사슬 2·3단으로 들어온 s2Id null 논문) S2 채움 조립 — S2 호출 1종. */
export function s2FillDeps(paceMs: number): S2FillDeps {
  return { byArxivId: s2ByArxivId, paceMs };
}
/** 저자 프로필 수확 2연쇄(details·papers) 조립 — harvestAuthorProfiles의 deps 인자. K 러너의
 * s2AuthorExists 기본값도 s2AuthorDetails를 수입한다(저자 스펙 §10 경계 — C 수출 1건). */
export const authorHarvestDeps: AuthorHarvestDeps = { details: s2AuthorDetails, papers: s2AuthorPapers };
export const cwcHarvestDeps: CwcHarvestDeps = { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount };
export const confHarvestDeps: ConfDeps = { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage, filter: hfFilterArxiv };
export const githubHarvestDeps: GithubDeps = { fetchRepo: ghFetchRepo };

/** CWC 분류·메서드·벤치마크 **수동 전체 재시드**(/api/harvest cwcSync 분기 전용 — 주간 스텝 아님).
 *  라우트 인라인을 그대로 옮긴 것: 반환이 곧 응답 JSON 형상(불변). */
export async function runCwcSync(db: Db) {
  const taxonomy = await syncCwcTaxonomy(db, cwcAreasWithTasks);
  const seed = await seedCwcMethods(db, cwcMethodsPage);
  // 벤치마크 시드(§4-1) — 이전 주기 수확이 papers.benchmark_dataset에 실어온 문자열을
  // 엔티티+링크로 승격. 입력이 이미 로컬 DB라 외부 콜 없음, 멱등.
  const bench = await seedCwcBenchmarks(db);
  // upstream이 무엇을 바꿨는지 남긴다 — 재수확이 조용히 덮어쓰던 것의 유일한 흔적.
  await logCwcDescriptionChanges(db, {
    methods: seed.descriptionChanges,
    tasks: taxonomy.descriptionChanges,
  });
  return {
    areas: taxonomy.areas,
    tasks: taxonomy.tasks,
    methodsSeeded: seed.methods,
    benchmarksSeeded: bench.benchmarks,
    benchmarkLinks: bench.links,
    descriptionChanges: { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges },
  };
}

/** 실제 수확·판정 스텝 조립(부수효과 진입점 — 구 cron route에서 옮겨온 단일 원천). */
export function buildWeeklySteps(db: Db): WeeklySteps {
  return {
    cwc: async () => {
      const report = await harvestCwcBatch(db, cwcHarvestDeps, 30);
      // 벤치마크 시드(§4-1) — 방금 수확이 papers.benchmark_dataset에 실은 문자열을 엔티티+링크로
      // 승격. 여기(주간 스텝)가 정규 배선이다: /api/harvest cwcSync 분기의 호출은 수동 재시드 전용이라
      // 그것만으로는 신규 벤치마크가 영영 시드되지 않는다. 멱등·로컬 DB만 읽음(외부 콜 0).
      const benchmarkSeed = await seedCwcBenchmarks(db);
      return { ...report, benchmarkSeed };
    },
    github: () => harvestGithubStats(db, githubHarvestDeps, githubBatchLimit()),
    conferences: () => harvestConferences(db, confHarvestDeps),
    s2: async () => {
      // 폴백 논문(arxiv_api·pdf_only — s2Id null ∧ arxivId 있음)을 먼저 한 번 두드린다: 성공하면
      // s2Id가 생겨 **바로 아래 harvestBatch**의 대상(s2FetchedAt nulls first 뒤)으로 합류한다.
      // 이 한 줄이 없으면 S2가 나중에 색인해도 폴백 논문의 계량·venue는 영원히 빈다(2026-09-20).
      const s2Filled = await fillS2ForFallbackPapers(db, s2FillDeps(1100), 10);
      const report = await harvestBatch(db, s2HarvestDeps(1100), 10);
      // 기관 별칭 인입 + paper_institutions 재구축(기관 스펙 §3.6·§7·§12): 재수확이 paper_authors.affiliation을
      // 다시 쓰므로 새 raw를 pending으로 들이고(다음 승격 회차가 잡는다) 파생 링크를 통째로 다시 만든다.
      // C(harvest)가 K를 부르지 않는다 — O가 여기서 순서로 잇는다(cwc 스텝의 seedCwcBenchmarks와 같은 자리).
      await applySeedAliases(db);
      // 리포트 형상은 s2Filled 한 칸만 추가(weekly-handler.ts:56 result.s2는 그대로 싣고,
      // job-runs summarizeRun은 s2 계열에서 아무 숫자 키도 읽지 않아 표시도 무변).
      return { ...report, s2Filled };
    },
    authors: () => harvestAuthorProfiles(db, authorHarvestDeps, 1100),
    // 07-18 단일 원천화: 엣지 재파생 폐지 — 지도는 citations를 직접 읽는다.
    // satisfies(S-Task C2): rebuild·judge 반환이 곧 job_runs.summary(recordRun 경유)라
    // 이력 화면(summarizeRun)이 읽는 키(auto·pending·unrecognizedStyle / judged·promoted)를
    // job-runs.ts의 shape와 tsc로 묶는다 — 생산 함수가 키를 바꾸면 여기가 터진다.
    rebuild: async () => (await buildCitationsForCorpus(db)) satisfies RebuildRunSummary,
    judge: async () => (await judgeBatch(db, 20)) satisfies JudgeRunSummary,
  };
}

/**
 * 각 스텝을 recordRun으로 감싼 버전 — 개별 잡 이력(신선도 원천)을 남긴다.
 * authors는 weekly-handler.ts가 반환을 {updated}로 감싸므로 그 전 단계(원 반환)를 기록한다.
 * recordRun이 예외를 재던지고 weekly-handler.ts의 try/catch가 그것을 잡아 result에 남긴다(부분 실패 유지).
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
  };
}
