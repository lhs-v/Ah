import { describe, it, expect } from "vitest";
import { labelFromSlug } from "@/notes/label-from-slug";

describe("label-from-slug", () => {
  it("하이픈을 공백으로, 각 단어 첫 글자를 대문자로", () => {
    expect(labelFromSlug("edge-cloud-collaboration")).toBe("Edge Cloud Collaboration");
  });
  it("영어 관사·전치사·접속사는 소문자 유지(첫 단어는 예외)", () => {
    expect(labelFromSlug("division-of-thoughts")).toBe("Division of Thoughts");
    expect(labelFromSlug("of-course-not")).toBe("Of Course Not"); // 첫 단어는 대문자
  });
  it("숫자·빈 입력 방어", () => {
    expect(labelFromSlug("gpt-4o")).toBe("Gpt 4o"); // 약어 대문자화는 하지 않음(오변환 방지 — 사용자 편집 소관)
    expect(labelFromSlug("")).toBe("");
  });
});
