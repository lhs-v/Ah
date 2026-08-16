import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { harvestBatch, harvestTopAuthors } from "@/ingest/harvest";
import {
  s2ById, s2References, s2CitationContexts, s2AuthorDetails,
} from "@/ingest/semantic-scholar";
import { syncCwcTaxonomy, seedCwcMethods, seedCwcBenchmarks, harvestCwcBatch, logCwcDescriptionChanges } from "@/ingest/harvest-cwc";
import { cwcAreasWithTasks, cwcMethodsPage, cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount } from "@/ingest/cwc";
import { harvestGithubStats, ghFetchRepo, githubBatchLimit } from "@/ingest/github";
import { harvestConferences, cwcConferenceList, hfDatasetSha, hfRowsPage } from "@/ingest/conferences";

export const dynamic = "force-dynamic";

/** 운영용 배치 수확(§2.5). 로컬 단일 사용자 전제 — 인증 없음.
 * body { limit?: number, paceMs?: number }(기본 10·1100) → s2FetchedAt 오래된(null 우선) 순 재수확.
 * body { authors: true } → Top 저자 hIndex/citationCount 수확 패스(§2.2).
 * paceMs는 운영 노브 — S2 키 스로틀이 1rps보다 낮게 조여질 때(07-14 실측: 1.1s에도 429 다발)
 * 3000~5000으로 늦춰 재시도한다. remaining 0까지 반복 호출하면 코퍼스 전량이 1회전한다. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const paceMs = Math.min(10000, Math.max(1100, typeof body?.paceMs === "number" ? body.paceMs : 1100));

    if (body?.authors === true) {
      const topAuthorsUpdated = await harvestTopAuthors(db, s2AuthorDetails, paceMs);
      return NextResponse.json({ topAuthorsUpdated });
    }

    if (body?.cwcSync === true) {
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
      return NextResponse.json({
        areas: taxonomy.areas,
        tasks: taxonomy.tasks,
        methodsSeeded: seed.methods,
        benchmarksSeeded: bench.benchmarks,
        benchmarkLinks: bench.links,
        descriptionChanges: { methods: seed.descriptionChanges, tasks: taxonomy.descriptionChanges },
      });
    }

    if (body?.cwc === true) {
      const limit = typeof body?.limit === "number" ? body.limit : 20;
      const report = await harvestCwcBatch(db, { paper: cwcPaperByArxiv, evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount }, limit);
      return NextResponse.json(report);
    }

    // §9 학회 라벨(07-18): POST {conferences:true, maxScans?} — 첫 실행(백필)은 maxScans 99로
    // 전 학회 1회 완주, 이후는 sha 변경분만. 주간 기본은 harvestConferences DEFAULT_MAX_SCANS.
    if (body?.conferences === true) {
      const maxScans = typeof body?.maxScans === "number" ? body.maxScans : undefined;
      const report = await harvestConferences(db, { list: cwcConferenceList, sha: hfDatasetSha, rowsPage: hfRowsPage }, maxScans != null ? { maxScans } : undefined);
      return NextResponse.json(report);
    }

    // GitHub 직접 측정 배치(07-17i): POST {github:true, limit?} — 무인증 60/h 예산 안 기본 50.
    if (body?.github === true) {
      const limit = typeof body?.limit === "number" ? body.limit : githubBatchLimit();
      const report = await harvestGithubStats(db, { fetchRepo: ghFetchRepo }, limit);
      return NextResponse.json(report);
    }

    const limit = typeof body?.limit === "number" ? body.limit : 10;
    const report = await harvestBatch(
      db,
      {
        paper: s2ById,
        references: s2References,
        reception: s2CitationContexts,
        paceMs,
      },
      limit,
    );
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json(
      { error: String(e instanceof Error ? e.message : e).slice(0, 500) },
      { status: 500 },
    );
  }
}
