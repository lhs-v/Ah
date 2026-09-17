// Pass D 프런트 Task 3 — POST /api/entity-sections 바디 검증(순수 함수, notes-policy-validate 문법).
// kind·sectionKey·action 화이트리스트 · id는 uuid 형식 · text는 save에만 필수(trim 1자 이상·20000자 이하).
import { describe, it, expect } from "vitest";
import { validateSectionPost } from "@/app/api/entity-sections/logic";

const UUID = "0a1b2c3d-0000-4000-8000-000000000000";

describe("validateSectionPost", () => {
  it("정상 save를 cmd로 통과시킨다", () => {
    const r = validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "본문" });
    expect(r).toEqual({
      ok: true,
      cmd: { action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "본문" },
    });
  });

  it("정상 unlock을 cmd로 통과시킨다 — text는 필요 없다", () => {
    const r = validateSectionPost({ action: "unlock", kind: "task", id: UUID, sectionKey: "usage" });
    expect(r).toEqual({ ok: true, cmd: { action: "unlock", kind: "task", id: UUID, sectionKey: "usage" } });
  });

  it("kind=benchmark가 통과한다 — 세 번째 엔티티(벤치마크 플랜 Task 3)", () => {
    const r = validateSectionPost({ action: "save", kind: "benchmark", id: UUID, sectionKey: "definition", text: "본문" });
    expect(r).toEqual({
      ok: true,
      cmd: { action: "save", kind: "benchmark", id: UUID, sectionKey: "definition", text: "본문" },
    });
    expect(validateSectionPost({ action: "unlock", kind: "benchmark", id: UUID, sectionKey: "usage" }).ok).toBe(true);
  });

  it("kind=institution이 통과한다 — 다섯째 엔티티(화이트리스트는 ENTITY_KINDS 파생이라 자동 수용 — 기관 사이클 §3.5)", () => {
    expect(validateSectionPost({ action: "save", kind: "institution", id: UUID, sectionKey: "definition", text: "본문" })).toEqual({
      ok: true,
      cmd: { action: "save", kind: "institution", id: UUID, sectionKey: "definition", text: "본문" },
    });
    expect(validateSectionPost({ action: "unlock", kind: "institution", id: UUID, sectionKey: "usage" }).ok).toBe(true);
  });

  it("kind 화이트리스트 밖은 거절 — 다형 테이블이라 kind가 곧 참조 무결성이다", () => {
    expect(validateSectionPost({ action: "save", kind: "paper", id: UUID, sectionKey: "definition", text: "x" }).ok).toBe(false);
    expect(validateSectionPost({ action: "save", kind: "", id: UUID, sectionKey: "definition", text: "x" }).ok).toBe(false);
  });

  it("id가 uuid 형식이 아니면 거절", () => {
    expect(validateSectionPost({ action: "save", kind: "method", id: "abc", sectionKey: "definition", text: "x" }).ok).toBe(false);
    expect(validateSectionPost({ action: "save", kind: "method", id: `${UUID} `, sectionKey: "definition", text: "x" }).ok).toBe(false);
    expect(validateSectionPost({ action: "save", kind: "method", id: 3, sectionKey: "definition", text: "x" }).ok).toBe(false);
  });

  it("sectionKey 화이트리스트 밖은 거절", () => {
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "summary", text: "x" }).ok).toBe(false);
  });

  it("action 화이트리스트 밖은 거절", () => {
    expect(validateSectionPost({ action: "delete", kind: "method", id: UUID, sectionKey: "definition" }).ok).toBe(false);
    expect(validateSectionPost({ kind: "method", id: UUID, sectionKey: "definition", text: "x" }).ok).toBe(false);
  });

  it("save인데 text가 없거나 문자열이 아니면 거절", () => {
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition" }).ok).toBe(false);
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: 3 }).ok).toBe(false);
  });

  it("save인데 trim 후 빈 본문이면 거절 — 지우기와 잠그기는 다른 행위(저장 계층과 같은 잣대)", () => {
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "" }).ok).toBe(false);
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "   \n" }).ok).toBe(false);
  });

  it("text 20000자 초과는 거절 — 경계값 20000은 허용", () => {
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "a".repeat(20000) }).ok).toBe(true);
    expect(validateSectionPost({ action: "save", kind: "method", id: UUID, sectionKey: "definition", text: "a".repeat(20001) }).ok).toBe(false);
  });

  it("본문이 객체가 아니면 거절", () => {
    expect(validateSectionPost(null).ok).toBe(false);
    expect(validateSectionPost("x").ok).toBe(false);
    expect(validateSectionPost([1]).ok).toBe(false);
  });
});
