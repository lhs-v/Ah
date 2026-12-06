/**
 * 호출마다 토큰 · 웹 검색 수를 CLI 출력에서 읽는 순수 부분(호출 종류 설계 §8) — codex `--json` 사건 줄 · claude 봉투. 두 CLI는 실제로 부르지 않는다:
 * 실측한 사건 줄 · 봉투 모양을 문자열로 만들어 넘긴다(구독 한도를 쓰지 않는다).
 *
 * 핀하는 것:
 *   ① 낱말 하나는 뜻 하나 — 공급자가 달라도 input = 모델이 읽은 입력 전부(캐시 읽기 · 쓰기 포함), cached · cacheWrite는 그 부분, output은 추론 · 생각을 품고 reasoning은 그 부분이다
 *   ② 못 읽은 것은 null — 0을 지어내지 않는다(사용량 칸이 없거나 이름이 바뀐 CLI · 끝나지 않은 턴)
 *   ③ codex 사건 줄: 턴이 여럿이면 합하고 · 웹 검색은 끝난 항목만 세고 · 깨진 줄은 건너뛰고 · 마지막 agent_message와 오류 글(error · turn.failed)을 따로 낸다
 *   ④ claude 봉투: 봉투일 때만 읽고 · 답한 모델은 출력이 가장 큰 키(곁에서 도는 작은 모델이 이기지 않는다)
 */
import { describe, it, expect } from "vitest";
import { parseClaudeUsage, parseCodexEvents } from "@/jobs/call-usage";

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
});

describe("parseClaudeUsage", () => {
  it("봉투 — 입력은 캐시 읽기 · 쓰기까지 더한 전부, cached · cacheWrite는 그 부분이다 · 답한 모델 id는 출력이 가장 큰 키", () => {
    const r = parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 9, cache_read_input_tokens: 1, cache_creation_input_tokens: 2, output_tokens: 3, server_tool_use: { web_search_requests: 2 } },
      modelUsage: { "claude-sonnet-5-5": { outputTokens: 900 }, "claude-haiku-5-5": { outputTokens: 20 } } }));
    expect(r).toEqual({ usage: { input: 12, cached: 1, cacheWrite: 2, output: 3, reasoning: 0, webSearch: 2 }, answeredId: "claude-sonnet-5-5" });
  });

  it("답한 모델 — 키가 하나면 그것 · 출력 수로 못 가르면 null(어느 쪽인지 지어내지 않는다) · modelUsage가 없어도 사용량은 읽는다", () => {
    const usage = { input_tokens: 1, output_tokens: 1 };
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage, modelUsage: { "claude-opus-5-5": {} } })).answeredId).toBe("claude-opus-5-5");
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage, modelUsage: { a: {}, b: { outputTokens: "7" } } })).answeredId).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage, modelUsage: { a: { outputTokens: 5 }, b: {} } })).answeredId).toBe("a");
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage, modelUsage: {} })).answeredId).toBeNull();
    for (const modelUsage of [undefined, null, "x", [], 7]) {
      const r = parseClaudeUsage(JSON.stringify({ result: "x", usage, modelUsage }));
      expect(r.answeredId, String(modelUsage)).toBeNull();
      expect(r.usage, String(modelUsage)).toMatchObject({ input: 1, output: 1 });
    }
  });

  it("사용량이 없으면 null — 0을 지어내지 않는다(봉투에 usage가 없거나 · 입력 · 출력 칸이 없거나 수가 아니다)", () => {
    expect(parseClaudeUsage(JSON.stringify({ result: "x" })).usage).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: {} })).usage).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 5 } })).usage).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: "5", output_tokens: 1 } })).usage).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: [1, 2] })).usage).toBeNull();
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: null })).usage).toBeNull();
  });

  it("캐시 칸 · 도구 칸이 없으면 0이다 — 그 칸을 안 쓴 호출이다(입력 · 출력은 있다)", () => {
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 7, output_tokens: 2 } })).usage)
      .toEqual({ input: 7, cached: 0, cacheWrite: 0, output: 2, reasoning: 0, webSearch: 0 });
    expect(parseClaudeUsage(JSON.stringify({ result: "x", usage: { input_tokens: 7, output_tokens: 2, server_tool_use: { web_fetch_requests: 3 } } })).usage)
      .toMatchObject({ webSearch: 0 });
  });

  it("봉투가 아니면 읽지 않는다 — JSON이 아니거나 · 객체가 아니거나 · 봉투 키가 없는 객체(답 JSON에 usage 키가 있어도)", () => {
    const none = { usage: null, answeredId: null };
    expect(parseClaudeUsage("## 노트\n본문")).toEqual(none);
    expect(parseClaudeUsage("")).toEqual(none);
    expect(parseClaudeUsage("[1,2]")).toEqual(none);
    expect(parseClaudeUsage(JSON.stringify({ sections: { usage: "서재 요약" }, usage: { input_tokens: 5, output_tokens: 5 } }))).toEqual(none);
    // 봉투 키가 하나라도 있으면 봉투다(is_error만 온 회차도 — 사용량은 있을 수 있다)
    expect(parseClaudeUsage(JSON.stringify({ is_error: false, usage: { input_tokens: 5, output_tokens: 5 } })).usage).toMatchObject({ input: 5, output: 5 });
  });
});
