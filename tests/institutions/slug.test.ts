// 기관 slug(기관 스펙 §3.1) — kebab(name)·충돌 -N. 저자(authorSlug — ingest/authors.ts:13)와 kebab 규칙은 같고 충돌 접미만 다르다(-<id8> vs -N).
import { describe, it, expect } from "vitest";
import { institutionSlugBase, pickInstitutionSlug } from "@/institutions/slug";

describe("institutionSlugBase", () => {
  it("kebab: 소문자·비영숫자 연속→'-'·양끝 trim · 빈 base는 'institution'", () => {
    expect(institutionSlugBase("Google DeepMind")).toBe("google-deepmind");
    expect(institutionSlugBase("Allen Institute for AI (AI2)")).toBe("allen-institute-for-ai-ai2");
    expect(institutionSlugBase("  Meta AI  ")).toBe("meta-ai");
    expect(institutionSlugBase("한국과학기술원")).toBe("institution");
  });
});
describe("pickInstitutionSlug — 충돌 -N(스펙 §3.1)", () => {
  it("점유 없으면 base · 점유면 -2 · -2도 점유면 -3(순서 결정론)", () => {
    expect(pickInstitutionSlug("Meta AI", new Set())).toBe("meta-ai");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai"]))).toBe("meta-ai-2");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai", "meta-ai-2"]))).toBe("meta-ai-3");
    expect(pickInstitutionSlug("Meta AI", new Set(["meta-ai-2"]))).toBe("meta-ai"); // 빈 자리는 base 우선
  });
});
