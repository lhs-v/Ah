/**
 * ⌘K 팔레트 기관 항목(기관 후속 ②) — route.ts GET이 push한다(PGlite 테스트가 db를 주입하려고 파일을 뗐다).
 *   흡수된 기관(merged_into_id not null)은 자기 항목이 없고, 그 slug·name·별칭 raw는 **흡수처 항목의 alias로 접힌다**
 *   (merged_into 사슬 끝 — 재구축과 같은 resolveMerged). 옛 이름으로 찾아도 흡수처가 나온다.
 *   alias = slug + 흡수된 기관들의 slug·name(slug 오름) + 이 기관으로 접히는 별칭 원장 raw(코드유닛 오름) 공백 join
 *   (벤치마크 [slug, ...aliases] 관례). pending 행은 결정 전이라 싣지 않는다("기관 아님"은 institution_id null이라 빠진다).
 *   sub = "기관 · N편"(paper_institutions 편수). 정렬 편수 desc → name asc(결정론).
 */
import { and, asc, count, isNotNull, ne } from "drizzle-orm";
import { institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveMerged } from "@/institutions/rebuild";
import type { PaletteItem } from "./route";

const byCodeUnit = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export async function institutionPaletteItems(db: Db): Promise<PaletteItem[]> {
  const countRows = await db
    .select({ institutionId: paperInstitutions.institutionId, n: count() })
    .from(paperInstitutions)
    .groupBy(paperInstitutions.institutionId);
  const countOf = new Map(countRows.map((r) => [r.institutionId, Number(r.n)] as const));

  const rows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, mergedIntoId: institutions.mergedIntoId })
    .from(institutions)
    .orderBy(asc(institutions.name));
  const mergedInto = new Map(rows.map((r) => [r.id, r.mergedIntoId] as const));
  // 흡수된 기관의 slug·name → 흡수처(slug 오름 — 결정론)
  const absorbedOf = new Map<string, string[]>();
  for (const r of [...rows].sort((a, b) => byCodeUnit(a.slug, b.slug))) {
    if (r.mergedIntoId == null) continue;
    const target = resolveMerged(r.id, mergedInto);
    absorbedOf.set(target, [...(absorbedOf.get(target) ?? []), r.slug, r.name]);
  }

  const aliasRows = await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(and(isNotNull(institutionAliases.institutionId), ne(institutionAliases.source, "pending")));
  const rawsOf = new Map<string, string[]>();
  for (const r of aliasRows) {
    const target = resolveMerged(r.institutionId!, mergedInto);
    rawsOf.set(target, [...(rawsOf.get(target) ?? []), r.raw]);
  }

  return rows
    .filter((r) => r.mergedIntoId == null)
    .map((r) => ({ ...r, n: countOf.get(r.id) ?? 0 }))
    .sort((a, b) => b.n - a.n) // 안정 정렬 — 같은 편수는 name asc(쿼리 순서) 유지
    .map((r) => ({
      id: `institution:${r.slug}`,
      type: "institution" as const,
      label: r.name,
      sub: `기관 · ${r.n}편`,
      href: `/institutions/${r.slug}`,
      title: r.name,
      alias: [r.slug, ...(absorbedOf.get(r.id) ?? []), ...(rawsOf.get(r.id) ?? []).sort(byCodeUnit)].join(" "),
    }));
}
