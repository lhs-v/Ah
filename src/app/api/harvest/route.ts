import { NextRequest, NextResponse } from "next/server";
import { db } from "@/db/client";
import { harvestBatch, harvestAuthorProfiles } from "@/ingest/harvest";
import { harvestCwcBatch } from "@/ingest/harvest-cwc";
import { harvestGithubStats, githubBatchLimit } from "@/ingest/github";
import { harvestConferences } from "@/ingest/conferences";
import { dueCutoff } from "@/jobs/coverage";
import {
  s2HarvestDeps, authorHarvestDeps, cwcHarvestDeps, confHarvestDeps, githubHarvestDeps, runCwcSync,
} from "@/jobs/runners/harvest";

export const dynamic = "force-dynamic";

/** 운영용 배치 수확(§2.5). 로컬 단일 사용자 전제 — 인증 없음.
 * body { limit?: number, paceMs?: number }(기본 10·1100) → s2FetchedAt 오래된(null 우선) 순 재수확.
 * body { authors: true } → 저자 프로필 수확 패스(Top ∪ 서재 3편+ — 지표·s2 소속·프로필 스냅샷, 저자 스펙 §8.2).
 * paceMs는 운영 노브 — S2 키 스로틀이 1rps보다 낮게 조여질 때(07-14 실측: 1.1s에도 429 다발)
 * 3000~5000으로 늦춰 재시도한다. remaining 0까지 반복 호출하면 코퍼스 전량이 1회전한다.
 * body { force: true }(2026-10-25 후속 5) — s2·authors 분기의 신선도 무관 실행(종전 동작). 없으면 잡 회차와 같은 술어로 목표 최대 나이를
 * 넘긴(또는 미수확) 대상만 집는다(coverage.ts dueCutoff — 방금 받은 논문·저자를 또 두드리지 않게).
 *
 * S-Task B1: 이 라우트는 분기·노브(limit/paceMs/maxScans)만 갖고, 수확 deps 조립은 전부
 * @/jobs/runners/harvest(수확 잡 러너)의 단일 원천에 위임한다 — 여기서 deps를 다시 조립하면(과거 conferences
 * deps 표류) tests/api/harvest-route.test.ts의 동일성 핀이 빨개진다. */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const paceMs = Math.min(10000, Math.max(1100, typeof body?.paceMs === "number" ? body.paceMs : 1100));
    const force = body?.force === true;

    if (body?.authors === true) {
      const authorsUpdated = await harvestAuthorProfiles(
        db, authorHarvestDeps, paceMs, undefined, force ? {} : { staleBefore: dueCutoff("authors", new Date()) },
      );
      return NextResponse.json({ authorsUpdated }); // 구 topAuthorsUpdated — 소비처 0 실측, Top 한정이 아니게 돼 개명
    }

    // 수동 전체 재시드(잡 회차 아님) — 조립·응답 형상은 runCwcSync가 정본.
    if (body?.cwcSync === true) {
      return NextResponse.json(await runCwcSync(db));
    }

    if (body?.cwc === true) {
      const limit = typeof body?.limit === "number" ? body.limit : 20;
      const report = await harvestCwcBatch(db, cwcHarvestDeps, limit);
      return NextResponse.json(report);
    }

    // §9 학회 라벨(07-18): POST {conferences:true, maxScans?} — sha가 바뀐 학회만 스캔한다. maxScans는 한 번에 읽을 학회 수를
    // 줄이고 싶을 때의 노브(기본 없음 — 잡 회차와 같이 바뀐 학회 전부, 10-04).
    if (body?.conferences === true) {
      const maxScans = typeof body?.maxScans === "number" ? body.maxScans : undefined;
      const report = await harvestConferences(db, confHarvestDeps, maxScans != null ? { maxScans } : undefined);
      return NextResponse.json(report);
    }

    // GitHub 직접 측정 배치(07-17i): POST {github:true, limit?} — 무인증 60/h 예산 안 기본 50.
    if (body?.github === true) {
      const limit = typeof body?.limit === "number" ? body.limit : githubBatchLimit();
      const report = await harvestGithubStats(db, githubHarvestDeps, limit);
      return NextResponse.json(report);
    }

    const limit = typeof body?.limit === "number" ? body.limit : 10;
    const report = await harvestBatch(db, s2HarvestDeps(paceMs), limit, force ? {} : { staleBefore: dueCutoff("s2", new Date()) });
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json(
      { error: String(e instanceof Error ? e.message : e).slice(0, 500) },
      { status: 500 },
    );
  }
}
