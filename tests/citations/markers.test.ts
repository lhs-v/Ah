import { describe, it, expect } from "vitest";
import { findNumericRefNumber, numericMarkerRegex, authorYearRegex, collectMentions } from "@/citations/markers";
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

describe("authorYearRegex — 저자-연도 역탐지", () => {
  it("(Vaswani et al., 2017)·Vaswani et al. (2017)·접미사 2023a", () => {
    const re = authorYearRegex("Vaswani", 2017);
    expect("shown in (Vaswani et al., 2017)").toMatch(re);
    expect("Vaswani et al. (2017) propose").toMatch(re);
    const reSuffix = authorYearRegex("Qi", 2023, "a");
    expect("PP (Qi et al., 2023a)").toMatch(reSuffix);
    expect("(Qi et al., 2023b)").not.toMatch(reSuffix);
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
