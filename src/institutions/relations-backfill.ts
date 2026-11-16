/**
 * 날짜 있는 관계 이행 백필(기관 스펙 §16 — 한 번, 코디네이터 실행) — scripts/backfill-entity-relations.ts와 테스트가 같이 쓰는 조각.
 * 0075(entity_relations·papers.first_page_v1) 적용 뒤, 그 전의 칸에 흩어져 있던 사실을 관계 표로 옮긴다. 한 트랜잭션에서 차례로:
 *   ① 판을 적기 전의 읽기 기록에 판을 적는다 — 그 기록은 지금 first_page에서 읽었다(11-15 시험값·잡 읽기). 스탬프로 version·versionDate
 *      (printed.ts annotatePrintedVersion — 스탬프가 없으면 둘 다 null). v2 이후 판이고 arXiv id가 있는 기록은 소속 읽기 잡의 v1 대상이 된다
 *      (v1 다시 읽기는 잡이 한다 — 이 스크립트는 arXiv·LLM을 부르지 않는다).
 *   ② 기관 관계 — 지금 institutions.parent_id·merged_into_id 가운데 그 종류의 관계 행이 아직 없는 것. 출처: 씨앗표와 같은 관계면 seed(Google
 *      Brain 흡수는 2023-04-20 — seed.ts SEED_RELATION_SINCE), 사람 재지정 API가 만든 기관(별칭 원장 evidence.created)이면 user, 그 밖은 llm
 *      (승격 원장 행이 있으면 그 행의 묶음 id·사유를 근거로). 시작일은 씨앗 말고는 모른다(null). 캐시는 relations.ts가 같은 값으로 다시 선다.
 *   ③ 저자 관찰 — 지금 authors.current_affiliation 가운데 서 있는 author_verify|user 관찰이 아직 없는 저자. 그 값을 세운 마지막 원장 행
 *      (author_identity_revisions — after가 그 값이고 before가 다른 행)이 있으면 그 행의 날짜·행 id·사유(사람 행이면 출처 user), 없으면
 *      identity_checked_at의 날짜(출처 author_verify).
 *   ④ now_at 관찰 — 읽기 기록마다 now_at 각주(저자 위치 있는 것)를 그 쪽 판의 날짜로(printed.ts paperObservations — 잡과 같은 규칙: 저자
 *      목록이 다르다고 읽힌 기록·정체성이 모호한 저자는 건너뛴다). 더하기만 한다(잡이 이미 적은 논문 관찰을 지우지 않는다).
 * 첫 문장은 읽고 쓰는 표의 잠금(share row exclusive — 계획과 쓰기 사이에 다른 쓰기가 끼지 않게, 읽기는 막지 않는다). 셈만(apply false)도 같은
 * 트랜잭션을 끝까지 돌리고 되감는다 — 수는 적용과 같고 쓰기는 0이다. 다시 돌리면 아무것도 쓰지 않는다(①은 판이 없는 기록만, ②③은 관계·
 * 관찰이 없는 것만, ④는 같은 관찰을 다시 세우지 않는다).
 */
import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  authorIdentityRevisions, authors, entityRelations, institutionAliasRevisions, institutions, paperAuthors, papers,
  type InstitutionRelationKind, type InstitutionRelationSource,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { annotatePrintedVersion, paperObservations } from "./printed";
import { parseArxivStamp, readOf } from "./printed-shape";
import {
  CURRENT_AFFILIATION_SOURCES, addAuthorObservations, dateOf, recordInstitutionRelation, type AuthorObservationInput,
} from "./relations";
import { seedRelations } from "./seed";

/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 연결은 pid로 뺀다 — 이름은 운영 로그용). */
export const RELATIONS_BACKFILL_APPLICATION_NAME = "ah-backfill-relations";

export type RelationsBackfillReport = {
  /** ① 판을 적은 기록 — 판별 수(스탬프 없음은 "none") · 이미 판이 있던 기록 · 그중 잡의 v1 대상이 될 기록(v2 이후 ∧ arXiv id). */
  readings: { annotated: number; byVersion: Record<string, number>; alreadyAnnotated: number; v1Targets: number };
  /** ② 새 기관 관계(출처별) · 관계 행이 이미 있어 건너뛴 칸. */
  institutionRelations: Record<InstitutionRelationSource, number> & { skipped: number };
  /** ③ 새 현 소속 관찰(출처별) · 관찰이 이미 있어 건너뛴 저자. */
  authorObservations: { author_verify: number; user: number; skipped: number };
  /** ④ 새 now_at 관찰 수 · 그 관찰이 나온 논문 수. */
  nowAt: { observations: number; papers: number };
};

/** ① 판 적기. */
async function annotateReadings(tx: Db): Promise<RelationsBackfillReport["readings"]> {
  const rows = await tx
    .select({ id: papers.id, firstPage: papers.firstPage, arxivId: papers.arxivId, printed: papers.printedAffiliations })
    .from(papers)
    .where(isNotNull(papers.printedAffiliations))
    .orderBy(papers.id);
  const byVersion: Record<string, number> = {};
  let annotated = 0;
  let alreadyAnnotated = 0;
  let v1Targets = 0;
  for (const r of rows) {
    const read = readOf(r.printed);
    if (!read) continue;
    if (read.version !== undefined) { alreadyAnnotated++; continue; }
    const stamp = parseArxivStamp(r.firstPage);
    if (!(await annotatePrintedVersion(tx, r.id, stamp)).updated) continue;
    annotated++;
    const key = stamp ? `v${stamp.version}` : "none";
    byVersion[key] = (byVersion[key] ?? 0) + 1;
    if (stamp && stamp.version > 1 && r.arxivId != null) v1Targets++;
  }
  return { annotated, byVersion: Object.fromEntries(Object.entries(byVersion).sort(([a], [b]) => cmpStr(a, b))), alreadyAnnotated, v1Targets };
}

/** ② 기관 관계. */
async function institutionRelationsFromCache(tx: Db): Promise<RelationsBackfillReport["institutionRelations"]> {
  const out = { seed: 0, llm: 0, user: 0, skipped: 0 };
  const insts = await tx.select({ id: institutions.id, slug: institutions.slug, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
    .from(institutions).where(or(isNotNull(institutions.parentId), isNotNull(institutions.mergedIntoId))).orderBy(institutions.slug);
  if (insts.length === 0) return out;
  const slugById = new Map((await tx.select({ id: institutions.id, slug: institutions.slug }).from(institutions)).map((r) => [r.id, r.slug] as const));
  const seeded = new Map(seedRelations().map((r) => [`${r.subject}→${r.kind}`, r] as const));
  // 사람 재지정 API가 만든 기관(evidence.created.slug) · LLM 승격이 만든 기관(원장 행의 after_id ∧ decision.action new — 가장 이른 행)
  const userCreated = new Map<string, string>();
  const llmCreated = new Map<string, { revisionId: string; batchId: unknown; reason: string | null }>();
  const revs = await tx.select({
    id: institutionAliasRevisions.id, afterId: institutionAliasRevisions.afterId, actor: institutionAliasRevisions.actor,
    reason: institutionAliasRevisions.reason, evidence: institutionAliasRevisions.evidence, createdAt: institutionAliasRevisions.createdAt,
  }).from(institutionAliasRevisions)
    .where(sql`${institutionAliasRevisions.evidence} -> 'created' is not null or ${institutionAliasRevisions.evidence} -> 'decision' ->> 'action' = 'new'`)
    .orderBy(institutionAliasRevisions.createdAt);
  for (const r of revs) {
    const created = (r.evidence as { created?: { slug?: unknown } } | null)?.created;
    if (r.actor === "user" && typeof created?.slug === "string" && !userCreated.has(created.slug)) userCreated.set(created.slug, r.id);
    if (r.actor === "llm" && r.afterId != null && !llmCreated.has(r.afterId)) {
      llmCreated.set(r.afterId, { revisionId: r.id, batchId: (r.evidence as { batchId?: unknown } | null)?.batchId ?? null, reason: r.reason });
    }
  }
  const existingKinds = new Set((await tx.selectDistinct({ id: entityRelations.subjectId, kind: entityRelations.kind })
    .from(entityRelations).where(eq(entityRelations.subjectKind, "institution"))).map((r) => `${r.id}→${r.kind}`));

  for (const i of insts) {
    const cells: [InstitutionRelationKind, string | null][] = [["part_of", i.parentId], ["merged_into", i.mergedIntoId]];
    for (const [kind, objectId] of cells) {
      if (objectId == null) continue;
      if (existingKinds.has(`${i.id}→${kind}`)) { out.skipped++; continue; }
      const seed = seeded.get(`${i.slug}→${kind}`);
      const isSeed = seed != null && slugById.get(objectId) === seed.object;
      const userRev = userCreated.get(i.slug);
      const llmRev = llmCreated.get(i.id);
      const source: InstitutionRelationSource = isSeed ? "seed" : userRev ? "user" : "llm";
      const evidence = isSeed ? { seed: `${seed.subject}→${seed.object}`, backfill: true }
        : userRev ? { revisionId: userRev, backfill: true }
        : { ...(llmRev ? { revisionId: llmRev.revisionId, batchId: llmRev.batchId, reason: llmRev.reason } : {}), backfill: true };
      const r = await recordInstitutionRelation(tx, {
        subjectId: i.id, kind, objectId, validFrom: isSeed ? seed.validFrom : null, source, evidence,
      }, { ifAbsent: true });
      if (r.inserted) out[source]++;
      else out.skipped++;
    }
  }
  return out;
}

/** ③ 현 소속 관찰. */
async function authorObservationsFromCache(tx: Db): Promise<RelationsBackfillReport["authorObservations"]> {
  const out = { author_verify: 0, user: 0, skipped: 0 };
  const rows = await tx.select({ id: authors.id, current: authors.currentAffiliation, checkedAt: authors.identityCheckedAt })
    .from(authors).where(isNotNull(authors.currentAffiliation)).orderBy(authors.id);
  if (rows.length === 0) return out;
  const observed = new Set((await tx.selectDistinct({ id: entityRelations.subjectId }).from(entityRelations).where(and(
    eq(entityRelations.subjectKind, "author"), inArray(entityRelations.source, [...CURRENT_AFFILIATION_SOURCES]),
    sql`${entityRelations.supersededBy} is null`,
  ))).map((r) => r.id));
  const inputs: AuthorObservationInput[] = [];
  for (const a of rows) {
    const raw = a.current!.trim();
    if (observed.has(a.id) || raw === "") { out.skipped++; continue; }
    // 그 값을 세운 마지막 원장 행 — after가 그 값이고 before는 다른 값(같은 값을 다시 적은 행은 세운 행이 아니다).
    const [setter] = await tx.select({
      id: authorIdentityRevisions.id, actor: authorIdentityRevisions.actor, reason: authorIdentityRevisions.reason, createdAt: authorIdentityRevisions.createdAt,
    }).from(authorIdentityRevisions).where(and(
      eq(authorIdentityRevisions.authorId, a.id),
      sql`${authorIdentityRevisions.after} ->> 'currentAffiliation' = ${a.current}`,
      sql`(${authorIdentityRevisions.before} ->> 'currentAffiliation') is distinct from ${a.current}`,
    )).orderBy(desc(authorIdentityRevisions.createdAt), desc(authorIdentityRevisions.id)).limit(1);
    const source = setter?.actor === "user" ? "user" : "author_verify";
    inputs.push({
      authorId: a.id, raw, source,
      validFrom: setter ? dateOf(setter.createdAt) : a.checkedAt ? dateOf(a.checkedAt) : null,
      evidence: setter ? { revisionId: setter.id, reason: setter.reason, backfill: true } : { backfill: true },
    });
    out[source]++;
  }
  await addAuthorObservations(tx, inputs);
  return out;
}

/** ④ now_at 관찰. */
async function nowAtFromReadings(tx: Db): Promise<RelationsBackfillReport["nowAt"]> {
  const rows = await tx.select({ id: papers.id, printed: papers.printedAffiliations }).from(papers)
    .where(sql`${papers.printedAffiliations} ->> 'status' = 'read'`).orderBy(papers.id);
  let observations = 0;
  let paperCount = 0;
  for (const r of rows) {
    const read = readOf(r.printed);
    if (!read || !read.institutions.some((i) => i.kind === "now_at" && i.authorPositions.length > 0)) continue;
    const list = await tx.select({ position: paperAuthors.position, authorId: paperAuthors.authorId, verdict: authors.identityVerdict })
      .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId)).where(eq(paperAuthors.paperId, r.id));
    const byPos = new Map(list.map((x) => [x.position, x]));
    const inputs = paperObservations({
      paperId: r.id, paperTime: read, later: null,
      authorAt: (pos) => { const x = byPos.get(pos); return x && x.verdict !== "ambiguous" ? x.authorId : null; },
    });
    if (inputs.length === 0) continue;
    const { inserted } = await addAuthorObservations(tx, inputs);
    observations += inserted;
    if (inserted > 0) paperCount++;
  }
  return { observations, papers: paperCount };
}

/** 셈만의 되감기 표지 — 트랜잭션을 던져 되감고 보고는 들고 나온다(printed-backfill.ts와 같은 모양). */
class DryRunRollback extends Error {
  constructor(readonly report: RelationsBackfillReport) {
    super("dry run — 되감기");
  }
}

/** 이행 ①~④ 한 트랜잭션. apply false = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 — 쓰기 0, 수는 적용과 같다). */
export async function runRelationsBackfill(db: Db, opts: { apply: boolean }): Promise<RelationsBackfillReport> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`lock table ${papers}, ${authors}, ${institutions}, ${entityRelations} in share row exclusive mode`);
      const readings = await annotateReadings(tx);
      const institutionRelations = await institutionRelationsFromCache(tx);
      const authorObservations = await authorObservationsFromCache(tx);
      const nowAt = await nowAtFromReadings(tx);
      const report: RelationsBackfillReport = { readings, institutionRelations, authorObservations, nowAt };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report;
    throw e;
  }
}
