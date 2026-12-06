/**
 * 호출 한 번의 사용량(토큰 · 웹 검색 수)을 CLI의 출력에서 읽는다(호출 종류 설계 §8) — 순수 모듈(프로세스 · DB를 모른다).
 *
 * 값(달러)은 계산하지 않는다 — 사용자(2026-12-06) "api계산 까지 할 필요는 없어 금액은 달라질 수 있는거고 구독제하고 차이가 있으니깐 상대적 사용 차이만 알면 필요할 때 따로 계산 가능하니
 * 툴사용 횟수도 검증할 때 유용할 거 같고". 두 CLI가 답과 함께 내는 칸을 읽을 뿐이라 모델 호출 · 토큰이 더 들지 않는다(참고 구현: 시험 실행기 `tools/run.cjs`가 같은 칸으로 2026-12-04 비교를 쟀다 —
 * reports/llm-policy/2026-12-04-model-per-job-2).
 *   · codex = 운영 호출에 `--json`을 붙여 stdout을 사건 줄로 받는다: `turn.completed`의 usage(입력 · 캐시 읽은 입력 · 출력 · 추론 출력)와 끝난 `web_search` 항목 수. 답은 지금처럼 `-o` 파일이다.
 *   · claude = 이미 받는 `--output-format json` 봉투의 `usage`(입력 · 캐시 읽기 · 캐시 쓰기 · 출력 · `server_tool_use.web_search_requests`)와 `modelUsage`(실제로 답한 모델 id).
 * 토큰 낱말의 뜻은 공급자가 달라도 하나다 — 칸마다의 뜻은 kind-tally.ts 머리 한 곳에 있고, 여기서는 그 뜻으로 옮겨 준다.
 *
 * **못 읽은 것은 null이다 — 0을 지어내지 않는다.** 사용량 칸이 없거나 이름이 바뀐 CLI · 끝나지 않은 턴 · 깨진 사건 줄은 usage null(= 집계의 untracked)이 된다: "기록 없음"이 "토큰 0"으로 보이면 안 된다.
 * 입력 · 출력 토큰 둘 다 수일 때만 사용량으로 읽는다(한쪽만 읽히면 칸 이름이 바뀐 것이라 나머지 0이 거짓이 된다).
 */
import { parseClaudeEnvelope } from "@/notes/claude-args";

/** 한 호출의 사용량. input = 모델이 읽은 입력 토큰 전부(cached · cacheWrite 포함) · cached = 그중 캐시에서 읽은 것 · cacheWrite = 그중 캐시에 쓴 것 · output = 모델이 낸 출력 토큰(추론 · 생각 포함) ·
 *  reasoning = 그중 추론 토큰(codex만 따로 낸다 — claude는 0) · webSearch = 웹 검색 수. 뜻의 정본은 kind-tally.ts 머리다. */
export type CallUsage = { input: number; cached: number; cacheWrite: number; output: number; reasoning: number; webSearch: number };

/**
 * 명령 1회 실행의 결과 — **실행 계약은 "답 본문 + 사용량"이다**(llm-call.ts LlmCallDeps.exec · 실전 구현 llm-exec.ts execCommand). usage null = CLI가 수를 내지 않았다(옛 CLI · 사건 줄이 깨짐).
 * answeredId = CLI가 알려 준 **실제로 답한 모델 id**(claude 봉투의 modelUsage — 별칭 sonnet · opus가 가리키는 모델이 옮겨 갔는지 보는 재료 · codex는 안 줘서 null).
 */
export type ExecResult = { text: string; usage: CallUsage | null; answeredId: string | null };

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
/** 센 값 — 음수 · 수가 아닌 값 · 무한은 못 읽은 것(undefined)이다. */
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** 사건 줄 한 줄 → 사건(`type`이 문자열인 JSON 객체). 빈 줄 · 깨진 줄 · 객체가 아닌 JSON · 사건이 아닌 객체는 null — 건너뛴다(사건 줄 사이에 배너가 끼어도 나머지는 읽는다). */
function parseEventLine(line: string): Record<string, unknown> | null {
  const s = line.trim();
  if (s[0] !== "{") return null;
  try {
    const v: unknown = JSON.parse(s);
    return isObject(v) && typeof v.type === "string" ? v : null;
  } catch {
    return null;
  }
}

/** `turn.completed`의 usage 한 덩어리 → 토큰 넷. 입력 · 출력이 둘 다 수가 아니면 못 읽은 것(null). 캐시 · 추론 칸은 옛 CLI에 없을 수 있어 없으면 0이다. */
function readCodexTurnUsage(u: unknown): Pick<CallUsage, "input" | "cached" | "output" | "reasoning"> | null {
  if (!isObject(u)) return null;
  const input = count(u.input_tokens);
  const output = count(u.output_tokens);
  if (input === undefined || output === undefined) return null;
  return { input, cached: count(u.cached_input_tokens) ?? 0, output, reasoning: count(u.reasoning_output_tokens) ?? 0 };
}

/**
 * `codex exec --json`의 stdout(사건 줄 — 한 줄에 사건 하나)에서 사용량 · 답 글 · 오류 글을 읽는다. 깨진 줄은 건너뛴다.
 *   · usage: `turn.completed`마다 usage를 **합한다**(`codex exec`는 호출 하나가 보통 턴 하나지만 여럿이면 합한다 — 참고 구현과 같다). input_tokens는 캐시에서 읽은 입력(cached_input_tokens)을 이미 품고
 *     output_tokens는 추론 출력(reasoning_output_tokens)을 이미 품는다 — 그대로 옮긴다(2026-12-04 비교의 codex 969호출 기록에서 cached ≤ input · reasoning ≤ output이 늘 섰다 —
 *     reports/llm-policy/2026-12-04-model-per-job-2). webSearch = 끝난(`item.completed`) `web_search` 항목 수. 못 읽은 턴은 건너뛰고, 읽은 턴이 하나도 없으면
 *     null(웹 검색 수만 있어도 토큰을 0으로 채우지 않는다).
 *   · agentMessage: 마지막 `agent_message` 항목의 글 — `-o` 파일이 비었을 때만 쓰는 답(llm-exec.ts). 없으면 null.
 *   · errors: `error` 사건의 message와 `turn.failed` 사건의 error.message — 한도 판정 재료(llm-limit.ts limitFromExecError). **답 글(agent_message)은 안 든다** — 모델의 답에 "rate limit"이
 *     들어 있다고 한도로 읽으면 안 된다.
 */
export function parseCodexEvents(stdout: string): { usage: CallUsage | null; agentMessage: string | null; errors: string[] } {
  let tokens: Pick<CallUsage, "input" | "cached" | "output" | "reasoning"> | null = null;
  let webSearch = 0;
  let agentMessage: string | null = null;
  const errors: string[] = [];
  for (const line of stdout.split("\n")) {
    const e = parseEventLine(line);
    if (e == null) continue;
    if (e.type === "turn.completed") {
      const t = readCodexTurnUsage(e.usage);
      if (t != null) tokens = tokens == null ? t : { input: tokens.input + t.input, cached: tokens.cached + t.cached, output: tokens.output + t.output, reasoning: tokens.reasoning + t.reasoning };
    } else if (e.type === "item.completed") {
      const item = isObject(e.item) ? e.item : null;
      if (item?.type === "web_search") webSearch++;
      else if (item?.type === "agent_message" && typeof item.text === "string") agentMessage = item.text;
    } else if (e.type === "error") {
      if (typeof e.message === "string") errors.push(e.message);
    } else if (e.type === "turn.failed") {
      const message = isObject(e.error) ? e.error.message : undefined;
      if (typeof message === "string") errors.push(message);
    }
  }
  return { usage: tokens == null ? null : { ...tokens, cacheWrite: 0, webSearch }, agentMessage, errors };
}

/** 봉투의 usage → 사용량. 입력 · 출력이 둘 다 수가 아니면 못 읽은 것(null). 캐시 · 도구 칸이 없으면 0이다 — 그 칸을 안 쓴 호출이다. input은 캐시 읽기 · 쓰기까지 더한 전부(claude의 input_tokens는 캐시를 뺀 값이다). */
function readClaudeUsage(u: unknown): CallUsage | null {
  if (!isObject(u)) return null;
  const fresh = count(u.input_tokens);
  const output = count(u.output_tokens);
  if (fresh === undefined || output === undefined) return null;
  const cached = count(u.cache_read_input_tokens) ?? 0;
  const cacheWrite = count(u.cache_creation_input_tokens) ?? 0;
  const webSearch = isObject(u.server_tool_use) ? count(u.server_tool_use.web_search_requests) ?? 0 : 0;
  return { input: fresh + cached + cacheWrite, cached, cacheWrite, output, reasoning: 0, webSearch };
}

/** 봉투의 modelUsage → 실제로 답한 모델 id: 출력 토큰(outputTokens)이 가장 큰 키 — 곁에서 도는 작은 모델(제목 짓기 같은)이 이기지 않는다. 출력 수가 없어 가를 수 없으면 키가 하나일 때만 그것, 아니면 null. */
function answeredModelId(modelUsage: unknown): string | null {
  if (!isObject(modelUsage)) return null;
  let best: string | null = null;
  let bestOutput = -1;
  for (const [id, entry] of Object.entries(modelUsage)) {
    const out = isObject(entry) ? count(entry.outputTokens) : undefined;
    if (out !== undefined && out > bestOutput) { best = id; bestOutput = out; }
  }
  if (best != null) return best;
  const ids = Object.keys(modelUsage);
  return ids.length === 1 ? ids[0] : null;
}

/**
 * claude `--output-format json` 봉투(stdout)에서 사용량과 실제로 답한 모델 id를 읽는다. **봉투일 때만** 읽는다(parseClaudeEnvelope — JSON 답에 `usage` 키가 있어도 봉투가 아니면 읽지 않는다).
 * 오류 봉투(is_error)의 사용량은 호출부가 읽지 않는다 — 답이 없는 호출은 아무것도 더하지 않는다(llm-exec.ts: 오류는 던진다).
 */
export function parseClaudeUsage(stdout: string): { usage: CallUsage | null; answeredId: string | null } {
  const env = parseClaudeEnvelope(stdout);
  if (env == null) return { usage: null, answeredId: null };
  return { usage: readClaudeUsage(env.usage), answeredId: answeredModelId(env.modelUsage) };
}
