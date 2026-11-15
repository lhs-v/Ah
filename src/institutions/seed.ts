/**
 * 씨앗 적용(기관 스펙 §4 applySeedAliases) — DB 있는 K 함수. 순수 규칙(normalize.ts classifyRaw)을 원장에 옮긴다.
 *   ① 씨앗 기관 slug 기준 upsert — name·parent·merged **만**(프로필 마커·links 무접촉). parent·merged는 slug라
 *      2패스(전 slug INSERT 뒤 id로 풀어 UPDATE — 씨앗 무결성 테스트가 "목록 안 존재"를 핀하므로 미해소는 없다).
 *   ② 네 층(paper_authors.affiliations 배열 전부 → 첫 쪽 바이라인(papers.printed_affiliations — printed-shape bylineNames, §15.2) →
 *      papers.org → authors.current_affiliation 순 — layer는 처음 발견된 층)의
 *      distinct raw(trim·빈 값 제외)를 모아 원장에 **없는 raw만** INSERT: rule(씨앗 일치 → decided_at now) 또는 pending.
 *      기존 행(manual·llm·rule·pending)은 절대 건드리지 않는다 — 사용자·LLM 결정 존중(§3.2).
 *   ③ 끝에 rebuildPaperInstitutions(같은 트랜잭션).
 * 멱등: 두 번 돌리면 institutions 0·aliases 0·links 같음. 호출처: scripts/institutions-seed.ts(운영 §11) ·
 * 소속 읽기 잡 `affiliations`이 읽기를 하나 적용할 때마다(§15.3 — 새 인쇄 이름을 pending으로 들여 다음 승격 회차가 잡는다) ·
 * 수확 잡 s2 회차 뒤(src/jobs/runners/harvest.ts).
 * authors.s2_affiliations(S2 저자 프로필 — 날짜 없음)는 씨앗으로 세지 않는다(§14·§15.1 — 표시만).
 */
import { eq, isNotNull } from "drizzle-orm";
import {
  authors, institutionAliases, institutions, paperAuthors, papers, type InstitutionAliasLayer,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { SEED_INSTITUTIONS, classifyRaw } from "./normalize";
import { bylineNames, readOf } from "./printed-shape";
import { aliasKey, rebuildPaperInstitutions } from "./rebuild";
import { cmpStr } from "@/lib/cmp";

export type SeedApplyResult = { institutions: number; aliases: { rule: number; pending: number }; links: number };


export async function applySeedAliases(db: Db): Promise<SeedApplyResult> {
  return db.transaction(async (tx) => {
    // ① 씨앗 기관 upsert(2패스)
    const before = new Set((await tx.select({ slug: institutions.slug }).from(institutions)).map((r) => r.slug));
    for (const s of SEED_INSTITUTIONS) {
      await tx
        .insert(institutions)
        .values({ slug: s.slug, name: s.name })
        .onConflictDoUpdate({ target: institutions.slug, set: { name: s.name } });
    }
    const idBySlug = new Map((await tx.select({ id: institutions.id, slug: institutions.slug }).from(institutions)).map((r) => [r.slug, r.id] as const));
    for (const s of SEED_INSTITUTIONS) {
      await tx
        .update(institutions)
        .set({
          parentId: s.parent ? (idBySlug.get(s.parent) ?? null) : null,
          mergedIntoId: s.mergedInto ? (idBySlug.get(s.mergedInto) ?? null) : null,
        })
        .where(eq(institutions.slug, s.slug));
    }
    const newInstitutions = SEED_INSTITUTIONS.filter((s) => !before.has(s.slug)).length;

    // ② 네 층 distinct raw — 처음 발견된 층이 layer
    const raws = new Map<string, InstitutionAliasLayer>();
    const collect = (values: (string | null)[], layer: InstitutionAliasLayer) => {
      for (const v of values) {
        if (v == null) continue;
        const key = aliasKey(v);
        if (key.length === 0 || raws.has(key)) continue;
        raws.set(key, layer);
      }
    };
    // 저자 층은 affiliations 배열 전부(기관 후속 ⑤ — 겸직의 둘째 소속도 원장에 들어와야 재구축이 접는다).
    collect((await tx.select({ v: paperAuthors.affiliations }).from(paperAuthors)).flatMap((r) => r.v), "author_affiliation");
    // 바이라인 층(§15.2)은 재구축 ②와 같은 투영(readOf → bylineNames)만 모은다 — 저자 위치 있는 이름은 위 저자 층에 이미 펼쳐져 있다.
    collect((await tx.select({ v: papers.printedAffiliations }).from(papers).where(isNotNull(papers.printedAffiliations)))
      .flatMap((r) => { const read = readOf(r.v); return read ? bylineNames(read) : []; }), "paper_byline");
    collect((await tx.select({ v: papers.org }).from(papers).where(isNotNull(papers.org))).map((r) => r.v), "paper_org");
    collect((await tx.select({ v: authors.currentAffiliation }).from(authors).where(isNotNull(authors.currentAffiliation))).map((r) => r.v), "current_affiliation");

    // ③ 없는 raw만 INSERT(raw asc — 결정론)
    const existing = new Set((await tx.select({ raw: institutionAliases.raw }).from(institutionAliases)).map((r) => r.raw));
    let rule = 0;
    let pending = 0;
    for (const [raw, layer] of [...raws.entries()].sort(([a], [b]) => cmpStr(a, b))) {
      if (existing.has(raw)) continue;
      const c = classifyRaw(raw);
      if (c.kind === "rule") {
        const institutionId = idBySlug.get(c.slug);
        if (!institutionId) throw new Error(`씨앗 slug가 institutions에 없음: ${c.slug}`); // 씨앗 무결성 테스트(T2)가 막는다
        await tx.insert(institutionAliases).values({ raw, institutionId, source: "rule", decidedAt: new Date(), layer });
        rule++;
      } else {
        await tx.insert(institutionAliases).values({ raw, institutionId: null, source: "pending", layer });
        pending++;
      }
    }

    const { links } = await rebuildPaperInstitutions(tx);
    return { institutions: newInstitutions, aliases: { rule, pending }, links };
  });
}
