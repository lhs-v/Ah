// ?from= 반응형 백링크 규약(G-2a W2-1) — 순수 함수 검증.
import { describe, expect, it } from "vitest";
import { backLabel, backTarget, isInternalFrom, withFrom } from "@/app/nav-back";

describe("isInternalFrom", () => {
  it("허용 목록의 내부 경로만 인정한다", () => {
    expect(isInternalFrom("/library")).toBe(true);
    expect(isInternalFrom("/library?venue=neurips&sort=year")).toBe(true);
    expect(isInternalFrom("/papers/abc-123")).toBe(true);
    expect(isInternalFrom("/")).toBe(true);
    expect(isInternalFrom("/graph?mode=venue&h=2019")).toBe(true);
  });
  it("외부 URL·스킴 상대·미지 경로를 거부한다(주입 방지)", () => {
    expect(isInternalFrom("https://evil.example")).toBe(false);
    expect(isInternalFrom("//evil.example")).toBe(false);
    expect(isInternalFrom("javascript:alert(1)")).toBe(false);
    expect(isInternalFrom("/admin")).toBe(false);
    expect(isInternalFrom("\\library")).toBe(false);
    expect(isInternalFrom("")).toBe(false);
    expect(isInternalFrom(null)).toBe(false);
    // "/libraryX"처럼 접두만 같은 미지 경로도 거부(세그먼트 경계 검사)
    expect(isInternalFrom("/libraryX")).toBe(false);
  });
});

describe("withFrom", () => {
  it("쿼리 없는 목적지엔 ?from=, 있는 목적지엔 &from=", () => {
    expect(withFrom("/papers/p1", "/library")).toBe("/papers/p1?from=%2Flibrary");
    expect(withFrom("/papers/p1?tab=refs", "/library")).toBe("/papers/p1?tab=refs&from=%2Flibrary");
  });
  it("서재 필터 쿼리스트링을 통째로 인코딩해 보존한다", () => {
    const href = withFrom("/papers/p1", "/library?venue=neurips&q=attention");
    expect(href).toBe("/papers/p1?from=%2Flibrary%3Fvenue%3Dneurips%26q%3Dattention");
  });
  it("해시(#hl-…)는 쿼리 뒤로 보존한다", () => {
    expect(withFrom("/papers/p1#hl-h1", "/")).toBe("/papers/p1?from=%2F#hl-h1");
  });
  it("무효 current면 원본 href 그대로", () => {
    expect(withFrom("/papers/p1", "https://evil.example")).toBe("/papers/p1");
  });
});

describe("backTarget", () => {
  it("유효 from이면 그곳, 아니면 폴백(1단계 복귀·referrer 없음)", () => {
    expect(backTarget("/library?venue=neurips", "/library")).toBe("/library?venue=neurips");
    expect(backTarget(undefined, "/library")).toBe("/library");
    expect(backTarget(null, "/status")).toBe("/status");
    expect(backTarget("https://evil.example", "/library")).toBe("/library");
    expect(backTarget(["/status", "/x"], "/library")).toBe("/status");
  });
});

describe("backLabel", () => {
  it("복귀처 1차 세그먼트로 문구를 정한다(G-3: terms.ts 영어 Base)", () => {
    expect(backLabel("/library?venue=neurips")).toBe("← Library");
    expect(backLabel("/")).toBe("← Home");
    expect(backLabel("/graph?mode=venue")).toBe("← Graph");
    expect(backLabel("/status")).toBe("← Status");
    expect(backLabel("/tasks/nlp")).toBe("← Fields");
    expect(backLabel("/papers/p1")).toBe("← Paper");
    expect(backLabel("/reconcile")).toBe("← Citation Review");
  });
});
