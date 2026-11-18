/**
 * 씨앗 적용(기관 스펙 §4 applySeedAliases) — DB 있는 K 함수. 순수 규칙(normalize.ts classifyRaw)을 원장에 옮긴다.
 *   ① 씨앗 기관은 **한 번만** 넣는다(기관 스펙 §16 — 2026-11-16): slug가 없을 때만 행 INSERT(name), 상위·흡수는 관계 표(entity_relations,
 *      source seed)에 그 주어의 그 종류 관계가 한 번도 없었을 때만 relations.ts recordInstitutionRelation(ifAbsent)으로 — 캐시
 *      parent_id·merged_into_id는 그 모듈이 세운다. 이미 있는 기관의 name·parent·merged는 다시 덮지 않는다(옛 upsert는 읽기를 적용할
 *      때마다 사람·승격이 바꾼 상위를 씨앗값으로 되돌렸다). 관계 행이 생기기 전의 캐시 값이 씨앗과 다르면 그 값을 존중한다(건너뛴다).
 *      parent·merged는 slug라 2패스(전 slug INSERT 뒤 id로 풀기 — 씨앗 무결성 테스트가 "목록 안 존재"를 핀하므로 미해소는 없다).
 *      날짜는 SEED_RELATION_SINCE에 출처를 댈 수 있는 것만(Google Brain → Google DeepMind 2023-04-20 발표) — 나머지는 null(모름).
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
import { isNotNull } from "drizzle-orm";
import {
  authors, institutionAliases, institutions, paperAuthors, papers, type InstitutionAliasLayer, type InstitutionRelationKind,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { SEED_INSTITUTIONS, classifyRaw } from "./normalize";
import { bylineNames, readOf } from "./printed-shape";
import { aliasKey, rebuildPaperInstitutions } from "./rebuild";
import { recordInstitutionRelation } from "./relations";
import { cmpStr } from "@/lib/cmp";

export type SeedApplyResult = { institutions: number; aliases: { rule: number; pending: number }; links: number };

/** 씨앗 관계의 시작일 — 출처를 댈 수 있는 것만(키 = `주어 slug→종류`). Google Brain은 2023-04-20 Google이 DeepMind와 합쳐 Google DeepMind를
 *  세운다고 발표한 날에 흡수됐다(normalize.ts 씨앗표 주석 "2023년 DeepMind와 합쳐"). 나머지 씨앗 상위 관계는 시작일을 모른다(null). */
export const SEED_RELATION_SINCE: Readonly<Record<string, string>> = {
  "google-brain→merged_into": "2023-04-20",
  "deepmind→merged_into": "2023-04-20", // 같은 발표 — DeepMind와 Google Brain이 합쳐 Google DeepMind(11-18 씨앗에 더함)
};

/** 씨앗표의 관계 한 줄씩(주어 slug · 종류 · 목적어 slug · 시작일) — 씨앗 적용과 이행 백필(출처 seed 판정)이 같은 목록을 쓴다. */
export function seedRelations(): { subject: string; kind: InstitutionRelationKind; object: string; validFrom: string | null }[] {
  return SEED_INSTITUTIONS.flatMap((s) => [
    ...(s.parent ? [{ subject: s.slug, kind: "part_of" as const, object: s.parent }] : []),
    ...(s.mergedInto ? [{ subject: s.slug, kind: "merged_into" as const, object: s.mergedInto }] : []),
  ]).map((r) => ({ ...r, validFrom: SEED_RELATION_SINCE[`${r.subject}→${r.kind}`] ?? null }));
}

export async function applySeedAliases(db: Db): Promise<SeedApplyResult> {
  return db.transaction(async (tx) => {
    // ① 씨앗 기관 — 없는 slug만 INSERT, 관계는 한 번도 없었던 것만(2패스 — 헤더)
    let newInstitutions = 0;
    for (const s of SEED_INSTITUTIONS) {
      const ins = await tx.insert(institutions).values({ slug: s.slug, name: s.name }).onConflictDoNothing({ target: institutions.slug })
        .returning({ id: institutions.id });
      newInstitutions += ins.length;
    }
    const idBySlug = new Map((await tx.select({ id: institutions.id, slug: institutions.slug }).from(institutions)).map((r) => [r.slug, r.id] as const));
    for (const r of seedRelations()) {
      const subjectId = idBySlug.get(r.subject);
      const objectId = idBySlug.get(r.object);
      if (!subjectId || !objectId) throw new Error(`씨앗 관계의 slug가 institutions에 없음: ${r.subject}→${r.object}`); // 씨앗 무결성 테스트가 막는다
      await recordInstitutionRelation(tx, {
        subjectId, kind: r.kind, objectId, validFrom: r.validFrom, source: "seed", evidence: { seed: `${r.subject}→${r.object}` },
      }, { ifAbsent: true });
    }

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
