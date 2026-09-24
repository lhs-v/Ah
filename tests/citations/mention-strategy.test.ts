/** 전략층(§8 R5 구조 수리) — 스타일 프로파일이 후보 마커 집합을 고른다.
 * v1의 배타 분기(번호 획득 성공 → 저자-연도 도달 불가)가 Cosmos 전멸의 뿌리였다. */
import { describe, it, expect } from "vitest";
import { profileCiting, buildMarkersFor, NUMERIC_BODY_MIN } from "@/citations/mention-strategy";
import { normalizeFingerprint } from "@/citations/structure";

const attnFp = normalizeFingerprint("Attention is all you need");

describe("profileCiting — 본문·서지 스타일 프로파일", () => {
  it("Cosmos형: refs만 번호식([n] 다수)·본문 0 → numericBodyCount 0", () => {
    const refs = "[1] Amro Abbas et al. Semdedup. 2023. [2] A. Vaswani et al. Attention is all you need. 2017. [3] Other. 2020.";
    const body = "We build a Ray-based orchestration pipeline (Moritz et al., 2017). The details are described in Sec. 3.";
    const p = profileCiting(body, refs);
    expect(p.numericBodyCount).toBe(0);
    expect(p.alphaBib).toBe(false);
    expect(p.maxRefNumber).toBe(3); // 서지 [1]~[3] — 범위 게이트의 상한
  });
  it("번호식 본문: [2]·[1,4,7] 카운트, [-1]은 제외", () => {
    const p = profileCiting("We adopt [2] and use [1,4,7]; return [-1] on error.", "");
    expect(p.numericBodyCount).toBe(2);
  });
  it("알파 서지 감지(토큰 3+)", () => {
    const refs = "[VSP+17] Vaswani. Attention. 2017. [RNSS18] Radford. GPT. 2018. [DCLT18] Devlin. BERT. 2018.";
    expect(profileCiting("", refs).alphaBib).toBe(true);
    expect(profileCiting("", "[VSP+17] only one token.").alphaBib).toBe(false);
  });
});

describe("buildMarkersFor — 후보 집합(합집합) 선택", () => {
  it("Cosmos형: 번호 후보 미생성 — 저자-연도만 (본문의 무관 [2]에 안전)", () => {
    const refs = "[1] Amro Abbas et al. Semdedup. 2023. [2] A. Vaswani et al. Attention is all you need. 2017. [3] Other. 2020.";
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: 3 };
    const markers = buildMarkersFor(p, refs, { titleFp: attnFp, surname: "Vaswani", year: 2017, blockPlusOne: false });
    expect(markers.length).toBeGreaterThan(0);
    expect(markers.some((m) => m.test("attention (Vaswani et al., 2017) is used"))).toBe(true);
    expect(markers.some((m) => m.test("random [2] token"))).toBe(false);
  });
  it("번호식 본문: 번호 + 저자-연도 합집합 (서술형 인용도 회수)", () => {
    const refs = "[1] Other. 2015. [2] A. Vaswani et al. Attention is all you need. 2017.";
    const p = { numericBodyCount: NUMERIC_BODY_MIN, alphaBib: false, maxRefNumber: 2 };
    const markers = buildMarkersFor(p, refs, { titleFp: attnFp, surname: "Vaswani", year: 2017, blockPlusOne: false });
    expect(markers.some((m) => m.test("we adopt [2] blocks"))).toBe(true);
    expect(markers.some((m) => m.test("Vaswani et al. (2017) propose"))).toBe(true);
  });
  it("알파 서지: 알파 라벨 후보 생성", () => {
    const refs = "[VSP+17] Vaswani et al. Attention is all you need. 2017. [RNSS18] Radford. GPT. 2018. [DCLT18] Devlin. BERT. 2018.";
    const p = { numericBodyCount: 0, alphaBib: true, maxRefNumber: null };
    const markers = buildMarkersFor(p, refs, { titleFp: attnFp, surname: "Vaswani", year: 2017, blockPlusOne: false });
    expect(markers.some((m) => m.test("transformers [VSP+17] dominate"))).toBe(true);
  });
  it("+1 차단: 같은 성 y+1 논문이 코퍼스에 실존하면 years=[y] (형제 오귀속 방지)", () => {
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: null };
    const blocked = buildMarkersFor(p, "", { titleFp: "x", surname: "Radford", year: 2018, blockPlusOne: true });
    void blocked;
  });

  // 2026-09-24 마커 후속 ① — 항목 선두 저자 성(altSurname)이 DB 성과 다르면 저자-연도 후보 하나 더.
  it("altSurname: 기관 저자 'OpenAI (2023)'를 DB 성 Achiam으로는 못 잡지만 항목 선두 토큰으로 잡는다", () => {
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: null };
    const without = buildMarkersFor(p, "", { titleFp: "x", surname: "Achiam", year: 2023, blockPlusOne: false });
    expect(without.some((m) => m.test("We compare with GPT-4 (OpenAI, 2023)."))).toBe(false);
    const withAlt = buildMarkersFor(p, "", { titleFp: "x", surname: "Achiam", altSurname: "OpenAI", year: 2023, blockPlusOne: false });
    expect(withAlt.some((m) => m.test("We compare with GPT-4 (OpenAI, 2023)."))).toBe(true);
    expect(withAlt.some((m) => m.test("as OpenAI (2023) reported"))).toBe(true);
    expect(withAlt.length).toBe(without.length + 2); // authorYearRegexes 한 쌍
  });
  it("altSurname이 DB 성과 같으면(대소문자 무시) 후보를 늘리지 않는다 · DB 성이 없어도 alt만으로 만든다", () => {
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: null };
    const base = buildMarkersFor(p, "", { titleFp: "x", surname: "Vaswani", year: 2017, blockPlusOne: false });
    const same = buildMarkersFor(p, "", { titleFp: "x", surname: "Vaswani", altSurname: "vaswani", year: 2017, blockPlusOne: false });
    expect(same.length).toBe(base.length);
    const altOnly = buildMarkersFor(p, "", { titleFp: "x", surname: null, altSurname: "OpenAI", year: 2023, blockPlusOne: false });
    expect(altOnly.some((m) => m.test("(OpenAI, 2023)"))).toBe(true);
  });
  it("(원래 자리) blockPlusOne — +1 창 차단", () => {
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: null };
    const blocked = buildMarkersFor(p, "", { titleFp: "x", surname: "Radford", year: 2018, blockPlusOne: true });
    expect(blocked.some((m) => m.test("(Radford et al., 2019)"))).toBe(false);
    expect(blocked.some((m) => m.test("(Radford et al., 2018)"))).toBe(true);
    const open = buildMarkersFor(p, "", { titleFp: "x", surname: "Rafailov", year: 2023, blockPlusOne: false });
    expect(open.some((m) => m.test("(Rafailov et al., 2024)"))).toBe(true);
  });
  it("성·연도 없으면 저자-연도 후보 없음(마커 0 가능)", () => {
    const p = { numericBodyCount: 0, alphaBib: false, maxRefNumber: null };
    expect(buildMarkersFor(p, "", { titleFp: "x", surname: null, year: null, blockPlusOne: false })).toHaveLength(0);
  });
});
