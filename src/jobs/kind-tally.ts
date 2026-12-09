/**
 * 종류별 기록의 한 벌(호출 종류 설계 §6) — `job_runs.summary.kinds`의 모양 · 합치기 · 합계 · DB에서 읽기.
 *
 * 한 종류의 칸(KindTally)은 **호출 추적기**(runners/common.ts trackLlm.kinds)가 단위(회차) 하나를 센 값이고, 묶음 행이 단위마다 더한다(run-record.ts recordUnitEnd).
 * 칸의 뜻은 여기 한 곳이다 — 화면 로더(7일 합)도 같은 함수로 더한다:
 *   · calls = 그 종류의 LLM 호출 수. **답이 온** 호출만 센다(주 · 폴백 · 큰 모델로 다시 모두) — 막혀서 못 나간 호출 · 답 없이 죽은 호출은 어느 집계에도 안 든다.
 *     그래서 종류별 calls의 합 = llmClaude + llmCodex + llmAgy(같은 호출을 두 곳에서 따로 세지 않는다 — 테스트가 핀).
 *   · byModel = **실제로 답한** "공급자:모델"별 호출 수(replyLabel — 폴백이면 폴백 쪽 모델, 모델을 안 정한 CLI는 센티널). 값의 합 = calls. job_runs.model은 묶음마다 마지막 답 하나뿐이라 따로 센다.
 *   · escalated = 그중 큰 모델로 다시 물은 호출 · fallbacks = 폴백 공급자가 답한 호출.
 *   · units = 그 종류를 **물은** 단위(회차) 수 — 답이 오지 않은 호출(한도 · 이미 정지 중이라 안 부른 막힘 · 실행 오류)만 낸 단위도 그 종류의 단위 1이다.
 *     unitsFailed = 그중 상태가 실패(failed)로 끝난 단위 — 잡의 unitsFailed와 같은 뜻이다(한 낱말 한 뜻). 한도 · 정지로 멈춘 단위(blocked)는 실패가 아니다.
 *     단위 하나가 여러 종류를 물었으면 실패는 **그 단위가 실패했을 때 돌던 종류**(마지막으로 물은 종류)에만 센다 — 앞서 끝난 종류는 단위 1 · 실패 0이다
 *     (정리 노트 단위가 노트를 저장하고 이어 붙인 연결 제안에서 실패하면 연결 제안만 실패다).
 *     회차 잡(첫 쪽 소속 읽기 · 큐레이션 · 추천)은 회차 하나가 한 단위다.
 *   · unreadable = 끝내 **못 읽은 답**의 수 — 큰 모델로 다시 물을 수 있는 종류는 다시 물은 뒤에도 파서가 못 읽은 답이다(질문 하나의 최종 답이라 한 번 — 단위 수가 아니라 질문 수).
 *     파서가 못 읽은 것만 센다: 읽혔지만 칸을 비운 답 · 언어 문턱에 걸린 답은 아니다. 잡 요약의 파싱 실패(vUnparsed · 읽기 실패 · 출력 못 읽음)와 같은 뜻이고
 *     unitsFailed와 따로 센다 — 검증 · 절 보강 · 첫 쪽 읽기 · 큐레이션 · 추천은 못 읽은 답이 단위를 실패로 만들지 않아(판정 없음) unreadable만 서고,
 *     정리 노트 · 연결 제안은 못 읽은 답이 단위를 실패로 만들어 둘 다 선다.
 *   · 사용량(호출 종류 설계 §8 — 토큰과 도구 사용 수만 센다. **값(달러)은 계산하지 않는다**: 사용자 2026-12-06 "상대적 사용 차이만 알면 필요할 때 따로 계산 가능하니"). 낱말 하나는 뜻 하나다 —
 *     두 CLI가 세는 법이 달라도(codex의 input_tokens는 캐시 읽기를 품고 claude의 inputTokens는 품지 않는다) 아래 뜻으로 옮겨(jobs/call-usage.ts) 같은 칸에 더한다.
 *     claude는 봉투의 modelUsage **모델마다의 칸을 전부 더한다** — 맨 위 usage는 주 모델만 싣고 웹 검색은 다른 모델(haiku)의 하위 호출이라 modelUsage에만 잡힌다(2026-12-06 실측):
 *       tokens.input = 모델이 읽은 입력 토큰 **전부** — 캐시에서 읽은 것 · 캐시에 쓴 것을 포함한다(codex input_tokens · claude 모델마다 inputTokens + cacheReadInputTokens + cacheCreationInputTokens).
 *       tokens.cached = input 가운데 캐시에서 읽은 것(codex cached_input_tokens · claude cacheReadInputTokens) · tokens.cacheWrite = input 가운데 캐시에 쓴 것(claude cacheCreationInputTokens · codex는 안 내서 0).
 *       tokens.output = 모델이 낸 출력 토큰 — 추론 · 생각을 품는다(codex output_tokens · claude outputTokens) · tokens.reasoning = output 가운데 추론 토큰(codex reasoning_output_tokens · claude thinkingTokens).
 *       toolUses.webSearch = 웹 검색 수(codex의 끝난 web_search 항목 · claude webSearchRequests). agy는 검색 수를 내지 않는다 — 그 호출은 toolUses.webSearchUnknown에 센다(0을 지어내지 않는다 — §13.6).
 *     untracked = 답은 왔지만 CLI가 사용량을 내지 않은 호출 수(옛 CLI · 사건 줄이 깨짐) — 그 호출의 사용량은 0으로 지어내 더하지 않는다(tokens · toolUses는 그대로). 그래서 tokens · toolUses는 calls − untracked번의 합이다
 *     (한 호출당 평균은 그 수로 나눈다). 기록이 없다는 것이 "토큰 0"으로 읽히면 안 된다.
 *     answeredIds = CLI가 알려 준 **실제로 답한 모델 id**별 호출 수(claude 봉투 modelUsage에서 입력 · 출력 토큰 수가 맨 위 usage와 같은 키 = 주 모델 — 하위 호출 모델(haiku)이 아니라 별칭 sonnet · opus가
 *     가리키는 모델이 옮겨 갔는지 보는 재료). byModel(요청한 칸)과 따로 센다. id를 안 준 호출(codex 전부 · 주 모델을 못 가린 claude)은 세지 않아 합 ≤ calls다.
 *     사용량 칸은 이 기록이 들어간 뒤에 생겼다 — 그 전에 쓴 행에는 칸이 없고 0으로 읽힌다(untracked도 0: 못 센 호출이라고 지어내지 않는다).
 *
 * ⚠ "use client" 화면과 서버 로더가 함께 읽는다 — drizzle · @/db 값 import 금지(tests/jobs/registry-meta.test.ts "클라 번들 규율"). 값 import는 import가 0개인 call-kind-ids.ts뿐이다.
 */
import type { CallUsage } from "./call-usage";
import { CALL_KIND_IDS, type CallKindId } from "./call-kind-ids";

export type KindTally = {
  calls: number;
  byModel: Record<string, number>;
  escalated: number;
  fallbacks: number;
  units: number;
  unitsFailed: number;
  unreadable: number;
  tokens: { input: number; cached: number; cacheWrite: number; output: number; reasoning: number };
  /** webSearchUnknown = 답은 왔지만 CLI가 검색 수를 내지 않은 호출 수(agy — 호출 종류 설계 §13.6). 0이면 칸이 없다(그 전 기록 · agy를 안 쓴 종류의 모양은 그대로). */
  toolUses: { webSearch: number; webSearchUnknown?: number };
  untracked: number;
  answeredIds: Record<string, number>;
};

/** 종류별 기록 — 물은 종류만 칸이 있다(Partial). 키 순서는 종류 선언 순서(CALL_KIND_IDS)다. */
export type KindTallies = Partial<Record<CallKindId, KindTally>>;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

/** 모든 칸이 0 · 빈 맵인 칸 — 부를 때마다 새 객체다(추적기가 종류를 처음 물을 때 · 합칠 때 없는 쪽의 자리). 칸이 늘면 여기와 addTally · readKindTallies를 같이 고친다. */
export function emptyKindTally(): KindTally {
  return {
    calls: 0, byModel: {}, escalated: 0, fallbacks: 0, units: 0, unitsFailed: 0, unreadable: 0,
    tokens: { input: 0, cached: 0, cacheWrite: 0, output: 0, reasoning: 0 }, toolUses: { webSearch: 0 }, untracked: 0, answeredIds: {},
  };
}

/**
 * **답이 온** 호출 하나의 사용량을 칸에 더한다(호출 추적기가 호출이 답한 자리에서 부른다 — calls · byModel과 같은 자리라 어긋나지 않는다). 칸을 직접 고친다.
 * usage null(CLI가 수를 안 냈다)이면 untracked 1이고 tokens · toolUses는 그대로다 — 0을 지어내 더하지 않는다. answeredId가 있으면 그 id의 수를 올린다(사용량 유무와 따로다).
 * 답 없이 던진 호출은 부르지 않는다(calls에도 안 든다).
 */
export function countCallUsage(t: KindTally, usage: CallUsage | null, answeredId: string | null): void {
  if (usage == null) {
    t.untracked++;
  } else {
    t.tokens.input += usage.input;
    t.tokens.cached += usage.cached;
    t.tokens.cacheWrite += usage.cacheWrite;
    t.tokens.output += usage.output;
    t.tokens.reasoning += usage.reasoning;
    if (usage.webSearch == null) t.toolUses.webSearchUnknown = (t.toolUses.webSearchUnknown ?? 0) + 1; // 0으로 지어내지 않는다
    else t.toolUses.webSearch += usage.webSearch;
  }
  if (answeredId != null) t.answeredIds[answeredId] = (t.answeredIds[answeredId] ?? 0) + 1;
}

/** 도구 칸 — 검색 수를 모른 호출이 있을 때만 그 칸을 싣는다(0이면 없다 — 그 전 기록의 모양 그대로). */
function withUnknown(webSearch: number, unknown: number): KindTally["toolUses"] {
  return unknown > 0 ? { webSearch, webSearchUnknown: unknown } : { webSearch };
}

/** 이름별 수 두 맵의 합 — 새 객체(입력은 안 바뀐다). */
function addCounts(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = { ...a };
  for (const [k, n] of Object.entries(b)) out[k] = (out[k] ?? 0) + n;
  return out;
}

/** 두 칸을 더한다 — 입력은 안 바꾸고 새 칸을 낸다(맵 · 중첩 칸도 사본). 한쪽이 없으면 빈 칸으로 본다. 칸이 늘면 emptyKindTally와 readKindTallies도 같이 고친다. */
function addTally(a: KindTally | undefined, b: KindTally | undefined): KindTally {
  const x = a ?? emptyKindTally();
  const y = b ?? emptyKindTally();
  return {
    calls: x.calls + y.calls,
    byModel: addCounts(x.byModel, y.byModel),
    escalated: x.escalated + y.escalated,
    fallbacks: x.fallbacks + y.fallbacks,
    units: x.units + y.units,
    unitsFailed: x.unitsFailed + y.unitsFailed,
    unreadable: x.unreadable + y.unreadable,
    tokens: {
      input: x.tokens.input + y.tokens.input, cached: x.tokens.cached + y.tokens.cached, cacheWrite: x.tokens.cacheWrite + y.tokens.cacheWrite,
      output: x.tokens.output + y.tokens.output, reasoning: x.tokens.reasoning + y.tokens.reasoning,
    },
    toolUses: withUnknown(x.toolUses.webSearch + y.toolUses.webSearch, (x.toolUses.webSearchUnknown ?? 0) + (y.toolUses.webSearchUnknown ?? 0)),
    untracked: x.untracked + y.untracked,
    answeredIds: addCounts(x.answeredIds, y.answeredIds),
  };
}

/** 종류별 기록 둘을 더한다 — 같은 종류는 칸마다(byModel · answeredIds는 이름별로), 한쪽에만 있는 종류는 그대로. 입력을 바꾸지 않고 항상 새 객체를 낸다. 더하는 순서와 묶는 방식은 결과를 바꾸지 않는다. */
export function mergeKindTallies(a?: KindTallies, b?: KindTallies): KindTallies {
  const out: KindTallies = {};
  for (const kind of CALL_KIND_IDS) {
    if (a?.[kind] != null || b?.[kind] != null) out[kind] = addTally(a?.[kind], b?.[kind]);
  }
  return out;
}

/** 종류별 calls의 합 — job_runs.summary의 llmClaude + llmCodex + llmAgy와 같아야 한다(run-record.ts llmCallsOf). */
export function kindCallsTotal(t?: KindTallies): number {
  let n = 0;
  for (const kind of CALL_KIND_IDS) n += t?.[kind]?.calls ?? 0;
  return n;
}

/** 이름별 수 맵 읽기 — 숫자 칸만 남긴다. */
function readCounts(v: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (isObject(v)) for (const [name, n] of Object.entries(v)) if (typeof n === "number" && Number.isFinite(n)) out[name] = n;
  return out;
}

/**
 * DB jsonb(`job_runs.summary.kinds`)를 읽는다 — 종류 칸이 생기기 전 행에는 칸이 없고(사용량 칸도 그 뒤에 생겼다), 모양이 틀린 값(문자열 · 숫자가 아닌 칸)이 와도 기록이 죽지 않게 방어적으로 읽는다.
 * 모르는 종류 id는 버리고(id는 한 번 정하면 옮기지 않는다 — call-kind-ids.ts), 숫자가 아닌 칸은 0, 이름별 수 맵(byModel · answeredIds)은 숫자 칸만 남긴다. 결과의 키는 종류 선언 순서다.
 */
export function readKindTallies(v: unknown): KindTallies {
  const out: KindTallies = {};
  if (!isObject(v)) return out;
  for (const kind of CALL_KIND_IDS) {
    const t = v[kind];
    if (!isObject(t)) continue;
    const tokens = isObject(t.tokens) ? t.tokens : {};
    const toolUses = isObject(t.toolUses) ? t.toolUses : {};
    out[kind] = {
      calls: num(t.calls), byModel: readCounts(t.byModel), escalated: num(t.escalated), fallbacks: num(t.fallbacks), units: num(t.units), unitsFailed: num(t.unitsFailed), unreadable: num(t.unreadable),
      tokens: { input: num(tokens.input), cached: num(tokens.cached), cacheWrite: num(tokens.cacheWrite), output: num(tokens.output), reasoning: num(tokens.reasoning) },
      toolUses: withUnknown(num(toolUses.webSearch), num(toolUses.webSearchUnknown)),
      untracked: num(t.untracked), answeredIds: readCounts(t.answeredIds),
    };
  }
  return out;
}
