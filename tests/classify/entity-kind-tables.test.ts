/**
 * kind 디스패치 — author 항목(저자 사이클 §3.4·§6·§10 표). 표의 전수성은 tsc(`satisfies Record<EntityKind>`)가
 * 잡고, 여기는 author 칸의 **값**(어느 테이블·없는 컬럼·스케줄·도구 정책)을 런타임에서 핀한다.
 */
import { describe, it, expect } from "vitest";
import {
  ENTITY_KINDS, ENTITY_KIND_TABLES, ENTITY_NOT_FOUND, ENRICH_SCHEDULE, ENRICH_ALLOWED_TOOLS, isPeriodicKind,
} from "@/classify/entity-kind-tables";
import { authors, paperAuthors, institutions, paperInstitutions } from "@/db/schema";
import { parseEnrichOutput } from "@/notes/types";

describe("ENTITY_KIND_TABLES.author", () => {
  it("ENTITY_KINDS는 enum 선언 순이고 institution이 마지막이다(합류 순서 계약 — 저자 사이클 4 → 기관 5)", () => {
    expect([...ENTITY_KINDS]).toEqual(["method", "task", "benchmark", "author", "institution"]);
  });

  it("실물 authors · 링크 paper_authors(quotes 없음 = null) · CWC 원천 없음 · aliases 실재", () => {
    const d = ENTITY_KIND_TABLES.author;
    expect(d.entity.table).toBe(authors);
    expect(d.entity.slug).toBe(authors.slug);
    expect(d.entity.name).toBe(authors.name);
    expect(d.link.table).toBe(paperAuthors);
    expect(d.link.paperId).toBe(paperAuthors.paperId);
    expect(d.link.entityId).toBe(paperAuthors.authorId);
    expect(d.link.quotes).toBeNull();
    expect(d.cwcDescription).toBeNull();
    expect(d.aliases).toBe(authors.aliases);
  });

  it("ENRICH_SCHEDULE: author만 on_demand — isPeriodicKind가 author를 거른다", () => {
    expect(ENRICH_SCHEDULE.author).toBe("on_demand");
    expect(ENTITY_KINDS.filter(isPeriodicKind)).toEqual(["method", "task", "benchmark"]);
  });

  it("Pass D 도구 정책 undefined(도달 불가) · 부재 메시지", () => {
    expect(ENRICH_ALLOWED_TOOLS.author).toBeUndefined();
    expect(ENTITY_NOT_FOUND.author).toBe("해당 저자가 없습니다");
  });

  it("parseEnrichOutput(raw, 'author')는 links·hfId를 읽지 않는다 — D 경로 없음의 부정 단언(§6)", () => {
    const raw = JSON.stringify({
      definition: { text: "누구", reason: "근거" },
      links: [{ kind: "homepage", url: "https://example.org", reason: "r" }], hfId: "x/y",
    });
    const out = parseEnrichOutput(raw, "author");
    expect(out.links).toBeNull();
    expect(out.hfId).toBeNull();
    expect(out.definition).toEqual({ text: "누구", reason: "근거" });
  });
});

// ── institution — 다섯째 kind(기관 사이클 §9 표). 전수성은 tsc, 여기는 institution 칸의 값을 핀한다. ────────────
describe("ENTITY_KIND_TABLES.institution", () => {
  it("실물 institutions · 링크 paper_institutions(quotes 없음 = null) · CWC 원천 없음 · aliases null(별칭은 원장 테이블 — 컬럼 아님)", () => {
    const d = ENTITY_KIND_TABLES.institution;
    expect(d.entity.table).toBe(institutions);
    expect(d.entity.id).toBe(institutions.id);
    expect(d.entity.slug).toBe(institutions.slug);
    expect(d.entity.name).toBe(institutions.name);
    expect(d.link.table).toBe(paperInstitutions);
    expect(d.link.paperId).toBe(paperInstitutions.paperId);
    expect(d.link.entityId).toBe(paperInstitutions.institutionId);
    expect(d.link.quotes).toBeNull();
    expect(d.cwcDescription).toBeNull();
    expect(d.aliases).toBeNull();
  });

  it("ENRICH_SCHEDULE on_demand — 주기 kind 집합은 그대로 3종(Pass D 자동 편입 부정)", () => {
    expect(ENRICH_SCHEDULE.institution).toBe("on_demand");
    expect(ENTITY_KINDS.filter(isPeriodicKind)).toEqual(["method", "task", "benchmark"]);
  });

  it("Pass D 도구 정책 undefined(도달 불가 — 도구는 검증기 팩토리가 답한다) · 부재 메시지", () => {
    expect(ENRICH_ALLOWED_TOOLS.institution).toBeUndefined();
    expect(ENTITY_NOT_FOUND.institution).toBe("해당 기관이 없습니다");
  });

  it("parseEnrichOutput(raw, 'institution')는 links·hfId를 읽지 않는다 — D 경로 없음의 부정 단언(author 동형)", () => {
    const raw = JSON.stringify({
      definition: { text: "어떤 곳", reason: "근거" },
      links: [{ kind: "homepage", url: "https://example.org", reason: "r" }], hfId: "x/y",
    });
    const out = parseEnrichOutput(raw, "institution");
    expect(out.links).toBeNull();
    expect(out.hfId).toBeNull();
    expect(out.definition).toEqual({ text: "어떤 곳", reason: "근거" });
  });
});
