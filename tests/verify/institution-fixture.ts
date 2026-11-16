// 기관 검증기 테스트 공용 시드(기관 스펙 §5) — PGlite 실DB(0047 적용). T3 tests/institutions/fixture.ts를 재수출하고
// 검증기 테스트용 조합 3개를 더한다(D22 — 픽스처 1벌). author-fixture.ts 관례.
// seedLibraryInstitution은 paper_institutions를 **직접** 심는다(재구축을 부르지 않는 select·prompt·profile apply용).
// 승격 apply는 끝에 rebuildPaperInstitutions를 부르므로 원천 층(paper_authors.affiliation)은 seedAffiliatedPaper로 심는다.
import { eq } from "drizzle-orm";
import { institutionAliases, institutions, paperInstitutions, papers, type InstitutionAliasLayer } from "@/db/schema";
import type { TestDb } from "../helpers/db";
import { linkAuthor, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

export * from "../institutions/fixture"; // seedInstitution·seedAlias·seedPaper·seedAuthorRow·linkAuthor — T3 원시 시드 그대로

export type SeededInstitution = { id: string; slug: string; paperIds: string[] };

/** 기관 1곳(T3 seedInstitution) + 마커·links 등 나머지 열은 UPDATE 1문장(over) + 서재 논문 `papers`편(제목 `${slug}-p${k}` · 연도 2020+k ·
 *  k=0만 venue NeurIPS · via author_affiliation · authorCount 1 — paper_institutions 직접). */
export async function seedLibraryInstitution(
  db: TestDb, slug: string,
  opts: { name?: string; papers?: number; over?: Partial<typeof institutions.$inferInsert> } = {},
): Promise<SeededInstitution> {
  const n = opts.papers ?? 3;
  const { parentId, mergedIntoId, ...rest } = opts.over ?? {};
  const id = await seedInstitution(db, slug, { name: opts.name, parentId: parentId ?? null, mergedIntoId: mergedIntoId ?? null });
  if (Object.keys(rest).length > 0) await db.update(institutions).set(rest).where(eq(institutions.id, id));
  const paperIds: string[] = [];
  for (let k = 0; k < n; k++) {
    const paperId = await seedPaper(db, { title: `${slug}-p${k}`, date: `${2020 + k}-01-01` });
    if (k === 0) await db.update(papers).set({ venue: "NeurIPS" }).where(eq(papers.id, paperId)); // T3 seedPaper는 venue를 받지 않는다 — UPDATE 1문장
    await db.insert(paperInstitutions).values({ paperId, institutionId: id, via: "author_affiliation", authorCount: 1 });
    paperIds.push(paperId);
  }
  return { id, slug, paperIds: paperIds.sort() };
}

let occurrenceSeq = 0;

/** pending 표기 1건(원장 행) — 승격 버킷 재료. T3 seedAlias는 verify_attempts를 받지 않아 직접 INSERT(decided_at null).
 *  승격 선별은 **지금 어딘가에 나오는 표기**만 집는다(occurrences.ts — 기관 스펙 §15.6) — 그래서 기본으로 현재 소속이 그 표기인 저자
 *  한 명을 함께 심는다(논문·링크는 건드리지 않는다). 등장 수를 단언하는 테스트는 occurs: false로 끄고 등장을 직접 심는다. */
export async function seedPendingRaw(
  db: TestDb, raw: string,
  opts: { layer?: InstitutionAliasLayer; attempts?: number; occurs?: boolean; over?: Partial<typeof institutionAliases.$inferInsert> } = {},
): Promise<void> {
  await db.insert(institutionAliases).values({ raw, institutionId: null, source: "pending", layer: opts.layer ?? "author_affiliation", verifyAttempts: opts.attempts ?? 0, ...opts.over });
  if (opts.occurs !== false) await seedAuthorRow(db, `occurs-${occurrenceSeq++}`, { currentAffiliation: raw });
}

/** 논문 1편 + 저자 1명 + paper_authors.affiliation = raw(+ papers.org) — 재구축이 읽는 원천 층(T3 seedPaper·seedAuthorRow·linkAuthor 조합). */
export async function seedAffiliatedPaper(
  db: TestDb, title: string, affiliation: string | null, opts: { org?: string | null; year?: number } = {},
): Promise<{ paperId: string; authorId: string }> {
  const paperId = await seedPaper(db, { title, date: `${opts.year ?? 2024}-01-01`, org: opts.org ?? null });
  const authorId = await seedAuthorRow(db, `author-${title}`, { name: `author ${title}` });
  await linkAuthor(db, paperId, authorId, 0, affiliation);
  return { paperId, authorId };
}
