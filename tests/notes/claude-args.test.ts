// 노트 러너가 `claude -p`에 넘길 인자 조립(순수 함수). 실제 CLI를 부르면 구독을 소모하므로
// 배열 조립만 단위 테스트한다 — 러너의 판단 로직을 src로 빼는 같은 규율(llm-limit.ts와 같은 층).
// (전에 이 자리가 예로 들던 note-run-guard.ts는 T9가 폐지한다 — 사라질 파일을 근거로 적지 않는다.)
//
// ⚠ 2026-09-19(인박스 여정 §8.1): `--output-format json`이 **모든 claude 호출에** 붙었다.
// 바이트 핀이 통째로 바뀐 것은 의도된 변경이다 — 봉투 `{ is_error, api_error_status, result }`를
// 읽어야 한도를 일반 실패와 가를 수 있고(그 전엔 429가 그냥 "Command failed"였다), 봉투를 푸는
// 것은 unwrapClaudeJson의 몫이다. 이 옵션은 조건부가 아니다: 조건부면 어떤 회차는 봉투가 오고
// 어떤 회차는 안 와서 파서가 두 형식을 늘 견뎌야 한다.
import { describe, it, expect } from "vitest";
import { buildClaudeArgs, unwrapClaudeJson } from "@/notes/claude-args";

describe("buildClaudeArgs", () => {
  it("model·effort가 모두 null이면 -p만 — effort 도입 전과 완전히 동일한 호출", () => {
    expect(buildClaudeArgs(null, null)).toEqual(["-p", "--output-format", "json"]);
  });

  it("model만 있으면 -p --model X", () => {
    expect(buildClaudeArgs("sonnet", null)).toEqual(["-p", "--output-format", "json", "--model", "sonnet"]);
  });

  it("effort만 있으면 -p --effort Y", () => {
    expect(buildClaudeArgs(null, "high")).toEqual(["-p", "--output-format", "json", "--effort", "high"]);
  });

  it("둘 다 있으면 -p 뒤에 model·effort 순으로 붙는다", () => {
    expect(buildClaudeArgs("opus", "max")).toEqual(["-p", "--output-format", "json", "--model", "opus", "--effort", "max"]);
  });

  it("빈 문자열은 값 없음으로 취급 — 빈 플래그를 흘리지 않는다", () => {
    expect(buildClaudeArgs("", "")).toEqual(["-p", "--output-format", "json"]);
  });

  it("-p는 항상 첫 인자", () => {
    expect(buildClaudeArgs("sonnet", "low")[0]).toBe("-p");
  });

  // allowedTools(벤치마크 엔티티 Task 5) — Pass D benchmark 종만 WebSearch를 허용한다. 계약의 핵심은
  // **미지정 시 기존과 바이트 동일**이다: 이 옵션 도입이 개념·분야·Pass A/B의 기존 호출을 한 글자도
  // 바꾸지 않아야 한다(바뀌면 그 호출들의 CLI 동작이 조용히 달라진다).
  describe("allowedTools", () => {
    it("allowedTools가 있으면 --allowedTools를 붙인다", () => {
      expect(buildClaudeArgs("opus", "high", { allowedTools: ["WebSearch"] }))
        .toEqual(["-p", "--output-format", "json", "--model", "opus", "--effort", "high", "--allowedTools", "WebSearch"]);
    });

    it("여러 도구는 쉼표로 잇는다 — win32 execCommand가 shell 경유라 공백 인자를 만들지 않는다", () => {
      expect(buildClaudeArgs(null, null, { allowedTools: ["WebSearch", "WebFetch"] }))
        .toEqual(["-p", "--output-format", "json", "--allowedTools", "WebSearch,WebFetch"]);
    });

    it("🔴 미지정·빈 옵션·빈 배열은 기존 조립과 바이트 동일(기존 호출 불변 계약)", () => {
      expect(buildClaudeArgs("sonnet", "low", undefined)).toEqual(buildClaudeArgs("sonnet", "low"));
      expect(buildClaudeArgs("sonnet", "low", {})).toEqual(["-p", "--output-format", "json", "--model", "sonnet", "--effort", "low"]);
      expect(buildClaudeArgs(null, null, { allowedTools: [] })).toEqual(["-p", "--output-format", "json"]);
    });
  });
});

/**
 * claude 봉투 풀기(§8.1). `--output-format json`을 붙인 대가로 **모든 응답이 한 겹 싸여 온다** —
 * 그 겹을 여기서 벗겨 기존 파서(parseNoteOutput·parseSuggestOutput 등)에 옛날과 같은 텍스트를 준다.
 * 파싱 실패 시 raw를 그대로 돌려주는 것이 계약의 절반이다: 구 형식(봉투 없음)으로 돌아온 응답과
 * codex 응답이 같은 함수를 지나가도 안전해야 한다(옵션이 안 먹는 CLI 버전·수동 실행 산출물).
 */
describe("unwrapClaudeJson", () => {
  it("봉투를 풀어 result·is_error·api_error_status를 준다", () => {
    const raw = JSON.stringify({ type: "result", is_error: false, result: "## 노트\n본문", session_id: "s" });
    expect(unwrapClaudeJson(raw)).toEqual({ text: "## 노트\n본문", isError: false, apiErrorStatus: null });
  });

  it("is_error·api_error_status를 그대로 싣는다(한도 판정의 재료)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 429, result: "Claude AI usage limit reached|1788310000" });
    expect(unwrapClaudeJson(raw)).toEqual({
      text: "Claude AI usage limit reached|1788310000", isError: true, apiErrorStatus: 429,
    });
  });

  it("api_error_status가 문자열로 와도 숫자로 읽는다(봉투 표기가 버전마다 흔들린다)", () => {
    expect(unwrapClaudeJson(JSON.stringify({ is_error: true, api_error_status: "429" })).apiErrorStatus).toBe(429);
  });

  it("result가 없으면 빈 문자열 — 봉투는 왔는데 본문이 없는 회차(파서의 빈손 착지로 간다)", () => {
    expect(unwrapClaudeJson(JSON.stringify({ is_error: false }))).toEqual({ text: "", isError: false, apiErrorStatus: null });
  });

  it("🔴 JSON이 아니면 raw 그대로(구 형식 호환) — 옵션이 안 먹는 CLI·codex 응답이 같은 함수를 지난다", () => {
    expect(unwrapClaudeJson("## 노트\n본문")).toEqual({ text: "## 노트\n본문", isError: false, apiErrorStatus: null });
    expect(unwrapClaudeJson("")).toEqual({ text: "", isError: false, apiErrorStatus: null });
  });

  it("JSON이지만 객체가 아니면(배열·숫자·문자열) raw 그대로 — 봉투로 착각해 본문을 지우지 않는다", () => {
    expect(unwrapClaudeJson("[1,2]")).toEqual({ text: "[1,2]", isError: false, apiErrorStatus: null });
    expect(unwrapClaudeJson('"그냥 문자열"')).toEqual({ text: '"그냥 문자열"', isError: false, apiErrorStatus: null });
  });

  /**
   * 🔴 **봉투 판정은 객체라는 사실만으로 서면 안 된다**(리뷰 실측). 이 리포의 LLM 응답은 **전부
   * JSON 객체**다(노트·연결 제안·절 보강·검증 — parseNoteOutput 계열이 그 객체를 읽는다). 봉투 키가
   * 하나도 없는 객체를 봉투로 보면 `result`가 없어 text가 ""가 되고, 멀쩡한 노트 한 편이 빈손으로
   * 지워진 채 "빈 응답" 폴백까지 낭비된다(옵션이 안 먹는 CLI 버전·수동 산출물·codex 응답 경로).
   * 그래서 판정은 `result`·`is_error`·`api_error_status` 중 **하나라도 있을 때만** 봉투다.
   */
  it("🔴 봉투 키가 없는 JSON 객체는 원문 그대로 — 노트 JSON이 빈 문자열로 지워지면 안 된다", () => {
    const raw = '{"summary":"한 줄 요약","sections":[]}';
    expect(unwrapClaudeJson(raw)).toEqual({ text: raw, isError: false, apiErrorStatus: null });
  });

  it("봉투 키가 하나라도 있으면 봉투로 읽는다(is_error만 온 회차·result만 온 회차)", () => {
    expect(unwrapClaudeJson(JSON.stringify({ result: "본문" })))
      .toEqual({ text: "본문", isError: false, apiErrorStatus: null });
    expect(unwrapClaudeJson(JSON.stringify({ is_error: true })))
      .toEqual({ text: "", isError: true, apiErrorStatus: null });
  });
});
