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

  it("창 경계에 걸친 URL은 반토막 없이 전체를 돌려준다 — 전체 스캔 스팬 계약", () => {
    // 명칭 뒤 ~781자에서 시작해 창 끝(+809)을 한참 넘겨 끝나는 긴 URL. "창 조각을 잘라 그 안에서
    // 재검색"하는 구현이면 경계에서 잘린 접두(살아있는 200일 수 있는 오답)가 나온다 — 전체 일치 단언이
    // 그 뮤턴트를 죽인다. URL에는 표기가 안 들어 있어(창이 URL 위에서 따로 열리지 않아) 경계만 시험된다.
    const url = "https://github.com/openai/code-eval-benchmark/tree/main/" + "a".repeat(120);
    const text = "HumanEval " + "y".repeat(770) + " " + url + " " + PAD;
    const out = extractFootnoteUrls(text, ["HumanEval", "human-eval"]);
    expect(out).toEqual([{ kind: "github", url }]);
  });

  it("표기 매칭은 대소문자 무시 — slug 'mmlu'로도 원문 'MMLU'의 창이 열린다", () => {
    const text = PAD + " 우리는 MMLU에서 평가한다: https://github.com/hendrycks/test 참조 " + PAD;
    const out = extractFootnoteUrls(text, ["mmlu"]);
    expect(out.map((c) => c.url)).toEqual(["https://github.com/hendrycks/test"]);
  });

  it("표기 창은 단어 경계에서만 열린다 — search·architecture 안의 arc는 불인정", () => {
    // 영숫자가 양옆에 붙은 부분문자열 일치는 다른 단어의 안이다(오탐 창 방지). 비라틴 문자(한국어
    // 조사 등)는 경계로 인정 — 위 "MMLU에서" 테스트가 그 반례 고정이다.
    const text = "we search the corpus and study architecture at https://example.com/found near";
    expect(extractFootnoteUrls(text, ["arc"])).toEqual([]);
    const text2 = "the ARC benchmark results: https://example.com/reasoning-page here";
    expect(extractFootnoteUrls(text2, ["arc"]).map((c) => c.url)).toEqual([
      "https://example.com/reasoning-page",
    ]);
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

  it("꼬리 하이픈으로 끝나는 URL 후보는 버린다 — PDF 줄바꿈 랩 반토막 신호", () => {
    const text = "HumanEval 각주 https://github.com/openai/human- eval 줄바꿈으로 감긴 URL";
    expect(extractFootnoteUrls(text, ["HumanEval"])).toEqual([]);
  });

  it("fullText가 null이거나 표기가 비면 빈 결과(관용 — 던지지 않는다)", () => {
    expect(extractFootnoteUrls(null, ["HumanEval"])).toEqual([]);
    expect(extractFootnoteUrls("본문 https://example.com/x HumanEval", [])).toEqual([]);
  });
});

describe("matchReferenceCandidates — 참고문헌 제목 매칭", () => {
  it("참고문헌 매칭: 벤치마크 명칭 토큰이 제목에 전부 들어간 항목만 후보(대소문자·하이픈 무시)", () => {
    const refs = [
      { citedTitle: "SQuAD: 100,000+ Questions for Machine Comprehension of Text", citedArxivId: "1606.05250", citedS2Id: null },
      { citedTitle: "Attention Is All You Need", citedArxivId: "1706.03762", citedS2Id: null },
      { citedTitle: null, citedArxivId: "1234.56789", citedS2Id: null }, // 제목 없는 스텁은 매칭 불가
    ];
    const out = matchReferenceCandidates(refs, ["SQuAD", "squad"]);
    expect(out).toHaveLength(1);
    expect(out[0].title).toContain("SQuAD");

    // 하이픈 무시 — 명칭 sst2/sst-2 어느 쪽이든 제목 "SST-2"에 닿는다
    const refs2 = [{ citedTitle: "SST-2 Sentiment Benchmark Reloaded", citedArxivId: null, citedS2Id: null }];
    expect(matchReferenceCandidates(refs2, ["sst2"])).toHaveLength(1);
    expect(matchReferenceCandidates(refs2, ["sst-2"])).toHaveLength(1);

    // 다토큰 명칭은 전 토큰이 들어가야 후보 — 일부만 겹치면 탈락
    const refs3 = [
      { citedTitle: "Chatbot Arena: An Open Platform for Evaluating LLMs", citedArxivId: null, citedS2Id: null },
      { citedTitle: "The Arena of Games", citedArxivId: null, citedS2Id: null },
    ];
    const out3 = matchReferenceCandidates(refs3, ["Chatbot Arena"]);
    expect(out3).toHaveLength(1);
    expect(out3[0].title).toContain("Chatbot");

    // 같은 서지가 여러 출처 논문의 refs로 겹쳐 와도 후보는 하나로 접는다
    const out4 = matchReferenceCandidates([refs[0], refs[0]], ["SQuAD"]);
    expect(out4).toHaveLength(1);
  });

  it("약어 채널: 정규화 표기(≥3자)가 제목 단어 이니셜의 연속 부분열이면 후보 — mmlu·glue 정례", () => {
    // 스펙 §4의 대표 예 그대로: "Measuring Massive Multitask Language Understanding" → mmlu.
    // 이니셜 "mmmlu"의 연속 부분열에 "mmlu"가 있다 — 토큰 포함 채널로는 절대 못 만나는 부류.
    const refs = [
      { citedTitle: "Measuring Massive Multitask Language Understanding", citedArxivId: "2009.03300", citedS2Id: null },
      { citedTitle: "Attention Is All You Need", citedArxivId: "1706.03762", citedS2Id: null },
    ];
    const out = matchReferenceCandidates(refs, ["mmlu"]);
    expect(out).toHaveLength(1);
    expect(out[0].paperUrl).toBe("https://arxiv.org/abs/2009.03300");

    const refs2 = [{ citedTitle: "General Language Understanding Evaluation for Broad Coverage", citedArxivId: null, citedS2Id: null }];
    expect(matchReferenceCandidates(refs2, ["GLUE", "glue"])).toHaveLength(1);
  });

  it("약어 채널 방어: 산재 이니셜(연속 아님)·3자 미만 표기는 불인정", () => {
    // "Abstract Reasoning over Concepts" 이니셜 = aroc — a·r·c가 있어도 연속이 아니면 불인정
    expect(
      matchReferenceCandidates([{ citedTitle: "Abstract Reasoning over Concepts", citedArxivId: null, citedS2Id: null }], ["arc"]),
    ).toEqual([]);
    // 2글자 약어는 이니셜 우연 일치가 흔해 채널 자체에서 배제 — "Question Answering Corpus" 이니셜 qac
    expect(
      matchReferenceCandidates([{ citedTitle: "Question Answering Corpus", citedArxivId: null, citedS2Id: null }], ["qa"]),
    ).toEqual([]);
  });

  it("명칭이 제목과 무관한 부류(GSM8K·HumanEval류)는 로컬 매칭 밖 — 웹검색 폴백(문서화)", () => {
    // 두 채널(토큰 포함·이니셜 약어) 어느 쪽으로도 닿지 않는 부류의 정직 고정 — 스펙 §4 "빠진 것만
    // 웹에서 보완"이 이 빈틈의 처방이다(로컬 증거는 후보 공급이지 완전성 약속이 아니다).
    expect(
      matchReferenceCandidates(
        [{ citedTitle: "Training Verifiers to Solve Math Word Problems", citedArxivId: "2110.14168", citedS2Id: null }],
        ["gsm8k", "gsm-8k"],
      ),
    ).toEqual([]);
    expect(
      matchReferenceCandidates(
        [{ citedTitle: "Evaluating Large Language Models Trained on Code", citedArxivId: "2107.03374", citedS2Id: null }],
        ["HumanEval", "human-eval"],
      ),
    ).toEqual([]);
  });

  it("매칭된 참고문헌의 arXiv id가 있으면 paper 후보 URL(https://arxiv.org/abs/<id>)을 만든다 — S2 id는 동반 재료", () => {
    const refs = [
      { citedTitle: "SQuAD: 100,000+ Questions for Machine Comprehension of Text", citedArxivId: "1606.05250", citedS2Id: "s2-squad" },
      { citedTitle: "SQuAD Reloaded Without Arxiv", citedArxivId: null, citedS2Id: null },
    ];
    const out = matchReferenceCandidates(refs, ["SQuAD"]);
    expect(out).toHaveLength(2);
    expect(out[0].arxivId).toBe("1606.05250");
    expect(out[0].paperUrl).toBe("https://arxiv.org/abs/1606.05250");
    expect(out[0].s2Id).toBe("s2-squad"); // 스펙 §4 "arXiv id·S2" — URL은 arXiv만(추측 URL 금지), S2는 프롬프트 재료
    // arXiv id 없는 매칭도 후보로 남는다(제목 자체가 프롬프트 재료) — URL만 null(추측 URL 금지)
    expect(out[1].arxivId).toBeNull();
    expect(out[1].paperUrl).toBeNull();
    expect(out[1].s2Id).toBeNull();
  });

  it("참고문헌 후보는 slug당 최대 5건 — 결정론 순서 유지(단일 범용어 토큰 과매칭 꼬리 방어)", () => {
    const refs = Array.from({ length: 7 }, (_, i) => ({
      citedTitle: `MATH Dataset Volume ${i + 1}`,
      citedArxivId: null,
      citedS2Id: null,
    }));
    const out = matchReferenceCandidates(refs, ["MATH"]);
    expect(out).toHaveLength(5);
    expect(out.map((c) => c.title)).toEqual(refs.slice(0, 5).map((r) => r.citedTitle));
  });
});
