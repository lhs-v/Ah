import { describe, it, expect } from "vitest";
import { detectCitation, fingerprintIndexMap, type CorpusPaperKey } from "@/citations/detect";
import { normalizeFingerprint } from "@/citations/structure";

const transformer: CorpusPaperKey = {
  id: "T", title: "Attention Is All You Need", arxivId: "1706.03762",
  firstAuthorSurname: "Vaswani", year: 2017,
};
const nerf: CorpusPaperKey = { id: "N", title: "NeRF", arxivId: "2003.08934", firstAuthorSurname: "Mildenhall", year: 2020 };

describe("detectCitation — 결정론 3층 키", () => {
  it("1층: 항목 내 arXiv ID면 certain (스타일 무관)", () => {
    const refs = "J. Doe. Some survey. arXiv preprint arXiv:1706.03762, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "arxiv", certainty: "certain" });
  });
  it("2층: 정규화 제목 지문 부분열이면 certain (줄바꿈 하이픈 관용)", () => {
    const refs = "A. Vaswani et al. Attention is all\nyou need. In NeurIPS, 2017.";
    expect(detectCitation(transformer, refs)).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
  it("3층: 지문이 깨져도 성+연도 동반이면 probable", () => {
    const refs = "Vaswani, A., et al. Attentlon is a1l you need (OCR 오염). 2017."; // 지문 불일치 유도
    const r = detectCitation(transformer, refs);
    expect(r).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable" });
  });
  it("3층 매칭 근거 동봉(07-18 대조 UI) — 성·연도·제목 토큰 수치", () => {
    const refs = "Vaswani, A., et al. Attentlon is a1l you need (OCR 오염). 2017.";
    const r = detectCitation(transformer, refs);
    if (!r.hit || r.key !== "fuzzy") throw new Error("fuzzy 기대");
    expect(r.evidence.surname).toBe("Vaswani");
    expect(r.evidence.year).toBe(2017);
    expect(r.evidence.titleTokensTotal).toBeGreaterThan(0);
    expect(r.evidence.titleTokensHit / r.evidence.titleTokensTotal).toBeGreaterThanOrEqual(0.7);
  });
  it("짧은 제목은 지문 단독 통과 금지 — 성+연도 없으면 미탐", () => {
    const refs = "Nerf guns are fun toys. 1999."; // 'nerf' 부분열이지만 무관
    expect(detectCitation(nerf, refs).hit).toBe(false);
  });
  it("아무 키도 없으면 미탐", () => {
    expect(detectCitation(transformer, "Unrelated entry. 2010.").hit).toBe(false);
  });
  it("arXiv ID 없는 논문도 긴 제목 지문 단독으로 certain (2층 주경로 — S2 공백 10편의 존재 이유)", () => {
    const p = { ...transformer, arxivId: null };
    expect(detectCitation(p, "X. Attention is all you need. NeurIPS 2017.")).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
  it("짧은 제목 + 연도만(성 없음)이면 미탐 — SHORT_FP 가드는 성·연도 AND", () => {
    expect(detectCitation(nerf, "nerf rendering. 2020.").hit).toBe(false); // 성 Mildenhall 없음
  });

  // 2026-09-24 마커 후속 ② — 두 단어 이하 제목은 지문이 길어도 단독 certain이 못 된다.
  const sam: CorpusPaperKey = { id: "S", title: "Segment Anything", arxivId: null, firstAuthorSurname: "Kirillov", year: 2023 };
  it("짧은 제목이 다른 항목 제목의 부분열로 일치하면 probable + at(raw 위치) — Cosmos→SAM 오매칭 실측", () => {
    const refs = "[7] X. Yang et al. Adapting segment anything model for zero-shot visual tracking with motion-aware memory. arXiv 2024.";
    const r = detectCitation(sam, refs);
    expect(r).toMatchObject({ hit: true, key: "title", certainty: "probable" });
    expect(r.hit && r.at).toBe(refs.indexOf("segment anything"));
  });
  it("짧은 제목이라도 같은 항목 창에 성+연도가 있으면 certain", () => {
    const refs = "[3] A. Kirillov, E. Mintun, et al. Segment anything. ICCV, 2023.";
    expect(detectCitation(sam, refs)).toMatchObject({ hit: true, key: "title", certainty: "certain", at: refs.indexOf("Segment anything") });
  });
  it("짧은 지문이 여러 자리에 나오면 성+연도 동반 자리를 찾는다(첫 자리가 무관한 부분열이어도 certain)", () => {
    // 첫 자리("Nerf guns")의 창(뒤 400자)이 성·연도에 못 닿게 사이를 벌린다 — 창 안이면 첫 자리로 certain이 되는 것도 옳다.
    const refs = "[1] Nerf guns are fun toys. 1999. " + "filler ".repeat(80) + "[2] B. Mildenhall et al. NeRF: representing scenes. ECCV, 2020.";
    const r = detectCitation(nerf, refs);
    expect(r).toMatchObject({ hit: true, key: "title", certainty: "certain" });
    expect(r.hit && r.at).toBe(refs.indexOf("NeRF:"));
  });
  it("성·연도가 **다른 항목**에만 있으면(창 밖) 짧은 제목은 여전히 probable — 국소성", () => {
    const far = "A. Kirillov. Unrelated. 2023. " + "x".repeat(700) + " [9] Adapting segment anything model. 2024.";
    expect(detectCitation(sam, far)).toMatchObject({ hit: true, certainty: "probable" });
  });
  it("긴 제목(3단어+)은 그대로 단독 certain · arXiv 1층도 at을 싣는다", () => {
    const refs = "X. Attention is all you need. NeurIPS 2017.";
    expect(detectCitation({ ...transformer, arxivId: null }, refs)).toMatchObject({ hit: true, certainty: "certain", at: refs.indexOf("Attention") });
    const withId = "A. Vaswani. Attention. arXiv:1706.03762, 2017.";
    expect(detectCitation(transformer, withId)).toMatchObject({ hit: true, key: "arxiv", at: withId.indexOf("1706.03762") });
  });
  it("fingerprintIndexMap — 지문 i번째 글자의 raw 위치(하이픈-줄바꿈·기호·합자)", () => {
    const raw = "Trans- former: ﬁne Tuning!";
    const map = fingerprintIndexMap(raw);
    expect(map).toHaveLength(normalizeFingerprint(raw).length);
    expect(normalizeFingerprint(raw)).toBe("transformerfinetuning");
    expect(raw.slice(map[0], map[0] + 5)).toBe("Trans");
    expect(raw[map[5]]).toBe("f"); // "former"의 f — 하이픈·공백은 표에 없다
    expect(raw[map[11]]).toBe("ﬁ"); // 합자 한 글자가 지문 두 글자(f·i)를 낳는다
    expect(raw[map[12]]).toBe("ﬁ");
    expect(raw.slice(map[13], map[13] + 2)).toBe("ne");
  });
  it("refsFp 선계산 주입해도 결과 동일 (2층 재사용)", () => {
    const refs = "A. Vaswani et al. Attention is all\nyou need. In NeurIPS, 2017.";
    const precomputed = normalizeFingerprint(refs);
    expect(detectCitation(transformer, refs, precomputed)).toMatchObject({ hit: true, key: "title", certainty: "certain" });
  });
});

describe("detectCitation — 3층 퍼지 국소화 (§2.1 오탐 봉쇄)", () => {
  // 관측 오탐 등가물: 성은 A항목, 연도는 B항목, 흔한 스템은 여러 무관 항목에 산재.
  // 성 앵커 창(−150/+400)이 [3]과 [4]를 한 창에 담지 못해 죽는다.
  // (이 픽스처는 스템 게이트로도 걸린다 — 창 국소화 단독 증명은 아래 '600자+ 분산' 테스트가 담당.)
  it("관측 오탐 회귀: 성·연도·스템이 서로 다른 무관 항목에 흩어지면 미탐", () => {
    const refs = [
      "[1] I. Sutskever et al. Sequence to sequence learning with neural networks. NIPS 2014.",
      "[2] K. He et al. Deep residual learning for image recognition. CVPR 2016.",
      "[3] Vaswani, R. A completely different modeling paper about attention networks in biology. Nature.",
      "[4] Some Author. Another work published in the year 2017 on unrelated topics.",
    ].join("\n");
    // 성 "Vaswani"는 [3]에 있으나 그 항목엔 연도(2017)도 정확 제목도 없음.
    // 연도 2017은 [4]에 있으나 성이 없음. → 창 국소화가 죽인다.
    expect(detectCitation(transformer, refs).hit).toBe(false);
  });

  it("경계: 성 'Li'가 learning/linear 안에서 매치되지 않아 미탐", () => {
    const liPaper: CorpusPaperKey = { id: "L", title: "Some Vision Model For Images", arxivId: null, firstAuthorSurname: "Li", year: 2019 };
    const refs = "[1] X. Zhang. Deep learning with linear models for vision images. In some venue, 2019.";
    // 'li'는 learning·linear에 부분 포함되나 경계 정규식이 배제 → 성 없음 → 미탐
    expect(detectCitation(liPaper, refs).hit).toBe(false);
  });

  it("진성 보존: 한 항목 안에 성+연도+OCR 왜곡 제목이면 probable + at이 성 위치", () => {
    const refs = "[1] Other work. 2015.\n[7] A. Vaswani et al. Attentlon Is All You Need. In NeurIPS, 2017.";
    const r = detectCitation(transformer, refs);
    expect(r).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable" });
    if (r.hit) {
      expect(typeof r.at).toBe("number");
      // at은 실제 Vaswani 성 위치를 가리켜야 한다(무관 [1] 항목이 아닌).
      expect(refs.slice(r.at!, r.at! + 7)).toBe("Vaswani");
    }
  });

  it("입자 성: 'L. van der Maaten … 2008' 항목에서 왜곡 제목이면 probable", () => {
    const tsne: CorpusPaperKey = {
      id: "TS", title: "Visualizing Data using t-SNE", arxivId: null,
      firstAuthorSurname: "van der Maaten", year: 2008,
    };
    // 제목 어미를 살짝 왜곡(Visualixing)해 2층 정확 지문 포함은 회피하되 4자 스템(visu/data/usin)은 보존 → 3층 퍼지.
    const refs = "[9] L. van der Maaten and G. Hinton. Visualixing data using t-SNE. JMLR, 2008.";
    const r = detectCitation(tsne, refs);
    expect(r).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable" });
  });

  it("창 국소성: 성·연도·제목 스템이 전부 존재하되 600자+ 떨어지면 미탐", () => {
    const filler = " lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor.".repeat(12); // ~900자
    const refs = `[1] Vaswani, A. Some unrelated title here.${filler} Different work needing attention layer model. Published 2017.`;
    // 성은 앞, 제목 스템(attention/model/…)·연도는 900자 뒤 → 어느 창에도 공존 못함
    expect(detectCitation(transformer, refs).hit).toBe(false);
  });
});
