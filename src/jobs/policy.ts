/**
 * 실행 정책 세 표의 읽기·쓰기·검증(실행 구조 리뉴얼 설계 §4 · J3 "전역 한 벌 + 잡별 덮어쓰기(선택)" · 호출 종류 설계 §5).
 *
 * - llm_policy(한 행 'default'): 주 공급자·폴백 공급자(null = 끔)·공급자별 모델/effort·조용한 시간·일일 총량·공급자 정지.
 *   공급자 셋(claude · codex · agy)은 어느 칸에서나 같은 줄이다(0084 — 사용자 2026-12-09 "시스템적으로는 동일 선상에"). 어느 공급자를 어디에 먼저 두나는
 *   추천표와 사람이 둔 칸이 정하고, 이 모듈에는 공급자 짝 표가 없다(폴백 공급자 = fallbackProviderOf 한 벌).
 * - job_policy(잡별 행): 켜짐·시간당 상한/주기·공급자 덮어쓰기(주·폴백)·수동 실행 표지. **행이 없는 것이 정상**이다 —
 *   없으면 레지스트리 메타 기본값으로 읽고, 사람이 무언가 바꾸는 순간 upsert로 생긴다(읽기는 행을 만들지 않는다).
 * - llm_kind_policy(종류별 행 — 0082): 호출 종류(잡 아래 한 단계 — call-kinds.ts)마다 주·폴백 덮어쓰기. 같은 규율로 행이 없는 것이 정상이다.
 *
 * 유효 정책 해석(resolveJobPolicy)을 순수 함수로 따로 두는 이유: "덮어쓰기 null = 전역" 상속을 데몬 판정(T3·T6)과
 * 화면(T7·T8)이 각자 다시 적으면 갈라진다 — 여기서 한 번 풀고 둘 다 결과만 읽는다.
 * 해석은 둘이고 역할이 다르다: resolveJobPolicy = **잡**(켜짐·상한·주기·스케줄러의 공급자 판정), resolveCallPolicy = **호출 종류**
 * (무엇을 묻나 — 호출이 실제로 쓰는 주·폴백 칸과 큰 모델로 다시). 종류 해석의 순서는 종류 칸 → 그 종류의 집 잡 칸 → 추천표
 * (model-recommendations.json) → 전역 칸이고, 주 호출과 폴백 호출이 같은 순서를 따른다.
 *
 * 덮어쓰기는 **공급자 단위 묶음**이다: job_policy·llm_kind_policy의 model·effort는 같은 행의 provider가 있을 때만 뜻이 있다.
 * provider 없이 model만 두면 전역 공급자가 바뀌는 순간 "codex에 sonnet" 같은 조합이 조용히 생긴다 — 검증이
 * 그 조합을 거부하고(provider 동반 필수), provider가 오면 model·effort를 늘 함께 쓴다(null = 그 공급자의 전역값).
 * 폴백 칸(fallback_provider·fallback_model·fallback_effort)도 같은 묶음이고 같은 검사 한 벌(readBundle)을 지난다 — 잡 칸과 종류 칸도 한 벌이다.
 * 한 가지를 더 거부한다: 저장한 뒤 그 행의 폴백 공급자가 그 순간의 실효 주 공급자와 같은 저장(kindFallbackProviderError · jobFallbackProviderError — 설계 §5).
 *
 * 공급자 정지(paused_<p>_until)와 수동 표지(manual_requested_at)는 저장 폼 필드가 아니다 — 값 편집이 정지를 조용히
 * 풀거나 실행을 걸면 안 된다(구 노트 정책 저장소의 PolicyPause와 같은 규율). 전용 함수로만 바뀐다. `updatedAt`은 사람의
 * 저장(save* 두 함수)만 갱신한다. NOTIFY는 여기서 보내지 않는다 — 이 모듈은 DB I/O만이고 깨우기는 API 라우트(T7) 몫이다.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import {
  CODEX_DEFAULT_MODEL, jobPolicy, llmKindPolicy, llmPolicy, LLM_PROVIDERS, type KindPolicyRow, type LlmProvider,
} from "@/db/schema";
import { CALL_KIND_IDS, isCallKindId, type CallKindId } from "./call-kind-ids";
import { CALL_KINDS } from "./call-kinds";
import { JOB_IDS, isJobId, type JobId } from "./ids";
import { MODELS_LARGEST_FIRST, PROVIDER_VOCAB, isLargerModel, isLlmProvider } from "./llm-vocab";
import { RECOMMENDATIONS, recommendationFor, recommendedFallback, recommendedPrimary, type ModelRecommendations } from "./model-recommendations";
import { installedProviders } from "./llm-exec";
import { POLICY_BOUNDS } from "./policy-bounds";
import { JOB_META, type JobMeta } from "./registry-meta";

export type LlmPolicy = typeof llmPolicy.$inferSelect;
export type JobPolicyRow = typeof jobPolicy.$inferSelect;

/** 한 잡이 지금 따라야 할 값 — 행·메타 기본값·전역 정책을 합친 결과(판정·화면·러너가 읽는 형상). */
export type EffectiveJobPolicy = {
  jobId: JobId;
  enabled: boolean;
  /** immediate·batch만. periodic은 null. */
  perHour: number | null;
  /** periodic만. immediate·batch는 null. */
  intervalDays: number | null;
  /** usesProvider=false인 잡(수확 6종)은 전역 공급자를 그대로 싣지만 쓰이지 않는다. */
  provider: LlmProvider;
  /** usesProvider=false면 false. */
  fallback: boolean;
  /** null = 그 공급자의 CLI 기본. usesProvider=false면 null. */
  model: string | null;
  effort: string | null;
  /** 폴백 호출(주 호출이 죽거나 한도면 1회)의 공급자 = 전역 폴백 공급자(provider와 같으면 전역 주 공급자 — fallbackProviderOf). fallback=false면 null(아래 두 칸도 null).
   *  러너(T5)가 폴백 호출을 조립할 때 다시 전역을 읽지 않도록 여기서 함께 푼다. */
  fallbackProvider: LlmProvider | null;
  /** 보조 공급자의 **전역** 모델·effort 칸(llm_policy.<p>Model·<p>Effort) — 잡 덮어쓰기는 주 공급자에만 걸린다. */
  fallbackModel: string | null;
  fallbackEffort: string | null;
  manualRequestedAt: Date | null;
};

export type LlmPolicyPatch = Partial<Pick<LlmPolicy,
  "provider" | "fallbackProvider" | "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort" | "agyModel" | "agyEffort"
  | "windowStartHour" | "windowEndHour" | "dailyCap">>;
export type JobPolicyPatch = Partial<Pick<JobPolicyRow,
  "enabled" | "perHour" | "intervalDays" | "provider" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort">>;
/** 종류 칸의 부분 갱신 — 주 묶음(provider·model·effort)과 폴백 묶음(fallback*)뿐이다. 켜짐·상한·주기는 잡의 것이라 종류 칸에 없다. */
export type KindPolicyPatch = Partial<Pick<KindPolicyRow,
  "provider" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort">>;

/** reset_at을 모르는 한도 정지의 길이(판정 R2). `paused_<p>_until` null은 "정지 아님"이라 무기한을 표현할 칸이
 *  없다 — 1시간 뒤 판정이 탐침처럼 다시 시도하고, 또 막히면 다시 1시간(비용은 막힌 호출 1회). 0051 백필과 같은 값. */
export const PROVIDER_PAUSE_UNKNOWN_RESET_MS = 60 * 60_000;

/** 숫자 입력 경계. 0은 받지 않는다 — "끔"은 enabled 한 길이다(상한 0이 사실상 끔이 되면 화면이 두 스위치를 갖는다).
 *  값은 순수 모듈 policy-bounds.ts 한 벌 — /status/jobs 입력칸 min·max도 같은 표를 읽는다(여기는 재수출). */
export { POLICY_BOUNDS };

// ─── 해석(순수) ──────────────────────────────────────────────────────────────

/** 전역 행에서 그 공급자의 모델·effort 칸 — 공급자마다 같은 모양의 두 칸이다(agy 칸은 0084).
 *  잡 단위 라우팅(loop.ts routedPolicy — 정지로 폴백 공급자가 주가 될 때)도 이 한 벌을 읽는다. */
export function globalSlots(llm: LlmPolicy, p: LlmProvider): { model: string | null; effort: string | null } {
  if (p === "claude") return { model: llm.claudeModel, effort: llm.claudeEffort };
  if (p === "codex") return { model: llm.codexModel, effort: llm.codexEffort };
  return { model: llm.agyModel, effort: llm.agyEffort };
}

/**
 * 폴백 공급자 한 벌(0084 — 공급자 셋은 같은 줄): 전역 폴백 공급자가 비면(null = 끔) 폴백이 없다. 있으면 위 층의 폴백 공급자(종류 칸 · 집 잡 칸 · 추천표 — 부르는 쪽이
 * 순서대로 넘긴다) → 전역 폴백 → 전역 주 가운데 **처음으로 주와 다른 공급자**다. 주와 같아진 층은 오류가 아니라 건너뛴다(저장 뒤 다른 칸이 바뀌어 겹칠 수 있다 — 설계 §5).
 * 코드에는 짝 표(예전 "반대편" — claude ↔ codex · agy → codex)가 없다: 누가 누구의 폴백인가는 칸이 정한다.
 */
function fallbackProviderOf(
  primary: LlmProvider, layers: readonly (string | null | undefined)[], llm: Pick<LlmPolicy, "provider" | "fallbackProvider">,
): LlmProvider | null {
  if (!isLlmProvider(llm.fallbackProvider)) return null;
  return [...layers, llm.fallbackProvider, llm.provider].find((p): p is LlmProvider => isLlmProvider(p) && p !== primary) ?? null;
}

/** 잡 밖의 호출(웹 논문 질문·구절 해설 — 2026-09-24 LLM 스택 통합)이 쓰는 호출 정책: 잡 덮어쓰기가 없으니 주 칸도 전역 칸이고,
 *  폴백 칸은 resolveJobPolicy와 같은 규칙(전역 폴백 공급자의 전역 칸 — fallbackProviderOf). 정지·라우팅은 호출부(scheduler routeProvider·loop routedPolicy)가 건다. */
export function globalCallPolicy(
  llm: LlmPolicy,
): Pick<EffectiveJobPolicy, "provider" | "fallback" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort"> {
  const provider = llm.provider;
  const g = globalSlots(llm, provider);
  const fallbackProvider = fallbackProviderOf(provider, [], llm);
  const fb = fallbackProvider ? globalSlots(llm, fallbackProvider) : { model: null, effort: null };
  return {
    provider, fallback: fallbackProvider != null, model: g.model, effort: g.effort,
    fallbackProvider, fallbackModel: fb.model, fallbackEffort: fb.effort,
  };
}

/** 덮어쓰기 값이 그 공급자의 어휘 안이면 그 값, 밖(검증 우회 행 — "codex에 sonnet")이거나 null이면 전역값. */
function inVocabOr(v: string | null, vocab: readonly string[], fallbackValue: string | null): string | null {
  return v != null && vocab.includes(v) ? v : fallbackValue;
}

/** 어려우면 큰 모델로 다시(2026-11-26)의 칸 — 그 공급자의 **전역 모델이 주 칸의 모델보다 엄밀히 클 때만** = 그 공급자의 전역 칸(모델·effort). 크기 순서는 llm-vocab MODELS_LARGEST_FIRST 한 곳이다.
 *  전역 모델이 비면 이름은 그 CLI의 기본이다: codex는 CODEX_DEFAULT_MODEL, claude는 가장 큰 모델(opus — 칸이 비면 CLI 기본이 Opus다), agy는 가장 큰 모델(AGY_DEFAULT_MODEL = gemini-4-neon). 같거나 작으면 없다 — 추천표가 주 모델을 정하는 지금은
 *  주 모델이 전역 모델보다 클 수 있어(전역을 sol로 낮춘 codex의 인용 쌍 판정 astra) "다르면"으로는 작은 모델에 다시 묻게 된다(2026-12-06 최종 검토). 크기를 모르는 이름(어휘 밖)도 없다.
 *  주 칸의 모델이 비면(CLI 기본으로 돈다) 다시 물을 큰 모델이 없다. 호출 종류 단위(resolveCallPolicy)만 이 규칙을 쓴다. */
function escalationFor(
  provider: LlmProvider, model: string | null, global: { model: string | null; effort: string | null },
): { model: string | null; effort: string | null } | null {
  const globalName = global.model ?? (provider === "codex" ? CODEX_DEFAULT_MODEL : MODELS_LARGEST_FIRST[provider][0]);
  return model != null && isLargerModel(provider, globalName, model) ? { model: global.model, effort: global.effort } : null;
}

/**
 * 메타 + 잡 행(없으면 undefined) + 전역 → 유효 정책. 검증을 우회한 행(모드에 안 맞는 칸·어휘 밖 provider·
 * 그 provider 어휘 밖의 model/effort·공급자 안 쓰는 잡의 덮어쓰기)도 여기서 무시돼 판정이 엉뚱한 값을 보지 않는다.
 */
/** 켜짐 해석 한 벌 — 행이 있으면 행, 없으면 메타 기본값. resolveJobPolicy와 loadJobEnabled가 같이 쓴다. */
function effectiveEnabled(meta: JobMeta, row: Pick<JobPolicyRow, "enabled"> | undefined): boolean {
  return row?.enabled ?? meta.defaults.enabled;
}

export function resolveJobPolicy(meta: JobMeta, row: JobPolicyRow | undefined, llm: LlmPolicy): EffectiveJobPolicy {
  const periodic = meta.mode === "periodic";
  const override = meta.usesProvider && row != null && isLlmProvider(row.provider) ? row : null;
  const provider: LlmProvider = override ? (override.provider as LlmProvider) : llm.provider;
  const global = globalSlots(llm, provider);
  const vocab = PROVIDER_VOCAB[provider];
  const fallbackProvider = meta.usesProvider ? fallbackProviderOf(provider, [], llm) : null;
  const fallback = fallbackProvider != null;
  const fallbackSlots = fallbackProvider ? globalSlots(llm, fallbackProvider) : { model: null, effort: null };
  return {
    jobId: meta.id,
    enabled: effectiveEnabled(meta, row),
    perHour: periodic ? null : (row?.perHour ?? meta.defaults.perHour ?? null),
    intervalDays: periodic ? (row?.intervalDays ?? meta.defaults.intervalDays ?? null) : null,
    provider,
    fallback,
    model: !meta.usesProvider ? null : inVocabOr(override?.model ?? null, vocab.models, global.model),
    effort: !meta.usesProvider ? null : inVocabOr(override?.effort ?? null, vocab.efforts, global.effort),
    fallbackProvider,
    fallbackModel: fallbackSlots.model,
    fallbackEffort: fallbackSlots.effort,
    manualRequestedAt: row?.manualRequestedAt ?? null,
  };
}

// ─── 호출 종류 해석(순수 — 호출 종류 설계 §5 · §5.1) ──────────────────────────────

/** 한 칸이 어느 층에서 왔나 — 화면이 출처 낱말로 보인다(추천 날짜 · 이 종류에 따로 둠 · <집 잡 이름> 잡에 따로 둠 · 전역 칸 · CLI 기본). */
export type PolicySource = "kind" | "job" | "recommended" | "global" | "default";

/** 호출에 실리는 한 칸. model·effort null = 그 CLI 기본(codex 모델 null은 호출 조립이 CODEX_DEFAULT_MODEL로 채운다 — llm-call.ts slotFor). */
export type CallSlotView = { provider: LlmProvider; model: string | null; effort: string | null; source: PolicySource };

/** 호출 종류 하나가 지금 따라야 할 값 — 종류 행 · 집 잡 행 · 추천표 · 전역 정책을 합친 결과(호출 조립 · 화면이 읽는 형상). 잡 단위(EffectiveJobPolicy)의
 *  켜짐 · 상한 · 스케줄러 판정은 여기 없다. */
export type EffectiveCallPolicy = {
  kind: CallKindId;
  /** 집 잡 — 이 종류가 모델 설정을 물려받는 잡(CALL_KINDS[kind].home). */
  home: JobId;
  primary: CallSlotView;
  /** 주 호출이 죽거나 한도면 한 번 더 부를 칸. null = 폴백 없음 — resolveCallPolicy가 돌려준 값에서는 전역 폴백 공급자가 꺼져 있을 때(null)뿐이다("폴백 없음" 값은 두지 않는다 — 설계 §5).
   *  공급자 정지를 건 정책(loop.ts routedCallPolicy)에서는 폴백 공급자가 정지이거나 폴백이 주로 올라가도 null이다. 있으면 공급자가 주와 다르다. */
  fallback: CallSlotView | null;
  /** 어려우면 큰 모델로 다시 — 주 공급자의 전역 모델이 주 칸의 모델보다 클 때만 그 공급자의 전역 칸(규칙은 escalationFor 한 벌 — 크기 순서는 llm-vocab). null = 따로 물을 큰 모델이 없다. */
  escalation: { model: string | null; effort: string | null } | null;
  /** 추천표의 그 칸이 지금 어휘 밖(또는 effort가 어휘 밖)이라 건너뛴 추천(§5.1 "쓸 수 없는 추천") — 그 층을 건너뛰고 전역 칸으로 돈다. 칸이 하나라
   *  주 칸의 것이 먼저 오고, 주 칸이 멀쩡할 때만 폴백 칸의 것이 온다. provider가 어느 칸의 추천인지 말한다. */
  unusableRecommendation: { provider: LlmProvider; model: string } | null;
};

/** 한 층(종류 행 · 잡 행)의 공급자 묶음 — 주 칸은 (provider·model·effort), 폴백 칸은 (fallback_provider·fallback_model·fallback_effort). 두 표가 같은 모양이라 한 함수가 읽는다. */
type SlotBundle = { provider: string | null; model: string | null; effort: string | null };

function fallbackBundleOf(row: Pick<JobPolicyRow, "fallbackProvider" | "fallbackModel" | "fallbackEffort"> | undefined): SlotBundle | undefined {
  return row && { provider: row.fallbackProvider, model: row.fallbackModel, effort: row.fallbackEffort };
}

/** 묶음의 공급자 — 비었거나 어휘 밖(검증을 우회한 행)이면 null. */
function bundleProvider(b: SlotBundle | undefined): LlmProvider | null {
  return b != null && isLlmProvider(b.provider) ? b.provider : null;
}

/** 한 공급자 칸 하나를 푼다 — 주 칸이든 폴백 칸이든 같은 순서(종류 칸 → 집 잡 칸 → 추천표 → 전역 칸).
 *  · 사람이 둔 층은 공급자 단위 묶음이다(J3): 그 칸의 공급자와 같은 provider로 model이나 effort를 두었을 때만 뜻이 있다. provider만 둔 묶음은 칸을 두지 않은 것이고,
 *    다른 공급자로 둔 묶음은 이 칸에 안 닿는다. 묶음 안의 빈 칸 · 어휘 밖 값은 그 공급자의 전역 칸의 같은 칸을 쓴다(resolveJobPolicy와 같은 뜻 — 추천이 아니다).
 *  · 추천표(§5.1)는 model과 effort가 모두 그 공급자 어휘 안일 때만 쓴다. 아니면 그 층을 건너뛰고 알린다 — 반쪽 추천을 "추천"이라 부르지 않는다.
 *  · 전역 칸이 하나라도 차 있으면 global, 둘 다 비면 default(CLI 기본). */
function resolveSlot(
  kind: CallKindId, provider: LlmProvider, layers: { kind?: SlotBundle; job?: SlotBundle }, llm: LlmPolicy, recs: ModelRecommendations | undefined,
): { slot: CallSlotView; unusable: { provider: LlmProvider; model: string } | null } {
  const g = globalSlots(llm, provider);
  const vocab = PROVIDER_VOCAB[provider];
  for (const source of ["kind", "job"] as const) {
    const b = layers[source];
    if (b != null && b.provider === provider && (b.model != null || b.effort != null)) {
      return {
        slot: { provider, model: inVocabOr(b.model, vocab.models, g.model), effort: inVocabOr(b.effort, vocab.efforts, g.effort), source },
        unusable: null,
      };
    }
  }
  const rec = recommendationFor(kind, provider, recs);
  if (rec != null && vocab.models.includes(rec.model) && vocab.efforts.includes(rec.effort)) {
    return { slot: { provider, model: rec.model, effort: rec.effort, source: "recommended" }, unusable: null };
  }
  return {
    slot: { provider, model: g.model, effort: g.effort, source: g.model != null || g.effort != null ? "global" : "default" },
    unusable: rec != null ? { provider, model: rec.model } : null,
  };
}

/**
 * 호출 종류 하나의 유효 호출 정책(호출 종류 설계 §5) — 종류 행 · 그 종류의 집 잡 행(없으면 undefined) · 전역 → 주 · 폴백 · 큰 모델로 다시. `recs`는 시험이 고정 추천표를 끼우는 자리다(운영은 저장소 추천표).
 *
 * 주 공급자 = 종류 행 provider ?? 집 잡 행 provider ?? 추천표 주 공급자(§13.3 — 지금은 agy 일곱 종류) ?? 전역 provider. 폴백은 전역 폴백 공급자가 있으면 늘 있다 — 폴백을 없애는 것은 그 칸(null) 하나다.
 * 폴백 공급자 = 종류 행 → 집 잡 행의 fallback_provider → 추천표 폴백 → 전역 폴백 → 전역 주 가운데 **처음으로 주 공급자와 다른 것**(fallbackProviderOf)이다. 주와 같아진 층은 오류도 "폴백 없음"도
 * 아니고 건너뛴다 — 저장 검증은 저장하는 그 행의 폴백 공급자가 그 순간의 실효 주 공급자와 같은 저장만 거부하므로(kindFallbackProviderError · jobFallbackProviderError — 설계 §5)
 * 다른 행의 둘(종류 행의 주 공급자 · 잡 행의 폴백 공급자), 또는 저장 뒤에 바뀐 전역 주 공급자(전역 codex일 때 잡 행에 둔 claude 폴백 묶음 → 전역을 claude로 바꿈)가
 * 여기서 만난다. 건너뛴 층의 묶음은 다른 공급자 칸이라 폴백 칸에 새지 않고(resolveSlot이 공급자 일치로 가른다), 주 공급자를 되돌리면
 * 저장된 값 그대로 다시 쓰인다. 종류가 주 · 폴백 공급자를 따로 두지 않으면(어느 층에도) 잡 단위 resolveJobPolicy의 fallbackProvider와 같다(설계 §5).
 * 칸을 푸는 순서는 resolveSlot 한 곳이다. 공급자 정지는 여기서 걸지 않는다 — 호출 직전에 loop.ts routedCallPolicy가 건다.
 */
export function resolveCallPolicy(
  kind: CallKindId,
  rows: { job?: JobPolicyRow; kind?: KindPolicyRow },
  llm: LlmPolicy,
  recs?: ModelRecommendations,
): EffectiveCallPolicy {
  const rec = recommendedPrimary(kind, recs);
  const provider = bundleProvider(rows.kind) ?? bundleProvider(rows.job) ?? (isLlmProvider(rec) ? rec : null) ?? llm.provider;
  const primary = resolveSlot(kind, provider, { kind: rows.kind, job: rows.job }, llm, recs);
  const fallbackLayers = { kind: fallbackBundleOf(rows.kind), job: fallbackBundleOf(rows.job) };
  const fallbackProvider = fallbackProviderOf(
    provider, [bundleProvider(fallbackLayers.kind), bundleProvider(fallbackLayers.job), recommendedFallback(kind, recs)], llm,
  );
  const fallback = fallbackProvider ? resolveSlot(kind, fallbackProvider, fallbackLayers, llm, recs) : null;
  return {
    kind,
    home: CALL_KINDS[kind].home,
    primary: primary.slot,
    fallback: fallback?.slot ?? null,
    escalation: escalationFor(provider, primary.slot.model, globalSlots(llm, provider)),
    unusableRecommendation: primary.unusable ?? fallback?.unusable ?? null,
  };
}

// ─── 읽기 ────────────────────────────────────────────────────────────────────

/** 전역 정책 행. 없으면 기본 행을 만들어 돌려준다(최초 실행 자동 초기화 — 동시 초기화 레이스는 재조회로 흡수). */
export async function loadLlmPolicy(db: Db): Promise<LlmPolicy> {
  const [row] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  if (row) return row;
  await db.insert(llmPolicy).values({ id: "default" }).onConflictDoNothing({ target: llmPolicy.id });
  const [created] = await db.select().from(llmPolicy).where(eq(llmPolicy.id, "default"));
  return created;
}

/** 잡 행 원본(덮어쓰기 여부 표시 — T7 JobRowView.overrides의 재료). 현행 JOB_IDS 밖의 행은 버린다. */
export async function loadJobPolicyRows(db: Db): Promise<Partial<Record<JobId, JobPolicyRow>>> {
  const rows = await db.select().from(jobPolicy);
  const out: Partial<Record<JobId, JobPolicyRow>> = {};
  for (const r of rows) {
    if (isJobId(r.jobId)) out[r.jobId] = r;
  }
  return out;
}

/** 한 잡의 유효 켜짐만(resolveJobPolicy의 enabled와 같은 해석). 전역 행(llm_policy)을 읽지 않는다 — 읽기가 행을 만들 수 있는
 *  loadLlmPolicy를 매 요청 수(인박스 인용 대기 술어 — src/citations/awaiting.ts loadCitationJobOn)에 끼우지 않으려고. */
export async function loadJobEnabled(db: Db, jobId: JobId): Promise<boolean> {
  const [row] = await db.select({ enabled: jobPolicy.enabled }).from(jobPolicy).where(eq(jobPolicy.jobId, jobId));
  return effectiveEnabled(JOB_META[jobId], row);
}

/** 잡 전부(`JOB_IDS` — judge 은퇴 · spotlight·verify.citation·verify.venue 추가)의 유효 정책(순수) — 행을 읽어 둔 만큼 푼다. loadJobPolicies가 읽은 행으로 부르는 같은 입구다 —
 *  데몬의 입력 조립(state.ts)은 같은 행으로 호출 종류 정책(resolveCallPolicies)도 풀어, 판정이 잡 단위와 종류 단위 정지를 같은 스냅샷에서 본다. */
export function resolveJobPolicies(llm: LlmPolicy, rows: Partial<Record<JobId, JobPolicyRow>> = {}): Record<JobId, EffectiveJobPolicy> {
  return Object.fromEntries(
    JOB_IDS.map((id) => [id, resolveJobPolicy(JOB_META[id], rows[id], llm)]),
  ) as Record<JobId, EffectiveJobPolicy>;
}

/** 잡 전부의 유효 정책을 읽어 푼다(resolveJobPolicies). llm을 이미 읽었으면 넘겨 한 번 덜 읽는다(데몬 틱마다 부른다). */
export async function loadJobPolicies(db: Db, llm?: LlmPolicy): Promise<Record<JobId, EffectiveJobPolicy>> {
  const global = llm ?? (await loadLlmPolicy(db));
  return resolveJobPolicies(global, await loadJobPolicyRows(db));
}

/** 종류 행 원본(`llm_kind_policy` — 행이 없는 것이 정상). 현행 CALL_KIND_IDS 밖의 행은 버린다(종류 id는 한 번 정하면 옮기지 않지만, 없어진 종류의 행이 해석을 깨지 않게). */
export async function loadKindPolicyRows(db: Db): Promise<Partial<Record<CallKindId, KindPolicyRow>>> {
  const rows = await db.select().from(llmKindPolicy);
  const out: Partial<Record<CallKindId, KindPolicyRow>> = {};
  for (const r of rows) {
    if (isCallKindId(r.kindId)) out[r.kindId] = r;
  }
  return out;
}

/**
 * 이 설치본에서 쓸 추천표 — 추천 주 공급자 · 추천 폴백 공급자 가운데 이 기기에 실행 파일이 없는 공급자를 뺀다(공급자 셋 공통 — 호출 종류 설계 §13.3).
 * 저장소가 공개라 설치본마다 가진 CLI가 다르다: 추천이 없는 CLI로 보내면 그 종류가 통째로 실패한다(claude만 있는 설치본에서 agy → codex). 뺀 칸은 그 층을 건너뛰어
 * 전역 칸(사람이 그 설치본에 맞춰 고른 값)으로 푼다. 모델 칸(kinds)은 그대로다 — 공급자를 고르는 값이 아니다.
 * 정책을 푸는 입구(데몬 state.ts · 읽기 loadCallPolicies · 저장 전 검사)가 이것을 부른다. 순수 해석(resolveCallPolicy)의 기본값은 저장소 표 그대로다(시험이 고정 표를 끼우는 자리).
 */
export function installedRecommendations(
  installed: ReadonlySet<LlmProvider> = installedProviders(), recs: ModelRecommendations = RECOMMENDATIONS,
): ModelRecommendations {
  const keep = (m: Partial<Record<CallKindId, LlmProvider>> | undefined) =>
    Object.fromEntries(Object.entries(m ?? {}).filter(([, p]) => p != null && installed.has(p))) as Partial<Record<CallKindId, LlmProvider>>;
  const primary = keep(recs.primary);
  const fallback = keep(recs.fallback);
  const same = (a: object | undefined, b: object) => Object.keys(a ?? {}).length === Object.keys(b).length;
  return same(recs.primary, primary) && same(recs.fallback, fallback) ? recs : { ...recs, primary, fallback };
}

/** 호출 종류 전부(`CALL_KIND_IDS`)의 유효 호출 정책(순수) — 종류마다 자기 종류 행과 **집 잡**(CALL_KINDS[kind].home)의 행으로 푼다(정리 노트 잡이 이어 붙이는 연결 제안도 연결 제안 잡의 행).
 *  행을 읽어 둔 만큼만 푼다: 행을 안 넘기면(기본 `{}`) 종류마다 추천표 → 전역 칸이다 — 호출을 안 하는 컨텍스트(데몬 입력 조립·웹 상태 표의 hasWork)가 JobCtx.callPolicies 필수 칸을
 *  행을 또 읽지 않고 채우는 값이다(그 컨텍스트는 값을 읽지 않는다). 종류 ↔ 행의 짝짓기는 여기 한 곳이다 — loadCallPolicies가 읽은 행으로 부른다. */
export function resolveCallPolicies(
  llm: LlmPolicy,
  jobRows: Partial<Record<JobId, JobPolicyRow>> = {},
  kindRows: Partial<Record<CallKindId, KindPolicyRow>> = {},
  recs?: ModelRecommendations,
): Record<CallKindId, EffectiveCallPolicy> {
  return Object.fromEntries(
    CALL_KIND_IDS.map((k) => [k, resolveCallPolicy(k, { job: jobRows[CALL_KINDS[k].home], kind: kindRows[k] }, llm, recs)]),
  ) as Record<CallKindId, EffectiveCallPolicy>;
}

/** 호출 종류 전부의 유효 호출 정책을 읽어 푼다(resolveCallPolicies). llm을 이미 읽었으면 넘겨 한 번 덜 읽는다(데몬 단계마다 부른다).
 *  읽기는 행을 만들지 않는다 — llm을 안 넘겼을 때 loadLlmPolicy가 없는 전역 행을 만드는 것만 예외다. */
export async function loadCallPolicies(
  db: Db, llm?: LlmPolicy, recs: ModelRecommendations = installedRecommendations(),
): Promise<Record<CallKindId, EffectiveCallPolicy>> {
  const global = llm ?? (await loadLlmPolicy(db));
  const jobRows = await loadJobPolicyRows(db);
  const kindRows = await loadKindPolicyRows(db);
  return resolveCallPolicies(global, jobRows, kindRows, recs);
}

// ─── 쓰기 ────────────────────────────────────────────────────────────────────

/** 전역 부분 갱신(검증 통과한 patch만). 정지 칸은 patch 타입에 없다 — 저장이 정지를 풀지 못한다. */
export async function saveLlmPolicy(db: Db, patch: LlmPolicyPatch): Promise<LlmPolicy> {
  await loadLlmPolicy(db); // 행 존재 보장
  const [row] = await db
    .update(llmPolicy)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** 잡 부분 갱신(upsert). insert 경로의 enabled는 DB 기본값이 아니라 **메타 기본값**이다 — 기본 꺼짐 잡이
 *  생겨도 perHour 한 칸 저장이 그 잡을 조용히 켜지 않게. */
export async function saveJobPolicy(db: Db, jobId: JobId, patch: JobPolicyPatch): Promise<JobPolicyRow> {
  const now = new Date();
  const [row] = await db
    .insert(jobPolicy)
    .values({ jobId, enabled: JOB_META[jobId].defaults.enabled, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: jobPolicy.jobId, set: { ...patch, updatedAt: now } })
    .returning();
  return row;
}

/** 종류 부분 갱신(upsert) — 행이 없으면 만들고 있으면 준 칸만 바꾼다(검증이 묶음마다 세 칸을 함께 싣는다). 칸을 다 비워도 행은 지우지 않는다:
 *  모든 칸이 null인 행은 행이 없는 것과 똑같이 풀린다(resolveCallPolicy가 null 묶음을 칸으로 보지 않는다). `updatedAt`은 사람의 저장만 갱신한다. */
export async function saveKindPolicy(db: Db, kind: CallKindId, patch: KindPolicyPatch): Promise<KindPolicyRow> {
  const now = new Date();
  const [row] = await db
    .insert(llmKindPolicy)
    .values({ kindId: kind, ...patch, updatedAt: now })
    .onConflictDoUpdate({ target: llmKindPolicy.kindId, set: { ...patch, updatedAt: now } })
    .returning();
  return row;
}

/** 공급자 → 정지 칸(llm_policy.paused_<p>_until) — 공급자와 칸을 잇는 한 자리다. 읽기(providerPauses) · 쓰기(pauseProvider · resumeProvider)가 이 표를 쓴다. */
export const PAUSE_COLUMN = {
  claude: "pausedClaudeUntil", codex: "pausedCodexUntil", agy: "pausedAgyUntil",
} as const satisfies Record<LlmProvider, keyof LlmPolicy>;

/** 공급자마다의 정지 시각(지난 값도 그대로 — 정지인지는 scheduler isPaused가 now로 가른다). 판정 · 라우팅 · 화면이 이 한 벌을 읽는다. */
export function providerPauses(llm: Pick<LlmPolicy, (typeof PAUSE_COLUMN)[LlmProvider]>): Record<LlmProvider, Date | null> {
  return Object.fromEntries(LLM_PROVIDERS.map((p) => [p, llm[PAUSE_COLUMN[p]]])) as Record<LlmProvider, Date | null>;
}

/** 한도 감지 시 그 공급자를 정지한다(스펙 §3). until = CLI가 알려준 reset_at, 모르면 now + 1시간(R2).
 *  덮어쓴다 — 가장 최근 한도 응답이 가장 정확한 재설정 시각이다. */
export async function pauseProvider(
  db: Db, provider: LlmProvider, until: Date | null, now: Date = new Date(),
): Promise<LlmPolicy> {
  const at = until ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
  await loadLlmPolicy(db); // 첫 호출이 한도일 수 있다
  const [row] = await db
    .update(llmPolicy)
    .set({ [PAUSE_COLUMN[provider]]: at })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** 수동 재개(멱등). 데몬 깨우기(`resume:<provider>` NOTIFY)는 호출자(T7 라우트)가 한다. */
export async function resumeProvider(db: Db, provider: LlmProvider): Promise<LlmPolicy> {
  await loadLlmPolicy(db);
  const [row] = await db
    .update(llmPolicy)
    .set({ [PAUSE_COLUMN[provider]]: null })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** [지금 실행] 표지 — NOTIFY(`run:<jobId>`)가 유실돼도 30초 안전망이 이 칸으로 요청을 본다(스펙 §4). */
export async function requestManual(db: Db, jobId: JobId, now: Date = new Date()): Promise<void> {
  await db
    .insert(jobPolicy)
    .values({ jobId, enabled: JOB_META[jobId].defaults.enabled, manualRequestedAt: now })
    .onConflictDoUpdate({ target: jobPolicy.jobId, set: { manualRequestedAt: now } });
}

/** 수동 표지 소비 — 그 잡의 표지를 내린다(행이 없으면 무동작). 데몬은 선택 즉시·**실행 전에** 부르므로(state.ts
 *  consumeManual — 판정 R14) 실행 중에 사람이 [지금 실행]을 또 누르면 그 새 표지는 이 뒤에 서서 살아남는다. */
export async function clearManual(db: Db, jobId: JobId): Promise<void> {
  await db.update(jobPolicy).set({ manualRequestedAt: null }).where(eq(jobPolicy.jobId, jobId));
}

// ─── 입력 검증(순수 — API 라우트 T7이 부른다) ─────────────────────────────────

type Rejected = { ok: false; error: string };
const reject = (error: string): Rejected => ({ ok: false, error });

function plainObject(b: unknown): b is Record<string, unknown> {
  return b != null && typeof b === "object" && !Array.isArray(b);
}
function intIn(v: unknown, r: { min: number; max: number }): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= r.min && v <= r.max;
}
function inVocab(v: unknown, vocab: readonly string[]): v is string {
  return typeof v === "string" && vocab.includes(v);
}

const LLM_PATCH_KEYS: readonly string[] = [
  "provider", "fallbackProvider", "claudeModel", "claudeEffort", "codexModel", "codexEffort", "agyModel", "agyEffort",
  "windowStartHour", "windowEndHour", "dailyCap",
];

/** 덮어쓰기 묶음 하나의 키 이름 — 주 칸(provider·model·effort)과 폴백 칸(fallbackProvider·fallbackModel·fallbackEffort)이 같은 검사(readBundle)를 지난다. */
type BundleKeys = { provider: "provider" | "fallbackProvider"; model: "model" | "fallbackModel"; effort: "effort" | "fallbackEffort" };
const PRIMARY_BUNDLE: BundleKeys = { provider: "provider", model: "model", effort: "effort" };
const FALLBACK_BUNDLE: BundleKeys = { provider: "fallbackProvider", model: "fallbackModel", effort: "fallbackEffort" };
/** 종류 칸이 받는 키 전부 = 잡 칸의 덮어쓰기 키 전부(잡 칸은 여기에 켜짐·상한·주기가 더 있다). */
const BUNDLE_PATCH_KEYS: readonly string[] = [...Object.values(PRIMARY_BUNDLE), ...Object.values(FALLBACK_BUNDLE)];
const JOB_PATCH_KEYS: readonly string[] = ["enabled", "perHour", "intervalDays", ...BUNDLE_PATCH_KEYS];
const KIND_PATCH_KEYS: readonly string[] = BUNDLE_PATCH_KEYS;

/** 모르는 키는 거부한다 — 정지·수동 표지·구 정책 필드가 저장 폼에 섞여 들어오면 조용히 버리지 않고 알린다. */
function unknownKeyError(b: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length === 0) return null;
  if (extra.some((k) => k.startsWith("paused"))) return "공급자 정지는 저장 폼으로 바꾸지 않습니다(재개 버튼 한 길)";
  if (extra.includes("manualRequestedAt")) return "수동 실행은 [지금 실행] 경로로만 요청합니다";
  return `알 수 없는 필드: ${extra.join(", ")}`;
}

/**
 * 덮어쓰기 묶음 하나(주 칸 또는 폴백 칸)를 body에서 읽어 patch에 쓴다(J3 — 머리주석). 잡 칸과 종류 칸, 주 칸과 폴백 칸이 이 한 검사를 지난다.
 * body에 그 묶음의 키가 하나도 없으면 아무것도 하지 않는다. provider가 오면 model·effort를 늘 함께 쓴다(빈 칸 = null — 그 공급자의 전역값) · provider를 비우면(null) 셋 다 비운다.
 * 사유는 그 묶음의 키 이름으로 말한다 — 폴백 칸이 틀렸는데 주 칸이 틀린 줄로 읽히지 않게.
 */
function readBundle(body: Record<string, unknown>, patch: KindPolicyPatch, keys: BundleKeys): Rejected | null {
  const { provider: kp, model: km, effort: ke } = keys;
  if (!(kp in body) && !(km in body) && !(ke in body)) return null;
  if (!(kp in body)) return reject(`${km}·${ke}는 ${kp}와 함께 보냅니다(덮어쓰기는 공급자 단위)`);
  const p = body[kp];
  const m = body[km] ?? null;
  const e = body[ke] ?? null;
  if (p === null) {
    if (m !== null || e !== null) return reject(`${kp}를 비우면 ${km}·${ke}도 비워야 합니다`);
    patch[kp] = null;
    patch[km] = null;
    patch[ke] = null;
    return null;
  }
  if (!isLlmProvider(p)) return reject(`${kp}는 null|${LLM_PROVIDERS.join("|")}만 허용됩니다`);
  const vocab = PROVIDER_VOCAB[p];
  if (m !== null && !inVocab(m, vocab.models)) return reject(`${p} ${km}은 null|${vocab.models.join("|")}만 허용됩니다`);
  if (e !== null && !inVocab(e, vocab.efforts)) return reject(`${p} ${ke}는 null|${vocab.efforts.join("|")}만 허용됩니다`);
  patch[kp] = p;
  patch[km] = m;
  patch[ke] = e;
  return null;
}

/** 주 묶음 → 폴백 묶음 순으로 읽는다. 두 묶음은 서로 독립이다(한쪽만 보내면 다른 쪽 칸은 patch에 없다). */
function readBundles(body: Record<string, unknown>, patch: KindPolicyPatch): Rejected | null {
  return readBundle(body, patch, PRIMARY_BUNDLE) ?? readBundle(body, patch, FALLBACK_BUNDLE);
}

export function validateLlmPolicyPatch(body: unknown): { ok: true; patch: LlmPolicyPatch } | Rejected {
  if (!plainObject(body)) return reject("잘못된 요청 본문");
  const keyErr = unknownKeyError(body, LLM_PATCH_KEYS);
  if (keyErr) return reject(keyErr);
  const patch: LlmPolicyPatch = {};

  if ("provider" in body) {
    if (!isLlmProvider(body.provider)) return reject(`provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다`);
    patch.provider = body.provider;
  }
  if ("fallbackProvider" in body) {
    // null = 폴백 끔. 값이면 주와 달라야 한다 — 이 본문 안에서 둘을 함께 보냈으면 여기서, 한 칸만 보냈으면 저장된 다른 칸과 llmFallbackProviderError가 견준다.
    const v = body.fallbackProvider;
    if (v !== null && !isLlmProvider(v)) return reject(`fallbackProvider는 null|${LLM_PROVIDERS.join("|")}만 허용됩니다`);
    if (v !== null && v === patch.provider) return reject("폴백 공급자가 주 공급자와 같습니다 — 다른 공급자를 고르거나 폴백을 끄세요");
    patch.fallbackProvider = v;
  }
  // 공급자별 칸 — 그 공급자의 어휘만(codex 모델을 claude 칸에 넣지 못한다). null = 그 CLI 기본.
  const vocabFields = [
    ["claudeModel", PROVIDER_VOCAB.claude.models],
    ["claudeEffort", PROVIDER_VOCAB.claude.efforts],
    ["codexModel", PROVIDER_VOCAB.codex.models],
    ["codexEffort", PROVIDER_VOCAB.codex.efforts],
    ["agyModel", PROVIDER_VOCAB.agy.models],
    ["agyEffort", PROVIDER_VOCAB.agy.efforts],
  ] as const;
  for (const [key, vocab] of vocabFields) {
    if (!(key in body)) continue;
    const v = body[key];
    if (v !== null && !inVocab(v, vocab)) return reject(`${key}는 null|${vocab.join("|")}만 허용됩니다`);
    patch[key] = v as string | null;
  }
  for (const key of ["windowStartHour", "windowEndHour"] as const) {
    if (!(key in body)) continue;
    const v = body[key];
    if (!intIn(v, POLICY_BOUNDS.hour)) return reject(`${key}는 0~23 사이 정수여야 합니다`);
    patch[key] = v;
  }
  if ("dailyCap" in body) {
    const n = body.dailyCap;
    if (n !== null && !intIn(n, POLICY_BOUNDS.dailyCap)) {
      return reject(`dailyCap은 null(무제한) 또는 ${POLICY_BOUNDS.dailyCap.min}~${POLICY_BOUNDS.dailyCap.max} 정수여야 합니다`);
    }
    patch.dailyCap = n as number | null;
  }

  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, patch };
}

export function validateJobPolicyPatch(
  jobId: string,
  body: unknown,
): { ok: true; jobId: JobId; patch: JobPolicyPatch } | Rejected {
  if (!isJobId(jobId)) return reject(`알 수 없는 잡: ${jobId}`);
  const meta = JOB_META[jobId];
  if (!plainObject(body)) return reject("잘못된 요청 본문");
  const keyErr = unknownKeyError(body, JOB_PATCH_KEYS);
  if (keyErr) return reject(keyErr);
  const patch: JobPolicyPatch = {};

  if ("enabled" in body) {
    if (typeof body.enabled !== "boolean") return reject("enabled는 boolean이어야 합니다");
    patch.enabled = body.enabled;
  }
  // 주기·상한은 모드가 정한다 — 모드에 없는 칸을 받으면 판정이 안 읽는 값이 저장된다.
  if ("perHour" in body) {
    if (meta.mode === "periodic") return reject(`${meta.label}은(는) 주기 잡이라 perHour가 없습니다(intervalDays)`);
    const n = body.perHour;
    if (n !== null && !intIn(n, POLICY_BOUNDS.perHour)) {
      return reject(`perHour는 null(기본값) 또는 ${POLICY_BOUNDS.perHour.min}~${POLICY_BOUNDS.perHour.max} 정수여야 합니다`);
    }
    patch.perHour = n as number | null;
  }
  if ("intervalDays" in body) {
    if (meta.mode !== "periodic") return reject(`${meta.label}은(는) 주기 잡이 아니라 intervalDays가 없습니다(perHour)`);
    const n = body.intervalDays;
    if (n !== null && !intIn(n, POLICY_BOUNDS.intervalDays)) {
      return reject(`intervalDays는 null(기본값) 또는 ${POLICY_BOUNDS.intervalDays.min}~${POLICY_BOUNDS.intervalDays.max} 정수여야 합니다`);
    }
    patch.intervalDays = n as number | null;
  }

  // 공급자 덮어쓰기 묶음 둘(머리주석) — 주 칸과 폴백 칸이 같은 검사 한 벌을 지난다.
  if (BUNDLE_PATCH_KEYS.some((k) => k in body)) {
    if (!meta.usesProvider) return reject(`${meta.label}은(는) LLM 공급자를 쓰지 않습니다`);
    const bad = readBundles(body, patch);
    if (bad) return bad;
  }

  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, jobId: meta.id, patch };
}

/** 종류 칸 부분 갱신의 입력 검증 — 종류 id(모르면 거부)와 주·폴백 묶음. 켜짐·상한·주기는 잡 칸의 것이라 모르는 키로 거부한다.
 *  주와 같은 폴백 공급자는 저장된 행을 알아야 가려져 여기서 보지 않는다(아래 kindFallbackProviderError). */
export function validateKindPolicyPatch(
  kind: string,
  body: unknown,
): { ok: true; kind: CallKindId; patch: KindPolicyPatch } | Rejected {
  if (!isCallKindId(kind)) return reject(`알 수 없는 호출 종류: ${kind}`);
  if (!plainObject(body)) return reject("잘못된 요청 본문");
  const keyErr = unknownKeyError(body, KIND_PATCH_KEYS);
  if (keyErr) return reject(keyErr);
  const patch: KindPolicyPatch = {};
  const bad = readBundles(body, patch);
  if (bad) return bad;
  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, kind, patch };
}

// ─── 저장 전 교차 검사 — 주와 같은 폴백 공급자는 저장하지 않는다(호출 종류 설계 §5 "검증 한 곳") ───────────────
// 저장한 값끼리 견준다: 풀린 폴백 공급자는 해석(resolveCallPolicy)이 늘 주와 다른 쪽으로 고르므로 풀린 값끼리는 같아질 수 없다.
// 견주는 것은 저장한 뒤의 행(patch를 얹은 모양)의 fallback_provider와, 그 행으로 푼 실효 주 공급자다.
// 이 저장이 만든 겹침만 거부한다 — 저장 뒤에 다른 저장(전역 주 공급자를 바꿈 · 다른 행의 주)이 만든 겹침은 막지 않고 해석이 그 층을 건너뛴다.

/** 폴백 공급자가 주와 같으면 거부 문장, 아니면 null(검사 결과 한 벌 — 종류와 잡이 같은 말을 한다). */
function sameProviderError(primary: LlmProvider, fallbackProvider: string | null): string | null {
  return fallbackProvider === primary ? `폴백 공급자가 주 공급자(${primary})와 같습니다 — 폴백은 주와 다른 공급자로 둡니다` : null;
}

/** patch가 주 공급자나 폴백 공급자를 건드리나. 건드리지 않는 저장(잡의 켜짐·상한·주기)은 겹침을 만들 수 없어 묻지 않는다 —
 *  남아 있는 옛 겹침이 상관없는 칸의 저장을 막지 않게. 종류 칸의 유효한 patch는 늘 둘 중 하나를 건드린다(model·effort는 provider와 함께만 온다). */
function touchesProvider(patch: KindPolicyPatch): boolean {
  return patch.provider !== undefined || patch.fallbackProvider !== undefined;
}

/** 전역 칸 저장 전 검사 — 저장한 뒤의 주 공급자와 폴백 공급자가 같아지는 저장을 거부한다(한 칸만 보낸 부분 저장이 저장된 다른 칸과 겹치는 경우 — 둘을 함께 보낸 본문은
 *  validateLlmPolicyPatch가 이미 본다). 화면은 두 칸을 함께 보낸다(주를 폴백과 같은 값으로 바꾸면 폴백을 옛 주로 바꿔 보낸다 — labels.ts withGlobalProvider). DB도 같은 행을 거부한다(0086 CHECK). */
export async function llmFallbackProviderError(db: Db, patch: LlmPolicyPatch): Promise<string | null> {
  if (patch.provider === undefined && patch.fallbackProvider === undefined) return null;
  const current = await loadLlmPolicy(db);
  const provider = patch.provider ?? current.provider;
  const fallbackProvider = patch.fallbackProvider !== undefined ? patch.fallbackProvider : current.fallbackProvider;
  return fallbackProvider != null && fallbackProvider === provider
    ? `저장하면 폴백 공급자가 주 공급자(${provider})와 같아집니다 — 다른 공급자를 고르거나 폴백을 끄세요`
    : null;
}

/** 종류 칸 저장 전 검사 — 주 공급자는 (저장한 뒤의) 종류 행 → 그 종류의 집 잡 행 → 전역 순으로 푼다(resolveCallPolicy 한 벌). */
export async function kindFallbackProviderError(
  db: Db, kind: CallKindId, patch: KindPolicyPatch, recs: ModelRecommendations = installedRecommendations(),
): Promise<string | null> {
  if (!touchesProvider(patch)) return null;
  const llm = await loadLlmPolicy(db);
  const job = (await loadJobPolicyRows(db))[CALL_KINDS[kind].home];
  const existing = (await loadKindPolicyRows(db))[kind];
  const after: KindPolicyRow = {
    kindId: kind, provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null,
    updatedAt: new Date(), ...existing, ...patch,
  };
  return sameProviderError(resolveCallPolicy(kind, { job, kind: after }, llm, recs).primary.provider, after.fallbackProvider);
}

/** 잡 칸 저장 전 검사 — 잡 칸의 폴백 묶음은 그 잡을 **집으로 둔 종류**의 폴백이다(잡 단위 해석은 폴백 묶음을 읽지 않는다). 그래서 그 종류들의 실효 주 공급자
 *  ((저장한 뒤의) 잡 행 · 그 종류의 행 · 추천 주 공급자 · 전역 — resolveCallPolicy 한 벌)와 견주고, **어느 종류에도 쓰이지 않는**(모두 주와 같은) 폴백만 거부한다.
 *  agy 종류(§13)는 잡 단위 공급자(codex)와 종류의 주 공급자(agy)가 달라, 잡 단위 공급자와 견주면 쓸 수 있는 codex 폴백을 "주와 같다"고 거부한다(2026-12-09 검토).
 *  집으로 둔 종류가 없는 잡은 잡 단위 공급자와 견준다(공급자를 쓰는 잡은 종류가 늘 있다 — tests/jobs/call-kinds.test.ts). */
export async function jobFallbackProviderError(
  db: Db, jobId: JobId, patch: JobPolicyPatch, recs: ModelRecommendations = installedRecommendations(),
): Promise<string | null> {
  if (!touchesProvider(patch)) return null;
  const llm = await loadLlmPolicy(db);
  const existing = (await loadJobPolicyRows(db))[jobId];
  const after: JobPolicyRow = {
    jobId, enabled: JOB_META[jobId].defaults.enabled, perHour: null, intervalDays: null,
    provider: null, model: null, effort: null, fallbackProvider: null, fallbackModel: null, fallbackEffort: null,
    manualRequestedAt: null, updatedAt: new Date(), ...existing, ...patch,
  };
  const kindRows = await loadKindPolicyRows(db);
  const homed = CALL_KIND_IDS.filter((k) => CALL_KINDS[k].home === jobId);
  const primaries = homed.length > 0
    ? homed.map((k) => resolveCallPolicy(k, { job: after, kind: kindRows[k] }, llm, recs).primary.provider)
    : [resolveJobPolicy(JOB_META[jobId], after, llm).provider];
  return primaries.every((p) => p === after.fallbackProvider) ? sameProviderError(primaries[0], after.fallbackProvider) : null;
}
