// 로컬 증거 수집(검증 라인 스펙 §4 — 결정론·LLM 무관) — 원문 각주 URL 추출·참고문헌 제목 매칭.
// 순수 함수라 DB 없이 검증한다(createTestDb 불요).
import { describe, it, expect } from "vitest";
import {
  extractFootnoteUrls,
  matchReferenceCandidates,
  FOOTNOTE_WINDOW_CHARS,
} from "@/verify/local-evidence";

// 창(±800자)을 확실히 벗어나는 완충 — 창 크기 상수에 기대지 않는 고정 길이(상수가 커지면 이 테스트가
// 먼저 빨개져 완충을 같이 늘리게 한다).
const PAD = "x".repeat(2000);

describe("extractFootnoteUrls — 원문 각주 URL", () => {
  it("명칭 주변 창(±800자)의 http(s) URL만 추출한다 — 창 밖 URL은 무시", () => {
    expect(FOOTNOTE_WINDOW_CHARS).toBe(800); // 플랜 확정값 고정 — 바꾸려면 의식적으로
    const text =
      "먼 곳 링크 https://out-of-window.example.com/far 다음에 " + PAD +
      " 본문은 HumanEval 66.2%를 보고한다 (see https://github.com/openai/human-eval for code) " +
      PAD + " 반대쪽 먼 곳 https://also-out.example.com/far2 끝";
    const out = extractFootnoteUrls(text, ["HumanEval", "human-eval"]);
    expect(out.map((c) => c.url)).toEqual(["https://github.com/openai/human-eval"]);
  });

  it("표기 매칭은 대소문자 무시 — slug 'mmlu'로도 원문 'MMLU'의 창이 열린다", () => {
    const text = PAD + " 우리는 MMLU에서 평가한다: https://github.com/hendrycks/test 참조 " + PAD;
    const out = extractFootnoteUrls(text, ["mmlu"]);
    expect(out.map((c) => c.url)).toEqual(["https://github.com/hendrycks/test"]);
  });

  it("호스트로 kind 선분류: huggingface.co→hf·github.com→github·arxiv.org/doi.org→paper·그 외→official", () => {
    const text =
      "MMLU 자료: https://huggingface.co/datasets/cais/mmlu 그리고 https://github.com/hendrycks/test " +
      "그리고 https://arxiv.org/abs/2009.03300 그리고 https://doi.org/10.18653/v1/x " +
      "그리고 https://crfm.stanford.edu/helm/mmlu 까지";
    const out = extractFootnoteUrls(text, ["MMLU"]);
    expect(out.map((c) => c.kind)).toEqual(["hf", "github", "paper", "paper", "official"]);
  });

  it("URL 꼬리 구두점(각주 관례 '.'·')')을 떼고, 중복 URL은 접는다", () => {
    const text =
      "HumanEval 각주: https://github.com/openai/human-eval. 다시 (https://github.com/openai/human-eval), " +
      "그리고 https://github.com/openai/human-eval 마지막으로 위키 https://en.wikipedia.org/wiki/HumanEval_(benchmark) 참고.";
    const out = extractFootnoteUrls(text, ["HumanEval"]);
    // 꼬리 '.'·'),'는 떼되, URL 안에서 괄호가 짝을 이룬 wiki류의 ')'는 살린다(짝 없는 닫는 괄호만 각주 구두점).
    expect(out.map((c) => c.url)).toEqual([
      "https://github.com/openai/human-eval",
      "https://en.wikipedia.org/wiki/HumanEval_(benchmark)",
    ]);
  });

  it("fullText가 null이거나 표기가 비면 빈 결과(관용 — 던지지 않는다)", () => {
    expect(extractFootnoteUrls(null, ["HumanEval"])).toEqual([]);
    expect(extractFootnoteUrls("본문 https://example.com/x HumanEval", [])).toEqual([]);
  });
});

describe("matchReferenceCandidates — 참고문헌 제목 매칭", () => {
  it("참고문헌 매칭: 벤치마크 명칭 토큰이 제목에 전부 들어간 항목만 후보(대소문자·하이픈 무시)", () => {
    const refs = [
      { citedTitle: "SQuAD: 100,000+ Questions for Machine Comprehension of Text", citedArxivId: "1606.05250" },
      { citedTitle: "Attention Is All You Need", citedArxivId: "1706.03762" },
      { citedTitle: null, citedArxivId: "1234.56789" }, // 제목 없는 스텁은 매칭 불가
    ];
    const out = matchReferenceCandidates(refs, ["SQuAD", "squad"]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toContain("SQuAD");

    // 하이픈 무시 — 명칭 sst2/sst-2 어느 쪽이든 제목 "SST-2"에 닿는다
    const refs2 = [{ citedTitle: "SST-2 Sentiment Benchmark Reloaded", citedArxivId: null }];
    expect(matchReferenceCandidates(refs2, ["sst2"])).toHaveLength(1);
    expect(matchReferenceCandidates(refs2, ["sst-2"])).toHaveLength(1);

    // 다토큰 명칭은 전 토큰이 들어가야 후보 — 일부만 겹치면 탈락
    const refs3 = [
      { citedTitle: "Chatbot Arena: An Open Platform for Evaluating LLMs", citedArxivId: null },
      { citedTitle: "The Arena of Games", citedArxivId: null },
    ];
    const out3 = matchReferenceCandidates(refs3, ["Chatbot Arena"]);
    expect(out3).toHaveLength(1);
    expect(out3[0].title).toContain("Chatbot");

    // 같은 서지가 여러 출처 논문의 refs로 겹쳐 와도 후보는 하나로 접는다
    const out4 = matchReferenceCandidates([refs[0], refs[0]], ["SQuAD"]);
    expect(out4).toHaveLength(1);
  });

  it("매칭된 참고문헌의 arXiv id가 있으면 paper 후보 URL(https://arxiv.org/abs/<id>)을 만든다", () => {
    const refs = [
      { citedTitle: "SQuAD: 100,000+ Questions for Machine Comprehension of Text", citedArxivId: "1606.05250" },
      { citedTitle: "SQuAD Reloaded Without Arxiv", citedArxivId: null },
    ];
    const out = matchReferenceCandidates(refs, ["SQuAD"]);
    expect(out).toHaveLength(2);
    expect(out[0].arxivId).toBe("1606.05250");
    expect(out[0].paperUrl).toBe("https://arxiv.org/abs/1606.05250");
    // arXiv id 없는 매칭도 후보로 남는다(제목 자체가 프롬프트 재료) — URL만 null(추측 URL 금지)
    expect(out[1].arxivId).toBeNull();
    expect(out[1].paperUrl).toBeNull();
  });
});
