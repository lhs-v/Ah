// tests/institutions/fixture.ts
// 기관 사이클 K 모듈 테스트 공용 시드(스펙 §7·§10) — PGlite 실DB. 씨앗표(normalize.ts)에 기대지 않고
// institutions·institution_aliases를 직접 심는다(재구축은 aliases를 **읽기만** 한다는 §12 불변식을 그대로 검사).
import {
  authors, institutionAliases, institutions, paperAuthors, papers,
  type InstitutionAliasLayer, type InstitutionAliasSource,
} from "@/db/schema";
import type { TestDb } from "../helpers/db";

export async function seedInstitution(
  db: TestDb, slug: string,
  over: { name?: string; parentId?: string | null; mergedIntoId?: string | null } = {},
): Promise<string> {
  const [r] = await db.insert(institutions).values({
    slug, name: over.name ?? slug, parentId: over.parentId ?? null, mergedIntoId: over.mergedIntoId ?? null,
  }).returning({ id: institutions.id });
  return r.id;
}

/** raw는 trim된 원문 그대로(원장 pk 규칙 — rebuild.ts aliasKey). institutionId null = 아직 못 접음/기관 아님. */
export async function seedAlias(
  db: TestDb, raw: string, institutionId: string | null,
  over: { source?: InstitutionAliasSource; layer?: InstitutionAliasLayer } = {},
): Promise<void> {
  await db.insert(institutionAliases).values({
    raw, institutionId, source: over.source ?? "manual", layer: over.layer ?? "author_affiliation",
    decidedAt: institutionId == null ? null : new Date(),
  });
}

export async function seedPaper(
  db: TestDb, over: { title: string; date?: string | null; org?: string | null },
): Promise<string> {
  const [p] = await db.insert(papers).values({
    title: over.title, status: "ready", publicationDate: over.date ?? null, org: over.org ?? null,
  }).returning({ id: papers.id });
  return p.id;
}

export async function seedAuthorRow(
  db: TestDb, slug: string, over: { name?: string; currentAffiliation?: string | null } = {},
): Promise<string> {
  const [a] = await db.insert(authors).values({
    name: over.name ?? slug, slug, currentAffiliation: over.currentAffiliation ?? null,
  }).returning({ id: authors.id });
  return a.id;
}

/** affiliations 생략 시 0055 백필과 같은 동치(affiliation 있으면 [affiliation], 없으면 []). 겸직은 배열로 넘긴다. */
export async function linkAuthor(
  db: TestDb, paperId: string, authorId: string, position: number, affiliation: string | null,
  affiliations: string[] = affiliation == null ? [] : [affiliation],
): Promise<void> {
  await db.insert(paperAuthors).values({ paperId, authorId, position, affiliation, affiliations });
}
