/**
 * 호출 종류 설계 §5 — 종류마다 주·폴백 칸을 푸는 해석(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸)과 멈춤 경로.
 *
 * 앞쪽은 DB 없이 `resolveCallPolicy`(순수)를 본다: ① 운영 모양(전역 codex · 칸 비움 · 폴백 켜짐 · 0082 뒤 잡 행 빔 · 종류 행 없음)에서 종류 열네 개가
 * 풀리는 값과, 그 값이 반영 전 운영 실효값과 같은지(바뀌는 것은 설계 §5 목록뿐) ② 층 순서와 공급자 묶음 규칙 ③ 폴백 ④ 큰 모델로 다시 ⑤ 멈춤 경로.
 * 뒤쪽은 PGlite로 `loadKindPolicyRows` · `loadCallPolicies`(어느 행이 어느 종류에 닿는지)를 본다.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CODEX_DEFAULT_MODEL, jobPolicy, llmKindPolicy, llmPolicy, type KindPolicyRow } from "@/db/schema";
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import type { JobId } from "@/jobs/ids";
import { llmCallSpec, toLlmCallPolicy } from "@/jobs/llm-call";
import type { LlmProvider } from "@/jobs/llm-vocab";
import { routedCallPolicy } from "@/jobs/loop";
import { RECOMMENDATIONS, recommendedPrimary, type ModelRecommendations } from "@/jobs/model-recommendations";
import {
  installedRecommendations, loadCallPolicies, loadKindPolicyRows, resolveCallPolicies, resolveCallPolicy, resolveJobPolicy,
  type EffectiveCallPolicy, type JobPolicyRow, type LlmPolicy,
} from "@/jobs/policy";
import { JOB_META } from "@/jobs/registry-meta";
import { routeProvider, type ProviderPause } from "@/jobs/scheduler";
import { createTestDb, type TestDb } from "../helpers/db";
import { LLM_POLICY } from "./runners/ctx-fixture";

const NOW = new Date("2026-12-06T00:00:00Z");
const LATER = new Date(NOW.getTime() + 3_600_000);
const SAVED = new Date("2026-12-05T07:03:00Z");

/** 전역 행 — 폴백 공급자를 따로 주지 않으면 주 공급자가 아닌 claude · codex 하나(옛 체크박스 "폴백 켬"이 가리키던 값 — 0084가 그대로 옮겼다). 끄려면 fallbackProvider: null. */
const llmRow = (over: Partial<LlmPolicy> = {}): LlmPolicy => {
  const provider = over.provider ?? LLM_POLICY.provider;
  return { ...LLM_POLICY, fallbackProvider: provider === "claude" ? "codex" : "claude", ...over };
};
const jobRow = (over: Partial<JobPolicyRow> = {}): JobPolicyRow => ({
  jobId: "note", enabled: true, perHour: null, intervalDays: null, provider: null, model: null, effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, manualRequestedAt: null, updatedAt: SAVED, ...over,
});
const kindRow = (over: Partial<KindPolicyRow> = {}): KindPolicyRow => ({
  kindId: "note", provider: null, model: null, effort: null,
  fallbackProvider: null, fallbackModel: null, fallbackEffort: null, updatedAt: SAVED, ...over,
});
/** 추천표에서 한 칸만 바꾼 고정 표 — 어휘 밖 값을 끼워 "쓸 수 없는 추천"을 만든다. base를 넘기면 그 위에 한 칸 더 바꾼다. */
const withRec = (kind: CallKindId, provider: LlmProvider, model: string, effort = "low", base: ModelRecommendations = RECOMMENDATIONS): ModelRecommendations => ({
  ...base, kinds: { ...base.kinds, [kind]: { ...base.kinds[kind], [provider]: { model, effort, why: "시험용" } } },
});

/** 행을 DB 없이 받아 종류 전부를 푼다 — loadCallPolicies와 같은 짝짓기(종류 칸 = 그 종류 id · 잡 칸 = 그 종류의 집 잡). 읽기 쪽 짝짓기는 아래 PGlite 묶음이 따로 핀한다. */
function loadFixturePolicies(input: {
  llm?: Partial<LlmPolicy>; jobs?: Partial<Record<JobId, JobPolicyRow>>; kinds?: Partial<Record<CallKindId, KindPolicyRow>>;
}): Record<CallKindId, EffectiveCallPolicy> {
  const llm = llmRow(input.llm);
  return Object.fromEntries(CALL_KIND_IDS.map((k) => [
    k, resolveCallPolicy(k, { job: input.jobs?.[CALL_KINDS[k].home], kind: input.kinds?.[k] }, llm),
  ])) as Record<CallKindId, EffectiveCallPolicy>;
}

const noPause: ProviderPause = { claude: null, codex: null, agy: null };
const pausedCodex: ProviderPause = { claude: null, codex: LATER, agy: null };
const pausedClaude: ProviderPause = { claude: LATER, codex: null, agy: null };
const pausedBoth: ProviderPause = { claude: LATER, codex: LATER, agy: null };
const pausedAgy: ProviderPause = { claude: null, codex: null, agy: LATER };

/** 추천표가 agy를 주 공급자로 둔 일곱 종류(설계 §13.1). */
const AGY_KINDS: readonly CallKindId[] = ["venue-place", "venue-year", "institution-promote", "benchmark-verify", "first-page", "citation-verify", "recommend-approach"];

// 운영 — 전역 codex · 폴백 켜짐 · 모델 칸 비움. 0082가 추천표와 같은 잡 덮어쓰기 일곱 행을 비운 뒤라 잡 행도 종류 행도 없다.
const prod = loadFixturePolicies({ llm: { provider: "codex", fallbackProvider: "claude" } });

describe("운영 모양에서 종류마다 풀린다", () => {
  it("종류 열네 개가 모두 풀리고, 집 잡은 선언(CALL_KINDS)과 같다", () => {
    expect(Object.keys(prod)).toEqual([...CALL_KIND_IDS]);
    for (const k of CALL_KIND_IDS) expect(prod[k], k).toMatchObject({ kind: k, home: CALL_KINDS[k].home });
  });

  it.each([
    ["note", "codex", "gpt-6.2-sol", "low", "recommended", "claude", "sonnet", "medium"],
    ["author-identity", "codex", "gpt-6.1-terra", "low", "recommended", "claude", "opus", "high"],
    ["curate", "codex", "gpt-6.2-astra", "low", "recommended", "claude", "sonnet", "medium"],
    ["concept-sections", "codex", "gpt-6.2-sol", "low", "recommended", "claude", "opus", "medium"],
    // 설계 §13.1 — agy가 주, 폴백은 지금 주 모델(codex 추천 칸)
    ["institution-promote", "agy", "gemini-4-neon", "medium", "recommended", "codex", "gpt-6.1-terra", "low"],
    ["citation-verify", "agy", "gemini-4-neon", "low", "recommended", "codex", "gpt-6.2-astra", "low"],
    ["first-page", "agy", "gemini-4-hydrogen", "low", "recommended", "codex", "gpt-6.1-terra", "low"],
  ])("운영 %s", (k, p, m, e, src, fp, fm, fe) => {
    const r = prod[k as CallKindId];
    expect(r.primary).toEqual({ provider: p, model: m, effort: e, source: src });
    expect(r.fallback).toMatchObject({ provider: fp, model: fm, effort: fe, source: "recommended" });
  });

  it("기관 프로필은 추천이 없어 지금과 같다 — codex 모델 기본값 · 폴백은 claude 개인 설정", () => {
    expect(prod["institution-profile"].primary).toEqual({ provider: "codex", model: null, effort: null, source: "default" });
    expect(prod["institution-profile"].fallback).toEqual({ provider: "claude", model: null, effort: null, source: "default" });
    expect(prod["institution-profile"].escalation).toBeNull();
  });

  // 운영 값 표 전부(열네 종류) — 그 공급자의 전역 모델(칸이 비면 CLI 기본)보다 **작은** 모델로 도는 종류만 전역 칸으로 다시 묻는다.
  // codex: 추천 sol 셋(정리 노트 · 연결 제안 · 개념 글) · terra 둘(저자 둘). astra(정리)와 추천이 없는 기관 프로필은 없다.
  // agy(설계 §13.2 — 전역 칸이 없어 가장 큰 neon과 견준다): hydrogen 둘(첫 쪽 · 다른 접근)만 있다. neon으로 도는 다섯(실린 곳 · 실린 해 · 표기 묶기 · 벤치마크 · 인용 쌍)은 없다.
  it("큰 모델로 다시 — 운영 값 표(열네 종류 전부): 그 공급자의 가장 큰 모델보다 작은 모델로 도는 일곱 종류만", () => {
    const smaller: readonly CallKindId[] = [
      "note", "suggest", "concept-sections", "author-identity", "author-affiliation", "first-page", "recommend-approach",
    ];
    for (const k of CALL_KIND_IDS) expect(prod[k].escalation, k).toEqual(smaller.includes(k) ? { model: null, effort: null } : null);
    expect(prod["institution-promote"].escalation).toBeNull();
    expect(prod["citation-verify"].escalation).toBeNull();
  });

  // 설계 §13 — 사용자 2026-12-09 "agy로 가능한 부분 agy로 넣고 agy가 한도 초과 일 때 codex 폴백은?" · "일단 7종류만 옮겨줘"
  it("agy 일곱 종류 — 주는 agy(추천), 폴백은 codex의 추천 칸(지금 주 모델)", () => {
    for (const k of CALL_KIND_IDS) {
      expect(prod[k].primary.provider, k).toBe(AGY_KINDS.includes(k) ? "agy" : "codex");
      expect(recommendedPrimary(k), k).toBe(AGY_KINDS.includes(k) ? "agy" : null);
    }
    for (const k of AGY_KINDS) {
      expect(prod[k].primary.source, k).toBe("recommended");
      const rec = RECOMMENDATIONS.kinds[k]!.codex!;
      expect(prod[k].fallback, k).toEqual({ provider: "codex", model: rec.model, effort: rec.effort, source: "recommended" });
    }
  });

  // 저장소가 공개라 agy가 없는 설치본이 있다(설계 §13.3) — 그 설치본은 일곱 종류를 전처럼 전역 주 공급자로 돌린다(claude만 있는 설치본이 codex로 가서 통째로 실패하지 않게).
  it("agy가 없는 설치본 — 추천 주 공급자 agy를 쓰지 않는다: 일곱 종류는 전역 주 공급자의 추천 칸 · 폴백은 전역 폴백(전과 같다)", () => {
    const recs = installedRecommendations(new Set<LlmProvider>(["claude", "codex"]));
    expect(recs.primary).toEqual({});
    expect(recs.kinds).toBe(RECOMMENDATIONS.kinds);
    expect(installedRecommendations(new Set<LlmProvider>(["claude", "codex", "agy"]))).toBe(RECOMMENDATIONS);
    const codexInstall = resolveCallPolicies(llmRow({ provider: "codex", fallbackProvider: "claude" }), {}, {}, recs);
    expect(codexInstall["venue-place"].primary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" });
    expect(codexInstall["venue-place"].fallback).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
    const claudeOnly = resolveCallPolicies(llmRow({ provider: "claude", fallbackProvider: "codex" }), {}, {}, recs);
    for (const k of AGY_KINDS) expect(claudeOnly[k].primary.provider, k).toBe("claude");
    // 추천표를 넘기지 않으면 저장소 표 그대로(순수 — 시험이 고정 표를 끼우는 자리)
    expect(resolveCallPolicies(llmRow({ provider: "codex" }))["venue-place"].primary.provider).toBe("agy");
  });

  it("agy 종류는 전역 주 공급자를 claude로 바꿔도 agy가 주이고 폴백은 codex다(추천표가 적은 폴백 — 코드 안의 짝 표가 아니다)", () => {
    const r = loadFixturePolicies({ llm: { provider: "claude", fallbackProvider: "codex" } });
    for (const k of AGY_KINDS) {
      expect(r[k].primary.provider, k).toBe("agy");
      expect(r[k].fallback?.provider, k).toBe("codex");
    }
    expect(r["author-identity"].primary.provider).toBe("claude");
  });

  it("사람이 둔 종류 칸 · 잡 칸의 공급자가 추천 주 공급자를 이긴다", () => {
    const byKind = loadFixturePolicies({ kinds: { "venue-place": kindRow({ kindId: "venue-place", provider: "codex" }) } })["venue-place"];
    expect(byKind.primary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" });
    expect(byKind.fallback?.provider).toBe("claude");
    const byJob = loadFixturePolicies({ jobs: { "verify.venue": jobRow({ jobId: "verify.venue", provider: "claude" }) } });
    expect(byJob["venue-place"].primary).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
    expect(byJob["venue-year"].primary.provider).toBe("claude");
  });

  it("agy 정지면 그 종류는 폴백 칸(codex)이 주가 된다 — 한도가 차면 codex가 받는다(설계 §13.4)", () => {
    for (const k of AGY_KINDS) {
      const routed = routedCallPolicy(prod[k], pausedAgy, NOW);
      expect(routed?.primary, k).toEqual(prod[k].fallback);
      expect(routed?.fallback ?? null, k).toBeNull();
    }
    expect(routedCallPolicy(prod.note, pausedAgy, NOW)).toEqual(prod.note); // agy를 안 쓰는 종류는 그대로
    expect(routedCallPolicy(prod["venue-place"], { ...pausedAgy, codex: LATER }, NOW)).toBeNull(); // 둘 다 정지 — 받을 공급자가 없다
  });

  it("큰 모델로 다시 — hydrogen으로 도는 첫 쪽은 neon · medium(agy 칸이 비면 CLI 기본 = 가장 큰 모델)으로 다시 묻는다", () => {
    const spec = llmCallSpec({ ...toLlmCallPolicy(prod["first-page"]), model: prod["first-page"].escalation!.model, effort: prod["first-page"].escalation!.effort });
    expect(spec.primary).toEqual({ provider: "agy", model: "gemini-4-neon", effort: "medium" });
    expect(spec.secondary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
  });

  it("새 DB(전역 claude) — claude 추천이 주, codex 추천이 폴백", () => {
    const r = loadFixturePolicies({ llm: { provider: "claude", fallbackProvider: "codex" } })["note"];
    expect(r.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    expect(r.fallback).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
  });

  // 반영 전 운영(2026-12-05 07:03Z 적용 — 설계 §5 "지금 실효값")의 잡 덮어쓰기 일곱 행. 0082가 비우기 전의 모양이고, 지금의 잡 단위 해석(resolveJobPolicy)이 낸 값이 "지금"이다.
  const BEFORE_0082: Partial<Record<JobId, JobPolicyRow>> = Object.fromEntries(([
    ["verify.venue", "gpt-6.1-terra"], ["verify.author", "gpt-6.1-terra"], ["affiliations", "gpt-6.1-terra"],
    ["enrich", "gpt-6.2-sol"], ["note", "gpt-6.2-sol"], ["suggest", "gpt-6.2-sol"], ["verify.benchmark", "gpt-6.2-sol"],
  ] as const).map(([jobId, model]) => [jobId, jobRow({ jobId, provider: "codex", model, effort: "low" })]));
  /** codex가 실제로 도는 값 — 모델 칸이 비면 CODEX_DEFAULT_MODEL, effort 칸이 비면 모델 기본값 low(설계 §5: ~/.codex/models_cache.json default_reasoning_level · 2026-12-05 실측). */
  const running = (s: { model: string | null; effort: string | null }) => ({ model: s.model ?? CODEX_DEFAULT_MODEL, effort: s.effort ?? "low" });
  /** 반영 전의 큰 모델로 다시 — 잡 단위 해석(resolveJobPolicy)이 풀던 칸이다(2026-12-06 최종 검토에서 그 칸을 걷었다 — 읽는 곳이 종류 정책뿐이라): 잡이 덮어쓴 모델이 전역 모델 이름
   *  (전역 칸이 비면 CODEX_DEFAULT_MODEL)과 다를 때만 있었고, 값은 전역 칸(운영은 비어 있다). 반영 전 기록과 견주려고 그 규칙을 여기에 적어 둔다. */
  const escalationBefore = (home: JobId) => {
    const model = BEFORE_0082[home]?.model ?? null;
    return model != null && model !== CODEX_DEFAULT_MODEL ? { model: null, effort: null } : null;
  };

  it("반영 전 운영과 비교 — 실효 주 모델 · effort · 큰 모델로 다시 여부는 소속 표기 묶기만 다르다(설계 §5 — agy로 옮긴 일곱 종류는 §13)", () => {
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    for (const k of CALL_KIND_IDS) {
      if (k === "institution-promote") continue; // 아래에서 따로 — 바뀌는 단 하나
      if (AGY_KINDS.includes(k)) continue; // 2026-12-09 agy로 옮겼다(위 "agy 일곱 종류")
      const home = CALL_KINDS[k].home;
      const before = resolveJobPolicy(JOB_META[home], BEFORE_0082[home], llm);
      expect(prod[k].primary.provider, k).toBe(before.provider);
      expect(running(prod[k].primary), k).toEqual(running(before));
      expect(prod[k].escalation, k).toEqual(escalationBefore(home));
    }
  });

  it("소속 표기 묶기는 astra low → terra low — 전역(astra)과 달라져 큰 모델로 다시가 새로 켜진다", () => {
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    const before = resolveJobPolicy(JOB_META["verify.institution"], BEFORE_0082["verify.institution"], llm);
    expect(running(before)).toEqual({ model: "gpt-6.2-astra", effort: "low" });
    expect(escalationBefore("verify.institution")).toBeNull();
    // 2026-12-09부터 주는 agy(§13) — terra low는 폴백 칸에 남는다
    expect(prod["institution-promote"].fallback).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "low" });
  });

  it("폴백은 추천표의 claude 칸으로 간다 — 기관 프로필 쓰기만 지금 그대로(claude 전역 칸 = 개인 설정) · agy 일곱 종류는 codex 칸(§13)", () => {
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    for (const k of CALL_KIND_IDS) {
      const before = resolveJobPolicy(JOB_META[CALL_KINDS[k].home], BEFORE_0082[CALL_KINDS[k].home], llm);
      const beforeFallback = { provider: before.fallbackProvider, model: before.fallbackModel, effort: before.fallbackEffort };
      const now = prod[k].fallback!;
      if (k === "institution-profile") expect(now, k).toMatchObject(beforeFallback);
      else if (AGY_KINDS.includes(k)) expect(now, k).toMatchObject({ provider: "codex", source: "recommended" });
      else expect(now, k).toMatchObject({ provider: "claude", source: "recommended" });
    }
  });
});

describe("층 — 종류 칸 → 집 잡 칸 → 추천표 → 전역 칸", () => {
  it("provider만 둔 잡 행은 그 provider의 추천을 쓴다", () => {
    const r = resolveCallPolicy("note", { job: jobRow({ provider: "codex" }) }, llmRow({ provider: "claude" }));
    expect(r.primary).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
  });

  it("사람이 둔 잡 칸이 추천을 이기고, 종류 칸이 잡 칸을 이긴다", () => {
    const job = jobRow({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    expect(resolveCallPolicy("citation-verify", { job }, llmRow({ provider: "codex" })).primary)
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "job" });
    expect(resolveCallPolicy("suggest", { job, kind: kindRow({ provider: "claude", model: "opus", effort: "high" }) }, llmRow({ provider: "codex" })).primary)
      .toEqual({ provider: "claude", model: "opus", effort: "high", source: "kind" });
  });

  it("어휘 밖 추천은 건너뛰고 남긴다", () => {
    const r = resolveCallPolicy("note", {}, llmRow({ provider: "codex" }), withRec("note", "codex", "gpt-9"));
    expect(r.primary.source).toBe("default");
    expect(r.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
  });

  it("추천의 effort가 어휘 밖이어도 그 추천은 통째로 건너뛴다 — 반쪽 추천을 '추천'이라 부르지 않는다", () => {
    const r = resolveCallPolicy("note", {}, llmRow({ provider: "codex", codexModel: "gpt-6.2-astra" }), withRec("note", "codex", "gpt-6.2-sol", "ultra"));
    expect(r.primary).toEqual({ provider: "codex", model: "gpt-6.2-astra", effort: null, source: "global" });
    expect(r.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-6.2-sol" });
  });

  it("쓸 수 있는 추천이면 알릴 것이 없다", () => {
    for (const k of CALL_KIND_IDS) expect(prod[k].unusableRecommendation, k).toBeNull();
  });

  it("행에서 빈 칸은 추천이 아니라 전역 칸의 같은 칸을 쓴다(지금 inVocabOr와 같은 뜻)", () => {
    const llm = llmRow({ provider: "codex", codexEffort: "medium" });
    expect(resolveCallPolicy("note", { job: jobRow({ provider: "codex", model: "gpt-6.1-terra" }) }, llm).primary)
      .toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "medium", source: "job" });
    // effort만 둔 행 — 모델은 전역 칸(비면 CLI 기본)이지 추천(sol)이 아니다
    expect(resolveCallPolicy("note", { kind: kindRow({ provider: "codex", effort: "high" }) }, llmRow({ provider: "codex" })).primary)
      .toEqual({ provider: "codex", model: null, effort: "high", source: "kind" });
  });

  it("행의 어휘 밖 값은 그 칸만 전역 칸을 따른다 — 오류가 아니다(검증을 우회한 행)", () => {
    const r = resolveCallPolicy("note", { job: jobRow({ provider: "codex", model: "sonnet", effort: "low" }) }, llmRow({ provider: "codex", codexModel: "gpt-6.1-terra" }));
    expect(r.primary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "job" });
  });

  it("provider 없이 model·effort만 둔 행은 읽지 않는다(J3 묶음) — 어휘 밖 provider도 같다", () => {
    const llm = llmRow({ provider: "codex" });
    expect(resolveCallPolicy("note", { job: jobRow({ model: "gpt-6.2-astra", effort: "high" }) }, llm).primary)
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
    expect(resolveCallPolicy("note", { kind: kindRow({ model: "opus", effort: "high" }) }, llm).primary.source).toBe("recommended");
    const bogus = jobRow({ provider: "gemini" as never, model: "gpt-6.2-astra", effort: "high" });
    expect(resolveCallPolicy("note", { job: bogus }, llm).primary).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
  });

  it("주 공급자는 종류 행 → 잡 행 → 전역 순이고, 다른 공급자로 둔 칸은 읽지 않는다", () => {
    const job = jobRow({ provider: "codex", model: "gpt-6.2-sol", effort: "high" });
    const r = resolveCallPolicy("note", { job, kind: kindRow({ provider: "claude" }) }, llmRow({ provider: "codex" }));
    expect(r.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    // 폴백도 주 칸 덮어쓰기(잡 행의 codex sol high)를 물려받지 않는다 — 추천표의 codex 칸
    expect(r.fallback).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
  });

  it("종류 행이 공급자만 두면 칸을 두지 않은 것이라 같은 공급자의 잡 행 칸이 이어진다", () => {
    const job = jobRow({ provider: "codex", model: "gpt-6.1-terra", effort: "high" });
    expect(resolveCallPolicy("note", { job, kind: kindRow({ provider: "codex" }) }, llmRow({ provider: "claude" })).primary)
      .toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "high", source: "job" });
  });

  it("추천이 없으면 전역 칸 — 하나라도 차 있으면 global, 둘 다 비면 default", () => {
    expect(resolveCallPolicy("institution-profile", {}, llmRow({ provider: "codex", codexModel: "gpt-6.2-sol" })).primary)
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: null, source: "global" });
    expect(resolveCallPolicy("institution-profile", {}, llmRow({ provider: "codex", codexEffort: "high" })).primary)
      .toEqual({ provider: "codex", model: null, effort: "high", source: "global" });
    expect(resolveCallPolicy("institution-profile", {}, llmRow({ provider: "claude", claudeModel: "opus", claudeEffort: "high" })).primary)
      .toEqual({ provider: "claude", model: "opus", effort: "high", source: "global" });
    expect(resolveCallPolicy("institution-profile", {}, llmRow({ provider: "claude" })).primary.source).toBe("default");
  });
});

// 사용자 2026-12-09 "관련해서는 내 취향인거고 모든 사람이 그렇게 쓰진 않을 거 아니야 … 시스템적으로는 동일 선상에 두는 것이 좋지 않은가?"
// — 어느 공급자를 어디에 먼저 두나(취향)는 추천표와 사람이 둔 칸이 정하고, 해석기는 세 공급자를 같은 규칙으로 푼다.
describe("공급자 셋은 같은 줄 — 전역에서도 고르고, 폴백 짝은 코드가 아니라 칸이 정한다", () => {
  it("전역 주 공급자를 agy로 둘 수 있다 — 추천 주 공급자가 없는 종류는 agy(전역 agy 칸)로 돌고 폴백은 전역 폴백 공급자", () => {
    const llm = llmRow({ provider: "agy", fallbackProvider: "claude", agyModel: "gemini-4-hydrogen", agyEffort: "low" });
    expect(resolveCallPolicy("institution-profile", {}, llm).primary).toEqual({ provider: "agy", model: "gemini-4-hydrogen", effort: "low", source: "global" });
    expect(resolveCallPolicy("institution-profile", {}, llm).fallback).toEqual({ provider: "claude", model: null, effort: null, source: "default" });
    const note = resolveCallPolicy("note", {}, llm);
    expect(note.primary).toEqual({ provider: "agy", model: "gemini-4-hydrogen", effort: "low", source: "global" });
    expect(note.fallback).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    // 추천표에 agy 칸이 있는 종류는 그 칸 · 추천 폴백(codex)이 전역 폴백(claude)보다 먼저다
    const fp = resolveCallPolicy("first-page", {}, llm);
    expect(fp.primary).toEqual({ provider: "agy", model: "gemini-4-hydrogen", effort: "low", source: "recommended" });
    expect(fp.fallback).toMatchObject({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" });
  });

  it("agy 전역 칸은 claude · codex와 같은 칸이다 — 비면 CLI 기본(가장 큰 neon)과 견주고, 두면 그 모델과 견준다(큰 모델로 다시)", () => {
    expect(resolveCallPolicy("first-page", {}, llmRow({ provider: "agy", fallbackProvider: "codex" })).escalation).toEqual({ model: null, effort: null });
    expect(resolveCallPolicy("first-page", {}, llmRow({ provider: "agy", agyModel: "gemini-4-neon", agyEffort: "high" })).escalation)
      .toEqual({ model: "gemini-4-neon", effort: "high" });
    // 전역 주 공급자가 codex여도 agy 칸은 agy로 도는 종류의 전역 칸이다 — hydrogen으로 낮추면 hydrogen 종류는 다시 물을 큰 모델이 없다
    expect(resolveCallPolicy("first-page", {}, llmRow({ provider: "codex", agyModel: "gemini-4-hydrogen" })).escalation).toBeNull();
    // 칸이 비지 않은 agy 칸은 추천이 없는 종류의 칸도 채운다
    expect(resolveCallPolicy("author-identity", { kind: kindRow({ kindId: "author-identity", provider: "agy" }) }, llmRow({ provider: "codex", agyEffort: "high" })).primary)
      .toEqual({ provider: "agy", model: null, effort: "high", source: "global" });
  });

  it("폴백 공급자는 코드의 짝 표가 아니다 — 종류 칸에 agy를 두고 폴백을 비우면 전역 폴백 공급자(claude)", () => {
    const r = resolveCallPolicy("author-identity", { kind: kindRow({ kindId: "author-identity", provider: "agy" }) }, llmRow({ provider: "codex", fallbackProvider: "claude" }));
    expect(r.primary.provider).toBe("agy");
    expect(r.fallback).toEqual({ provider: "claude", model: "opus", effort: "high", source: "recommended" });
  });

  it("주가 전역 폴백과 같으면 전역 주 공급자가 폴백이다", () => {
    const r = resolveCallPolicy("note", { kind: kindRow({ provider: "claude" }) }, llmRow({ provider: "codex", fallbackProvider: "claude" }));
    expect(r.fallback).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
    // 전역이 agy · 폴백 codex일 때 종류 칸이 codex면 — 폴백은 전역 주(agy)
    const agy = resolveCallPolicy("note", { kind: kindRow({ provider: "codex" }) }, llmRow({ provider: "agy", fallbackProvider: "codex" }));
    expect(agy.fallback).toEqual({ provider: "agy", model: null, effort: null, source: "default" });
  });

  it("전역 폴백을 끄면(null) 어느 종류에도 폴백이 없다 — 추천 폴백 · 사람이 둔 폴백 묶음이 있어도", () => {
    const off = llmRow({ provider: "codex", fallbackProvider: null });
    for (const k of CALL_KIND_IDS) expect(resolveCallPolicy(k, {}, off).fallback, k).toBeNull();
    expect(resolveCallPolicy("note", { kind: kindRow({ fallbackProvider: "agy" }) }, off).fallback).toBeNull();
  });

  it("설치 확인은 세 공급자 공통 — 추천표가 고른 공급자가 이 기기에 없으면 그 추천(주 · 폴백)을 건너뛴다", () => {
    const noCodex = installedRecommendations(new Set<LlmProvider>(["claude", "agy"]));
    expect(noCodex.primary).toEqual(RECOMMENDATIONS.primary);
    expect(noCodex.fallback).toEqual({});
    expect(noCodex.kinds).toBe(RECOMMENDATIONS.kinds);
    expect(installedRecommendations(new Set<LlmProvider>(["claude", "codex"])).fallback).toEqual(RECOMMENDATIONS.fallback);
    // claude + agy 설치본(전역 claude · 폴백 agy): 일곱 종류는 agy가 주, 폴백은 추천 codex를 건너뛰어 — 전역 폴백(agy)이 주와 같아 — 전역 주 claude
    const r = resolveCallPolicies(llmRow({ provider: "claude", fallbackProvider: "agy" }), {}, {}, noCodex);
    for (const k of AGY_KINDS) {
      expect(r[k].primary.provider, k).toBe("agy");
      expect(r[k].fallback?.provider, k).toBe("claude");
    }
    expect(r.note.fallback).toEqual({ provider: "agy", model: null, effort: null, source: "default" });
  });
});

describe("폴백 — 종류마다 (공급자 · 모델 · effort) 묶음", () => {
  it("폴백을 없애는 것은 전역 폴백 스위치 하나다 — 꺼져 있으면 폴백이 없다", () => {
    expect(resolveCallPolicy("note", {}, llmRow({ provider: "codex", fallbackProvider: null })).fallback).toBeNull();
    // 행에 폴백 묶음이 있어도 스위치가 꺼져 있으면 쓰이지 않는다
    const kind = kindRow({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" });
    expect(resolveCallPolicy("note", { kind }, llmRow({ provider: "codex", fallbackProvider: null })).fallback).toBeNull();
  });

  it("폴백 공급자가 주와 같게 적혀 있어도 폴백은 사라지지 않는다 — 그 층을 건너뛰고 주의 반대편(추천표 칸)으로 간다", () => {
    const r = resolveCallPolicy("note", { kind: kindRow({ fallbackProvider: "codex" }) }, llmRow({ provider: "codex" }));
    expect(r.fallback).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
  });

  it("층이 달라도 같다 — 종류 행이 주를 claude로 옮겨 잡 행의 폴백(claude)과 겹치면 그 층을 건너뛴다: 폴백은 반대편 codex의 추천 칸이고 claude 묶음은 새지 않는다", () => {
    const job = jobRow({ fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "low" });
    expect(resolveCallPolicy("note", { job, kind: kindRow({ provider: "claude" }) }, llmRow({ provider: "codex" })).fallback)
      .toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
    // 겹치지 않으면 그 묶음이 그대로 쓰인다
    expect(resolveCallPolicy("note", { job }, llmRow({ provider: "codex" })).fallback)
      .toEqual({ provider: "claude", model: "sonnet", effort: "low", source: "job" });
  });

  it("전역 주 공급자를 바꿔도 폴백이 사라지지 않는다 — 잡 행에 claude 폴백 묶음을 두고(전역 codex일 때 유효한 저장) 전역을 claude로 바꾼 경우", () => {
    const job = jobRow({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" }); // 주 칸은 비어 있다
    const before = resolveCallPolicy("note", { job }, llmRow({ provider: "codex" }));
    expect(before.primary).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
    expect(before.fallback).toEqual({ provider: "claude", model: "opus", effort: "high", source: "job" });
    // 전역을 claude로 바꾸면 그 층(claude)은 주와 겹쳐 건너뛴다 — 폴백은 반대편 codex의 추천 칸이고 claude 묶음(opus · high)은 새지 않는다
    const after = resolveCallPolicy("note", { job }, llmRow({ provider: "claude" }));
    expect(after.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    expect(after.fallback).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "recommended" });
    // 전역을 되돌리면 저장된 묶음이 그대로 다시 쓰인다
    expect(resolveCallPolicy("note", { job }, llmRow({ provider: "codex" })).fallback).toEqual(before.fallback);
  });

  it("폴백 공급자는 종류 행 → 잡 행 가운데 처음으로 주와 다른 층이 정한다 — 종류 행이 주와 같으면 건너뛰고 잡 행의 묶음을 쓴다(종류 행의 묶음은 새지 않는다)", () => {
    const job = jobRow({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" });
    const kind = kindRow({ fallbackProvider: "codex", fallbackModel: "gpt-6.1-terra", fallbackEffort: "medium" }); // 주(codex)와 같다
    expect(resolveCallPolicy("note", { job, kind }, llmRow({ provider: "codex" })).fallback)
      .toEqual({ provider: "claude", model: "opus", effort: "high", source: "job" });
    // 두 층이 모두 주와 같으면 둘 다 건너뛰고 반대편의 추천 칸
    const sameJob = jobRow({ fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low" });
    expect(resolveCallPolicy("note", { job: sameJob, kind }, llmRow({ provider: "codex" })).fallback)
      .toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
  });

  it("폴백도 같은 순서 — 종류 칸 → 잡 칸 → 추천표 → 전역 칸, 폴백 공급자는 종류 행 → 잡 행 → 주의 반대편", () => {
    const llm = llmRow({ provider: "codex", claudeModel: "opus", claudeEffort: "high" });
    const job = jobRow({ fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "low" });
    const kind = kindRow({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "max" });
    expect(resolveCallPolicy("note", { job, kind }, llm).fallback).toEqual({ provider: "claude", model: "opus", effort: "max", source: "kind" });
    expect(resolveCallPolicy("note", { job }, llm).fallback).toEqual({ provider: "claude", model: "sonnet", effort: "low", source: "job" });
    // provider만 둔 폴백 묶음은 칸을 두지 않은 것 — 추천표의 claude 칸
    expect(resolveCallPolicy("note", { job: jobRow({ fallbackProvider: "claude" }) }, llm).fallback)
      .toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    // 추천도 없으면 전역 칸
    expect(resolveCallPolicy("institution-profile", { job: jobRow({ fallbackProvider: "claude" }) }, llm).fallback)
      .toEqual({ provider: "claude", model: "opus", effort: "high", source: "global" });
  });

  it("종류 행이 폴백 공급자만 두면 칸을 두지 않은 것이라 같은 공급자의 잡 행 폴백 칸이 이어진다", () => {
    const job = jobRow({ fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "low" });
    const kind = kindRow({ fallbackProvider: "claude" }); // 공급자만 — 칸을 두지 않은 것
    expect(resolveCallPolicy("note", { job, kind }, llmRow({ provider: "codex" })).fallback)
      .toEqual({ provider: "claude", model: "sonnet", effort: "low", source: "job" });
  });

  it("폴백의 빈 칸도 그 공급자의 전역 칸의 같은 칸을 쓴다", () => {
    const llm = llmRow({ provider: "codex", claudeEffort: "max" });
    expect(resolveCallPolicy("note", { kind: kindRow({ fallbackProvider: "claude", fallbackModel: "opus" }) }, llm).fallback)
      .toEqual({ provider: "claude", model: "opus", effort: "max", source: "kind" });
  });

  it("폴백 추천이 어휘 밖이면 그 폴백만 전역 칸으로 돌고, 주가 멀쩡하면 그 추천이 알림에 남는다", () => {
    const r = resolveCallPolicy("note", {}, llmRow({ provider: "claude" }), withRec("note", "codex", "gpt-9"));
    expect(r.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    expect(r.fallback).toEqual({ provider: "codex", model: null, effort: null, source: "default" });
    expect(r.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
  });

  it("주와 폴백의 추천이 모두 어휘 밖이면 알림은 주의 것 하나다(칸이 하나뿐 — provider가 어느 칸인지 말한다)", () => {
    const both = withRec("note", "codex", "gpt-9", "low", withRec("note", "claude", "haiku"));
    const r = resolveCallPolicy("note", {}, llmRow({ provider: "codex" }), both);
    expect(r.primary.source).toBe("default");
    expect(r.fallback?.source).toBe("default");
    expect(r.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
  });
});

describe("스케줄러가 보는 폴백 공급자(resolveJobPolicy)와 종류의 폴백이 같다", () => {
  const pauses: [string, ProviderPause][] = [["정지 없음", noPause], ["claude 정지", pausedClaude], ["codex 정지", pausedCodex], ["둘 다 정지", pausedBoth]];

  // agy 일곱 종류는 종류가 잡과 다른 공급자로 돈다 — 잡 판정은 그 종류를 blockingProvider ②(호출 종류 단위)로 본다(scheduler.test.ts).
  it("운영 모양 — agy로 옮기지 않은 일곱 종류는 집 잡이 보는 fallbackProvider = 종류의 폴백 공급자 · 정지 판정이 고르는 공급자도 같다", () => {
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    for (const k of CALL_KIND_IDS.filter((x) => !AGY_KINDS.includes(x))) {
      const job = resolveJobPolicy(JOB_META[CALL_KINDS[k].home], undefined, llm);
      expect(prod[k].fallback?.provider, k).toBe(job.fallbackProvider);
      for (const [name, paused] of pauses) {
        expect(routedCallPolicy(prod[k], paused, NOW)?.primary.provider ?? null, `${k} · ${name}`).toBe(routeProvider(job, paused, NOW));
      }
    }
  });

  it("전역 주 공급자를 바꾸는 경우 — 잡 행에 폴백 묶음이 있어도 둘이 같고, 어느 쪽이 멈춰도 스케줄러가 고른 공급자로 호출이 간다", () => {
    const row = jobRow({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" });
    for (const provider of ["codex", "claude"] as const) {
      const llm = llmRow({ provider });
      const job = resolveJobPolicy(JOB_META.note, row, llm);
      const call = resolveCallPolicy("note", { job: row }, llm);
      expect(call.fallback?.provider, provider).toBe(job.fallbackProvider);
      for (const [name, paused] of pauses) {
        expect(routedCallPolicy(call, paused, NOW)?.primary.provider ?? null, `${provider} · ${name}`).toBe(routeProvider(job, paused, NOW));
      }
    }
  });
});

describe("큰 모델로 다시 — 주 칸의 모델이 전역 모델과 다를 때만, 다시 물을 칸은 그 공급자의 전역 칸", () => {
  it("전역 칸이 차 있으면 그 값 그대로", () => {
    const llm = llmRow({ provider: "codex", codexModel: "gpt-6.2-astra", codexEffort: "high" });
    const r = resolveCallPolicy("note", { job: jobRow({ provider: "codex", model: "gpt-6.2-sol", effort: "low" }) }, llm);
    expect(r.escalation).toEqual({ model: "gpt-6.2-astra", effort: "high" });
  });

  it("주 모델이 전역 모델과 같으면 없다 — 전역이 비면 codex는 CODEX_DEFAULT_MODEL과 견준다", () => {
    expect(resolveCallPolicy("note", {}, llmRow({ provider: "codex", codexModel: "gpt-6.2-sol" })).escalation).toBeNull();
    expect(resolveCallPolicy("curate", {}, llmRow({ provider: "codex" })).primary.model).toBe(CODEX_DEFAULT_MODEL);
    expect(resolveCallPolicy("curate", {}, llmRow({ provider: "codex" })).escalation).toBeNull();
    const row = jobRow({ provider: "codex", model: CODEX_DEFAULT_MODEL, effort: "high" });
    expect(resolveCallPolicy("note", { job: row }, llmRow({ provider: "codex" })).escalation).toBeNull();
  });

  it("claude는 전역이 비면 CLI 기본이라 어떤 모델이든 다르다 · 전역과 같은 모델이면 없다", () => {
    expect(resolveCallPolicy("note", {}, llmRow({ provider: "claude" })).escalation).toEqual({ model: null, effort: null });
    expect(resolveCallPolicy("note", {}, llmRow({ provider: "claude", claudeModel: "sonnet", claudeEffort: "high" })).escalation).toBeNull();
  });

  it("모델 칸이 비어 CLI 기본으로 도는 주 칸에는 다시 물을 큰 모델이 없다", () => {
    expect(resolveCallPolicy("institution-profile", {}, llmRow({ provider: "claude" })).escalation).toBeNull();
  });

  it("effort만 둔 행은 모델이 전역 칸 그대로라 없다(지금 규칙 — 덮어쓴 모델이 있어야 한다)", () => {
    const llm = llmRow({ provider: "codex", codexModel: "gpt-6.2-sol" });
    expect(resolveCallPolicy("note", { job: jobRow({ provider: "codex", effort: "high" }) }, llm).escalation).toBeNull();
  });

  // 최종 검토 2026-12-06 — 추천표가 주 모델을 정하므로 "빠른 모델로 도는 종류"라는 처음 전제가 없다: 주 모델이 전역 모델보다 클 수 있다. "다르면"으로는 작은 모델에 다시 묻게 되므로
  // 전역 모델이 **엄밀히 더 클 때만** 다시 묻는다(크기 순서 llm-vocab MODELS_LARGEST_FIRST — codex는 CODEX_MODELS 순서, claude는 opus > sonnet).
  describe("크기 순서 — 전역 모델이 주 모델보다 클 때만 다시 묻는다", () => {
    it("전역 codex = sol — 개념 목록 정리(추천 astra)는 다시 물을 큰 모델이 없고, terra로 도는 종류는 sol로 다시 묻는다(전역 effort까지 그대로)", () => {
      const llm = llmRow({ provider: "codex", codexModel: "gpt-6.2-sol", codexEffort: "high" });
      const verify = resolveCallPolicy("curate", {}, llm);
      expect(verify.primary).toMatchObject({ model: "gpt-6.2-astra", source: "recommended" });
      expect(verify.escalation).toBeNull();
      const promote = resolveCallPolicy("author-identity", {}, llm);
      expect(promote.primary).toMatchObject({ model: "gpt-6.1-terra", source: "recommended" });
      expect(promote.escalation).toEqual({ model: "gpt-6.2-sol", effort: "high" });
      // 주 모델이 전역과 같은 sol이면 없다(같은 크기는 더 큰 것이 아니다)
      expect(resolveCallPolicy("note", {}, llm).escalation).toBeNull();
    });

    it("전역 codex가 가장 작은 luna여도 — codex로 도는 어느 종류도 luna로 다시 묻지 않는다(agy 일곱 종류는 agy 크기 순서 — 위 운영 값 표)", () => {
      const llm = llmRow({ provider: "codex", codexModel: "gpt-6-luna" });
      for (const k of CALL_KIND_IDS.filter((x) => !AGY_KINDS.includes(x))) expect(resolveCallPolicy(k, {}, llm).escalation, k).toBeNull();
    });

    it("전역 claude = sonnet — opus로 도는 종류는 없고(sonnet은 더 작다) sonnet으로 도는 종류도 같은 모델이라 없다", () => {
      const llm = llmRow({ provider: "claude", claudeModel: "sonnet", claudeEffort: "high" });
      for (const k of ["author-identity", "concept-sections", "suggest"] as const) {
        const r = resolveCallPolicy(k, {}, llm);
        expect(r.primary, k).toMatchObject({ provider: "claude", model: "opus", source: "recommended" });
        expect(r.escalation, k).toBeNull();
      }
      const note = resolveCallPolicy("note", {}, llm);
      expect(note.primary).toMatchObject({ provider: "claude", model: "sonnet" });
      expect(note.escalation).toBeNull();
    });

    it("전역 claude = opus — sonnet으로 도는 종류는 opus로 다시 묻고, opus로 도는 종류는 없다", () => {
      const llm = llmRow({ provider: "claude", claudeModel: "opus", claudeEffort: "max" });
      expect(resolveCallPolicy("note", {}, llm).escalation).toEqual({ model: "opus", effort: "max" });
      expect(resolveCallPolicy("author-identity", {}, llm).escalation).toBeNull();
    });

    it("전역 claude 칸이 비면 CLI 기본 = 가장 큰 claude 모델(opus) — sonnet 종류는 그 기본으로 다시 묻고 opus 종류는 알 수 없는 CLI 기본으로 묻지 않는다", () => {
      const llm = llmRow({ provider: "claude" });
      const sonnetKind = resolveCallPolicy("note", {}, llm);
      expect(sonnetKind.primary).toMatchObject({ provider: "claude", model: "sonnet" });
      expect(sonnetKind.escalation).toEqual({ model: null, effort: null });
      const opusKind = resolveCallPolicy("author-identity", {}, llm);
      expect(opusKind.primary).toMatchObject({ provider: "claude", model: "opus" });
      expect(opusKind.escalation).toBeNull();
    });

    it("사람이 둔 층의 큰 모델도 같다 — 전역보다 큰 모델로 둔 잡 칸은 없고, 전역보다 작은 모델로 둔 종류 칸은 전역 칸으로 다시 묻는다", () => {
      const llm = llmRow({ provider: "codex", codexModel: "gpt-6.1-terra", codexEffort: "medium" });
      const bigger = jobRow({ provider: "codex", model: "gpt-6.2-astra", effort: "high" });
      expect(resolveCallPolicy("note", { job: bigger }, llm).escalation).toBeNull();
      const smaller = kindRow({ provider: "codex", model: "gpt-6-luna", effort: "low" });
      expect(resolveCallPolicy("note", { kind: smaller }, llm).escalation).toEqual({ model: "gpt-6.1-terra", effort: "medium" });
    });

    it("다른 공급자로 옮긴 종류는 그 공급자의 전역 칸과 견준다 — 전역 codex(sol)에서 claude로 둔 종류의 큰 모델로 다시는 claude 전역 칸", () => {
      const llm = llmRow({ provider: "codex", codexModel: "gpt-6.2-sol", claudeModel: "opus", claudeEffort: "max" });
      const r = resolveCallPolicy("note", { kind: kindRow({ provider: "claude" }) }, llm);
      expect(r.primary).toMatchObject({ provider: "claude", model: "sonnet" });
      expect(r.escalation).toEqual({ model: "opus", effort: "max" });
    });

    it("어휘 밖 이름은 크기를 모른다 — 더 크다고 말하지 않아 다시 묻지 않는다(검증을 우회한 전역 칸)", () => {
      const llm = llmRow({ provider: "codex", codexModel: "gpt-9" });
      expect(resolveCallPolicy("institution-promote", {}, llm).escalation).toBeNull();
    });
  });
});

describe("멈춤 경로 — routedCallPolicy", () => {
  it("멈춤 — 주가 멈추면 폴백이 주가 되고, 둘 다 멈추면 null", () => {
    const routed = routedCallPolicy(prod["note"], pausedCodex, NOW)!;
    expect(routed.primary).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium" });
    expect(routed.fallback).toBeNull();
    expect(routed.escalation).toBeNull();
    expect(routedCallPolicy(prod["note"], pausedBoth, NOW)).toBeNull();
  });

  it("승격한 칸은 종류가 가진 폴백 칸 그대로다 — 출처와 종류 · 집 잡도 따라온다", () => {
    const routed = routedCallPolicy(prod["author-identity"], pausedCodex, NOW)!;
    expect(routed).toMatchObject({ kind: "author-identity", home: "verify.author" });
    expect(routed.primary).toEqual({ provider: "claude", model: "opus", effort: "high", source: "recommended" });
  });

  it("아무도 멈추지 않았으면 정책 그대로(같은 객체) — 지난 정지 시각(정확히 지금 포함)은 정지가 아니다", () => {
    expect(routedCallPolicy(prod["note"], noPause, NOW)).toBe(prod["note"]);
    expect(routedCallPolicy(prod["note"], { claude: NOW, codex: NOW, agy: NOW }, NOW)).toBe(prod["note"]);
  });

  it("주는 살아 있고 폴백 공급자만 멈췄으면 폴백만 닫는다 — 주 칸과 큰 모델로 다시는 그대로", () => {
    const p = prod["author-identity"];
    const routed = routedCallPolicy(p, pausedClaude, NOW)!;
    expect(routed).toEqual({ ...p, fallback: null });
    expect(routed.escalation).toEqual({ model: null, effort: null });
  });

  it("폴백이 없는 종류에서 주가 멈추면 쓸 공급자가 없다(null)", () => {
    const noFallback = loadFixturePolicies({ llm: { provider: "codex", fallbackProvider: null } })["note"];
    expect(routedCallPolicy(noFallback, pausedCodex, NOW)).toBeNull();
    expect(routedCallPolicy(noFallback, pausedClaude, NOW)).toBe(noFallback);
  });

  it("두 번째 인자만 넘기면 지금 시각으로 본다(운영 호출은 늘 지금)", () => {
    const forever: ProviderPause = { claude: null, codex: new Date("2999-01-01T00:00:00Z"), agy: null };
    expect(routedCallPolicy(prod["note"], forever)!.primary.provider).toBe("claude");
  });

  it("쓸 수 없는 추천 알림은 남은 칸의 것만 따라온다", () => {
    const primaryBad = resolveCallPolicy("note", {}, llmRow({ provider: "codex" }), withRec("note", "codex", "gpt-9"));
    expect(primaryBad.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
    expect(routedCallPolicy(primaryBad, pausedCodex, NOW)!.unusableRecommendation).toBeNull(); // 그 칸은 더 안 쓴다
    expect(routedCallPolicy(primaryBad, pausedClaude, NOW)!.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" });
    const fallbackBad = resolveCallPolicy("note", {}, llmRow({ provider: "claude" }), withRec("note", "codex", "gpt-9"));
    expect(routedCallPolicy(fallbackBad, pausedClaude, NOW)!.unusableRecommendation).toEqual({ provider: "codex", model: "gpt-9" }); // 폴백이 주가 됐다
    expect(routedCallPolicy(fallbackBad, pausedCodex, NOW)!.unusableRecommendation).toBeNull(); // 폴백을 닫았다
  });
});

describe("toLlmCallPolicy — 호출기가 읽는 형상", () => {
  it("주 칸 · 폴백 칸 · 다시 물을 칸이 그대로 옮겨 간다", () => {
    expect(toLlmCallPolicy(prod["note"])).toEqual({
      provider: "codex", fallback: true, model: "gpt-6.2-sol", effort: "low",
      fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: "medium", escalation: { model: null, effort: null },
    });
    expect(llmCallSpec(toLlmCallPolicy(prod["note"]))).toEqual({
      primary: { provider: "codex", model: "gpt-6.2-sol", effort: "low" },
      secondary: { provider: "claude", model: "sonnet", effort: "medium" },
    });
  });

  it("폴백이 없는 정책은 fallback false · 칸 셋 null — 호출 조립의 보조도 없다", () => {
    const closed = toLlmCallPolicy(routedCallPolicy(prod["note"], pausedClaude, NOW)!);
    expect(closed).toMatchObject({ fallback: false, fallbackProvider: null, fallbackModel: null, fallbackEffort: null });
    expect(llmCallSpec(closed).secondary).toBeNull();
    expect(toLlmCallPolicy(routedCallPolicy(prod["note"], pausedCodex, NOW)!)).toMatchObject({ provider: "claude", model: "sonnet", effort: "medium", escalation: null });
  });

  it("모델 칸이 빈 codex 주 칸은 호출 조립이 CODEX_DEFAULT_MODEL로 채운다 — 폴백 claude 칸은 CLI 기본", () => {
    expect(llmCallSpec(toLlmCallPolicy(prod["institution-profile"]))).toEqual({
      primary: { provider: "codex", model: CODEX_DEFAULT_MODEL, effort: null },
      secondary: { provider: "claude", model: null, effort: null },
    });
  });
});

describe("resolveCallPolicies — 읽어 둔 행으로 종류 전부를 푸는 순수 입구", () => {
  it("행 없이 부르면 종류마다 추천표 → 전역 칸이다 — 행을 읽지 않는 hasWork 전용 컨텍스트(JobCtx.callPolicies 필수 칸)가 채우는 값", () => {
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    expect(Object.keys(resolveCallPolicies(llm))).toEqual([...CALL_KIND_IDS]);
    expect(resolveCallPolicies(llm)).toEqual(prod);
  });

  it("행을 주면 종류마다 자기 종류 행과 집 잡 행으로 푼다 — loadCallPolicies가 읽은 행으로 부르는 같은 입구", () => {
    const jobs = { suggest: jobRow({ jobId: "suggest", provider: "codex", model: "gpt-6.1-terra", effort: "low" }) };
    const kinds = { note: kindRow({ provider: "claude", model: "opus", effort: "high" }) };
    const llm = llmRow({ provider: "codex", fallbackProvider: "claude" });
    const all = resolveCallPolicies(llm, jobs, kinds);
    expect(all).toEqual(loadFixturePolicies({ llm: { provider: "codex", fallbackProvider: "claude" }, jobs, kinds }));
    expect(all.suggest.primary).toMatchObject({ model: "gpt-6.1-terra", source: "job" });
    expect(all.note.primary).toMatchObject({ provider: "claude", model: "opus", source: "kind" });
  });
});

describe("읽기 — loadKindPolicyRows · loadCallPolicies(PGlite)", () => {
  let db: TestDb;
  beforeAll(async () => { db = await createTestDb(); });
  beforeEach(async () => {
    await db.delete(llmKindPolicy);
    await db.delete(jobPolicy);
    await db.delete(llmPolicy);
  });

  it("종류 행만 읽는다 — 행이 없는 것이 정상이고 읽기는 행을 만들지 않으며, 지금 종류 밖의 id는 버린다", async () => {
    expect(await loadKindPolicyRows(db)).toEqual({});
    await db.insert(llmKindPolicy).values([{ kindId: "suggest", provider: "claude", model: "opus", effort: "high" }, { kindId: "gone" as never }]);
    const rows = await loadKindPolicyRows(db);
    expect(Object.keys(rows)).toEqual(["suggest"]);
    expect(rows.suggest).toMatchObject({ provider: "claude", model: "opus", effort: "high" });
    expect(await db.select().from(llmKindPolicy)).toHaveLength(2);
  });

  it("종류마다 자기 종류 행과 집 잡 행을 읽는다 — 정리 노트 잡이 부르는 연결 제안도 연결 제안 잡의 칸을 따른다", async () => {
    await db.insert(llmPolicy).values({ id: "default", provider: "codex", fallbackProvider: "claude" });
    await db.insert(jobPolicy).values([
      { jobId: "note", provider: "codex", model: "gpt-6.1-terra", effort: "low" },
      { jobId: "suggest", provider: "claude", model: "opus", effort: "high", fallbackProvider: "codex", fallbackModel: "gpt-6.1-terra", fallbackEffort: "medium" },
    ]);
    await db.insert(llmKindPolicy).values({
      kindId: "curate", provider: "claude", model: "sonnet", effort: "low", fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low",
    });
    const all = await loadCallPolicies(db, undefined, RECOMMENDATIONS); // 이 기기에 agy가 있든 없든 같은 표로 견준다
    expect(all.note.primary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "job" });
    expect(all.suggest.primary).toEqual({ provider: "claude", model: "opus", effort: "high", source: "job" });
    expect(all.suggest.fallback).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "medium", source: "job" });
    expect(all.curate.primary).toEqual({ provider: "claude", model: "sonnet", effort: "low", source: "kind" });
    expect(all.curate.fallback).toEqual({ provider: "codex", model: "gpt-6.2-sol", effort: "low", source: "kind" });
    // 행이 없는 종류는 추천표 — 종류 행은 자기 종류에만 닿는다
    expect(all["author-identity"].primary).toEqual({ provider: "codex", model: "gpt-6.1-terra", effort: "low", source: "recommended" });
    expect(all["venue-place"].primary).toEqual({ provider: "agy", model: "gemini-4-neon", effort: "medium", source: "recommended" });
    expect(all["recommend-approach"].primary.source).toBe("recommended");
    // 같은 짝짓기로 DB 없이 푼 값과 같다
    expect(all).toEqual(loadFixturePolicies({
      llm: { provider: "codex" },
      jobs: {
        note: jobRow({ provider: "codex", model: "gpt-6.1-terra", effort: "low" }),
        suggest: jobRow({ provider: "claude", model: "opus", effort: "high", fallbackProvider: "codex", fallbackModel: "gpt-6.1-terra", fallbackEffort: "medium" }),
      },
      kinds: { curate: kindRow({ provider: "claude", model: "sonnet", effort: "low", fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low" }) },
    }));
  });

  it("전역 행을 넘기면 다시 읽지 않고, 안 넘기면 읽는다(없으면 새 DB의 기본 행 — claude · 폴백 켬)", async () => {
    const given = await loadCallPolicies(db, llmRow({ provider: "codex" }));
    expect(given.note.primary.provider).toBe("codex");
    expect(await db.select().from(llmPolicy)).toHaveLength(0);
    const fresh = await loadCallPolicies(db);
    expect(fresh.note.primary).toEqual({ provider: "claude", model: "sonnet", effort: "medium", source: "recommended" });
    expect(fresh.note.fallback).toMatchObject({ provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    expect(await db.select().from(llmPolicy)).toHaveLength(1);
  });
});
