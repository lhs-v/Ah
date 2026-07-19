import { describe, it, expect } from "vitest";
import { locateReferences, normalizeFingerprint, splitSentencesWithPos, sectionMarkAt, buildSectionMap } from "@/citations/structure";

describe("locateReferences — 마지막 References 헤딩 이후", () => {
  it("본문 중간의 'references' 언급이 아니라 마지막 헤딩을 잡는다", () => {
    const t = "intro references are cited...\nMethod...\nReferences\n[1] A. B. Title one. 2020.";
    const start = locateReferences(t);
    expect(t.slice(start!)).toContain("[1] A. B.");
    expect(t.slice(start!)).not.toContain("Method");
  });
  it("헤딩이 없으면 null", () => {
    expect(locateReferences("no refs section at all")).toBeNull();
  });
  it("헤딩 이후 서지 본문의 'references' 재언급이 서지를 잘라먹지 않는다 (후방 오염)", () => {
    const t = "Method...\nReferences\n[1] A. Title. 2020. See references above for details.";
    const start = locateReferences(t)!;
    expect(t.slice(start)).toContain("[1] A. Title");
  });
  it("부분열(cross-references)은 헤딩이 아니다", () => {
    const t = "we use cross-references throughout the intro"; // 문서 전반부·헤딩 없음
    expect(locateReferences(t)).toBeNull();
  });
  it("줄 구조를 잃은 추출물은 후반 폴백 — 문서 후반의 첫 매치를 헤딩으로", () => {
    const filler = "x".repeat(200);
    const t = `intro references early ${filler} references [1] B. Work. 2019. more references here`;
    const start = locateReferences(t)!;
    expect(t.slice(start)).toContain("[1] B. Work");
  });
});

describe("normalizeFingerprint — 제목 지문", () => {
  it("소문자·비영숫자 제거·공백 접기", () => {
    expect(normalizeFingerprint("Attention Is All You Need!")).toBe("attentionisallyouneed");
  });
  it("하이픈 줄바꿈 접합 (PDF 추출 아티팩트)", () => {
    expect(normalizeFingerprint("Trans- former Networks")).toBe("transformernetworks");
  });
  it("악센트 아티팩트에 관용 (Man´e → mane)", () => {
    expect(normalizeFingerprint("Man´e")).toBe("mane");
  });
});

describe("splitSentencesWithPos — 경계 분할(약어 보존)", () => {
  it("마침표·물음표 경계로 나누되 약어(et al.)는 안 자른다", () => {
    const spans = splitSentencesWithPos("We adopt X (Qi et al., 2023). It works well. Why? Because.");
    const s = spans.map((sp) => sp.sentence.trim());
    expect(s).toHaveLength(4);
    expect(s[0]).toContain("Qi et al., 2023");
  });
});

describe("splitSentencesWithPos — verbatim 슬라이스와 정확한 시작 위치", () => {
  it("verbatim 슬라이스와 정확한 시작 위치", () => {
    const t = "First one. See fig.\n2 details. Last.";
    const spans = splitSentencesWithPos(t);
    expect(spans[1].sentence).toBe("See fig.\n2 details."); // 약어 병합 + 원문 그대로(개행 보존)
    expect(t.slice(spans[1].start, spans[1].start + spans[1].sentence.length)).toBe(spans[1].sentence);
  });
});

describe("sectionMarkAt — 위치→섹션", () => {
  const text = "Abstract\nblah\n1 Introduction\nintro text\n3 Method\nwe adopt\n5 Experiments\nresults\nReferences\n[1] x";
  const map = buildSectionMap(text);
  const sectionAt = (m: typeof map, pos: number) => sectionMarkAt(m, pos).section;
  it("방법·실험·서론을 가른다", () => {
    expect(sectionAt(map, text.indexOf("we adopt"))).toBe("method");
    expect(sectionAt(map, text.indexOf("results"))).toBe("experiment");
    expect(sectionAt(map, text.indexOf("intro text"))).toBe("intro");
  });
  it("헤딩 불검출 구간은 other", () => {
    expect(sectionAt(buildSectionMap("plain text only"), 3)).toBe("other");
  });
});
