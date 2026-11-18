/**
 * 같은 사람 두 저자 행 — 규칙 한 번 돌리기(저자 스펙 §17.5). 스크립트(scripts/merge-duplicate-authors.ts — 첫 정리)와 s2 잡 회차 끝(새로 갈린 행 —
 * src/jobs/runners/harvest.ts)이 이 함수 하나를 부른다. 한 트랜잭션:
 *   ① lock_timeout 10s · 저자·논문 행·관계·카드 표 잠금(share row exclusive — 읽기는 막지 않고, 판정과 쓰기 사이에 다른 쓰기가 끼지 않게)
 *   ② 바퀴 — 재료 읽기 → findDuplicates → 자동 합치기 무리마다 merge.ts mergeAuthors(출처 auto · 근거 = 그 쌍의 근거). 합친 뒤 재료가 바뀌므로
 *      다시 본다 — 무리가 없을 때까지(최대 MAX_PASSES).
 *   ③ 카드 표(author_merge_candidates)를 마지막 바퀴의 카드로 통째로 바꾼다(파생 — 사람의 판단은 관계에 있다).
 * apply false = 셈만: 같은 트랜잭션을 끝까지 돌리고 되감는다(수는 적용과 같고 쓰기는 0 — merge-duplicate-institutions와 같은 꼴).
 * measure(있으면)는 ①과 ③ 뒤에 같은 트랜잭션에서 불린다(스크립트의 사람 수 미리보기 — 합친 상태를 그대로 읽는다).
 */
import { sql } from "drizzle-orm";
import { authorMergeCandidates, authors, entityRelations, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { findDuplicates, loadDuplicateMaterial, type DuplicateFindings, type DuplicateOutcome } from "./duplicates";
import { MERGE_REFUSAL_TEXT, mergeAuthors } from "./merge";

export const MAX_PASSES = 4;

export type MergedRow = {
  canonicalId: string; canonicalName: string; absorbedId: string; absorbedName: string; relationId: string; papers: number; pieces: string[];
};

export type DuplicateRunReport<M = unknown> = {
  /** 첫 바퀴(지금 상태)의 판정 */
  first: DuplicateFindings;
  libraryAuthors: number;
  outcomes: Record<DuplicateOutcome, number>;
  passes: number;
  merged: MergedRow[];
  refused: { absorbedId: string; canonicalId: string; reason: string }[];
  /** 카드 표에 쓴 수(마지막 바퀴) */
  cards: number;
  measured?: { before: M; after: M };
};

class DryRunRollback extends Error {
  constructor(readonly report: DuplicateRunReport<unknown>) {
    super("dry run — 되감기");
  }
}

export async function runAuthorDuplicates<M = unknown>(
  db: Db, opts: { apply: boolean; measure?: (tx: Db) => Promise<M> },
): Promise<DuplicateRunReport<M>> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '10s'`);
      await tx.execute(sql`lock table ${authors}, ${paperAuthors}, ${entityRelations}, ${authorMergeCandidates} in share row exclusive mode`);
      const before = opts.measure ? await opts.measure(tx) : undefined;
      const merged: MergedRow[] = [];
      const refused: DuplicateRunReport["refused"] = [];
      let first: DuplicateFindings | null = null;
      let libraryAuthors = 0;
      let last: DuplicateFindings | null = null;
      let passes = 0;
      while (passes < MAX_PASSES) {
        const material = await loadDuplicateMaterial(tx);
        const found = findDuplicates(material);
        passes++;
        if (first == null) { first = found; libraryAuthors = material.authors.size; }
        last = found;
        if (found.clusters.length === 0) break;
        let progressed = false;
        for (const c of found.clusters) {
          const canonical = material.authors.get(c.canonicalId)!;
          for (const m of c.members) {
            const absorbed = material.authors.get(m.id)!;
            const r = await mergeAuthors(tx, { absorbedId: m.id, canonicalId: c.canonicalId, source: "auto", evidence: { rule: m.evidence } },
              { lockPaperRows: false }); // 표 잠금을 쥐고 있다(①) — mergeAuthors 머리주석
            if (!r.ok) { refused.push({ absorbedId: m.id, canonicalId: c.canonicalId, reason: MERGE_REFUSAL_TEXT[r.reason] }); continue; }
            progressed = true;
            merged.push({
              canonicalId: c.canonicalId, canonicalName: canonical.name, absorbedId: m.id, absorbedName: absorbed.name,
              relationId: r.relationId, papers: r.moves.papers.length, pieces: m.evidence.pieces,
            });
          }
        }
        if (!progressed) break;
      }
      const cards = last?.cards ?? [];
      await tx.delete(authorMergeCandidates);
      if (cards.length > 0) {
        await tx.insert(authorMergeCandidates).values(cards.map((c) => ({ canonicalId: c.canonicalId, absorbedId: c.absorbedId, evidence: c.evidence })));
      }
      const after = opts.measure ? await opts.measure(tx) : undefined;
      const f = first!;
      const outcomes: Record<DuplicateOutcome, number> = { auto: 0, card: 0, none: 0 };
      for (const p of f.pairs) outcomes[p.outcome]++;
      const report: DuplicateRunReport<M> = {
        first: f, libraryAuthors, outcomes, passes, merged, refused, cards: cards.length,
        ...(opts.measure ? { measured: { before: before as M, after: after as M } } : {}),
      };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report as DuplicateRunReport<M>;
    throw e;
  }
}
