// 로컬 증거 — 범용 조각(검증 라인 스펙 §4 — 결정론·LLM 무관): 원문 표기 창 URL 추출.
// 순수 함수라 DB 없이 검증한다(createTestDb 불요).
// E-Task 3 갱신 근거: 벤치마크 형상(호스트 kind 선분류·참고문헌 매칭)이 benchmark/local-evidence.ts로
// 이사하며 extractFootnoteUrls는 URL 문자열 목록을 반환한다 — kind 선분류·matchReferenceCandidates의
// 단언은 tests/verify/benchmark-local-evidence.test.ts로 같이 이사했다(단언 내용은 바이트 보존).
import { describe, it, expect } from "vitest";
import { extractFootnoteUrls, FOOTNOTE_WINDOW_CHARS } from "@/verify/local-evidence";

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
    expect(out).toEqual(["https://github.com/openai/human-eval"]);
  });

  it("창 경계에 걸친 URL은 반토막 없이 전체를 돌려준다 — 전체 스캔 스팬 계약", () => {
    // 명칭 뒤 ~781자에서 시작해 창 끝(+809)을 한참 넘겨 끝나는 긴 URL. "창 조각을 잘라 그 안에서
    // 재검색"하는 구현이면 경계에서 잘린 접두(살아있는 200일 수 있는 오답)가 나온다 — 전체 일치 단언이
    // 그 뮤턴트를 죽인다. URL에는 표기가 안 들어 있어(창이 URL 위에서 따로 열리지 않아) 경계만 시험된다.
    const url = "https://github.com/openai/code-eval-benchmark/tree/main/" + "a".repeat(120);
    const text = "HumanEval " + "y".repeat(770) + " " + url + " " + PAD;
    const out = extractFootnoteUrls(text, ["HumanEval", "human-eval"]);
    expect(out).toEqual([url]);
  });

  it("표기 매칭은 대소문자 무시 — slug 'mmlu'로도 원문 'MMLU'의 창이 열린다", () => {
    const text = PAD + " 우리는 MMLU에서 평가한다: https://github.com/hendrycks/test 참조 " + PAD;
    const out = extractFootnoteUrls(text, ["mmlu"]);
    expect(out).toEqual(["https://github.com/hendrycks/test"]);
  });

  it("표기 창은 단어 경계에서만 열린다 — search·architecture 안의 arc는 불인정", () => {
    // 영숫자가 양옆에 붙은 부분문자열 일치는 다른 단어의 안이다(오탐 창 방지). 비라틴 문자(한국어
    // 조사 등)는 경계로 인정 — 위 "MMLU에서" 테스트가 그 반례 고정이다.
    const text = "we search the corpus and study architecture at https://example.com/found near";
    expect(extractFootnoteUrls(text, ["arc"])).toEqual([]);
    const text2 = "the ARC benchmark results: https://example.com/reasoning-page here";
    expect(extractFootnoteUrls(text2, ["arc"])).toEqual([
      "https://example.com/reasoning-page",
    ]);
  });

  it("URL 꼬리 구두점(각주 관례 '.'·')')을 떼고, 중복 URL은 접는다", () => {
    const text =
      "HumanEval 각주: https://github.com/openai/human-eval. 다시 (https://github.com/openai/human-eval), " +
      "그리고 https://github.com/openai/human-eval 마지막으로 위키 https://en.wikipedia.org/wiki/HumanEval_(benchmark) 참고.";
    const out = extractFootnoteUrls(text, ["HumanEval"]);
    // 꼬리 '.'·'),'는 떼되, URL 안에서 괄호가 짝을 이룬 wiki류의 ')'는 살린다(짝 없는 닫는 괄호만 각주 구두점).
    expect(out).toEqual([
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
