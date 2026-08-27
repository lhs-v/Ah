// 벤치마크 형상의 로컬 증거(검증 라인 스펙 §4) — 호스트 kind 선분류·참고문헌 제목 매칭.
// 순수 함수라 DB 없이 검증한다(createTestDb 불요).
// E-Task 3 갱신 근거: src/verify/local-evidence.ts의 벤치마크 절반이 benchmark/local-evidence.ts로
// 이사하며 단언도 tests/verify/local-evidence.test.ts에서 같이 옮겨 왔다(단언 내용은 바이트 보존 —
// kind 선분류 단언만 새 입구 extractBenchmarkFootnoteUrls를 문다).
import { describe, it, expect } from "vitest";
import {
  extractBenchmarkFootnoteUrls,
  matchReferenceCandidates,
} from "@/verify/benchmark/local-evidence";

describe("extractBenchmarkFootnoteUrls — 각주 URL의 kind 선분류(범용 추출 + 벤치마크 형상)", () => {
  it("호스트로 kind 선분류: huggingface.co→hf·github.com→github·arxiv.org/doi.org→paper·그 외→official", () => {
    const text =
      "MMLU 자료: https://huggingface.co/datasets/cais/mmlu 그리고 https://github.com/hendrycks/test " +
      "그리고 https://arxiv.org/abs/2009.03300 그리고 https://doi.org/10.18653/v1/x " +
      "그리고 https://crfm.stanford.edu/helm/mmlu 까지";
    const out = extractBenchmarkFootnoteUrls(text, ["MMLU"]);
    expect(out.map((c) => c.kind)).toEqual(["hf", "github", "paper", "paper", "official"]);
    // 합성 계약: url·순서는 범용 추출(extractFootnoteUrls) 그대로 — 여기는 kind만 얹는다.
    expect(out.map((c) => c.url)).toEqual([
      "https://huggingface.co/datasets/cais/mmlu",
      "https://github.com/hendrycks/test",
      "https://arxiv.org/abs/2009.03300",
      "https://doi.org/10.18653/v1/x",
      "https://crfm.stanford.edu/helm/mmlu",
    ]);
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
