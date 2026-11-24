/**
 * 기관의 다른 이름 — "이 문장이 그 기관을 말하나"를 볼 때 제안된 이름 말고도 받아 주는 이름들(2026-11-24 · 저자 스펙 §16.2).
 * 소비처는 둘: 저자 검증기 apply(지금 소속 규칙·페이지 확인 — src/verify/author/apply.ts)와 인박스 "출처 넣기" API(같은 규칙 — 그 API의 logic.ts).
 * 둘 다 src/verify/author/affiliation-source.ts의 규칙 한 벌에 이 목록을 otherNames로 넘긴다.
 *
 * 왜(11-24 감사): Ilya Sutskever의 지금 소속을 검증기가 ssi.inc 페이지로 다시 확인했는데, 문장은 "SSI"만 쓰고 제안 이름은 "Safe Superintelligence Inc."라
 * "문장에 기관 이름이 있다" 규칙에 걸려 제안이 통째로 사라졌다. 그 기관의 다른 이름이면 문장이 그 기관을 말한 것이다.
 *
 * 원천은 이미 있는 기관 표기 원장 둘뿐이다(새 규칙을 만들지 않는다 — 약어 풀기는 하지 않는다: same-name.ts 머리주석과 같은 판단):
 *   ① institution_aliases — 표기 → 기관(사람·LLM·규칙이 정한 것 · 흡수는 사슬 끝으로 — rebuild.ts resolveMerged)
 *   ② src/institutions/normalize.ts 씨앗 표기(SEED_ALIASES — "berkeley" · "uc berkeley" → uc-berkeley)
 * 제안 이름이 가리키는 기관 = 그 이름과 같은 표기(trim) · 같은 이름 키(same-name.ts institutionNameKey — 꼬리 법인 접미·머리 "the"·대소문자·구두점 무시)인
 * 기관 이름·표기 · 씨앗 규칙(classifyRaw)이 고른 기관. 그 기관(과 그 기관으로 흡수된 기관)의 이름·표기·씨앗 표기와, 각 이름의 이름 키(법인 접미를 뗀
 * 꼴 — "Safe Superintelligence")를 돌려준다. 산하·상위 기관은 넣지 않는다(다른 기관이다).
 */
import { isNotNull } from "drizzle-orm";
import { institutionAliases } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { classifyRaw, SEED_ALIASES } from "./normalize";
import { aliasKey, loadInstitutionsById, resolveMerged } from "./rebuild";
import { institutionNameKey } from "./same-name";

/** 제안 이름 말고 받아 주는 이름들(제안 이름 자신은 빼고 · 글자 그대로 같은 것은 하나로). 기관을 못 찾으면 이름 키만(제안 이름과 다를 때). */
export async function loadInstitutionOtherNames(db: Db, name: string): Promise<string[]> {
  const trimmed = name.trim();
  const key = institutionNameKey(trimmed);
  const insts = await loadInstitutionsById(db);
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const end = (id: string) => resolveMerged(id, mergedInto);
  const aliases = (await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(isNotNull(institutionAliases.institutionId)))
    .map((a) => ({ raw: a.raw, id: end(a.institutionId!) }));

  // 제안 이름이 가리키는 기관(흡수처 끝).
  const ids = new Set<string>();
  if (key !== "") {
    for (const a of aliases) if (aliasKey(a.raw) === trimmed || institutionNameKey(a.raw) === key) ids.add(a.id);
    for (const i of insts.values()) if (i.name.trim() === trimmed || institutionNameKey(i.name) === key) ids.add(end(i.id));
  }
  const seed = classifyRaw(trimmed);
  if (seed.kind === "rule") {
    for (const i of insts.values()) if (i.slug === seed.slug) ids.add(end(i.id));
  }

  // 그 기관들의 이름 — 기관 이름(흡수된 기관 포함) · 표기 · 씨앗 표기 · 각 이름의 이름 키.
  const names: string[] = [];
  const slugs = new Set<string>();
  for (const i of insts.values()) {
    if (!ids.has(end(i.id))) continue;
    names.push(i.name);
    slugs.add(i.slug);
  }
  for (const a of aliases) if (ids.has(a.id)) names.push(a.raw);
  for (const s of SEED_ALIASES) if (slugs.has(s.slug)) names.push(s.key);
  const withKeys = [...names, ...names.map(institutionNameKey), key];

  const out: string[] = [];
  const seen = new Set<string>([trimmed]);
  for (const n of withKeys) {
    const v = n.trim();
    if (v === "" || seen.has(v)) continue;
    seen.add(v);
    out.push(v);
  }
  // 결정론 순서 — 긴 이름 먼저(문장에 든 이름을 고를 때 더 구체적인 쪽이 이긴다 — 맥락 낱말 셈이 그 이름을 뺀다) → 코드유닛.
  return out.sort((a, b) => b.length - a.length || cmpStr(a, b));
}
