/**
 * 인용 검증기 — 선별(2026-10-04 인박스 스펙 §7 verify.citation 열). `Verifier.select` 구현체 — **순수 읽기·결정론**(기관 승격 묶음 동형).
 * auto 2버킷은 항상 [](어휘 일치·거절 명부가 없다). verify 버킷 = 기계 차례인 쌍(src/citations/awaiting.ts CITATION_AWAITING_LLM —
 * pending ∧ LLM 판정 없음 ∧ overruled 아님 ∧ 시도 < 3)을 created_at asc → citing_id asc → cited_id asc로 줄 세워 CITATION_VERIFY_BATCH(20)쌍씩
 * 묶는다. 묶음 1 = 호출 1 = 예산 1(limit은 묶음 수 — SQL도 limit × 20행만 읽는다: hasWork가 렌더마다 대기 전량을 읽지 않게).
 * batchId는 묶음 쌍 목록의 sha1 앞 8자(같은 묶음이면 회차가 달라도 같은 id — 로그 ref·억제 키).
 * 쌍마다 **선별 때의 발췌 지문**(excerptHash)을 싣는다 — 프롬프트는 지문이 바뀐 쌍을 싣지 않고, 인입은 지문이 바뀐 쌍의 판정을 버린다
 * (그 사이 재구축이 발췌를 바꿨으면 옛 발췌로 낸 판정이 새 발췌에 붙지 않게 — 다음 회차에 새 발췌로 다시 본다).
 * 잡이 꺼져 있는지는 여기서 보지 않는다 — 데몬이 꺼진 잡을 돌리지 않고, 사람 대기 술어가 꺼짐을 따로 반영한다(awaiting.ts).
 */
import { createHash } from "node:crypto";
import { asc, sql } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import type { VerifierSelection } from "@/verify/verifier";
import { CITATION_AWAITING_LLM } from "@/citations/awaiting";

/** 한 호출에 싣는 쌍 수(기관 승격 묶음 INSTITUTION_PROMOTE_BATCH와 같은 모양). */
export const CITATION_VERIFY_BATCH = 20;
/** SQL LIMIT 계산의 묶음 수 상한(카운트용 거대 limit이 정수 밖으로 넘치지 않게). */
const MAX_BATCHES = 100_000;

export type CitationPair = { citingId: string; citedId: string };
/** 묶음 안의 쌍 — 선별 때의 발췌 지문 동반. */
export type CitationTargetPair = CitationPair & { excerptHash: string };
export type CitationTarget = { batchId: string; pairs: CitationTargetPair[] };

export const pairKeyOf = (p: CitationPair): string => `${p.citingId}|${p.citedId}`;

/** 발췌 지문(sha1 앞 12자) — 선별·프롬프트·인입·identityLlm.excerptHash가 같은 함수를 쓴다. 발췌 없음 = 빈 문자열의 지문. */
export function excerptHashOf(excerpt: unknown): string {
  return createHash("sha1").update(typeof excerpt === "string" ? excerpt : "").digest("hex").slice(0, 12);
}

/**
 * 쌍 대조 키 — 프롬프트가 쌍마다 주고 모델이 답에 그대로 베껴 내는 짧은 토큰(쌍 키의 sha1 앞 6자, "k" 접두). 쌍 번호(P1…)를 다른 쌍의
 * 번호나 발췌 속 참고문헌 번호([17])와 헷갈린 답은 키가 맞지 않아 버려진다(파서·인입이 대조). 서재 논문 id가 아니라 **쌍** 단위인 이유:
 * 한 묶음에 같은 서재 논문을 인용하는 쌍이 여럿일 수 있다(그러면 논문 id로는 쌍을 못 가린다).
 */
export function pairCheckKeyOf(p: CitationPair): string {
  return `k${createHash("sha1").update(pairKeyOf(p)).digest("hex").slice(0, 6)}`;
}

export function citationBatchId(pairs: readonly CitationPair[]): string {
  return `cite-${createHash("sha1").update(pairs.map(pairKeyOf).join("\n")).digest("hex").slice(0, 8)}`;
}

export async function selectCitationTargets(db: Db, limit: number): Promise<VerifierSelection<CitationTarget>> {
  const batchesWanted = Math.min(Math.max(0, Math.floor(limit)), MAX_BATCHES);
  if (batchesWanted === 0) return { autoApprove: [], autoReject: [], verify: [] };
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, excerpt: sql<string | null>`${citations.signals} ->> 'excerpt'` })
    .from(citations)
    .where(CITATION_AWAITING_LLM)
    .orderBy(asc(citations.createdAt), asc(citations.citingId), asc(citations.citedId))
    .limit(batchesWanted * CITATION_VERIFY_BATCH);
  const pairs: CitationTargetPair[] = rows.map((r) => ({ citingId: r.citingId, citedId: r.citedId, excerptHash: excerptHashOf(r.excerpt) }));
  const batches: CitationTarget[] = [];
  for (let i = 0; i < pairs.length; i += CITATION_VERIFY_BATCH) {
    const chunk = pairs.slice(i, i + CITATION_VERIFY_BATCH);
    batches.push({ batchId: citationBatchId(chunk), pairs: chunk });
  }
  return { autoApprove: [], autoReject: [], verify: batches };
}
