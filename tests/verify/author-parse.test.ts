// 저자 verdict 파서(스펙 §4.4) — 던지지 않는 빈손. ctx = { mode, currentS2AuthorId }(팩토리 클로저).
import { describe, it, expect } from "vitest";
import { containsPii, parseAuthorVerdict, PII_REASON_DISCARDED } from "@/verify/author/parse";

const initCtx = { mode: "initial" as const, currentS2AuthorId: "s2-cur" };
const valid = {
  identity: { verdict: "confirmed", s2AuthorId: "s2-cur", reason: "서재 8편 전부 스냅샷에 있다", evidence: ["겹침 8/8"] },
  canonicalName: "Ilya Sutskever", aliases: ["I. Sutskever"], currentAffiliation: "SSI",
  sections: { definition: { text: "OpenAI 공동창업자(출처: 홈페이지)", reason: "첫 프로필" }, usage: "no_change" },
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
    expect(v?.mode === "initial" && v.sections).toEqual({ definition: null, usage: null });
    expect(v?.links).toEqual([{ kind: "scholar", url: "https://scholar.google.com/x", reason: "홈페이지에서 링크" }]);
    expect(v?.mode === "initial" && v.canonicalName).toBe("Ilya Sutskever");
  });
  it("🔴 PII 게이트: 이메일·전화가 절 본문에 있으면 **그 절만** null(다른 절·정체성은 산다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: {
      definition: { text: "연락처 ilya@example.com", reason: "r" },
      usage: { text: "전화 +1 415-555-0100 로 문의", reason: "r" },
    } }), initCtx);
    expect(v).not.toBeNull();
    expect(v?.sections).toEqual({ definition: null, usage: null });
    const ok = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" }, usage: "no_change" } }), initCtx);
    expect(ok?.sections.definition).toEqual({ text: "2023-2024 NeurIPS 논문 12,345회 인용", reason: "r" }); // 연도·인용수는 PII가 아니다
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
  it("🔴 PII 게이트는 currentAffiliation에도 — 걸리면 null(다음 회차가 다시 제안한다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, currentAffiliation: "SSI (contact: ilya@example.com)" }), initCtx);
    expect(v?.currentAffiliation).toBeNull();
    expect(v?.mode === "initial" && v.identity.verdict).toBe("confirmed"); // 판정은 산다
    expect(parseAuthorVerdict(JSON.stringify(valid), initCtx)?.currentAffiliation).toBe("SSI");
  });
  it("PII 전화 패턴의 4-4-4 충돌 방지: 연속 연도 범위는 통과·실제 전화 표기는 차단", () => {
    expect(containsPii("2010-2015 2016-2020 두 시기의 논문")).toBe(false); // 4-4-4 거짓 양성(리뷰 라운드 1)
    expect(containsPii("1998-2002 2003-2007 재직")).toBe(false);
    expect(containsPii("010-1234-5678")).toBe(true);
    expect(containsPii("+82 10 1234 5678")).toBe(true);
    expect(containsPii("+1 415-555-0100")).toBe(true);
    // 절 본문 경로에서도 같은 결과 — 연도 범위만 실린 절은 살아남는다.
    const v = parseAuthorVerdict(JSON.stringify({ ...valid, sections: { definition: { text: "2010-2015 2016-2020 두 기관", reason: "r" }, usage: "no_change" } }), initCtx);
    expect(v?.sections.definition).toEqual({ text: "2010-2015 2016-2020 두 기관", reason: "r" });
  });
});

describe("parseAuthorVerdict — refresh", () => {
  const ctx = { mode: "refresh" as const, currentS2AuthorId: "s2-cur" };
  it("identity 블록은 무시(있어도 mode refresh 판정) · changes[] 문자열만 · sections 없으면 성립", () => {
    const v = parseAuthorVerdict(JSON.stringify({ identity: valid.identity, changes: ["신규 3편", 7, ""], currentAffiliation: null, links: [] }), ctx);
    expect(v).toEqual({ mode: "refresh", sections: { definition: null, usage: null }, changes: ["신규 3편"], currentAffiliation: null, links: [] });
  });
  it("🔴 PII 게이트는 changes[] 원소에도 — 걸린 원소만 탈락(나머지 변경 요약·소속은 산다)", () => {
    const v = parseAuthorVerdict(JSON.stringify({
      changes: ["신규 3편", "연락처 ilya@example.com 추가", "인용 +412"], currentAffiliation: "SSI", links: [],
    }), ctx);
    expect(v?.mode === "refresh" && v.changes).toEqual(["신규 3편", "인용 +412"]);
    expect(v?.currentAffiliation).toBe("SSI");
  });
  it("JSON 없음은 빈손", () => { expect(parseAuthorVerdict("", ctx)).toBeNull(); });
});
