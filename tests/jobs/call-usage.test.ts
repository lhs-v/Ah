/**
 * 호출마다 토큰 · 웹 검색 수를 CLI 출력에서 읽는 순수 부분(호출 종류 설계 §8) — codex `--json` 사건 줄 · claude 봉투. 두 CLI는 실제로 부르지 않는다:
 * 실측한 사건 줄 · 봉투 모양을 문자열로 만들어 넘긴다(구독 한도를 쓰지 않는다).
 *
 * 핀하는 것:
 *   ① 낱말 하나는 뜻 하나 — 칸의 뜻은 공급자가 달라도 같다(정본은 kind-tally.ts 머리 — 여기는 두 CLI의 칸이 그 뜻으로 옮겨졌는지를 수로 핀한다)
 *   ② 못 읽은 것은 null — 0을 지어내지 않는다(사용량 칸이 없거나 이름이 바뀐 CLI · 끝나지 않은 턴)
 *   ③ codex 사건 줄: 턴이 여럿이면 합하고 · 웹 검색은 끝난 항목만 세고 · 깨진 줄은 건너뛰고 · 마지막 agent_message와 오류 글(error · turn.failed — 같은 글은 한 번만)을 따로 낸다
 *   ④ claude 봉투: 봉투일 때만 읽고 · 토큰 · 웹 검색은 modelUsage의 모든 모델 칸을 더한다(맨 위 usage는 주 모델만 싣고 웹 검색은 다른 모델의 하위 호출이라 modelUsage에만 잡힌다 — 2026-12-06 실측)
 *      · 답한 모델은 modelUsage에서 입력 · 출력 수가 맨 위 usage와 같은 유일한 키(주 모델 — 하위 호출 모델의 출력이 더 커도 그가 이기지 않는다)
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { codexEventReason, parseAgyEnvelope, parseClaudeUsage, parseCodexEvents, reasonLine } from "@/jobs/call-usage";

/** 2026-12-06 실측 봉투 — 운영 인자 그대로(--model sonnet --effort low --tools WebSearch --allowedTools WebSearch) 한 번 부른 claude의 봉투 칸(tests/fixtures/claude/websearch-envelope-2026-12-06.json).
 *  맨 위 usage = 주 모델(sonnet)만(입력 4 · 캐시 읽기 7040 · 캐시 쓰기 5423 · 출력 131 · 웹 검색 0). 웹 검색은 하위 호출 모델(haiku: 입력 11646 · 출력 470 · 생각 177 · 웹 검색 1)이 해서 modelUsage에만 있다. */
const PROBE = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/claude/websearch-envelope-2026-12-06.json"), "utf8")) as Record<string, any>;
/** 봉투의 modelUsage만 바꾼 봉투 — 맨 위 usage는 실측 그대로(주 모델 입력 4 · 출력 131). */
const withModels = (modelUsage: unknown, over: Record<string, unknown> = {}) => JSON.stringify({ ...PROBE, modelUsage, ...over });
const SONNET = PROBE.modelUsage["claude-sonnet-5-5"];
const HAIKU = PROBE.modelUsage["claude-haiku-5-5"];

const ev = (type: string, rest: Record<string, unknown> = {}) => JSON.stringify({ type, ...rest });
const turn = (u: Record<string, number>) => ev("turn.completed", { usage: u });
const message = (text: string) => ev("item.completed", { item: { id: "i", type: "agent_message", text } });
const search = () => ev("item.completed", { item: { id: "s", type: "web_search", query: "q" } });
const TURN = { input_tokens: 10, cached_input_tokens: 4, output_tokens: 3, reasoning_output_tokens: 1 };

describe("parseCodexEvents — usage", () => {
  it("두 턴을 합하고 웹 검색을 센다 · 깨진 줄은 건너뛴다", () => {
    const out = [ev("turn.completed", { usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10, reasoning_output_tokens: 5 } }),
      ev("item.completed", { item: { type: "web_search" } }), "{not json",
      ev("turn.completed", { usage: { input_tokens: 50, cached_input_tokens: 0, output_tokens: 7, reasoning_output_tokens: 0 } })].join("\n");
    expect(parseCodexEvents(out).usage).toEqual({ input: 150, cached: 40, cacheWrite: 0, output: 17, reasoning: 5, webSearch: 1 });
  });

  it("웹 검색은 끝난 항목(item.completed)만 센다 — 시작 사건 · 다른 종류의 항목은 안 센다", () => {
    const out = [
      ev("item.started", { item: { type: "web_search" } }), search(), search(),
      ev("item.completed", { item: { type: "reasoning", text: "web_search를 해 보자" } }), ev("item.completed", { item: { type: "command_execution" } }),
      ev("item.completed", {}), ev("item.completed", { item: "web_search" }),
      turn(TURN),
    ].join("\n");
    expect(parseCodexEvents(out).usage).toMatchObject({ webSearch: 2 });
  });

  it("사용량이 없으면 null — 사건 줄이 비었거나 · 턴이 끝나지 않았거나 · 칸 이름이 다르다(0을 지어내지 않는다)", () => {
    expect(parseCodexEvents("").usage).toBeNull();
    expect(parseCodexEvents("\n\n").usage).toBeNull();
    // 웹 검색이 있어도 토큰을 못 읽었으면 한 덩어리로 null(토큰만 0으로 채우지 않는다)
    expect(parseCodexEvents([ev("thread.started", { thread_id: "t" }), search(), message("답")].join("\n")).usage).toBeNull();
    expect(parseCodexEvents(ev("turn.completed", {})).usage).toBeNull();
    expect(parseCodexEvents(ev("turn.completed", { usage: { prompt_tokens: 10, completion_tokens: 3 } })).usage).toBeNull();
    // 입력 · 출력 칸 중 하나라도 없거나 수가 아니면 못 읽은 것이다
    expect(parseCodexEvents(turn({ input_tokens: 10 })).usage).toBeNull();
    expect(parseCodexEvents(ev("turn.completed", { usage: { input_tokens: "10", output_tokens: 3 } })).usage).toBeNull();
    expect(parseCodexEvents(turn({ input_tokens: -1, output_tokens: 3 })).usage).toBeNull();
  });

  it("못 읽은 턴은 건너뛰고 읽은 턴만 합한다", () => {
    const out = [turn(TURN), ev("turn.completed", { usage: { input_tokens: "x" } }), turn({ input_tokens: 1, output_tokens: 1 })].join("\n");
    expect(parseCodexEvents(out).usage).toEqual({ input: 11, cached: 4, cacheWrite: 0, output: 4, reasoning: 1, webSearch: 0 });
  });

  it("옛 codex는 추론 · 캐시 칸이 없다 — 0으로 읽는다(입력 · 출력만 있으면 읽힌 것이다)", () => {
    expect(parseCodexEvents(turn({ input_tokens: 10, output_tokens: 3 })).usage).toEqual({ input: 10, cached: 0, cacheWrite: 0, output: 3, reasoning: 0, webSearch: 0 });
  });

  it("CRLF · 빈 줄 · 객체가 아닌 JSON 줄(배열 · 숫자 · 문자열) · type이 없는 객체는 건너뛴다", () => {
    const out = ["", `${turn(TURN)}\r`, "[1,2]", "7", '"turn.completed"', '{"usage":{"input_tokens":999,"output_tokens":999}}', "WARNING: 배너"].join("\r\n");
    expect(parseCodexEvents(out).usage).toEqual({ input: 10, cached: 4, cacheWrite: 0, output: 3, reasoning: 1, webSearch: 0 });
  });
});

describe("parseCodexEvents — 답 글 · 오류 글", () => {
  it("답 글은 마지막 agent_message다 · 없으면 null", () => {
    expect(parseCodexEvents([message("첫째"), search(), message("마지막"), turn(TURN)].join("\n")).agentMessage).toBe("마지막");
    expect(parseCodexEvents([search(), turn(TURN)].join("\n")).agentMessage).toBeNull();
    expect(parseCodexEvents("").agentMessage).toBeNull();
    // 글이 문자열이 아닌 항목은 답이 아니다
    expect(parseCodexEvents([message("답"), ev("item.completed", { item: { type: "agent_message", text: 7 } })].join("\n")).agentMessage).toBe("답");
  });

  it("오류 글은 error 사건의 message와 turn.failed 사건의 error.message뿐이다 — 답 글 · 다른 항목의 글은 안 든다", () => {
    const out = [
      message("rate limit 문서를 요약"), ev("item.completed", { item: { type: "error", message: "항목 오류" } }),
      ev("error", { message: "You've hit your usage limit" }), ev("turn.failed", { error: { message: "usage limit reached" } }),
      ev("error", {}), ev("turn.failed", { error: "문자열" }), ev("turn.failed", {}),
    ].join("\n");
    expect(parseCodexEvents(out).errors).toEqual(["You've hit your usage limit", "usage limit reached"]);
    expect(parseCodexEvents(message("답")).errors).toEqual([]);
  });

  // codex는 치명적 오류를 error 사건으로 알리고 이어서 turn.failed 사건에 같은 글을 되풀이한다 — 실패 사유 한 줄(llm-call · ops/job-runs)이 같은 글을 두 번 싣지 않게 한 번만 낸다(처음 나온 차례 그대로).
  it("같은 오류 글은 한 번만 — error와 turn.failed가 되풀이해도 · 차례는 처음 나온 대로", () => {
    const out = [
      ev("error", { message: "stream disconnected" }), ev("error", { message: "quota" }),
      ev("turn.failed", { error: { message: "stream disconnected" } }), ev("turn.failed", { error: { message: "  quota  " } }),
    ].join("\n");
    expect(parseCodexEvents(out).errors).toEqual(["stream disconnected", "quota"]);
  });
});

// 실패 사유 한 줄(최종 검토 2026-12-06 M-5) — llm-call.ts primaryFailureReason(폴백 로그)과 ops/job-runs.ts formatExecFailure(실행 이력)가 오류 사건의 글을 같은 한 줄로 읽는다.
// 예전엔 둘이 각자 oneLine과 parseCodexEvents(…).errors.join을 되풀이했다 — 한 줄 만드는 규칙은 여기 한 곳이고, 우선순위(사건 → stderr → 꼬리)는 부르는 쪽이 같은 차례로 읽는다.
describe("실패 사유 한 줄 — reasonLine · codexEventReason", () => {
  it("reasonLine — 앞뒤 공백을 떼고 줄바꿈(곁의 공백 · CRLF 포함)을 ' | '로 잇는다 · 한 줄이면 그대로 · 빈 글은 빈 글", () => {
    expect(reasonLine("  auth expired\nline2\r\n  line3 \n")).toBe("auth expired | line2 | line3");
    expect(reasonLine("한 줄")).toBe("한 줄");
    expect(reasonLine(" \n ")).toBe("");
    expect(reasonLine("")).toBe("");
  });

  it("codexEventReason — 오류 사건의 글을 한 줄로: 같은 글은 한 번만 · 서로 다르면 차례대로 ' | '", () => {
    const same = [ev("error", { message: "stream disconnected" }), ev("turn.failed", { error: { message: "stream disconnected" } })].join("\n");
    expect(codexEventReason(same)).toBe("stream disconnected");
    const two = [ev("error", { message: "Reconnecting... 1/5" }), ev("turn.failed", { error: { message: "quota exceeded" } })].join("\n");
    expect(codexEventReason(two)).toBe("Reconnecting... 1/5 | quota exceeded");
  });

  it("codexEventReason — 오류 사건이 없으면 빈 글: 답 글 · 깨진 줄 · 사건 줄이 아닌 글(stderr 배너 · claude 봉투)은 사유가 아니다", () => {
    expect(codexEventReason("")).toBe("");
    expect(codexEventReason([message("rate limit 문서를 요약"), turn(TURN)].join("\n"))).toBe("");
    expect(codexEventReason("Reading prompt from stdin...\nWARNING: banner\n{깨진")).toBe("");
    expect(codexEventReason(JSON.stringify({ type: "result", is_error: true, result: "You've hit your limit" }))).toBe("");
  });
});

// claude 봉투(호출 종류 설계 §8) — 토큰 · 웹 검색의 출처는 맨 위 usage가 아니라 modelUsage의 **모든 모델 칸의 합**이다(2026-12-06 실측 봉투 PROBE가 근거):
// 맨 위 usage는 주 모델만 싣고 웹 검색 수가 0이다. 웹 검색은 다른 모델(haiku)의 하위 호출이라 modelUsage에만 잡힌다.
describe("parseClaudeUsage", () => {
  it("2026-12-06 실측 봉투(웹 검색 한 번) — modelUsage 전체를 더한다: 웹 검색 1 · 입력 4+7040+5423+11646 · 출력 131+470 · 생각 177", () => {
    const r = parseClaudeUsage(JSON.stringify(PROBE));
    expect(r.usage).toEqual({
      input: 4 + 7040 + 5423 + 11646, // 주 모델(sonnet: 입력 4 · 캐시 읽기 7040 · 캐시 쓰기 5423) + 하위 호출 모델(haiku: 입력 11646)
      cached: 7040, cacheWrite: 5423,
      output: 131 + 470, reasoning: 177, // 생각 토큰은 haiku의 것(출력의 일부)
      webSearch: 1, // 맨 위 server_tool_use.web_search_requests는 0 — haiku 하위 호출의 1이 modelUsage에만 있다
    });
    expect(r.answeredId).toBe("claude-sonnet-5-5"); // haiku의 출력(470)이 sonnet(131)보다 커도 답한 모델은 주 모델이다
  });

  it("맨 위 usage는 토큰의 출처가 아니다 — 실측 봉투에서 맨 위 usage의 웹 검색 수는 0이고 그 값을 읽지 않는다", () => {
    expect(PROBE.usage.server_tool_use.web_search_requests).toBe(0);
    expect(parseClaudeUsage(JSON.stringify(PROBE)).usage?.webSearch).toBe(1);
    // 맨 위 usage의 수를 바꿔도 사용량은 그대로(주 모델 식별에만 쓴다)
    const noise = { ...PROBE.usage, cache_read_input_tokens: 1, cache_creation_input_tokens: 2, server_tool_use: { web_search_requests: 9 } };
    expect(parseClaudeUsage(withModels(PROBE.modelUsage, { usage: noise })).usage).toEqual(parseClaudeUsage(JSON.stringify(PROBE)).usage);
  });

  it("modelUsage가 없으면 사용량 null — 맨 위 usage가 있어도 지어내지 않는다(기록 없음 · 답한 모델도 null)", () => {
    const none = { usage: null, answeredId: null };
    const { modelUsage: _models, ...noModels } = PROBE;
    expect(parseClaudeUsage(JSON.stringify(noModels))).toEqual(none);
    for (const modelUsage of [null, "x", [], 7, {}]) expect(parseClaudeUsage(withModels(modelUsage)), JSON.stringify(modelUsage)).toEqual(none);
    expect(parseClaudeUsage(JSON.stringify({ result: "x" }))).toEqual(none);
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 9, output_tokens: 3 } }))).toEqual(none);
  });

  it("웹 검색이 없는 호출(주 모델 하나) — 맨 위 usage와 같은 수가 나오고 웹 검색은 0 · 생각은 0이다", () => {
    expect(parseClaudeUsage(withModels({ "claude-sonnet-5-5": SONNET }))).toEqual({
      usage: { input: 4 + 7040 + 5423, cached: 7040, cacheWrite: 5423, output: 131, reasoning: 0, webSearch: 0 },
      answeredId: "claude-sonnet-5-5",
    });
  });

  it("모델 칸이 입력 · 출력 토큰을 못 읽으면 건너뛴다 — 읽은 칸만 더하고 읽은 칸이 하나도 없으면 null", () => {
    const top = { input_tokens: 1, output_tokens: 1 };
    const mu = (m: unknown) => JSON.stringify({ result: "x", usage: top, modelUsage: m });
    expect(parseClaudeUsage(mu({ a: { inputTokens: 1, outputTokens: 1 }, b: { inputTokens: "7", outputTokens: 2 }, c: null, d: [], e: { outputTokens: 4 } })).usage)
      .toEqual({ input: 1, cached: 0, cacheWrite: 0, output: 1, reasoning: 0, webSearch: 0 });
    for (const bad of [{ a: {} }, { a: { inputTokens: 5 } }, { a: { outputTokens: 5 } }, { a: { inputTokens: -1, outputTokens: 2 } }, { a: "x", b: null }]) {
      expect(parseClaudeUsage(mu(bad)).usage, JSON.stringify(bad)).toBeNull();
    }
  });

  it("캐시 · 생각 · 웹 검색 칸이 없으면 0이다 — 그 칸을 안 쓴 모델이다(입력 · 출력은 있다)", () => {
    expect(parseClaudeUsage(JSON.stringify({ result: "x", modelUsage: { a: { inputTokens: 7, outputTokens: 2 } } })).usage)
      .toEqual({ input: 7, cached: 0, cacheWrite: 0, output: 2, reasoning: 0, webSearch: 0 });
    expect(parseClaudeUsage(JSON.stringify({ result: "x", modelUsage: { a: { inputTokens: 7, outputTokens: 2, thinkingTokens: "3", webSearchRequests: null, cacheReadInputTokens: -4 } } })).usage)
      .toEqual({ input: 7, cached: 0, cacheWrite: 0, output: 2, reasoning: 0, webSearch: 0 });
  });

  it("답한 모델 — 입력 · 출력 수가 맨 위 usage와 같은 유일한 키(주 모델)다 · 키 순서와 무관", () => {
    expect(parseClaudeUsage(withModels({ "claude-haiku-5-5": HAIKU, "claude-sonnet-5-5": SONNET })).answeredId).toBe("claude-sonnet-5-5");
    expect(parseClaudeUsage(withModels({ "claude-sonnet-5-5": SONNET, "claude-haiku-5-5": HAIKU })).answeredId).toBe("claude-sonnet-5-5");
    // 별칭이 다른 모델로 옮겨 가도 키만 바뀐다 — 수가 맞는 키가 답한 모델이다
    expect(parseClaudeUsage(withModels({ "claude-sonnet-5-6": SONNET, "claude-haiku-5-5": HAIKU })).answeredId).toBe("claude-sonnet-5-6");
  });

  it("답한 모델 — 수가 맞는 키가 없거나 둘 이상이면 null(어느 쪽인지 지어내지 않는다) · 맨 위 usage의 수를 못 읽어도 null · 사용량은 그대로 읽는다", () => {
    const both = parseClaudeUsage(withModels({ a: SONNET, b: SONNET }));
    expect(both.answeredId).toBeNull();
    expect(both.usage).toMatchObject({ output: 262 });
    expect(parseClaudeUsage(withModels({ "claude-haiku-5-5": HAIKU })).answeredId).toBeNull(); // 하위 호출 모델뿐 — 주 모델 칸이 없다
    expect(parseClaudeUsage(withModels(PROBE.modelUsage, { usage: { ...PROBE.usage, input_tokens: 5 } })).answeredId).toBeNull(); // 입력만 달라도 같은 모델이 아니다
    expect(parseClaudeUsage(withModels(PROBE.modelUsage, { usage: { ...PROBE.usage, output_tokens: 130 } })).answeredId).toBeNull();
    for (const usage of [undefined, null, {}, { input_tokens: 4 }, { input_tokens: "4", output_tokens: "131" }, [4, 131]]) {
      const r = parseClaudeUsage(withModels(PROBE.modelUsage, { usage }));
      expect(r.answeredId, JSON.stringify(usage)).toBeNull();
      expect(r.usage, JSON.stringify(usage)).toMatchObject({ webSearch: 1, output: 601 });
    }
  });

  it("값(달러)은 읽지 않는다 — 봉투에 costUSD가 있어도 사용량은 정해진 여섯 칸뿐이다", () => {
    expect(SONNET.costUSD).toBeGreaterThan(0); // 실측 봉투에는 모델마다 비용 칸이 실려 온다
    const r = parseClaudeUsage(JSON.stringify(PROBE));
    expect(Object.keys(r.usage!).sort()).toEqual(["cacheWrite", "cached", "input", "output", "reasoning", "webSearch"]);
    expect(JSON.stringify(r)).not.toMatch(/cost/i);
  });

  it("봉투가 아니면 읽지 않는다 — JSON이 아니거나 · 객체가 아니거나 · 봉투 키가 없는 객체(답 JSON에 usage · modelUsage 키가 있어도)", () => {
    const none = { usage: null, answeredId: null };
    expect(parseClaudeUsage("## 노트\n본문")).toEqual(none);
    expect(parseClaudeUsage("")).toEqual(none);
    expect(parseClaudeUsage("[1,2]")).toEqual(none);
    expect(parseClaudeUsage(JSON.stringify({ sections: { usage: "서재 요약" }, usage: { input_tokens: 5, output_tokens: 5 }, modelUsage: { a: { inputTokens: 5, outputTokens: 5 } } }))).toEqual(none);
    // 봉투 키가 하나라도 있으면 봉투다(is_error만 온 회차도 — 사용량은 있을 수 있다)
    expect(parseClaudeUsage(JSON.stringify({ is_error: false, modelUsage: { a: { inputTokens: 5, outputTokens: 5 } } })).usage).toMatchObject({ input: 5, output: 5 });
  });
});

// 호출 종류 설계 §13.5 · §13.6 — agy `--output-format json` 봉투(2026-12-09 실측 모양: status · response · usage · conversation_id).
describe("parseAgyEnvelope", () => {
  const env = (o: Record<string, unknown>) => JSON.stringify({
    conversation_id: "c-1", status: "SUCCESS", response: "답", duration_seconds: 2.6, num_turns: 1,
    usage: { input_tokens: 11492, output_tokens: 34, thinking_tokens: 32, cache_read_tokens: 500, total_tokens: 11526 }, ...o,
  });
  it("SUCCESS이고 답이 있으면 답 · 사용량(입력 = input + cache_read · 출력은 생각을 품는다 · 웹 검색 수는 모름 null) · 대화 id", () => {
    expect(parseAgyEnvelope(env({}))).toEqual({
      text: "답", status: "SUCCESS", conversationId: "c-1",
      usage: { input: 11992, cached: 500, cacheWrite: 0, output: 34, reasoning: 32, webSearch: null },
    });
  });
  it("SUCCESS가 아니거나 답이 비면 빈 답 — 상태는 그대로 돌려준다(한도인지는 호출부가 agy usage로 가른다)", () => {
    expect(parseAgyEnvelope(env({ status: "ERROR", response: "무언가" })).text).toBe("");
    expect(parseAgyEnvelope(env({ status: "ERROR" })).status).toBe("ERROR");
    expect(parseAgyEnvelope(env({ response: "" })).text).toBe("");
    expect(parseAgyEnvelope(env({ response: null })).text).toBe("");
  });
  it("봉투가 아니면 빈 답 · 사용량 null · 대화 id null — 사용량 칸이 깨져도 0을 지어내지 않는다", () => {
    expect(parseAgyEnvelope("")).toEqual({ text: "", status: null, conversationId: null, usage: null });
    expect(parseAgyEnvelope("Error: not logged in")).toEqual({ text: "", status: null, conversationId: null, usage: null });
    expect(parseAgyEnvelope(env({ usage: { input_tokens: "x", output_tokens: 3 } })).usage).toBeNull();
    expect(parseAgyEnvelope(env({ usage: undefined })).usage).toBeNull();
    expect(parseAgyEnvelope(env({ conversation_id: "" })).conversationId).toBeNull();
    // 봉투 앞에 다른 줄이 있으면 마지막 JSON 줄을 읽는다
    expect(parseAgyEnvelope(`update available\n${env({})}\n`).text).toBe("답");
  });
});
