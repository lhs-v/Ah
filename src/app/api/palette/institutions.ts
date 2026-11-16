/**
 * ⌘K 팔레트 기관 항목(기관 후속 ②) — route.ts GET이 push한다(PGlite 테스트가 db를 주입하려고 파일을 뗐다).
 *   흡수된 기관(merged_into_id not null)은 자기 항목이 없고, 그 slug·name·별칭 raw는 **흡수처 항목의 alias로 접힌다**
 *   (merged_into 사슬 끝 — 재구축과 같은 resolveMerged). 옛 이름으로 찾아도 흡수처가 나온다.
 *   alias = slug + 흡수된 기관들의 slug·name(slug 오름) + 이 기관으로 접히는 별칭 원장 raw(코드유닛 오름) 공백 join
 *   (벤치마크 [slug, ...aliases] 관례). pending 행은 결정 전이라 싣지 않는다("기관 아님"은 institution_id null이라 빠진다).
 *   **지금 어디에도 없는 표기**(occurrences.ts — S2 저자 프로필 시절에 들어와 남은 원장 행, §15.6)도 싣지 않는다: 그 이름으로 찾으면
 *   서재가 그 기관을 그렇게 부른 적이 없는데도 나온다(행은 남는다 — 기관 페이지 "쓰이지 않는 옛 표기"에서 보인다).
 *   sub = "기관 · N편"(paper_institutions 편수) — 산하를 둔 기관(family.ts)은 "기관 · 계열 전체 N편 · 직접 M편"(기관 목록·페이지·사람
 *   보기와 같은 두 수 — 계열 전체는 두 자식에 걸린 논문을 한 번 센다). 정렬 = 첫 수 desc → name asc(결정론).
 */
import { and, isNotNull, ne } from "drizzle-orm";
import { institutionAliases, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadInstitutionsById, resolveMerged } from "@/institutions/rebuild";
import { familyPaperCounts, institutionFamily } from "@/institutions/family";
import { aliasOccurrences, isUnused } from "@/institutions/occurrences";
import type { PaletteItem } from "./route";
import { cmpStr } from "@/lib/cmp";


export async function institutionPaletteItems(db: Db): Promise<PaletteItem[]> {
  const insts = await loadInstitutionsById(db);
  const family = institutionFamily(insts);
  const links = await db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId }).from(paperInstitutions);
  const counts = familyPaperCounts(family, links);

  const rows = [...insts.values()].sort((a, b) => cmpStr(a.name, b.name) || cmpStr(a.slug, b.slug));
  const mergedInto = new Map(rows.map((r) => [r.id, r.mergedIntoId] as const));
  // 흡수된 기관의 slug·name → 흡수처(slug 오름 — 결정론)
  const absorbedOf = new Map<string, string[]>();
  for (const r of [...rows].sort((a, b) => cmpStr(a.slug, b.slug))) {
    if (r.mergedIntoId == null) continue;
    const target = resolveMerged(r.id, mergedInto);
    absorbedOf.set(target, [...(absorbedOf.get(target) ?? []), r.slug, r.name]);
  }

  const aliasRows = await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(and(isNotNull(institutionAliases.institutionId), ne(institutionAliases.source, "pending")));
  const occ = await aliasOccurrences(db, aliasRows.map((r) => r.raw));
  const rawsOf = new Map<string, string[]>();
  for (const r of aliasRows) {
    if (isUnused(occ.get(r.raw))) continue;
    const target = resolveMerged(r.institutionId!, mergedInto);
    rawsOf.set(target, [...(rawsOf.get(target) ?? []), r.raw]);
  }

  return rows
    .filter((r) => r.mergedIntoId == null)
    .map((r) => ({ ...r, n: counts.get(r.id) ?? { direct: 0, family: 0 }, parent: family.isParent(r.id) }))
    .sort((a, b) => b.n.family - a.n.family) // 안정 정렬 — 같은 편수는 name asc(위 정렬) 유지
    .map((r) => ({
      id: `institution:${r.slug}`,
      type: "institution" as const,
      label: r.name,
      sub: r.parent ? `기관 · 계열 전체 ${r.n.family}편 · 직접 ${r.n.direct}편` : `기관 · ${r.n.direct}편`,
      href: `/institutions/${r.slug}`,
      title: r.name,
      alias: [r.slug, ...(absorbedOf.get(r.id) ?? []), ...(rawsOf.get(r.id) ?? []).sort(cmpStr)].join(" "),
    }));
}
