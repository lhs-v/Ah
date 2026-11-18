/**
 * 조사 고르기 한 벌(lib/ko-particle.ts) — 자리 줄 화면 말(institutions/position-words.ts)과 `오간 사람` 렌즈가 같이 쓴다.
 * 끝소리로 과/와 · 으로/로 · 이/가 · 을/를 · 은/는(한글 받침 · 약어 글자 이름 · 영문 끝 철자 · 끝 괄호 덧말 건너뜀).
 * (옛 tests/institutions/afterwards.test.ts의 조사 표를 옮기고 이/가 · 을/를 · 은/는 칸을 더했다 — afterwards.ts는 자리 줄로 대신해 지웠다.)
 */
import { describe, it, expect } from "vitest";
import { eulreul, eunneun, euro, finalSoundOf, gwa, iga } from "@/lib/ko-particle";

describe("조사 — 끝소리", () => {
  it("과/와 · 으로/로(ㄹ 받침은 로)", () => {
    const table: [string, string, string][] = [
      ["University of Amsterdam", "과", "으로"], ["University of Toronto", "와", "로"], ["OpenAI", "와", "로"], ["Google", "과", "로"],
      ["Anthropic", "과", "으로"], ["Google DeepMind", "와", "로"], ["Microsoft", "와", "로"], ["MIT", "와", "로"], ["IBM", "과", "으로"],
      ["NVIDIA", "와", "로"], ["Meta AI (FAIR)", "와", "로"], ["Ai2", "와", "로"], ["Cornell University", "와", "로"], ["Princeton", "과", "으로"],
      ["서울대학교", "와", "로"], ["카이스트 연구실", "과", "로"], ["Facebook", "과", "으로"], ["AI Lab", "과", "으로"],
    ];
    expect(table.map(([w]) => [w, gwa(w), euro(w)])).toEqual(table);
    expect(finalSoundOf("")).toBe("vowel");
  });
  it("이/가 · 을/를 · 은/는 — 받침(ㄹ 포함)이면 이·을·은, 홀소리면 가·를·는", () => {
    const table: [string, string, string, string][] = [
      ["OpenAI", "가", "를", "는"], ["Google", "이", "을", "은"], ["Google Brain", "이", "을", "은"], ["Qwen Team", "이", "을", "은"],
      ["University of Amsterdam", "이", "을", "은"], ["Anthropic", "이", "을", "은"], ["Google DeepMind", "가", "를", "는"],
      ["University of Toronto", "가", "를", "는"], ["서울대학교", "가", "를", "는"],
    ];
    expect(table.map(([w]) => [w, iga(w), eulreul(w), eunneun(w)])).toEqual(table);
  });
});
