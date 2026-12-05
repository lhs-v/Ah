// 저자 verdict 파서(스펙 §4.4) — 던지지 않는 빈손. ctx = { mode, currentS2AuthorId }(팩토리 클로저).
import { describe, it, expect } from "vitest";
import { containsPii, parseAuthorVerdict, type AuthorVerdict, PII_REASON_DISCARDED } from "@/verify/author/parse";

/** 지금 소속 칸 — 그 칸이 있는 판정(initial·refresh·affiliation)만. */
const affOf = (v: AuthorVerdict | null | undefined) => (v != null && "currentAffiliation" in v ? v.currentAffiliation : undefined);

const initCtx = { mode: "initial" as const, currentS2AuthorId: "s2-cur" };
const SSI = { name: "SSI", url: "https://ssi.inc/", quote: "Ilya Sutskever is a co-founder of SSI", asOf: "2024-06" };
const valid = {
  identity: { verdict: "confirmed", s2AuthorId: "s2-cur", reason: "서재 8편 전부 스냅샷에 있다", evidence: ["겹침 8/8"] },
  canonicalName: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: SSI,
  sections: { definition: { text: "OpenAI 공동창업자(출처: 홈페이지)", reason: "첫 프로필" } },
  links: [{ kind: "homepage", url: "https://example.org/ilya", reason: "서재 논문 소속과 대응" }],
};

describe("parseAuthorVerdict — initial", () => {
  it("빈손: JSON 없음·verdict 화이트리스트 밖·reason 빈 문자열·identity 부재", () => {
    expect(parseAuthorVerdict("잡담", initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "maybe" } }), initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, reason: " " } }), initCtx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: undefined }), initCtx)).toBeNull();
    // 최상위 배열(LLM이 판정을 목록으로 감싼 출력) — 빈손. 원소 1개는 extractJson의 "첫 { ~ 마지막 }"
    // 관용에 걸려 그 객체로 읽히므로, 도달 가능한 배열 경로는 원소 2개 이상이다.
    expect(parseAuthorVerdict(JSON.stringify([valid, valid]), initCtx)).toBeNull();
  });
  it("mismatch인데 후보 id === 현 id면 모순 → null · 후보 없는 mismatch는 s2AuthorId null로 성립", () => {
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "mismatch", s2AuthorId: "s2-cur" } }), initCtx)).toBeNull();
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, verdict: "mismatch", s2AuthorId: "" } }), initCtx);
    expect(v?.mode === "initial" && v.identity).toEqual({ verdict: "mismatch", s2AuthorId: null, reason: valid.identity.reason, evidence: ["겹침 8/8"] });
  });
  it("sections는 toEnrichSection 재사용(없어도 됨) · links는 parseLinks(AUTHOR_LINK_KINDS) — kind 밖·reason 없음 탈락", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: undefined, links: [
      { kind: "hf", url: "https://x.org", reason: "kind 밖" },
      { kind: "github", url: "https://github.com/x" }, // reason 없음
      { kind: "scholar", url: "https://scholar.google.com/x", reason: "홈페이지에서 링크" },
    ] }), initCtx);
    expect(v?.mode === "initial" && v.sections).toEqual({ definition: null });
    expect(v?.mode === "initial" && v.links).toEqual([{ kind: "scholar", url: "https://scholar.google.com/x", reason: "홈페이지에서 링크" }]);
    expect(v?.mode === "initial" && v.canonicalName).toBe("Ilya Sutskever");
  });
  it("묻지 않은 usage는 답에 있어도 읽지 않는다(2026-12-06 '내 서재에서' 멈춤 — 프로필 회차는 소개 한 절만 묻는다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { ...valid.sections, usage: { text: "서재에서는 …(서재 논문)", reason: "r" } } }), initCtx);
    expect(v?.mode === "initial" && Object.keys(v.sections)).toEqual(["definition"]);
  });
  it("🔴 PII 게이트: 이메일·전화가 절 본문에 있으면 그 절은 null(정체성은 산다)", () => {
    for (const text of ["연락처 ilya@example.com", "전화 +1 415-555-0100 로 문의"]) {
      const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text, reason: "r" } } }), initCtx);
      expect(v).not.toBeNull();
      expect(v?.mode === "initial" && v.sections).toEqual({ definition: null });
      expect(v?.mode === "initial" && v.identity.verdict).toBe("confirmed");
    }
    const ok = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" } } }), initCtx);
    expect(ok?.mode === "initial" && ok.sections.definition).toEqual({ text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" }); // 연도·인용수는 PII가 아니다
  });
  it("🔴 PII 게이트는 identity.reason에도 — 문구만 갈아 끼우고 verdict·후보는 산다(판정을 버리면 그 저자가 3회 실패로 멈춘다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({
      ...valid, identity: { ...valid.identity, reason: "본인 확인 ilya@example.com 회신" },
    }), initCtx);
    expect(v?.mode === "initial" && v.identity).toEqual({
      verdict: "confirmed", s2AuthorId: "s2-cur", reason: PII_REASON_DISCARDED, evidence: ["겹침 8/8"],
    });
    // reason 자체가 빈 문자열인 것과는 다르다 — 그건 여전히 빈손.
    expect(parseAuthorVerdict(JSON.stringify({ ...valid, identity: { ...valid.identity, reason: "" } }), initCtx)).toBeNull();
  });
  it("🔴 PII 게이트는 currentAffiliation에도 — 이름·주소·문장 중 걸린 칸만 비운다(그 칸은 남기지 않는다 · 판정은 산다) · 이름도 주소도 비면 null", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: { ...SSI, quote: "SSI (contact: ilya@example.com)" } }), initCtx);
    expect(affOf(v)).toEqual({ ...SSI, quote: "" });
    expect(v?.mode === "initial" && v.identity.verdict).toBe("confirmed"); // 판정은 산다
    expect(affOf(parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: { ...SSI, name: "ilya@example.com", url: "" } }), initCtx))).toBeNull();
    expect(affOf(parseAuthorVerdict(JSON.stringify(valid), initCtx))).toEqual(SSI);
  });
  it("🔴 currentAffiliation = { name, url, quote, asOf } — 이름·인용 trim·공백 고르기 · asOf 셋 꼴(YYYY·YYYY-MM·YYYY-MM-DD)", () => {
    const p = (ca: unknown) => affOf(parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: ca }), initCtx));
    expect(p({ name: "  Google   DeepMind ", url: "https://deepmind.google/about/people/", quote: "Research Scientist,\n Google DeepMind", asOf: null }))
      .toEqual({ name: "Google DeepMind", url: "https://deepmind.google/about/people/", quote: "Research Scientist, Google DeepMind", asOf: null });
    for (const asOf of ["2023", "2023-04", "2023-04-20"]) expect(p({ ...SSI, asOf })?.asOf).toBe(asOf);
    // 형식 밖·미래·없는 날의 asOf는 null로(소속은 산다 — 날짜만 모른다)
    for (const asOf of ["since 2023", "2023/04", "2999", "2023-02-30", 2023]) expect(p({ ...SSI, asOf })).toEqual({ ...SSI, asOf: null });
    // 대소문자·공백·구두점이 달라도 인용 안의 이름(낱말 경계는 지킨다)
    expect(p({ ...SSI, name: "Character.AI", quote: "co-founder of character ai" })?.name).toBe("Character.AI");
    expect(p({ ...SSI, name: "DeepMind", quote: "a researcher at Deep Mind" })?.name).toBe("DeepMind");
  });
  it("🔴 규칙은 파서가 보지 않는다(apply가 그 기관의 다른 이름과 함께 — 2026-11-24): 걸릴 제안도 꼴 그대로 남는다 · 관문 밖 주소만 비운다 · 옛 문자열 꼴은 null", () => {
    const p = (ca: unknown) => parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: ca }), initCtx);
    const kept: [unknown, unknown][] = [
      [{ ...SSI, url: undefined }, { ...SSI, url: "" }],
      [{ ...SSI, quote: undefined }, { ...SSI, quote: "" }],
      [{ ...SSI, quote: "  " }, { ...SSI, quote: "" }],
      [{ ...SSI, name: "" }, { ...SSI, name: "" }],
      [{ ...SSI, url: "http://ssi.inc/" }, { ...SSI, url: "http://ssi.inc/" }],                       // 공개 http — 남긴다(규칙이 https 아님으로 건다)
      [{ ...SSI, url: "https://localhost/x" }, { ...SSI, url: "" }],                                  // 관문 밖 주소는 남기지 않는다(카드가 링크로 그린다)
      [{ ...SSI, url: "https://192.168.0.2/" }, { ...SSI, url: "" }],
      [{ ...SSI, url: "not a url" }, { ...SSI, url: "" }],
      [{ ...SSI, url: "https://www.semanticscholar.org/author/1" }, { ...SSI, url: "https://www.semanticscholar.org/author/1" }],
      [{ ...SSI, quote: "Ilya Sutskever co-founded a new company" }, { ...SSI, quote: "Ilya Sutskever co-founded a new company" }], // 인용에 기관 이름이 없다
    ];
    for (const [bad, want] of kept) {
      const v = p(bad);
      expect({ bad, ca: affOf(v) ?? null }).toEqual({ bad, ca: want });
      expect(v?.mode === "initial" && v.identity.verdict).toBe("confirmed");
    }
    for (const bad of [{ ...SSI, name: "", url: "" }, { name: " ", url: "javascript:alert(1)", quote: "x" }, "SSI", ["SSI"], 7, null]) {
      const v = p(bad);
      expect({ bad, ca: affOf(v) ?? null }).toEqual({ bad, ca: null });
      expect(v?.mode === "initial" && v.identity.verdict).toBe("confirmed");
    }
  });
  it("한중일 이름은 글자 이음으로 인용 안을 본다(띄어 쓰지 않거나 조사가 붙는다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: { name: "서울대학교", url: "https://snu.ac.kr/people", quote: "현재 서울대학교에서 연구한다", asOf: null } }), initCtx);
    expect(affOf(v)?.name).toBe("서울대학교");
  });
  it("PII 전화 패턴의 4-4-4 충돌 방지: 연속 연도 범위는 통과·실제 전화 표기는 차단", () => {
    expect(containsPii("2010-2015 2016-2020 두 시기의 논문")).toBe(false); // 4-4-4 거짓 양성(리뷰 라운드 1)
    expect(containsPii("1998-2002 2003-2007 재직")).toBe(false);
    expect(containsPii("010-1234-5678")).toBe(true);
    expect(containsPii("+82 10 1234 5678")).toBe(true);
    expect(containsPii("+1 415-555-0100")).toBe(true);
    // 절 본문 경로에서도 같은 결과 — 연도 범위만 실린 절은 살아남는다.
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text: "2010-2015 2016-2020 두 기관", reason: "r" } } }), initCtx);
    expect(v?.mode === "initial" && v.sections.definition).toEqual({ text: "2010-2015 2016-2020 두 기관", reason: "r" });
  });
});

describe("parseAuthorVerdict — refresh", () => {
  const ctx = { mode: "refresh" as const, currentS2AuthorId: "s2-cur" };
  it("identity 블록은 무시(있어도 mode refresh 판정) · changes[] 문자열만 · sections 없으면 성립", () => {
    const v = parseAuthorVerdict(JSON.stringify({ identity: valid.identity, changes: ["신규 3편", 7, ""], currentAffiliation: null, links: [] }), ctx);
    expect(v).toEqual({ mode: "refresh", sections: { definition: null }, changes: ["신규 3편"], currentAffiliation: null, links: [] });
  });
  it("갱신 회차도 묻지 않은 usage는 답에 있어도 읽지 않는다(2026-12-06 멈춤)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ changes: [], sections: { definition: "no_change", usage: { text: "서재에서는 …(서재 논문)", reason: "r" } }, links: [] }), ctx);
    expect(v?.mode === "refresh" && Object.keys(v.sections)).toEqual(["definition"]);
  });
  it("🔴 PII 게이트는 changes[] 원소에도 — 걸린 원소만 탈락(나머지 변경 요약·소속은 산다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({
      changes: ["신규 3편", "연락처 ilya@example.com 추가", "인용 +412"], currentAffiliation: SSI, links: [],
    }), ctx);
    expect(v?.mode === "refresh" && v.changes).toEqual(["신규 3편", "인용 +412"]);
    expect(affOf(v)).toEqual(SSI);
  });
  it("refresh도 같은 꼴 — 인용에 이름이 없어도 꼴 그대로(규칙은 apply)", () => {
    expect(affOf(parseAuthorVerdict(JSON.stringify({ changes: [], currentAffiliation: { ...SSI, quote: "a new lab" } }), ctx))).toEqual({ ...SSI, quote: "a new lab" });
  });
  it("JSON 없음은 빈손", () => { expect(parseAuthorVerdict("", ctx)).toBeNull(); });
});

describe("parseAuthorVerdict — affiliation(지금 소속만 묻는 회차 — 저자 스펙 §16.6)", () => {
  const ctx = { mode: "affiliation" as const, currentS2AuthorId: "s2-cur" };
  it("답은 currentAffiliation 하나 — 다른 칸(신원·절·links)은 읽지 않는다 · null은 '못 찾음'으로 성립", () => {
    expect(parseAuthorVerdict(JSON.stringify({ currentAffiliation: SSI, identity: valid.identity, sections: valid.sections, links: valid.links }), ctx))
      .toEqual({ mode: "affiliation", currentAffiliation: SSI });
    expect(parseAuthorVerdict(JSON.stringify({ currentAffiliation: null }), ctx)).toEqual({ mode: "affiliation", currentAffiliation: null });
    expect(parseAuthorVerdict(`검색해 보니 이렇다\n${JSON.stringify({ currentAffiliation: { ...SSI, quote: "CEO of SSI" } })}`, ctx))
      .toEqual({ mode: "affiliation", currentAffiliation: { ...SSI, quote: "CEO of SSI" } });
  });
  it("빈손: JSON 없음 · 칸 없음(무엇을 답했는지 모른다 — 시도 1회)", () => {
    expect(parseAuthorVerdict("찾지 못했다", ctx)).toBeNull();
    expect(parseAuthorVerdict(JSON.stringify({ affiliation: SSI }), ctx)).toBeNull();
  });
});
