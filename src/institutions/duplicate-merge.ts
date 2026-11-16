/**
 * 같은 이름 중복 기관 합치기(기관 스펙 §5.5 "같은 이름 가드"의 짝 — 한 번, 사용자 2026-11-16 "합치기" 승인) — scripts/merge-duplicate-institutions.ts와
 * 테스트가 같이 쓰는 조각. 중복이 생긴 까닭과 다시 안 생기게 한 가드는 same-name.ts 머리주석.
 * 무엇: 흡수되지 않은 기관을 비교 키(same-name.ts institutionNameKey — 대소문자·구두점·발음 구별 기호·머리 "The"·꼬리 법인 접미)로 묶어, 두 행
 * 이상인 무리마다 정본 하나를 고르고 나머지를 정본에 흡수(merged_into)시킨다. 쓰기는 relations.ts recordInstitutionRelation 하나(source user ·
 * 근거 = 사유·무리 키·구성원) — merged_into_id 캐시는 그 모듈이 같은 트랜잭션에서 세운다. 끝에 rebuildPaperInstitutions(재구축이 흡수처로 접는다
 * — §3.4. 씨앗 적용은 부르지 않는다: 새 표기를 원장에 들이는 일은 합치기와 상관없다).
 * 별칭 원장은 건드리지 않는다 — "표기 → 흡수된 행" 결정은 그대로 남고 읽는 쪽(재구축·계열·별칭 맵)이 흡수 사슬로 푼다(씨앗 Google Brain과 같은 모양).
 * 정본(compareCanonical): 서재 링크(paper_institutions) 많은 순 → 프로필 있음 → 별칭 많은 순 → slug 충돌 접미 작은 순(먼저 생긴 행) → slug.
 * 합치지 않고 알린다(보수 — 사람 판단): 흡수될 행에 산하 기관·흡수된 기관이 있음 · 흡수될 행의 상위가 정본과 다름(정본에 상위가 없어도 — 계열이
 * 사라진다) · 계층 가드(hierarchy-guards resolveHierarchy)가 거절. 무리 밖의 닮은 쌍(괄호 속만 다름·낱말 순서만 다름 — nearNameKeys)은 보고만.
 * 첫 문장은 lock_timeout과 읽고 쓰는 표의 잠금(share row exclusive — 계획과 쓰기 사이에 승격·재구축이 끼지 않게, 읽기는 막지 않는다).
 * 셈만(apply false)도 같은 트랜잭션을 끝까지 돌리고 되감는다 — 수는 적용과 같고 쓰기는 0이다. 다시 돌리면 무리가 없어 아무것도 쓰지 않는다.
 */
import { isNotNull, sql } from "drizzle-orm";
import { entityRelations, institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { resolveHierarchy, type HierarchyNode } from "./hierarchy-guards";
import { rebuildPaperInstitutions } from "./rebuild";
import { recordInstitutionRelation } from "./relations";
import { compareSameNameRows, institutionNameKey, nearNameKeys } from "./same-name";

/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 연결은 pid로 뺀다 — 이름은 운영 로그용). */
export const DUPLICATE_MERGE_APPLICATION_NAME = "ah-merge-duplicate-institutions";
/** 흡수 관계 근거의 사유(사용자 승인). */
export const DUPLICATE_MERGE_REASON = "같은 이름 중복 — 사용자 2026-11-16 합치기 승인";

export type DuplicateMember = {
  id: string; slug: string; name: string; parentId: string | null;
  /** 서재 링크 수(합치기 전) · 프로필 있음(profile_checked_at) · 이 기관으로 접힌 별칭 수 · 산하 기관 수 · 이 기관에 흡수된 기관 수 */
  links: number; profiled: boolean; aliases: number; children: number; absorbed: number;
};

/** 정본 순서 — 서재 링크 많은 순 → 프로필 있음 → 별칭 많은 순 → slug 충돌 접미 작은 순 → slug. */
export function compareCanonical(a: DuplicateMember, b: DuplicateMember): number {
  return b.links - a.links || Number(b.profiled) - Number(a.profiled) || b.aliases - a.aliases || compareSameNameRows(a, b);
}

export type DuplicateGroupReport = {
  key: string;
  canonical: DuplicateMember;
  merged: DuplicateMember[];
  /** 합치지 않고 남긴 구성원과 까닭 */
  kept: { member: DuplicateMember; reason: string }[];
  /** 재구축 뒤 정본의 서재 링크 수(같은 논문이 두 행에 걸렸으면 한 번) */
  linksAfter: number;
};

export type DuplicateMergeReport = {
  /** 두 행 이상인 무리(키 코드유닛 순) — 흡수한 행이 없는 무리도 kept와 함께 싣는다 */
  groups: DuplicateGroupReport[];
  /** 흡수 관계를 적은 행 수 */
  mergedRows: number;
  /** 무리 밖의 닮은 쌍 — 합치지 않는다(괄호 속만 다름 · 낱말 순서만 다름) */
  borderline: { a: { slug: string; name: string }; b: { slug: string; name: string }; why: "paren" | "order" }[];
  /** paper_institutions 행 수 — 합치기 앞·뒤 */
  links: { before: number; after: number };
  /** 프로필이 있는 정본 가운데 링크 수가 바뀐 기관(slug) — 그 절은 옛 링크로 쓰였다. 갱신 요청은 하지 않는다(기관 페이지 "달라진 것"이 보이고
   *  갱신 버튼이 그 길이다) */
  profiledCanonicalsChanged: string[];
};

/** 셈만의 되감기 표지 — 트랜잭션을 던져 되감고 보고는 들고 나온다(relations-backfill.ts와 같은 모양). */
class DryRunRollback extends Error {
  constructor(readonly report: DuplicateMergeReport) {
    super("dry run — 되감기");
  }
}

const countBy = (rows: readonly { id: string | null; n: number }[]): Map<string, number> =>
  new Map(rows.flatMap((r) => (r.id == null ? [] : [[r.id, Number(r.n)] as const])));

/** 무리 밖의 닮은 쌍(보고만) — 흡수되지 않은 행끼리, 같은 비교 키는 무리라 뺀다. 쌍은 slug 순으로 한 번. */
function borderlinePairs(rows: readonly DuplicateMember[]): DuplicateMergeReport["borderline"] {
  const out: DuplicateMergeReport["borderline"] = [];
  const seen = new Set<string>();
  for (const why of ["paren", "order"] as const) {
    const buckets = new Map<string, DuplicateMember[]>();
    for (const r of rows) {
      const k = nearNameKeys(r.name)[why];
      if (k === "") continue;
      buckets.set(k, [...(buckets.get(k) ?? []), r]);
    }
    for (const list of buckets.values()) {
      const sorted = [...list].sort((a, b) => cmpStr(a.slug, b.slug));
      for (let i = 0; i < sorted.length; i++) {
        for (let j = i + 1; j < sorted.length; j++) {
          const [a, b] = [sorted[i], sorted[j]];
          if (institutionNameKey(a.name) === institutionNameKey(b.name)) continue;
          const pair = `${a.slug}\n${b.slug}`;
          if (seen.has(pair)) continue;
          seen.add(pair);
          out.push({ a: { slug: a.slug, name: a.name }, b: { slug: b.slug, name: b.name }, why });
        }
      }
    }
  }
  return out.sort((x, y) => cmpStr(x.a.slug, y.a.slug) || cmpStr(x.b.slug, y.b.slug));
}

/** 합치기 한 트랜잭션. apply false = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 — 쓰기 0, 수는 적용과 같다). */
export async function runDuplicateMerge(db: Db, opts: { apply: boolean }): Promise<DuplicateMergeReport> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '10s'`);
      await tx.execute(sql`lock table ${institutions}, ${institutionAliases}, ${paperInstitutions}, ${entityRelations} in share row exclusive mode`);

      const rows = await tx.select({
        id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId,
        mergedIntoId: institutions.mergedIntoId, profileCheckedAt: institutions.profileCheckedAt,
      }).from(institutions);
      const links = countBy(await tx.select({ id: paperInstitutions.institutionId, n: sql<number>`count(*)::int` })
        .from(paperInstitutions).groupBy(paperInstitutions.institutionId));
      const aliases = countBy(await tx.select({ id: institutionAliases.institutionId, n: sql<number>`count(*)::int` })
        .from(institutionAliases).where(isNotNull(institutionAliases.institutionId)).groupBy(institutionAliases.institutionId));
      const children = new Map<string, number>();
      const absorbed = new Map<string, number>();
      for (const r of rows) {
        if (r.parentId) children.set(r.parentId, (children.get(r.parentId) ?? 0) + 1);
        if (r.mergedIntoId) absorbed.set(r.mergedIntoId, (absorbed.get(r.mergedIntoId) ?? 0) + 1);
      }
      const live: DuplicateMember[] = rows.filter((r) => r.mergedIntoId == null).map((r) => ({
        id: r.id, slug: r.slug, name: r.name, parentId: r.parentId,
        links: links.get(r.id) ?? 0, profiled: r.profileCheckedAt != null, aliases: aliases.get(r.id) ?? 0,
        children: children.get(r.id) ?? 0, absorbed: absorbed.get(r.id) ?? 0,
      }));
      const linksBefore = [...links.values()].reduce((s, n) => s + n, 0);

      const byKey = new Map<string, DuplicateMember[]>();
      for (const m of live) {
        const k = institutionNameKey(m.name);
        if (k === "") continue;
        byKey.set(k, [...(byKey.get(k) ?? []), m]);
      }
      const nodes = new Map<string, HierarchyNode>(rows.map((r) => [r.id, { parentId: r.parentId, mergedIntoId: r.mergedIntoId }]));

      const plans: { key: string; canonical: DuplicateMember; merged: DuplicateMember[]; kept: DuplicateGroupReport["kept"] }[] = [];
      let mergedRows = 0;
      for (const [key, members] of [...byKey].sort(([a], [b]) => cmpStr(a, b))) {
        if (members.length < 2) continue;
        const [canonical, ...rest] = [...members].sort(compareCanonical);
        const merged: DuplicateMember[] = [];
        const kept: DuplicateGroupReport["kept"] = [];
        for (const m of rest) {
          if (m.children > 0 || m.absorbed > 0) { kept.push({ member: m, reason: `산하 기관 ${m.children}·흡수된 기관 ${m.absorbed}이 있다` }); continue; }
          if (m.parentId != null && m.parentId !== canonical.parentId) { kept.push({ member: m, reason: "상위 기관이 정본과 다르다" }); continue; }
          const h = resolveHierarchy(nodes, m.id, { parentId: null, mergedIntoId: canonical.id });
          if (h.demoted.length > 0) { kept.push({ member: m, reason: `계층 가드 거절(${h.demoted.map((d) => `${d.field} ${d.reason}`).join(", ")})` }); continue; }
          await recordInstitutionRelation(tx, {
            subjectId: m.id, kind: "merged_into", objectId: canonical.id, source: "user",
            evidence: { reason: DUPLICATE_MERGE_REASON, group: key, members: members.map((x) => x.slug).sort(cmpStr) },
          });
          nodes.set(m.id, { parentId: m.parentId, mergedIntoId: canonical.id });
          merged.push(m);
          mergedRows++;
        }
        plans.push({ key, canonical, merged, kept });
      }

      await rebuildPaperInstitutions(tx);
      const after = countBy(await tx.select({ id: paperInstitutions.institutionId, n: sql<number>`count(*)::int` })
        .from(paperInstitutions).groupBy(paperInstitutions.institutionId));
      const groups: DuplicateGroupReport[] = plans.map((p) => ({ ...p, linksAfter: after.get(p.canonical.id) ?? 0 }));
      const report: DuplicateMergeReport = {
        groups,
        mergedRows,
        borderline: borderlinePairs(live),
        links: { before: linksBefore, after: [...after.values()].reduce((s, n) => s + n, 0) },
        profiledCanonicalsChanged: groups.filter((g) => g.canonical.profiled && g.merged.length > 0 && g.linksAfter !== g.canonical.links)
          .map((g) => g.canonical.slug).sort(cmpStr),
      };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report;
    throw e;
  }
}
