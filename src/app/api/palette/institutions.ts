/**
 * ⌘K 팔레트 기관 항목(기관 후속 ②) — route.ts GET이 push한다(PGlite 테스트가 db를 주입하려고 파일을 뗐다).
 *   흡수된 기관(merged_into_id not null)은 항목이 없다 — 그 표기는 흡수처 링크·별칭이 받는다.
 *   alias = slug + 그 기관을 가리키는 별칭 원장 raw(asc) 공백 join(벤치마크 [slug, ...aliases] 관례) — "MIT"처럼
 *   표기 변형으로 찾아도 맞는다. pending 행은 결정 전이라 싣지 않는다("기관 아님"은 institution_id null이라 조인에서 빠진다).
 *   sub = "기관 · N편"(paper_institutions 편수). 정렬 편수 desc → name asc(결정론).
 */
import { and, asc, count, isNotNull, isNull, ne } from "drizzle-orm";
import { institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import type { PaletteItem } from "./route";

export async function institutionPaletteItems(db: Db): Promise<PaletteItem[]> {
  const countRows = await db
    .select({ institutionId: paperInstitutions.institutionId, n: count() })
    .from(paperInstitutions)
    .groupBy(paperInstitutions.institutionId);
  const countOf = new Map(countRows.map((r) => [r.institutionId, Number(r.n)] as const));
  const aliasRows = await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(and(isNotNull(institutionAliases.institutionId), ne(institutionAliases.source, "pending")))
    .orderBy(asc(institutionAliases.raw));
  const rawsOf = new Map<string, string[]>();
  for (const r of aliasRows) {
    const list = rawsOf.get(r.institutionId!) ?? [];
    list.push(r.raw);
    rawsOf.set(r.institutionId!, list);
  }
  const rows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name })
    .from(institutions)
    .where(isNull(institutions.mergedIntoId))
    .orderBy(asc(institutions.name));
  return rows
    .map((r) => ({ ...r, n: countOf.get(r.id) ?? 0 }))
    .sort((a, b) => b.n - a.n) // 안정 정렬 — 같은 편수는 name asc(쿼리 순서) 유지
    .map((r) => ({
      id: `institution:${r.slug}`,
      type: "institution" as const,
      label: r.name,
      sub: `기관 · ${r.n}편`,
      href: `/institutions/${r.slug}`,
      title: r.name,
      alias: [r.slug, ...(rawsOf.get(r.id) ?? [])].join(" "),
    }));
}
