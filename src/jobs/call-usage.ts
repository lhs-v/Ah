/**
 * 호출 한 번의 사용량(토큰 · 웹 검색 수)을 CLI의 출력에서 읽는다(호출 종류 설계 §8) — 순수 모듈(프로세스 · DB를 모른다).
 *
 * 값(달러)은 계산하지 않는다 — 사용자(2026-12-06) "api계산 까지 할 필요는 없어 금액은 달라질 수 있는거고 구독제하고 차이가 있으니깐 상대적 사용 차이만 알면 필요할 때 따로 계산 가능하니
 * 툴사용 횟수도 검증할 때 유용할 거 같고". 두 CLI가 답과 함께 내는 칸을 읽을 뿐이라 모델 호출 · 토큰이 더 들지 않는다(참고 구현: 시험 실행기 `tools/run.cjs`가 같은 칸으로 2026-12-04 비교를 쟀다 —
 * reports/llm-policy/2026-12-04-model-per-job-2). 봉투의 비용 칸(costUSD 따위)은 읽지 않는다.
 *   · codex = 운영 호출에 `--json`을 붙여 stdout을 사건 줄로 받는다: `turn.completed`의 usage(입력 · 캐시 읽은 입력 · 출력 · 추론 출력)와 끝난 `web_search` 항목 수. 답은 지금처럼 `-o` 파일이다.
 *   · claude = 이미 받는 `--output-format json` 봉투의 `modelUsage` **전체의 합**(모델마다 입력 · 캐시 읽기 · 캐시 쓰기 · 출력 · 생각 토큰 · 웹 검색 수). 맨 위 `usage`는 주 모델만 싣고 웹 검색 수는 0이다 —
 *     웹 검색은 다른 모델(haiku)의 하위 호출로 돌아 modelUsage에만 잡힌다(2026-12-06 운영 인자 그대로 한 번 불러 잰 봉투 tests/fixtures/claude/websearch-envelope-2026-12-06.json · 2026-12-04 비교의
 *     claude 908호출은 맨 위 웹 검색 수가 모두 0이었다). 맨 위 usage는 **주 모델을 가리는 데만** 쓴다(실제로 답한 모델 id).
 * 칸의 뜻은 공급자가 달라도 하나다 — 정본은 kind-tally.ts 머리 한 곳이고, 여기서는 그 뜻으로 옮겨 준다(되풀이하지 않는다).
 *
 * **못 읽은 것은 null이다 — 0을 지어내지 않는다.** 사용량 칸이 없거나 이름이 바뀐 CLI · 끝나지 않은 턴 · 깨진 사건 줄은 usage null(= 집계의 untracked)이 된다: "기록 없음"이 "토큰 0"으로 보이면 안 된다.
 * 입력 · 출력 토큰 둘 다 수일 때만 사용량으로 읽는다(한쪽만 읽히면 칸 이름이 바뀐 것이라 나머지 0이 거짓이 된다).
 */
import { parseClaudeEnvelope } from "@/notes/claude-args";

/** 한 호출의 사용량(토큰 · 웹 검색 수). 칸마다의 뜻은 kind-tally.ts 머리가 정본이다 — 여기서 되풀이하지 않는다.
 *  webSearch null = CLI가 검색 수를 내지 않는다(agy — 호출 종류 설계 §13.6). 0으로 지어내지 않는다. */
export type CallUsage = { input: number; cached: number; cacheWrite: number; output: number; reasoning: number; webSearch: number | null };

/**
 * 명령 1회 실행의 결과 — **실행 계약은 "답 본문 + 사용량"이다**(llm-call.ts LlmCallDeps.exec · 실전 구현 llm-exec.ts execCommand). usage null = CLI가 수를 내지 않았다(옛 CLI · 사건 줄이 깨짐).
 * answeredId = CLI가 알려 준 **실제로 답한 모델 id**(claude 봉투의 modelUsage 가운데 주 모델의 키 — 별칭 sonnet · opus가 가리키는 모델이 옮겨 갔는지 보는 재료 · codex는 안 줘서 null).
 */
export type ExecResult = { text: string; usage: CallUsage | null; answeredId: string | null };

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
/** 센 값 — 음수 · 수가 아닌 값 · 무한은 못 읽은 것(undefined)이다. */
const count = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

/** 두 사용량의 칸마다의 합. */
function addUsage(a: CallUsage, b: CallUsage): CallUsage {
  return {
    input: a.input + b.input, cached: a.cached + b.cached, cacheWrite: a.cacheWrite + b.cacheWrite,
    output: a.output + b.output, reasoning: a.reasoning + b.reasoning,
    webSearch: a.webSearch == null || b.webSearch == null ? null : a.webSearch + b.webSearch, // 한쪽이라도 모르면 합도 모른다
  };
}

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

/** `turn.completed`의 usage 한 덩어리 → 사용량(웹 검색은 0 — 항목 수로 따로 센다). 입력 · 출력이 둘 다 수가 아니면 못 읽은 것(null). 캐시 · 추론 칸은 옛 CLI에 없을 수 있어 없으면 0이다. */
function readCodexTurnUsage(u: unknown): CallUsage | null {
  if (!isObject(u)) return null;
  const input = count(u.input_tokens);
  const output = count(u.output_tokens);
  if (input === undefined || output === undefined) return null;
  return { input, cached: count(u.cached_input_tokens) ?? 0, cacheWrite: 0, output, reasoning: count(u.reasoning_output_tokens) ?? 0, webSearch: 0 };
}

/**
 * `codex exec --json`의 stdout(사건 줄 — 한 줄에 사건 하나)에서 사용량 · 답 글 · 오류 글을 읽는다. 깨진 줄은 건너뛴다.
 *   · usage: `turn.completed`마다 usage를 **합한다**(`codex exec`는 호출 하나가 보통 턴 하나지만 여럿이면 합한다 — 참고 구현과 같다). input_tokens는 캐시에서 읽은 입력(cached_input_tokens)을 이미 품고
 *     output_tokens는 추론 출력(reasoning_output_tokens)을 이미 품는다 — 그대로 옮긴다(2026-12-04 비교의 codex 969호출 기록에서 cached ≤ input · reasoning ≤ output이 늘 섰다 —
 *     reports/llm-policy/2026-12-04-model-per-job-2). webSearch = 끝난(`item.completed`) `web_search` 항목 수. 못 읽은 턴은 건너뛰고, 읽은 턴이 하나도 없으면
 *     null(웹 검색 수만 있어도 토큰을 0으로 채우지 않는다).
 *   · agentMessage: 마지막 `agent_message` 항목의 글 — `-o` 파일이 비었을 때만 쓰는 답(llm-exec.ts). 없으면 null.
 *   · errors: `error` 사건의 message와 `turn.failed` 사건의 error.message(앞뒤 공백을 떼고 · 빈 글은 버리고 · 같은 글은 한 번만 — codex는 error 사건을 알린 뒤 turn.failed 사건에 같은 글을 되풀이한다)
 *     — 한도 판정 재료(llm-limit.ts limitFromExecError)이자 실패 사유 한 줄의 재료(codexEventReason — llm-call.ts primaryFailureReason · ops/job-runs.ts formatExecFailure가 부른다). **답 글(agent_message)은 안 든다** — 모델의 답에
 *     "rate limit"이 들어 있다고 한도로 읽으면 안 된다.
 */
export function parseCodexEvents(stdout: string): { usage: CallUsage | null; agentMessage: string | null; errors: string[] } {
  let usage: CallUsage | null = null;
  let webSearch = 0;
  let agentMessage: string | null = null;
  const errors: string[] = [];
  const addError = (message: unknown): void => {
    if (typeof message !== "string") return;
    const text = message.trim();
    if (text !== "" && !errors.includes(text)) errors.push(text);
  };
  for (const line of stdout.split("\n")) {
    const e = parseEventLine(line);
    if (e == null) continue;
    if (e.type === "turn.completed") {
      const turn = readCodexTurnUsage(e.usage);
      if (turn != null) usage = usage == null ? turn : addUsage(usage, turn);
    } else if (e.type === "item.completed") {
      const item = isObject(e.item) ? e.item : null;
      if (item?.type === "web_search") webSearch++;
      else if (item?.type === "agent_message" && typeof item.text === "string") agentMessage = item.text;
    } else if (e.type === "error") {
      addError(e.message);
    } else if (e.type === "turn.failed") {
      addError(isObject(e.error) ? e.error.message : undefined);
    }
  }
  return { usage: usage == null ? null : { ...usage, webSearch }, agentMessage, errors };
}

/**
 * 실패 사유 글 한 줄 — 앞뒤 공백을 떼고 줄바꿈(곁의 공백 · CRLF 포함)을 " | "로 잇는다. 폴백 로그의 사유(llm-call.ts primaryFailureReason)와 실행 이력의 사유(ops/job-runs.ts formatExecFailure)가
 * 사건의 글 · stderr · stdout 꼬리를 모두 이 한 함수로 한 줄로 만든다(두 곳이 각자 되풀이하지 않는다 — 최종 검토 2026-12-06 M-5).
 */
export function reasonLine(text: string): string {
  return text.trim().replace(/\s*\r?\n\s*/g, " | ");
}

/**
 * `codex exec --json` stdout의 오류 사건 글(parseCodexEvents의 errors)을 한 줄로 — 실패 사유의 **첫째** 재료다. 오류 사건이 없으면 ""(답 글 · 깨진 줄 · 사건 줄이 아닌 글은 사유가 아니다).
 * 우선순위는 부르는 쪽이 같은 차례로 읽는다: 오류 사건의 글 → stderr → 그 밖의 꼬리(primaryFailureReason은 실행 실패 사유 formatRunError, formatExecFailure는 stdout 꼬리).
 * stderr 배너나 stdout의 JSON 꼬리가 사유 자리에 서면 안 된다 — codex는 `--json`이라 실패 사유가 stdout의 사건으로 온다(호출 종류 설계 §8).
 */
export function codexEventReason(stdout: string): string {
  return reasonLine(parseCodexEvents(stdout).errors.join("\n"));
}

/**
 * modelUsage의 모델 한 칸 → 사용량(칸의 뜻은 kind-tally.ts 머리). 입력(inputTokens) · 출력(outputTokens)이 둘 다 수가 아니면 못 읽은 것(null). 캐시 · 생각 · 웹 검색 칸이 없으면 0이다(그 칸을 안 쓴 모델).
 * claude의 inputTokens는 캐시 읽기 · 쓰기를 뺀 값이라 세 칸을 더해 input으로 옮긴다.
 */
function readClaudeModelUsage(m: unknown): CallUsage | null {
  if (!isObject(m)) return null;
  const fresh = count(m.inputTokens);
  const output = count(m.outputTokens);
  if (fresh === undefined || output === undefined) return null;
  const cached = count(m.cacheReadInputTokens) ?? 0;
  const cacheWrite = count(m.cacheCreationInputTokens) ?? 0;
  return { input: fresh + cached + cacheWrite, cached, cacheWrite, output, reasoning: count(m.thinkingTokens) ?? 0, webSearch: count(m.webSearchRequests) ?? 0 };
}

/** 봉투의 modelUsage → 호출 전체의 사용량: 읽히는 모델 칸을 **전부 더한다**(주 모델 + 웹 검색 같은 하위 호출 모델). modelUsage가 없거나 읽히는 칸이 하나도 없으면 null. */
function sumClaudeModelUsage(modelUsage: unknown): CallUsage | null {
  if (!isObject(modelUsage)) return null;
  let total: CallUsage | null = null;
  for (const entry of Object.values(modelUsage)) {
    const one = readClaudeModelUsage(entry);
    if (one != null) total = total == null ? one : addUsage(total, one);
  }
  return total;
}

/**
 * 실제로 답한 모델 id = modelUsage에서 입력 · 출력 토큰 수가 **맨 위 usage의 input_tokens · output_tokens와 같은** 키 — 맨 위 usage는 주 모델만 싣기 때문이다(하위 호출 모델은 따로 적힌다).
 * 출력이 가장 큰 키로 가르면 안 된다: 웹 검색을 하는 하위 호출 모델(haiku)의 출력(470)이 주 모델(sonnet 131)보다 클 수 있다. 같은 수의 키가 둘 이상이거나 하나도 없거나 맨 위 usage의 수를 못 읽으면 null.
 */
function mainModelId(topUsage: unknown, modelUsage: unknown): string | null {
  if (!isObject(topUsage) || !isObject(modelUsage)) return null;
  const input = count(topUsage.input_tokens);
  const output = count(topUsage.output_tokens);
  if (input === undefined || output === undefined) return null;
  const same = Object.entries(modelUsage).filter(([, m]) => isObject(m) && count(m.inputTokens) === input && count(m.outputTokens) === output).map(([id]) => id);
  return same.length === 1 ? same[0] : null;
}

/**
 * claude `--output-format json` 봉투(stdout)에서 사용량과 실제로 답한 모델 id를 읽는다. **봉투일 때만** 읽는다(parseClaudeEnvelope — JSON 답에 `usage` · `modelUsage` 키가 있어도 봉투가 아니면 읽지 않는다).
 * 사용량 = modelUsage 전체의 합(맨 위 usage가 아니다 — 위 머리) · 답한 모델 = 맨 위 usage와 수가 같은 modelUsage 키.
 * 오류 봉투(is_error)의 사용량은 호출부가 읽지 않는다 — 답이 없는 호출은 아무것도 더하지 않는다(llm-exec.ts: 오류는 던진다).
 */
export function parseClaudeUsage(stdout: string): { usage: CallUsage | null; answeredId: string | null } {
  const env = parseClaudeEnvelope(stdout);
  if (env == null) return { usage: null, answeredId: null };
  return { usage: sumClaudeModelUsage(env.modelUsage), answeredId: mainModelId(env.usage, env.modelUsage) };
}

/**
 * agy `--output-format json` 봉투(stdout 한 덩어리 — 호출 종류 설계 §13.5) → 답 · 상태 · 사용량 · 대화 id. 2026-12-09 실측 모양:
 * `{ conversation_id, status: "SUCCESS", response, usage: { input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens } }`.
 *  · 답은 status가 SUCCESS이고 response가 비어 있지 않을 때만이다 — 그 밖은 빈 답(한도인지는 호출부가 `agy usage`로 가른다: 한도면 오류 없이 빈 답이 온다 — 2026-12-05 실측).
 *  · 사용량: 출력 = output_tokens(생각을 품는다 — 2026-12-09 실측 output 34 ≥ thinking 32 · total = input + output) · 추론 = thinking_tokens.
 *    입력 = input_tokens + cache_read_tokens · 캐시 읽기 = cache_read_tokens — 시험 실행기(reports/llm-policy/2026-12-04-model-per-job-2/tools/run.cjs)와 같은 읽기다.
 *    캐시가 input_tokens에 이미 드는지는 확인하지 못했다(2026-12-09 짧은 호출 둘은 캐시 0). 웹 검색 수는 봉투에 없다 — null(모름).
 *  · 봉투가 아니면(로그인 오류 글 · 빈 출력) 빈 답 · 사용량 null · 대화 id null. 봉투 앞에 다른 줄이 끼면 마지막 JSON 줄을 읽는다.
 */
export function parseAgyEnvelope(stdout: string): { text: string; status: string | null; usage: CallUsage | null; conversationId: string | null } {
  let env: unknown = null;
  try { env = JSON.parse(stdout.trim()); } catch { /* 봉투만 있는 출력이 아니다 — 아래에서 마지막 JSON 줄을 본다 */ }
  if (!isObject(env)) {
    // 봉투 앞에 다른 줄(갱신 안내 따위)이 끼면 통째로는 못 읽는다 — 봉투는 한 줄이라 마지막 `{` 줄을 읽는다(2026-12-09 검토).
    const last = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("{")).pop();
    if (last != null) try { env = JSON.parse(last); } catch { /* 봉투가 아니다 */ }
  }
  if (!isObject(env)) return { text: "", status: null, usage: null, conversationId: null };
  const status = typeof env.status === "string" ? env.status : null;
  const text = status === "SUCCESS" && typeof env.response === "string" && env.response.trim() !== "" ? env.response : "";
  const conversationId = typeof env.conversation_id === "string" && env.conversation_id !== "" ? env.conversation_id : null;
  let usage: CallUsage | null = null;
  if (isObject(env.usage)) {
    const input = count(env.usage.input_tokens);
    const output = count(env.usage.output_tokens);
    if (input !== undefined && output !== undefined) {
      const cached = count(env.usage.cache_read_tokens) ?? 0;
      usage = { input: input + cached, cached, cacheWrite: 0, output, reasoning: count(env.usage.thinking_tokens) ?? 0, webSearch: null };
    }
  }
  return { text, status, usage, conversationId };
}
