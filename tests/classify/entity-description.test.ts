import { describe, it, expect } from "vitest";
import { entityDescription, descriptionSourceLabel } from "@/classify/entity-description";

/**
 * 개념·task 설명의 두 층(CWC 원천 `description` ↔ 우리 층 `curatedDescription`)을
 * 소비처가 직접 읽지 않고 이 함수 하나로만 읽는다는 계약.
 * 재수확은 `description`만 덮으므로, 우리 층이 있으면 언제나 그쪽이 이긴다.
 */
describe("entityDescription — 우리 층 우선·CWC 폴백·출처 표기", () => {
  it("우리 층이 있으면 그것을 쓰고 출처를 curated로 알린다", () => {
    expect(entityDescription({ description: "CWC 원문", curatedDescription: "우리가 정리한 설명" }))
      .toEqual({ text: "우리가 정리한 설명", source: "curated" });
  });

  it("우리 층이 없으면 CWC 원천으로 폴백하고 출처를 cwc로 알린다", () => {
    expect(entityDescription({ description: "CWC 원문", curatedDescription: null }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
  });

  it("둘 다 없으면 text=null·source=null", () => {
    expect(entityDescription({ description: null, curatedDescription: null }))
      .toEqual({ text: null, source: null });
  });

  it("빈 문자열·공백만 있는 값은 내용으로 취급하지 않는다", () => {
    // 우리 층이 빈 값이면 있는 것으로 치지 않고 CWC로 내려간다
    expect(entityDescription({ description: "CWC 원문", curatedDescription: "" }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
    expect(entityDescription({ description: "CWC 원문", curatedDescription: "   \n " }))
      .toEqual({ text: "CWC 원문", source: "cwc" });
    // CWC도 빈 값이면 아무 층도 없는 것
    expect(entityDescription({ description: "", curatedDescription: null }))
      .toEqual({ text: null, source: null });
    expect(entityDescription({ description: "  ", curatedDescription: "  " }))
      .toEqual({ text: null, source: null });
  });

  it("원문을 잘라내거나 다듬지 않는다(마크다운 원형 보존)", () => {
    const md = "  # 제목\n\n본문 $x^2$  \n";
    expect(entityDescription({ description: md, curatedDescription: null }).text).toBe(md);
  });

  it("화면 출처 배지 문구를 단일 원천에서 준다", () => {
    expect(descriptionSourceLabel("curated")).toBe("정리됨");
    expect(descriptionSourceLabel("cwc")).toBe("CWC 원문");
    expect(descriptionSourceLabel(null)).toBeNull();
  });
});
