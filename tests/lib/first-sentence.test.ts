/**
 * 첫 문장(src/lib/first-sentence.ts) — 지도 카드의 요약·소개 시안 `첫 문장 + 더 보기`의 자르기(지도 UX 스펙 §15 · 2026-11-26).
 * 한국어 "…다." · 영어 ". 대문자" · 중국어·일본어 "。"에서 끊고, 소수점·약어("3.5B" · "28.4 BLEU" · "e.g.")에서는 끊지 않는다.
 */
import { describe, it, expect } from "vitest";
import { splitFirstSentence } from "@/lib/first-sentence";

describe("splitFirstSentence", () => {
  it("한국어 서술문 끝(…다.)에서 끊고 나머지를 돌려준다", () => {
    expect(splitFirstSentence("Transformer는 attention만으로 구성한 모델이다. RNN의 한계를 풀었다.")).toEqual({
      first: "Transformer는 attention만으로 구성한 모델이다.", rest: "RNN의 한계를 풀었다.",
    });
  });
  it("소수점·버전·약어에서는 끊지 않는다", () => {
    const t = "GPT-3(175B, 이전 모델의 10배)를 학습해 3.5일 만에 28.4 BLEU를 냈다. 둘째 문장.";
    expect(splitFirstSentence(t).first).toBe("GPT-3(175B, 이전 모델의 10배)를 학습해 3.5일 만에 28.4 BLEU를 냈다.");
    expect(splitFirstSentence("We study scaling (e.g. width) of models. Then we test.").first).toBe("We study scaling (e.g. width) of models.");
  });
  it("이름의 머리글자(Tom B. Brown · Jack W. Rae)에서는 끊지 않는다 — 대문자 한 글자 뒤 마침표 · 약어 대문자열(NASA.)은 끊는다", () => {
    expect(splitFirstSentence("Tom B. Brown은 Anthropic의 공동창업자다. 둘째 문장.").first).toBe("Tom B. Brown은 Anthropic의 공동창업자다.");
    expect(splitFirstSentence("Jack W. Rae는 연구자다 (서재 논문). 2025년에는 옮겼다.").first).toBe("Jack W. Rae는 연구자다 (서재 논문).");
    expect(splitFirstSentence("We thank NASA. Then we test.").first).toBe("We thank NASA.");
  });
  it("영어 TL;DR · 출처 꼬리표(서재 논문)는 그 문장에 붙는다", () => {
    expect(splitFirstSentence("A new method for imaging. It beats Y.").first).toBe("A new method for imaging.");
    expect(splitFirstSentence("Alice는 언어 모델을 다룬 연구자다. (서재 논문) 2021년에는 CLIP을 썼다.")).toEqual({
      first: "Alice는 언어 모델을 다룬 연구자다. (서재 논문)", rest: "2021년에는 CLIP을 썼다.",
    });
  });
  it("한 문장뿐이면 rest는 빈 문자열 · 끝 마침표가 없어도 전부가 첫 문장", () => {
    expect(splitFirstSentence("한 문장뿐이다.")).toEqual({ first: "한 문장뿐이다.", rest: "" });
    expect(splitFirstSentence("마침표 없는 글")).toEqual({ first: "마침표 없는 글", rest: "" });
    expect(splitFirstSentence("")).toEqual({ first: "", rest: "" });
  });
});
