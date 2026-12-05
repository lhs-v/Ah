// 기관 verdict 파서(기관 스펙 §5.4) — 던지지 않는 빈손. promote: 항목 폐기 규칙 · 전체 빈손 null. profile: 저자 파서 조각 재사용.
import { describe, it, expect } from "vitest";
import { parseInstitutionVerdict, type ProfileVerdict } from "@/verify/institution/parse";

const raws = ["Google Brain", "DeepMind Ltd", "Independent Researcher"];
const ctx = { mode: "promote" as const, raws };
const good = { decisions: [
  { raw: "Google Brain", action: "existing", slug: "google", reason: "구글 산하" },
  { raw: "DeepMind Ltd", action: "new", name: "Google DeepMind", parent: "google", mergedInto: null, reason: "법인명 표기" },
  { raw: "Independent Researcher", action: "skip", reason: "기관 아님" },
] };

describe("parseInstitutionVerdict — promote", () => {
  it("정상: 3항목 · existing은 slug만·new는 name/parent/mergedInto·skip은 필드 null · dropped 0", () => {
    const v = parseInstitutionVerdict(JSON.stringify(good), ctx);
    expect(v).toEqual({ mode: "promote", dropped: 0, decisions: [
      { raw: "Google Brain", action: "existing", slug: "google", name: null, parent: null, mergedInto: null, reason: "구글 산하" },
      { raw: "DeepMind Ltd", action: "new", slug: null, name: "Google DeepMind", parent: "google", mergedInto: null, reason: "법인명 표기" },
      { raw: "Independent Researcher", action: "skip", slug: null, name: null, parent: null, mergedInto: null, reason: "기관 아님" },
    ] });
  });
  it("항목 폐기(그 항목만): 묶음 밖 raw · 어휘 밖 action · reason 빈 문자열 · existing인데 slug 없음 · new인데 name 없음 · 같은 raw 둘째 항목", () => {
    const v = parseInstitutionVerdict(JSON.stringify({ decisions: [
      ...good.decisions,
      { raw: "Not In Batch", action: "skip", reason: "r" },
      { raw: "Google Brain", action: "merge", reason: "r" },           // 어휘 밖(그리고 중복 raw)
      { raw: "DeepMind Ltd", action: "skip", reason: " " },             // 중복 + reason 빈 문자열
      { raw: "Independent Researcher", action: "existing", reason: "r" }, // 중복(첫 항목 유지)
    ] }), ctx);
    expect(v?.mode === "promote" && v.decisions.map((d) => [d.raw, d.action])).toEqual([["Google Brain", "existing"], ["DeepMind Ltd", "new"], ["Independent Researcher", "skip"]]);
    expect(v?.mode === "promote" && v.dropped).toBe(4);
    const w = parseInstitutionVerdict(JSON.stringify({ decisions: [{ raw: "Google Brain", action: "existing", reason: "slug 없음" }, { raw: "DeepMind Ltd", action: "new", reason: "name 없음" }] }), ctx);
    expect(w).toBeNull(); // 전부 폐기 = 빈손(묶음 raw 각각 attempts+1은 러너 noteAttempt 몫)
  });
  it("빈손: JSON 없음 · decisions 부재/빈 배열 · 최상위 배열(원소 2개)", () => {
    expect(parseInstitutionVerdict("잡담", ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify({ decisions: [] }), ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify({ foo: 1 }), ctx)).toBeNull();
    expect(parseInstitutionVerdict(JSON.stringify([good, good]), ctx)).toBeNull();
  });
});

describe("parseInstitutionVerdict — initial/refresh(저자 파서 조각 재사용: toEnrichSection·parseLinks(INSTITUTION_LINK_KINDS))", () => {
  const valid = {
    sections: { definition: { text: "2010년 설립(출처: 홈페이지)", reason: "첫 프로필" } },
    links: [
      { kind: "homepage", url: "https://deepmind.google", reason: "공식" },
      { kind: "scholar", url: "https://x.org", reason: "저자 어휘 — 기관 어휘 밖" },
      { kind: "github", url: "https://github.com/google-deepmind" },   // reason 없음 → 탈락
    ],
    changes: ["신규 2편", 7, ""],
  };
  it("initial: sections·links(kind 어휘 homepage|research|github, reason 필수) · changes는 항상 []", () => {
    expect(parseInstitutionVerdict(JSON.stringify(valid), { mode: "initial" })).toEqual({
      mode: "initial", sections: { definition: { text: "2010년 설립(출처: 홈페이지)", reason: "첫 프로필" } },
      links: [{ kind: "homepage", url: "https://deepmind.google", reason: "공식" }], changes: [],
    });
  });
  it("refresh: changes[] 문자열만 · sections 없어도 성립(null 절) · links 부재는 null", () => {
    expect(parseInstitutionVerdict(JSON.stringify({ changes: valid.changes }), { mode: "refresh" })).toEqual({
      mode: "refresh", sections: { definition: null }, links: null, changes: ["신규 2편"],
    });
    expect(parseInstitutionVerdict("", { mode: "refresh" })).toBeNull();
  });
  it("묻지 않은 usage는 답에 있어도 읽지 않는다(2026-12-06 '내 서재에서' 멈춤 — 프로필 회차는 소개 한 절만 묻는다)", () => {
    const answer = { ...valid, sections: { ...valid.sections, usage: { text: "서재에서는 …(서재 논문)", reason: "r" } } };
    for (const mode of ["initial", "refresh"] as const) {
      const v = parseInstitutionVerdict(JSON.stringify(answer), { mode });
      expect(v).toMatchObject({ mode });
      expect(Object.keys((v as ProfileVerdict).sections)).toEqual(["definition"]);
    }
  });
});
