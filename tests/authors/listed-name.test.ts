/**
 * S2 저자 목록 한 자리의 이름 읽기(src/authors/listed-name.ts · 저자 스펙 §17.7) — 순수 판정. 원장은 이름 집합(orgKey)으로 넘긴다.
 * 계약: 팀·기관 이름은 사람이 아니다(byline) · 팀·기관 이름이 붙어 온 사람은 뒤 부분 이름(label = 앞 부분) · 그 밖은 적힌 글자 그대로 사람 —
 * 팀 낱말 비슷한 글자("Ai" · "Teamir")나 원장 이름으로 시작하는 두 낱말 이름은 그대로다.
 */
import { describe, it, expect } from "vitest";
import { orgKey, personNameOf, readListedAuthor, type OrgNames } from "@/authors/listed-name";

const ORGS: OrgNames = new Set(["OpenAI", "Nvidia", "Qwen", "DeepSeek-AI", "Google DeepMind", "Google", "Physical Intelligence", "Qwen Team", "Fair at Meta", "Allen"].map(orgKey));

describe("readListedAuthor — 팀·기관 이름(사람이 아니다)", () => {
  it("원장 이름 그대로(대소문자·공백만 접는다)", () => {
    expect(readListedAuthor("OpenAI", ORGS)).toEqual({ kind: "byline", name: "OpenAI" });
    expect(readListedAuthor("  deepseek-ai ", ORGS)).toEqual({ kind: "byline", name: "deepseek-ai" });
    expect(readListedAuthor("Google  DeepMind", ORGS)).toEqual({ kind: "byline", name: "Google DeepMind" });
    expect(readListedAuthor("Fair at Meta", ORGS)).toEqual({ kind: "byline", name: "Fair at Meta" });
  });

  it("끝 낱말이 팀 낱말(Team · Lab · Labs · Group · Research) — 원장에 없어도", () => {
    for (const n of ["Gemini Team", "Dream Team", "S1-NexusAgent Team", "Shanghai AI Lab", "Example Labs", "Alibaba Group", "Microsoft Research", "Kimi TEAM"]) {
      expect(readListedAuthor(n, ORGS).kind).toBe("byline");
    }
  });

  it("두 낱말이고 첫 낱말이 Team", () => {
    expect(readListedAuthor("Team OLMo", ORGS)).toEqual({ kind: "byline", name: "Team OLMo" });
  });
});

describe("readListedAuthor — 팀 이름이 붙어 온 사람", () => {
  it("가운데 팀 낱말 뒤의 사람 — 팀 낱말까지가 label", () => {
    expect(readListedAuthor("Gemma Team Jane Doe", ORGS)).toEqual({ kind: "person", name: "Jane Doe", label: "Gemma Team" });
    expect(readListedAuthor("GLM-4.5 Team Wei Zhang", ORGS)).toEqual({ kind: "person", name: "Wei Zhang", label: "GLM-4.5 Team" });
    expect(readListedAuthor("Gemma Team Omar El Amin", ORGS)).toEqual({ kind: "person", name: "Omar El Amin", label: "Gemma Team" });
    expect(readListedAuthor("Meta Llama Team Ana de Souza", ORGS)).toEqual({ kind: "person", name: "Ana de Souza", label: "Meta Llama Team" });
  });

  it("원장 이름 앞부분 뒤의 사람 — 가장 긴 앞부분 먼저", () => {
    expect(readListedAuthor("OpenAI John Roe", ORGS)).toEqual({ kind: "person", name: "John Roe", label: "OpenAI" });
    expect(readListedAuthor("Nvidia Jane Doe", ORGS)).toEqual({ kind: "person", name: "Jane Doe", label: "Nvidia" });
    expect(readListedAuthor("Qwen An Li", ORGS)).toEqual({ kind: "person", name: "An Li", label: "Qwen" });
    expect(readListedAuthor("Google DeepMind Jane Doe", ORGS)).toEqual({ kind: "person", name: "Jane Doe", label: "Google DeepMind" });
  });

  it("뒤 부분이 사람 이름 꼴이 아니면 떼지 않는다 — 한 낱말 · 작은 글자 낱말 · 숫자 · 팀 낱말로 끝남 · 원장 이름", () => {
    expect(readListedAuthor("Gemma Team Jane", ORGS)).toEqual({ kind: "person", name: "Gemma Team Jane", label: null });
    expect(readListedAuthor("OpenAI at Large", ORGS)).toEqual({ kind: "person", name: "OpenAI at Large", label: null });
    expect(readListedAuthor("OpenAI Jane 2", ORGS)).toEqual({ kind: "person", name: "OpenAI Jane 2", label: null });
    expect(readListedAuthor("Google Physical Intelligence", ORGS)).toEqual({ kind: "person", name: "Google Physical Intelligence", label: null });
  });
});

describe("readListedAuthor — 사람(적힌 글자 그대로)", () => {
  it("팀 낱말 비슷한 글자 · 원장 이름으로 시작하는 두 낱말 이름은 그대로", () => {
    for (const n of ["Ai Han", "Jo Ai", "Teamir Lee", "Grouper Kim", "Labib Haddad", "Researcher Smith", "Allen Zhu", "Jane Team-Doe", "Mary Research-Smith"]) {
      expect(readListedAuthor(n, ORGS)).toEqual({ kind: "person", name: n, label: null });
    }
  });

  it("평범한 이름 · 머리글자 · 이름 사이 작은 낱말 · 대소문자 없는 글자 — 적힌 글자 그대로(공백도 바꾸지 않는다)", () => {
    for (const n of ["Jane Doe", "J. Doe", "Ludwig van der Berg", "王 小明", "Jane  Doe "]) {
      expect(readListedAuthor(n, ORGS)).toEqual({ kind: "person", name: n, label: null });
    }
    expect(readListedAuthor("", ORGS)).toEqual({ kind: "person", name: "", label: null });
  });

  it("한 낱말 Team은 팀 이름이 아니다(끝 낱말 규칙은 둘 이상 낱말에만)", () => {
    expect(readListedAuthor("Team", ORGS)).toEqual({ kind: "person", name: "Team", label: null });
  });
});

describe("personNameOf — 논문 행 이름이 가리키는 사람 이름", () => {
  it("붙어 온 팀 이름은 떼고 · 팀·기관 이름이면 null · 그 밖은 앞뒤 공백만 뗀다", () => {
    expect(personNameOf("Gemma Team Jane Doe", ORGS)).toBe("Jane Doe");
    expect(personNameOf("OpenAI", ORGS)).toBeNull();
    expect(personNameOf(" Jane Doe ", ORGS)).toBe("Jane Doe");
  });
});
