/**
 * 호출을 종류로 부른다(호출 종류 설계 §3·§5 · 플랜 ② Task 6) — createKindCallLlm이 종류마다 그 종류의 유효 정책으로 호출기를 잇는다.
 *
 * 핀하는 것: ① 한 잡이 부르는 종류가 자기 칸으로 간다(정리 노트 잡이 이어 붙인 연결 제안은 연결 제안 잡의 칸) ② 정지는 종류마다 폴백 묶음으로 돈다
 * ③ 쓸 공급자가 없으면 부르지 않고 막힘(ProviderPausedError — LimitError의 하위형이라 러너는 blocked로 받되 새 한도로 기록되지 않는다 — 잡 판정이 먼저 거르므로
 * 이 갈래는 판정 뒤 정지가 바뀐 경합뿐이다) ④ 큰 모델로 다시(strong)는 그 종류의 칸 ⑤ JobCtx.callPolicies(routedCallPolicies)는 같은 정지를 건 값이다. 실 CLI는 안 부른다 — 호출기는 정책을 기록하는 목이거나 exec 목을 꽂은 실제 createLlmCaller다.
 */
import { describe, it, expect } from "vitest";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { createKindCallLlm, routedCallPolicies } from "@/jobs/kind-caller";
import { createLlmCaller, llmCallSpec, toLlmCallPolicy, type LlmCallPolicy, type LlmCaller, type LlmRunEnv } from "@/jobs/llm-call";
import { resolveCallPolicies, resolveJobPolicy, type LlmPolicy } from "@/jobs/policy";
import { JOB_META } from "@/jobs/registry-meta";
import type { PolicyCall } from "@/jobs/runners/types";
import { routeProvider, type ProviderPause } from "@/jobs/scheduler";
import { asLimitError, LimitError, ProviderPausedError } from "@/notes/llm-limit";
import { LLM_POLICY, jobRow, kindRow, reply } from "./runners/ctx-fixture";

const NOW = new Date("2026-12-06T00:00:00Z");
const LATER = new Date(NOW.getTime() + 3_600_000);
const noPause: ProviderPause = { claude: null, codex: null, agy: null };
const pausedCodex: ProviderPause = { claude: null, codex: LATER, agy: null };
const pausedBoth: ProviderPause = { claude: LATER, codex: LATER, agy: null };
const pausedAll: ProviderPause = { claude: LATER, codex: LATER, agy: LATER };

const llmRow = (over: Partial<LlmPolicy> = {}): LlmPolicy => ({ ...LLM_POLICY, ...over });

// 운영 모양 — 전역 codex · 폴백 켜짐 · 칸 비움 · 잡 행도 종류 행도 없다(추천표가 종류마다 주·폴백을 정한다).
const prod = resolveCallPolicies(llmRow({ provider: "codex", fallbackProvider: "claude" }));

/** 호출기 목 — 받은 정책·프롬프트·옵션을 적는다. lastSlot = 그 정책으로 조립한 주 칸(호출기가 실제로 부를 칸). */
function fakeCaller() {
  const seen: { policy: LlmCallPolicy; prompt: string; opts: Parameters<PolicyCall>[1] }[] = [];
  const caller: Pick<LlmCaller, "forPolicy"> = {
    forPolicy: (policy) => async (prompt, opts) => { seen.push({ policy, prompt, opts }); return reply("답"); },
  };
  return { caller, seen, get lastSlot() { return llmCallSpec(seen[seen.length - 1].policy).primary; } };
}

const RUN: LlmRunEnv = { cwd: "/x", isWin: false, codexExecutable: "/bin/codex", env: { HOME: "/u" } as unknown as NodeJS.ProcessEnv, outputFile: () => "/tmp/o.md" };
/** 실제 createLlmCaller + exec 목 — 명령 라벨("codex:gpt-6.1-terra")로 실제로 부른 칸을 본다. */
function realCaller() {
  const labels: string[] = [];
  const caller = createLlmCaller({ exec: (cmd) => { labels.push(cmd.label); return { text: "A", usage: null, answeredId: null }; }, run: RUN, log: () => {}, onLimit: () => {} });
  return { caller, labels };
}

describe("종류마다 자기 칸으로 간다", () => {
  it("정리 노트가 이어 붙인 연결 제안은 연결 제안 잡의 칸을 따른다", async () => {
    // note 잡 행 = codex gpt-6.2-sol low · suggest 잡 행 = codex gpt-6.1-terra low(사람이 둔 값)
    const policies = resolveCallPolicies(llmRow({ provider: "codex", fallbackProvider: "claude" }), {
      note: jobRow("note", { provider: "codex", model: "gpt-6.2-sol", effort: "low" }),
      suggest: jobRow("suggest", { provider: "codex", model: "gpt-6.1-terra", effort: "low" }),
    });
    const h = fakeCaller();
    const callLlm = createKindCallLlm(policies, h.caller, noPause, NOW);
    await callLlm("note", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    await callLlm("suggest", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
  });

  it("같은 집 잡의 두 종류도 따로 간다 — 종류 칸이 집 잡 칸보다 먼저다(저자 신원은 집 잡 칸 · 지금 소속은 종류 칸)", async () => {
    const policies = resolveCallPolicies(
      llmRow({ provider: "codex", fallbackProvider: "claude" }),
      { "verify.author": jobRow("verify.author", { provider: "codex", model: "gpt-6.1-terra", effort: "low" }) },
      { "author-affiliation": kindRow("author-affiliation", { provider: "codex", model: "gpt-6.2-sol", effort: "medium" }) },
    );
    const h = fakeCaller();
    const callLlm = createKindCallLlm(policies, h.caller, noPause, NOW);
    await callLlm("author-identity", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
    await callLlm("author-affiliation", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "medium" });
  });

  it("열네 종류 모두 자기 정책의 주 칸으로 부른다", async () => {
    const h = fakeCaller();
    const callLlm = createKindCallLlm(prod, h.caller, noPause, NOW);
    for (const k of CALL_KIND_IDS) {
      await callLlm(k, "p", {});
      expect(h.lastSlot, k).toEqual(llmCallSpec(toLlmCallPolicy(prod[k])).primary); // 정지가 없으면 그 종류의 정책 그대로
    }
    expect(h.seen).toHaveLength(CALL_KIND_IDS.length);
    expect(new Set(h.seen.map((s) => `${s.policy.model}/${s.policy.effort}`)).size).toBeGreaterThan(1); // 종류마다 칸이 같지 않다(전부 한 칸으로 가는 배선이 아니다)
  });

  it("프롬프트와 도구는 그대로 통과한다 — 도구는 호출이 정한다(종류의 도구 정책은 호출하는 러너가 allowedToolsFor로 읽어 넘긴다)", async () => {
    const h = fakeCaller();
    const callLlm = createKindCallLlm(prod, h.caller, noPause, NOW);
    await callLlm("venue-place", "P1", { allowedTools: ["WebSearch"] });
    await callLlm("curate", "P2", {});
    expect(h.seen.map((s) => ({ prompt: s.prompt, opts: s.opts }))).toEqual([
      { prompt: "P1", opts: { allowedTools: ["WebSearch"] } },
      { prompt: "P2", opts: {} },
    ]);
  });
});

describe("정지 — 종류마다 폴백 묶음으로 돈다", () => {
  it("종류마다 폴백 묶음으로 간다 — 주가 멈추면 폴백이 주", async () => {
    const h = fakeCaller();
    const callLlm = createKindCallLlm(prod, h.caller, pausedCodex, NOW);
    await callLlm("note", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
    await callLlm("author-identity", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "claude", model: "opus", effort: "high" }); // 같은 폴백 공급자도 종류마다 칸이 다르다
    // 바꿔 탄 호출은 폴백도 큰 모델로 다시도 없다
    expect(h.seen[0].policy).toMatchObject({ provider: "claude", fallback: false, escalation: null });
  });

  it("정지가 풀린 시각(지금과 같은 시각)이면 주 공급자로 간다", async () => {
    const h = fakeCaller();
    await createKindCallLlm(prod, h.caller, { claude: null, codex: NOW, agy: null }, NOW)("note", "p", {});
    expect(h.lastSlot).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
  });

  it("둘 다 멈추면 부르지 않고 막힘으로 끝난다 — LimitError의 하위형(러너는 blocked로 받는다)이되 ProviderPausedError라 새 한도가 아니다(주 공급자와 그 정지 시각은 알림용)", async () => {
    const h = fakeCaller();
    const callLlm = createKindCallLlm(prod, h.caller, pausedBoth, NOW);
    const e = await callLlm("note", "p", {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(LimitError);
    expect(e).toBeInstanceOf(ProviderPausedError);
    expect(asLimitError(e)).toMatchObject({ provider: "codex", resetAt: LATER });
    expect((e as Error).message).toContain(CALL_KINDS.note.label);
    expect((e as Error).message).toContain("codex");
    expect(h.seen).toHaveLength(0);
  });

  it("잡 단위로는 돌 수 있어도 그 종류의 공급자가 멈췄으면 그 종류만 막힌다 — 종류 칸이 주 공급자를 옮기고 전역 폴백이 꺼진 경우(잡 판정은 scheduler blockingProvider가 이 종류를 보고 먼저 거른다)", async () => {
    const llm = llmRow({ provider: "claude", fallbackProvider: null });
    const policies = resolveCallPolicies(llm, {}, { curate: kindRow("curate", { provider: "codex", model: "gpt-6.2-astra", effort: "low" }) });
    // 잡 단위 공급자 판정(routeProvider)만 보면 claude가 살아 있어 이 잡을 돌릴 수 있다 — 종류 단위가 더 좁다
    expect(routeProvider(resolveJobPolicy(JOB_META.curate, undefined, llm), pausedCodex, NOW)).toBe("claude");
    const h = fakeCaller();
    const callLlm = createKindCallLlm(policies, h.caller, pausedCodex, NOW);
    const e = await callLlm("curate", "p", {}).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ProviderPausedError);
    expect(asLimitError(e)).toMatchObject({ provider: "codex", resetAt: LATER });
    expect((e as Error).message).toContain("폴백 없음");
    await callLlm("note", "p", {}); // 다른 종류는 그대로 간다
    expect(h.lastSlot.provider).toBe("claude");
    expect(h.seen).toHaveLength(1);
  });
});

describe("큰 모델로 다시(strong)는 그 종류의 칸으로", () => {
  it("다시 물을 칸이 있는 종류는 전역 칸으로 · 없는 종류는 strong도 그 종류의 칸 그대로", async () => {
    const h = realCaller();
    const callLlm = createKindCallLlm(prod, h.caller, noPause, NOW);
    await callLlm("author-identity", "p", {});
    await callLlm("author-identity", "p", { strong: true });
    expect(h.labels).toEqual(["codex:gpt-6.1-terra", `codex:${CODEX_DEFAULT_MODEL}`]);
    // 개념 목록 정리는 이미 전역 모델(astra)이라 다시 물을 칸이 없다 — 러너는 canEscalate로 미리 거른다
    expect(prod.curate.escalation).toBeNull();
    await callLlm("curate", "p", { strong: true });
    expect(h.labels[2]).toBe(`codex:${CODEX_DEFAULT_MODEL}`);
  });
});

describe("JobCtx.callPolicies — 같은 정지를 건 값(routedCallPolicies)", () => {
  it("열네 종류가 모두 있고, 아무것도 멈추지 않았으면 받은 정책 그대로다", () => {
    const routed = routedCallPolicies(prod, noPause, NOW);
    expect(Object.keys(routed)).toEqual([...CALL_KIND_IDS]);
    for (const k of CALL_KIND_IDS) expect(routed[k], k).toBe(prod[k]);
  });

  it("주가 멈춰 폴백으로 바꿔 타면 그 종류의 큰 모델로 다시는 없다 — canEscalate가 읽는 값", () => {
    expect(prod["author-identity"].escalation).toEqual({ model: null, effort: null });
    const routed = routedCallPolicies(prod, pausedCodex, NOW);
    expect(routed["author-identity"]).toMatchObject({ primary: { provider: "claude" }, fallback: null, escalation: null });
    // agy 종류(첫 쪽)도 같다 — agy가 멈춰 codex로 바꿔 타면 hydrogen → neon 다시 묻기는 없다
    expect(prod["first-page"].escalation).toEqual({ model: null, effort: null });
    expect(routedCallPolicies(prod, { ...noPause, agy: LATER }, NOW)["first-page"]).toMatchObject({ primary: { provider: "codex" }, fallback: null, escalation: null });
    expect(routed.note.primary).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
  });

  it("쓸 공급자가 없는 종류도 값은 있다 — 큰 모델로 다시만 끈 원래 정책(그 종류의 호출은 막힘으로 끝난다)", () => {
    const routed = routedCallPolicies(prod, pausedAll, NOW);
    expect(routed["author-identity"]).toEqual({ ...prod["author-identity"], escalation: null });
    for (const k of CALL_KIND_IDS) expect(routed[k].escalation, k).toBeNull();
  });
});
