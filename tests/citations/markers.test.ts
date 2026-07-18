import { describe, it, expect } from "vitest";
import { findNumericRefNumber, numericMarkerRegex, authorYearRegexes, collectMentions } from "@/citations/markers";
import { buildSectionMap } from "@/citations/structure";

describe("findNumericRefNumber — 번호식 항목 번호 역추출", () => {
  const refs = "[1] A. Layer norm. 2016. [2] B. Vaswani et al. Attention is all you need. 2017. [3] C. Other.";
  it("지문이 든 항목의 번호를 찾는다 (브래킷식)", () => {
    expect(findNumericRefNumber(refs, "attentionisallyouneed")).toBe(2);
  });
  it("마침표식(LNCS '2.')도 지원", () => {
    const lncs = "1. Abadi, M. TensorFlow. 2016. 2. Vaswani, A. Attention is all you need. 2017.";
    expect(findNumericRefNumber(lncs, "attentionisallyouneed")).toBe(2);
  });
  it("없으면 null", () => {
    expect(findNumericRefNumber(refs, "notthere")).toBeNull();
  });
});

describe("numericMarkerRegex — 본문 [n] 계열", () => {
  it("[12]·[3, 12] 매치, [121] 오탐 금지", () => {
    const re = numericMarkerRegex(12);
    expect("as in [12]").toMatch(re);
    expect("works [3, 12] show").toMatch(re);
    expect("not [121]").not.toMatch(numericMarkerRegex(12));
  });
});

describe("authorYearRegexes — 저자-연도 역탐지(v2)", () => {
  const any = (res: RegExp[], text: string) => res.some((re) => re.test(text));
  it("(Vaswani et al., 2017)·Vaswani et al. (2017)", () => {
    const res = authorYearRegexes("Vaswani", [2017]);
    expect(any(res, "shown in (Vaswani et al., 2017)")).toBe(true);
    expect(any(res, "Vaswani et al. (2017) propose")).toBe(true);
  });
  it("접미사는 와일드카드 — 2023a·2023b 모두 (인용자별 서지 순서라 예단 불가, 플랜 §설계 2)", () => {
    const res = authorYearRegexes("Qi", [2023]);
    expect(any(res, "PP (Qi et al., 2023a)")).toBe(true);
    expect(any(res, "(Qi et al., 2023b)")).toBe(true);
    expect(any(res, "(Qi et al., 2024)")).toBe(false); // 연도 자체가 다르면 침묵
  });
});

describe("collectMentions — 마커 등장 문장 수집(섹션 태그)", () => {
  const body = "1 Introduction\nPrior work [2] exists. 3 Method\nWe adopt attention [2]. It scales. 5 Experiments\nWe beat [2].";
  it("문장·섹션·순서를 모은다", () => {
    const map = buildSectionMap(body);
    const out = collectMentions(body, map, numericMarkerRegex(2));
    expect(out).toHaveLength(3);
    expect(out[1]).toMatchObject({ section: "method" });
    expect(out[1].sentence).toContain("We adopt attention");
  });
  it("범위 마커 [10–14]에 12가 든다 (en dash·hyphen 모두)", () => {
    const map = buildSectionMap("intro text");
    expect(collectMentions("range [10–14] here.", map, numericMarkerRegex(12))).toHaveLength(1);
    expect(collectMentions("range [10-14] here.", map, numericMarkerRegex(12))).toHaveLength(1);
    expect(collectMentions("range [13-14] here.", map, numericMarkerRegex(12))).toHaveLength(0);
  });
});

describe("collectMentions — indexOf 오태깅 회귀 방지 (약어 접합·위치 동반 분할)", () => {
  it("약어 접합 문장도 올바른 섹션 (indexOf 오태깅 회귀 방지)", () => {
    const body = "1 Introduction\nIntro here. 3 Method\nSee fig.\n2 and adopt [2]. Done.";
    const out = collectMentions(body, buildSectionMap(body), numericMarkerRegex(2));
    expect(out).toHaveLength(1);
    expect(out[0].section).toBe("method");
  });
});

describe("collectMentions — stale 인라인 래치 고착 방지 (재검증 리뷰)", () => {
  it("stale 인라인 래치보다 문서상 뒤의 줄 앵커 헤딩이 이긴다 (고착 방지)", () => {
    // 실측 분할: span[0]=start 0 "1 Introduction\nPrior [2] here."(intro),
    //            span[1]=start 31 "See fig.\n3 Method\nWe adopt [2]."(intro — 약어 접합·선두 비헤딩),
    //            span[2]=start 63 "It works [2]."(method — map.start 40 > inline.at 0 → 지도 우선)
    const body = "1 Introduction\nPrior [2] here.\nSee fig.\n3 Method\nWe adopt [2]. It works [2].";
    const out = collectMentions(body, buildSectionMap(body), numericMarkerRegex(2));
    expect(out.map((m) => m.section)).toEqual(["intro", "intro", "method"]);
    // 핵심: 세 번째 멘션("It works [2]")은 반드시 method
    expect(out[2].section).toBe("method");
  });
});

describe("findNumericRefNumber — 브래킷 우선·약어 선행 차단", () => {
  it("브래킷식 서지의 항목 내 열거는 경계가 아니다", () => {
    const refs = "[1] A. Steps: 1. First. 2. Second. Title X. 2016. [2] B. Attention is all you need. 2017.";
    expect(findNumericRefNumber(refs, "attentionisallyouneed")).toBe(2);
  });
  it("마침표식 서지의 Vol. N은 경계가 아니다", () => {
    const refs = "1. Abadi. TensorFlow. Vol. 3. Springer. 2016. 2. Vaswani. Attention is all you need. 2017.";
    expect(findNumericRefNumber(refs, "attentionisallyouneed")).toBe(2);
  });
});
