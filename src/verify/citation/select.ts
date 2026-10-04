/**
 * 인용 검증기 — 선별(2026-10-04 인박스 스펙 §7 verify.citation 열). `Verifier.select` 구현체 — **순수 읽기·결정론**(기관 승격 묶음 동형).
 * auto 2버킷은 항상 [](어휘 일치·거절 명부가 없다). verify 버킷 = 기계 차례인 쌍(src/citations/awaiting.ts CITATION_AWAITING_LLM —
 * pending ∧ LLM 판정 없음 ∧ overruled 아님 ∧ 시도 < 3)을 created_at asc → citing_id asc → cited_id asc로 줄 세워 CITATION_VERIFY_BATCH(20)쌍씩
 * 묶는다. 묶음 1 = 호출 1 = 예산 1(limit은 묶음 수). batchId는 묶음 내용의 sha1 앞 8자(같은 묶음이면 회차가 달라도 같은 id — 로그 ref·억제 키).
 * 잡이 꺼져 있는지는 여기서 보지 않는다 — 데몬이 꺼진 잡을 돌리지 않고, 사람 대기 술어가 꺼짐을 따로 반영한다(awaiting.ts).
 */
import { createHash } from "node:crypto";
import { asc } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { CITATION_AWAITING_LLM } from "@/citations/awaiting";

/** 한 호출에 싣는 쌍 수(기관 승격 묶음 INSTITUTION_PROMOTE_BATCH와 같은 모양). */
export const CITATION_VERIFY_BATCH = 20;

export type CitationPair = { citingId: string; citedId: string };
export type CitationTarget = { batchId: string; pairs: CitationPair[] };

export const pairKeyOf = (p: CitationPair): string => `${p.citingId}|${p.citedId}`;

export function citationBatchId(pairs: readonly CitationPair[]): string {
  return `cite-${createHash("sha1").update(pairs.map(pairKeyOf).join("\n")).digest("hex").slice(0, 8)}`;
}

async function awaitingPairs(db: Db): Promise<CitationPair[]> {
  return db.select({ citingId: citations.citingId, citedId: citations.citedId }).from(citations)
    .where(CITATION_AWAITING_LLM)
    .orderBy(asc(citations.createdAt), asc(citations.citingId), asc(citations.citedId));
}

export async function selectCitationTargets(db: Db, limit: number): Promise<VerifierSelection<CitationTarget>> {
  const pairs = await awaitingPairs(db);
  const batches: CitationTarget[] = [];
  for (let i = 0; i < pairs.length && batches.length < Math.max(0, limit); i += CITATION_VERIFY_BATCH) {
    const chunk = pairs.slice(i, i + CITATION_VERIFY_BATCH);
    batches.push({ batchId: citationBatchId(chunk), pairs: chunk });
  }
  return { autoApprove: [], autoReject: [], verify: batches };
}
