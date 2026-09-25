import { describe, expect, it } from "vitest";
import { isUuid, parseIdParam } from "@/lib/uuid";

// UUID 검증 한 벌(감사 A74) — 정규식 5벌을 합쳤다.
describe("isUuid", () => {
  it("8-4-4-4-12 16진(대소문자 무관)만 참", () => {
    expect(isUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
    expect(isUuid("123E4567-E89B-12D3-A456-426614174000")).toBe(true);
    expect(isUuid("abc")).toBe(false);
    expect(isUuid("123e4567e89b12d3a456426614174000")).toBe(false);
    expect(isUuid(" 123e4567-e89b-12d3-a456-426614174000")).toBe(false);
    expect(isUuid(null)).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});

describe("parseIdParam — 경로 id 관문(형식 오류 = 404 {error:\"not_found\"})", () => {
  it("정상 uuid는 null(통과)", () => {
    expect(parseIdParam("123e4567-e89b-12d3-a456-426614174000")).toBeNull();
  });
  it("형식 오류는 404 응답", async () => {
    const r = parseIdParam("not-a-uuid");
    expect(r).not.toBeNull();
    expect(r!.status).toBe(404);
    expect(await r!.json()).toEqual({ error: "not_found" });
  });
});
