import { describe, it, expect } from "vitest";
import { surnameFromName, entryLeadSurname } from "@/citations/surname";

describe("surnameFromName — 다어절 성(입자) 도출 (인계 1 · build.ts에서 이사)", () => {
  it("소문자 입자가 선행하면 입자부터 끝까지 조인한다", () => {
    expect(surnameFromName("Laurens van der Maaten")).toBe("van der Maaten");
  });
  it("일반 이름은 마지막 토큰 · 빈 문자열은 null", () => {
    expect(surnameFromName("Ilya Sutskever")).toBe("Sutskever");
    expect(surnameFromName("I. Sutskever")).toBe("Sutskever");
    expect(surnameFromName("   ")).toBeNull();
  });
});

describe("entryLeadSurname — 참고문헌 항목의 선두 저자 성(2026-09-24 마커 후속 ①)", () => {
  it("기관 저자: 'OpenAI. GPT-4 technical report. …' → OpenAI (Llama 2→GPT-4 실측의 원인)", () => {
    expect(entryLeadSurname("OpenAI. GPT-4 technical report. CoRR, abs/2303.08774, 2023.")).toBe("OpenAI");
  });
  it("이니셜-성 · 성-이니셜 · 풀네임 and · 입자 성 · et al", () => {
    expect(entryLeadSurname("A. Vaswani, N. Shazeer, N. Parmar. Attention is all you need. 2017.")).toBe("Vaswani");
    expect(entryLeadSurname("Vaswani, A., Shazeer, N. Attention is all you need. 2017.")).toBe("Vaswani");
    expect(entryLeadSurname("Ashish Vaswani and Noam Shazeer. Attention is all you need. NeurIPS 2017.")).toBe("Vaswani");
    expect(entryLeadSurname("L. van der Maaten, G. Hinton. Visualizing data using t-SNE. JMLR 2008.")).toBe("van der Maaten");
    expect(entryLeadSurname("Kirillov et al. Segment anything. ICCV 2023.")).toBe("Kirillov");
    expect(entryLeadSurname("Jean-Baptiste Alayrac & Jeff Donahue. Flamingo. 2022.")).toBe("Alayrac");
  });
  it("라벨('[12] '·'12. ')과 줄바꿈은 걷어낸다", () => {
    expect(entryLeadSurname("[12] A. Kirillov,\n E. Mintun. Segment anything. 2023.")).toBe("Kirillov");
    expect(entryLeadSurname("12. Alexander Kirillov, Eric Mintun. Segment anything. 2023.")).toBe("Kirillov");
  });
  it("못 읽으면 null — 이니셜뿐·숫자·빈 항목", () => {
    expect(entryLeadSurname("A. B. 2020.")).toBeNull();
    expect(entryLeadSurname("2303.08774")).toBeNull();
    expect(entryLeadSurname("")).toBeNull();
  });
});
