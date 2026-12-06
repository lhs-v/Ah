// 노트 러너가 `claude -p`에 넘길 인자 조립(순수 함수). 실제 CLI를 부르면 구독을 소모하므로
// 배열 조립만 단위 테스트한다 — 러너의 판단 로직을 src로 빼는 같은 규율(llm-limit.ts와 같은 층).
// (같은 관례의 현행 사례는 src/jobs/scheduler.ts — 데몬의 판단 조각을 순수 모듈로 내린 자리다.)
//
// ⚠ 2026-09-19(인박스 여정 §8.1): `--output-format json`이 **모든 claude 호출에** 붙었다.
// 바이트 핀이 통째로 바뀐 것은 의도된 변경이다 — 봉투 `{ is_error, api_error_status, result }`를
// 읽어야 한도를 일반 실패와 가를 수 있고(그 전엔 429가 그냥 "Command failed"였다), 봉투를 푸는
// 것은 unwrapClaudeJson의 몫이다. 이 옵션은 조건부가 아니다: 조건부면 어떤 회차는 봉투가 오고
// 어떤 회차는 안 와서 파서가 두 형식을 늘 견뎌야 한다.
import { describe, it, expect } from "vitest";
import { buildClaudeArgs, parseClaudeEnvelope, unwrapClaudeJson, CLAUDE_JOB_SETTINGS } from "@/notes/claude-args";

// ⚠ 2026-12-04(사용자 "불필요한 툴 설명이나 지시문이나 들어갈 필요 없는 토큰들 있는지도 확인해주고"): 잡 호출은 덧붙는 맥락을
// 싣지 않는다 — MCP 서버(--strict-mcp-config에 --mcp-config 없음 = 하나도 안 띄움) · 스킬 · 세션 기록 · 허용하지 않은 기본 도구.
// 한 줄 질문에 모델이 받은 입력(실측): 빈 폴더 25,054 → 이 플래그 5,957 → 훅 끔 설정 파일까지 4,652 토큰. 바이트 핀이 통째로
// 바뀐 것은 의도된 변경이다.
const LEAN = ["--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"];
const NO_TOOLS = ["--tools", ""];

describe("buildClaudeArgs", () => {
  it("model·effort가 모두 null이면 봉투 · 잡 호출 고정 플래그 · 도구 없음뿐(모델·effort는 CLI 기본)", () => {
    expect(buildClaudeArgs(null, null)).toEqual(["-p", "--output-format", "json", ...LEAN, ...NO_TOOLS]);
  });

  it("model만 있으면 --model X", () => {
    expect(buildClaudeArgs("sonnet", null)).toEqual(["-p", "--output-format", "json", ...LEAN, "--model", "sonnet", ...NO_TOOLS]);
  });

  it("effort만 있으면 --effort Y", () => {
    expect(buildClaudeArgs(null, "high")).toEqual(["-p", "--output-format", "json", ...LEAN, "--effort", "high", ...NO_TOOLS]);
  });

  it("둘 다 있으면 model·effort 순으로 붙는다", () => {
    expect(buildClaudeArgs("opus", "max")).toEqual(["-p", "--output-format", "json", ...LEAN, "--model", "opus", "--effort", "max", ...NO_TOOLS]);
  });

  it("빈 문자열은 값 없음으로 취급 — 빈 플래그를 흘리지 않는다", () => {
    expect(buildClaudeArgs("", "")).toEqual(buildClaudeArgs(null, null));
  });

  it("-p는 항상 첫 인자", () => {
    expect(buildClaudeArgs("sonnet", "low")[0]).toBe("-p");
  });

  // allowedTools(벤치마크 엔티티 Task 5 — 검증기·벤치마크 절 보강의 WebSearch). 2026-12-04부터 기본 도구는 **허용한 것만** 싣는다
  // (--tools) — 종전엔 기본 도구 설명이 전부 실리고 --allowedTools는 "묻지 않고 쓸 것"만 정했다.
  describe("allowedTools", () => {
    it("allowedTools가 있으면 그 도구만 싣고(--tools) 묻지 않고 쓰게 한다(--allowedTools)", () => {
      expect(buildClaudeArgs("opus", "high", { allowedTools: ["WebSearch"] }))
        .toEqual(["-p", "--output-format", "json", ...LEAN, "--model", "opus", "--effort", "high", "--tools", "WebSearch", "--allowedTools", "WebSearch"]);
    });

    it("여러 도구는 쉼표로 잇는다 — win32 execCommand가 shell 경유라 공백 인자를 만들지 않는다", () => {
      expect(buildClaudeArgs(null, null, { allowedTools: ["WebSearch", "WebFetch"] }))
        .toEqual(["-p", "--output-format", "json", ...LEAN, "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch,WebFetch"]);
    });

    it("미지정·빈 옵션·빈 배열은 모두 도구 없음(--tools \"\")", () => {
      expect(buildClaudeArgs("sonnet", "low", undefined)).toEqual(buildClaudeArgs("sonnet", "low"));
      expect(buildClaudeArgs("sonnet", "low", {})).toEqual(buildClaudeArgs("sonnet", "low"));
      expect(buildClaudeArgs(null, null, { allowedTools: [] })).toEqual(["-p", "--output-format", "json", ...LEAN, ...NO_TOOLS]);
    });
  });

  // 훅(플러그인이 세션 시작에 싣는 글) 끄기는 명령줄 JSON이 아니라 **설정 파일 경로**로 넘긴다 — win32 셸 경유는 인자 속 큰따옴표를
  // 벗겨 JSON을 깨뜨린다. 파일은 실행 쪽(llm-exec)이 CLAUDE_JOB_SETTINGS로 만든다.
  describe("settingsFile", () => {
    it("설정 파일이 있으면 고정 플래그 뒤에 --settings <경로>", () => {
      expect(buildClaudeArgs("sonnet", null, { settingsFile: "/tmp/ah-llm/claude-settings.json" }))
        .toEqual(["-p", "--output-format", "json", ...LEAN, "--settings", "/tmp/ah-llm/claude-settings.json", "--model", "sonnet", ...NO_TOOLS]);
    });

    it("없거나 null·빈 문자열이면 --settings를 붙이지 않는다", () => {
      expect(buildClaudeArgs(null, null, { settingsFile: null })).toEqual(buildClaudeArgs(null, null));
      expect(buildClaudeArgs(null, null, { settingsFile: "" })).toEqual(buildClaudeArgs(null, null));
    });

    it("잡 호출 설정은 훅 끄기 하나다(개인 설정의 모델·effort·언어는 그대로 따른다)", () => {
      expect(CLAUDE_JOB_SETTINGS).toEqual({ disableAllHooks: true });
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

/**
 * 봉투 판정은 한 자리다(2026-12-06 · 호출 종류 설계 §8) — 본문 · 오류 신호를 푸는 unwrapClaudeJson과 사용량 · 답한 모델을 읽는 parseClaudeUsage(jobs/call-usage.ts)가 같은 판정을 쓴다.
 * 두 곳이 따로 "이 JSON이 봉투인가"를 정하면 한쪽만 답 JSON을 봉투로 읽는다 — 이 리포의 LLM 답은 전부 JSON 객체이고 일부는 `usage` 키를 가진다(저자 · 기관 절 usage).
 */
describe("parseClaudeEnvelope", () => {
  it("봉투 키(result · is_error · api_error_status) 중 하나라도 있는 JSON 객체만 봉투다 — 그 객체를 그대로 준다", () => {
    expect(parseClaudeEnvelope(JSON.stringify({ result: "본문", usage: { input_tokens: 1 } }))).toEqual({ result: "본문", usage: { input_tokens: 1 } });
    expect(parseClaudeEnvelope(JSON.stringify({ is_error: true }))).toEqual({ is_error: true });
    expect(parseClaudeEnvelope(JSON.stringify({ api_error_status: 429 }))).toEqual({ api_error_status: 429 });
  });

  it("JSON이 아니거나 · 객체가 아니거나 · 봉투 키가 없으면 null — 노트 JSON 같은 답을 봉투로 착각하지 않는다", () => {
    for (const raw of ["## 노트\n본문", "", "[1,2]", '"그냥 문자열"', "7", "null", '{"summary":"한 줄","usage":{"input_tokens":5,"output_tokens":5}}']) {
      expect(parseClaudeEnvelope(raw), raw).toBeNull();
    }
  });
});
