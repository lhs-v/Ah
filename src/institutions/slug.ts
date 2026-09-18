/**
 * 기관 slug(기관 스펙 §3.1) — kebab(name)·충돌 -N·생성 후 불변. 순수 함수: 점유 집합은 호출자가 넘긴다
 * (승격 apply·T5 aliases PATCH의 새 기관 INSERT가 **한 원천**을 쓴다 — slug 규칙 두 벌 금지). kebab 규칙은
 * authorSlug(src/ingest/authors.ts:13 — lower·비영숫자→'-'·양끝 trim)와 같고, 충돌 접미만 스펙대로 -2·-3…이다
 * (저자는 -<id8> — 백필 0045의 row_number -N 관례를 기관은 신규 행에도 그대로 쓴다: 사람이 읽는 URL이라 짧은 편이 낫다).
 */
export function institutionSlugBase(name: string): string {
  const base = name.normalize("NFC").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base === "" ? "institution" : base;
}

export function pickInstitutionSlug(name: string, taken: ReadonlySet<string>): string {
  const base = institutionSlugBase(name);
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) {
    const s = `${base}-${n}`;
    if (!taken.has(s)) return s;
  }
}
