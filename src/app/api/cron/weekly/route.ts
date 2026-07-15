import { NextResponse } from "next/server";
import { db } from "@/db/client";
import { harvestBatch, harvestTopAuthors } from "@/ingest/harvest";
import { s2ById, s2References, s2CitationContexts, s2AuthorDetails } from "@/ingest/semantic-scholar";
import { harvestCwcBatch } from "@/ingest/harvest-cwc";
import { cwcPaperByArxiv } from "@/ingest/cwc";
import { buildCitationsForCorpus } from "@/citations/build";
import { rebuildAllEdges } from "@/graph/edges";
import { judgeBatch } from "@/citations/llm-judge";
import { evolutionProposals } from "@/classify/my-areas";

export const dynamic = "force-dynamic";
// 최장 단계(S2 10편 × 3연쇄 × 1.1s 페이싱 + CWC 30편)를 감안해 상한을 늘린다(로컬 수동 실행 전제).
export const maxDuration = 300;

/**
 * 주간 갱신 루틴 (E-4 §7 확정 계약) — 수동 POST.
 *  ① CWC 재수확 오래된 순 30편  ② S2 계량 재수확 오래된 순 10편  ③ authors 갱신
 *  ④ citations rebuild(+edges 재파생)  ⑤ needsLlm 배치 20  ⑥ 진화 제안 재생성
 * 각 단계 try/catch 순차 — 부분 실패 허용(멱등), 결과 JSON에 단계별 카운트/에러 기록.
 * 하니스 크론 등록은 사용자 결정(보고서 옵션 제시). S2는 스로틀이면 failed 기록될 수 있음(정상).
 */
export async function POST() {
  const steps: Record<string, unknown> = {};

  // ① CWC 재수확 오래된 순 30편 (cwcFetchedAt asc nulls first — 자연 순환)
  try {
    steps.cwc = await harvestCwcBatch(db, { paper: cwcPaperByArxiv }, 30);
  } catch (e) {
    steps.cwc = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  // ② S2 계량 재수확 오래된 순 10편 (스로틀 시 failed 기록 — 정상)
  try {
    steps.s2 = await harvestBatch(
      db,
      { paper: s2ById, references: s2References, reception: s2CitationContexts, paceMs: 1100 },
      10,
    );
  } catch (e) {
    steps.s2 = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  // ③ authors 갱신 (Top 저자 hIndex/citationCount)
  try {
    steps.authors = { updated: await harvestTopAuthors(db, s2AuthorDetails, 1100) };
  } catch (e) {
    steps.authors = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  // ④ citations rebuild (함수 직접 호출 — fetch 아님) + edges 재파생
  try {
    const report = await buildCitationsForCorpus(db);
    const edgesRebuilt = await rebuildAllEdges(db);
    steps.rebuild = { ...report, edgesRebuilt };
  } catch (e) {
    steps.rebuild = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  // ⑤ needsLlm 배치 20 (Ollama 미가동이면 {skipped:true})
  try {
    steps.judge = await judgeBatch(db, 20);
  } catch (e) {
    steps.judge = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  // ⑥ 진화 제안 재생성 (과밀·위축 Area 분화·병합 후보)
  try {
    await evolutionProposals(db);
    steps.evolution = { ok: true };
  } catch (e) {
    steps.evolution = { error: String(e instanceof Error ? e.message : e).slice(0, 300) };
  }

  return NextResponse.json({ ok: true, ranAt: new Date().toISOString(), steps });
}
