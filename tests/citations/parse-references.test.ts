import { describe, it, expect } from "vitest";
import { parseBibliography } from "@/citations/parse-references";

// 실 데이터(2026-07-24 조사, S2 공백 논문): Youtu-LLM(93a67c0a…, arXiv 2512.24618)·
// Mamba(9f0ef33d…, arXiv 2312.00752)의 실제 fullText References 섹션에서 원문 그대로 발췌.
// 합성 픽스처 금지(unpdf 추출물의 지저분함 — 줄바꿈 하이픈 접합·페이지 헤더 잡음 — 을 실물로 검증).

// Youtu-LLM: [N] 번호식, 저자 나열 뒤 "et al." 축약이 흔함, 줄 중간 하이픈 접합("Ce-\nline"),
// 유니코드 저자명(Patiño), arXiv ID 없는 항목([3][7])도 섞여 있음. 서지 총 97항목([97]까지).
const YOUTU_EXCERPT =
  "Youtu-LLM Technical Report\n" +
  "some closing body text before the bibliography heading.\n" +
  "References\n" +
  "[1] Dan Hendrycks, Dawn Song, Christian Szegedy, Honglak Lee, Yarin Gal, Erik Brynjolfsson, Sharon Li,\n" +
  "Andy Zou, Lionel Levine, Bo Han, et al. A definition of agi. arXiv preprint arXiv:2510.18212, 2025.\n" +
  "[2] Daya Guo, Dejian Yang, Haowei Zhang, Junxiao Song, Ruoyu Zhang, Runxin Xu, Qihao Zhu, Shirong\n" +
  "Ma, Peiyi Wang, Xiao Bi, et al. Deepseek-r1: Incentivizing reasoning capability in llms via reinforcement\n" +
  "learning. arXiv preprint arXiv:2501.12948, 2025.\n" +
  "[3] An Yang, Anfeng Li, Baosong Yang, Beichen Zhang, Binyuan Hui, Bo Zheng, Bowen Yu, Chang Gao,\n" +
  "Chengen Huang, Chenxu Lv, et al. Qwen3 technical report, 2025.\n" +
  "[4] Aske Plaat, Max van Duijn, Niki van Stein, Mike Preuss, Peter van der Putten, and Kees Joost Batenburg.\n" +
  "Agentic large language models, a survey. arXiv preprint arXiv:2503.23037, 2025.\n" +
  "[5] Peter Belcak, Greg Heinrich, Shizhe Diao, Yonggan Fu, Xin Dong, Saurav Muralidharan, Yingyan Ce-\n" +
  "line Lin, and Pavlo Molchanov. Small language models are the future of agentic ai. arXiv preprint\n" +
  "arXiv:2506.02153, 2025.\n" +
  "[6] Shengding Hu, Yuge Tu, Xu Han, Chaoqun He, Ganqu Cui, Xiang Long, Zhi Zheng, Yewei Fang,\n" +
  "Yuxiang Huang, Weilin Zhao, et al. Minicpm: Unveiling the potential of small language models with\n" +
  "scalable training strategies. arXiv preprint arXiv:2404.06395, 2024.\n" +
  "[7] Elie Bakouch, Loubna Ben Allal, Anton Lozhkov, Nouamane Tazi, Lewis Tunstall, Carlos Miguel Patiño,\n" +
  "Edward Beeching, Aymeric Roucher, Aksel Joonas Reedi, Quentin Gallouédec, Kashif Rasul, Nathan\n" +
  "Habib, Clémentine Fourrier, Hynek Kydlicek, Guilherme Penedo, Hugo Larcher, Mathieu Morlon,\n" +
  "Vaibhav Srivastav, Joshua Lochner, Xuan-Son Nguyen, Colin Raffel, Leandro von Werra, and Thomas\n" +
  "Wolf. SmolLM3: smol, multilingual, long-context reasoner. https://huggingface.co/blog/\n" +
  "smollm3, 2025.\n" +
  "[8] Raghav Sharma and Manan Mehta. Small language models for agentic systems: A survey of architec-\n" +
  "tures, capabilities, and deployment trade offs. arXiv preprint arXiv:2510.03847, 2025.\n";

// Mamba: [N] 번호식이지만 제목이 curly-quote로 감싸여 있음("Title". In: Venue). 페이지 경계 잡음이
// 헤더 재출력 없이 숫자만 낀 채로 항목 사이에 낌("17\n\n[2]..." — Youtu와 다른 잡음 패턴).
const MAMBA_EXCERPT =
  "Mamba: Linear-Time Sequence Modeling with Selective State Spaces\n" +
  "some closing body text before the bibliography heading.\n" +
  "References\n" +
  "[1] Martin Arjovsky, Amar Shah, and Yoshua Bengio. “Unitary Evolution Recurrent Neural Networks”. In: The Interna-\n" +
  "tional Conference on Machine Learning (ICML). 2016, pp. 1120–1128.\n" +
  "17\n\n" +
  "[2] Žiga Avsec, Vikram Agarwal, Daniel Visentin, Joseph R Ledsam, Agnieszka Grabska-Barwinska, Kyle R Taylor,\n" +
  "Yannis Assael, John Jumper, Pushmeet Kohli, and David R Kelley. “Effective Gene Expression Prediction from\n" +
  "Sequence by Integrating Long-range Interactions”. In: Nature Methods 18.10 (2021), pp. 1196–1203.\n" +
  "[3] Jimmy Ba, Geoffrey E Hinton, Volodymyr Mnih, Joel Z Leibo, and Catalin Ionescu. “Using Fast Weights to Attend\n" +
  "to the Recent Past”. In: Advances in Neural Information Processing Systems (NeurIPS) 29 (2016).\n";

describe("parseBibliography — 실 데이터(Youtu-LLM) 번호식 서지, et al. 축약형", () => {
  it("[N] 8항목을 모두 분해한다(페이지 헤더·하이픈 접합 잡음 관용)", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    expect(out.length).toBe(8);
  });

  it("arXiv ID를 정확히 추출한다(있는 항목만)", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    expect(out[0].citedArxivId).toBe("2510.18212");
    expect(out[1].citedArxivId).toBe("2501.12948");
    expect(out[3].citedArxivId).toBe("2503.23037");
    expect(out[4].citedArxivId).toBe("2506.02153"); // 줄 중간 하이픈 접합 항목도 정상 인식
    expect(out[5].citedArxivId).toBe("2404.06395");
    expect(out[7].citedArxivId).toBe("2510.03847");
  });

  it("arXiv ID가 없는 항목(기술보고서·블로그 링크)은 null", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    expect(out[2].citedArxivId).toBeNull(); // Qwen3 technical report
    expect(out[6].citedArxivId).toBeNull(); // SmolLM3 blog
  });

  it("연도를 추출한다(항목 끝의 출판연도, 볼륨·페이지 숫자에 오염되지 않음)", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    expect(out[0].citedYear).toBe(2025);
    expect(out[5].citedYear).toBe(2024);
  });

  it("제목을 최선 추출한다(et al. 뒤 문장) — 실패해도 citedTitle은 채워진다(info_only)", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    for (const r of out) {
      expect(r.citedTitle).toBeTruthy();
      expect(r.citedTitle!.length).toBeGreaterThan(3);
    }
    expect(out[0].citedTitle).toMatch(/definition of agi/i);
    expect(out[3].citedTitle).toMatch(/agentic large language models/i);
  });

  it("ReferenceItem 형태를 그대로 채운다(citedS2Id·citedAuthors·citedCitationCount·pdfUrl은 정보 없음)", () => {
    const out = parseBibliography(YOUTU_EXCERPT);
    for (const r of out) {
      expect(r.citedS2Id).toBeNull();
      expect(r.citedAuthors).toEqual([]);
      expect(r.citedCitationCount).toBeNull();
      expect(r.citedOpenAccessPdfUrl).toBeNull();
      expect(Array.isArray(r.intents)).toBe(true);
      expect(typeof r.isInfluential).toBe("boolean");
    }
  });
});

describe("parseBibliography — 실 데이터(Mamba) 인용부호 제목·페이지경계 잡음", () => {
  it("3항목 분해 + 인용부호 안 제목을 정확히 뽑는다", () => {
    const out = parseBibliography(MAMBA_EXCERPT);
    expect(out.length).toBe(3);
    expect(out[0].citedTitle).toBe("Unitary Evolution Recurrent Neural Networks");
    expect(out[1].citedTitle).toBe("Effective Gene Expression Prediction from Sequence by Integrating Long-range Interactions");
    expect(out[2].citedTitle).toBe("Using Fast Weights to Attend to the Recent Past");
  });

  it("arXiv ID 없는 항목은 null(DOI도 없음)", () => {
    const out = parseBibliography(MAMBA_EXCERPT);
    for (const r of out) {
      expect(r.citedArxivId).toBeNull();
      expect(r.citedDoi).toBeNull();
    }
  });

  it("페이지 경계 숫자 잡음('17')이 항목 사이에 껴도 분해가 깨지지 않는다", () => {
    const out = parseBibliography(MAMBA_EXCERPT);
    expect(out[1].citedTitle).not.toMatch(/^17/);
  });
});

describe("parseBibliography — 경계", () => {
  it("References 헤딩이 없으면 []", () => {
    expect(parseBibliography("no bibliography here at all, just prose.")).toEqual([]);
  });

  it("References 헤딩은 있으나 항목이 없으면 []", () => {
    expect(parseBibliography("Intro text.\nReferences\n")).toEqual([]);
  });
});
