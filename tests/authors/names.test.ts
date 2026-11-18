/**
 * 저자 이름 접기·맞추기(src/authors/names.ts — 저자 스펙 §17.4). 규칙만 쓴다(이름 사전 없음). 실제 이름은 사용자 예 둘(Askell·Kaiser)뿐이고
 * 나머지는 지어낸 이름이다.
 */
import { describe, it, expect } from "vitest";
import { foldName, matchNames, nameClass, nameKey, nameParts } from "@/authors/names";

describe("접기", () => {
  it("대소문자·발음 기호·NFKD가 풀지 않는 글자(Ł ø æ ß đ)·하이픈·점", () => {
    expect(nameKey("Łukasz Kaiser")).toBe(nameKey("Lukasz Kaiser"));
    expect(foldName("Bjørn Æsir-Straße")).toBe("bjorn aesirstrasse");
    expect(foldName("Đura O'Neil")).toBe("dura oneil");
    expect(nameKey("Ana Perel-man")).toBe(nameKey("Ana Perelman")); // 줄바꿈 하이픈 잔재
    expect(nameParts("J. R. Doe Jr.")).toEqual({ surname: "doe", given: ["j", "r"] });
    expect(nameClass("Amanda Askell")).toBe(nameClass("A. Askell"));
  });
});

describe("matchNames", () => {
  it("사용자 예 — Askell은 머리글자, Kaiser는 같은 이름", () => {
    expect(matchNames("A. Askell", "Amanda Askell")).toBe("initial");
    expect(matchNames("Lukasz Kaiser", "Łukasz Kaiser")).toBe("exact");
  });
  it("가운데 이름 빠짐·머리글자 대 전체는 middle · 앞부분 이름은 prefix(남는 부분 2자 이상)", () => {
    expect(matchNames("Mira Q. Doe", "Mira Doe")).toBe("middle");
    expect(matchNames("Mira Quinn Doe", "Mira Q Doe")).toBe("middle");
    expect(matchNames("Tobi Roe", "Tobias Roe")).toBe("prefix");
    expect(matchNames("Lena Roe", "Lenar Roe")).toBeNull(); // 남는 부분 한 글자 — 다른 이름
    expect(matchNames("Mira Doe", "Nora Doe")).toBeNull();
    expect(matchNames("Mira Doe", "Mira Roe")).toBeNull(); // 성이 다르다
  });
  it("머리글자 쪽의 전체 가운데 이름은 빠뜨릴 수 없다 · 머리글자뿐인 둘은 키가 같아도 initial", () => {
    expect(matchNames("J Quentin Doe", "Jana Doe")).toBeNull();
    expect(matchNames("J. Q. Doe", "Jana Doe")).toBe("initial"); // 머리글자 가운데 이름은 빠져도 된다
    expect(matchNames("Y. X. Roe", "Y.-X. Roe")).toBe("initial");
  });
});
