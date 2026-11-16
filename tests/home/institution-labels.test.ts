import { describe, it, expect } from "vitest";
import {
  ALIAS_LAYER_LABEL, ALIAS_SOURCE_LABEL, INSTITUTION_LINK_KIND_LABEL, NEW_INSTITUTION_VALUE,
  aliasReassignOptions, aliasStatusBadge,
} from "@/app/institutions/institution-labels";
import type { InstitutionAliasRow } from "@/classify/lens-queries";

const row = (over: Partial<InstitutionAliasRow> = {}): InstitutionAliasRow => ({
  raw: "Google Brain", institutionId: "00000000-0000-4000-8000-0000000000d1", source: "rule",
  layer: "author_affiliation", decidedAt: null, verifyAttempts: 0,
  attemptsExhausted: false, latestRevision: null, canRevert: false, unused: false, ...over,
});

describe("institution-labels", () => {
  it("라벨 표는 전수(kind·source·layer)", () => {
    expect(Object.keys(INSTITUTION_LINK_KIND_LABEL).sort()).toEqual(["github", "homepage", "research"]);
    expect(ALIAS_SOURCE_LABEL.pending).toBe("자동 처리 대기");
    expect(ALIAS_LAYER_LABEL.current_affiliation).toBe("현재 소속");
  });
  it("재지정 select 옵션 — 이름 오름 전량 + 맨 끝 '새 기관…' 센티넬", () => {
    const opts = aliasReassignOptions([
      { institutionId: "m", name: "Meta" }, { institutionId: "g", name: "Google" },
    ]);
    expect(opts.map((o) => o.value)).toEqual(["g", "m", NEW_INSTITUTION_VALUE]);
    expect(opts[2].label).toBe("새 기관…");
  });
  it("배지 — pending은 '자동 처리 대기', 상한 소진은 재시도 안내, 그 외는 null(배지 없음)", () => {
    expect(aliasStatusBadge(row({ source: "pending" }))).toBe("자동 처리 대기");
    expect(aliasStatusBadge(row({ source: "pending", verifyAttempts: 3, attemptsExhausted: true }))).toBe("3회 실패 — 재시도");
    expect(aliasStatusBadge(row())).toBeNull();
  });
});
