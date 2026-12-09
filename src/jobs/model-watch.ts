/**
 * 모델 감시 — 설치된 CLI가 아는 모델과 개인 설정을 읽는다(호출 종류 설계 §7.3). **서버 모듈**이다(파일을 읽는다) —
 * "use client" 화면은 이 모듈을 부르지 않고 서버가 읽어 넘긴 값만 받는다.
 *
 * - codex: CLI가 받아 둔 모델 목록(`<CODEX_HOME>/models_cache.json` — 폴더 계산은 notes/codex-home.ts 한 자리)에서 모델마다
 *   목록 노출 · 세대 · 기본 effort · 후속 모델과 은퇴 예정일을 읽는다.
 * - claude: 개인 설정(`<CLAUDE_CONFIG_DIR ?? HOME/.claude>/settings.json`)의 `model` · `effortLevel` — 호출이 모델 · effort를 정하지 않으면
 *   CLI가 쓰는 값이다.
 * 파일이 없거나 읽을 수 없으면 null이다 — "모른다"는 것을 호출부가 그대로 보여 준다(없는 값을 짓지 않는다).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CODEX_DEFAULT_MODEL } from "@/db/schema";
import { fmtYmd } from "@/app/format-time";
import { codexHome } from "@/notes/codex-home";
import { CALL_KIND_IDS, type CallKindId } from "./call-kind-ids";
import { AGY_DEFAULT_EFFORT, AGY_DEFAULT_MODEL, PROVIDER_VOCAB } from "./llm-vocab";
import { recommendationFor, type ModelRecommendations } from "./model-recommendations";
import type { CallSlotView, EffectiveCallPolicy } from "./policy";

export type CodexModelInfo = {
  slug: string;
  /** 목록에 보이는 모델(visibility "list") — 숨긴 모델은 예전 모델이다. */
  listed: boolean;
  /** 설명(description)이 "Previous generation"이면 previous, "Legacy"면 legacy, 아니면 current. */
  generation: "current" | "previous" | "legacy";
  defaultEffort: string | null;
  /** 후속 모델과 은퇴 예정 시각(ISO). 은퇴일이 없으면 null. */
  upgrade: { model: string; retirementAt: string | null } | null;
};
export type CodexModelsCache = { fetchedAt: string | null; models: CodexModelInfo[] };

const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

function generationOf(description: string | null): CodexModelInfo["generation"] {
  if (description?.includes("Previous generation")) return "previous";
  if (description?.includes("Legacy")) return "legacy";
  return "current";
}

/** 모델 목록 파일의 JSON을 읽는다. 모델 배열이 아니면 null — slug가 없는 줄은 건너뛴다. */
export function parseCodexModelsCache(raw: unknown): CodexModelsCache | null {
  if (!isObject(raw) || !Array.isArray(raw.models)) return null;
  const models: CodexModelInfo[] = [];
  for (const m of raw.models) {
    if (!isObject(m)) continue;
    const slug = str(m.slug);
    if (slug == null) continue;
    const up = isObject(m.upgrade) ? m.upgrade : null;
    const upModel = up ? str(up.model) : null;
    models.push({
      slug,
      listed: m.visibility === "list",
      generation: generationOf(str(m.description)),
      defaultEffort: str(m.default_reasoning_level),
      upgrade: up && upModel ? { model: upModel, retirementAt: str(up.retirement_at) } : null,
    });
  }
  return { fetchedAt: str(raw.fetched_at), models };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** 이 기기의 codex 모델 목록. 폴더를 못 찾거나 파일이 없거나 깨졌으면 null. */
export function readCodexModelsCache(env: Record<string, string | undefined> = process.env): CodexModelsCache | null {
  const home = codexHome(env);
  return home ? parseCodexModelsCache(readJson(join(home, "models_cache.json"))) : null;
}

/** 그 모델의 기본 effort(`-c model_reasoning_effort`를 안 주면 CLI가 쓰는 값). 목록이 없거나 모델이 없으면 null. */
export function defaultEffortOf(model: string, cache: CodexModelsCache | null): string | null {
  return cache?.models.find((m) => m.slug === model)?.defaultEffort ?? null;
}

/** claude 개인 설정의 모델 · effort. 설정 파일이 없거나 깨졌으면 null · 칸이 없으면 그 칸만 null. */
export function readClaudeDefaults(env: Record<string, string | undefined> = process.env): { model: string | null; effort: string | null } | null {
  const home = env.HOME ?? env.USERPROFILE;
  const dir = env.CLAUDE_CONFIG_DIR ?? (home ? join(home, ".claude") : null);
  if (dir == null) return null;
  const raw = readJson(join(dir, "settings.json"));
  return isObject(raw) ? { model: str(raw.model), effort: str(raw.effortLevel) } : null;
}

// ─── 실제로 도는 값과 출처 · 새 모델 알림(호출 종류 설계 §7.3) ──────────────────────────

/** 모델 이름의 짧은 말 — "gpt-6.1-terra" → "terra", "gpt-6-luna" → "luna". 세대 앞머리가 없는 이름(sonnet · opus[1m])은 그대로. */
export function shortModel(model: string): string {
  return /^(?:gpt|gemini)-[\d.]+-(.+)$/.exec(model)?.[1] ?? model;
}

type SlotContext = { cache: CodexModelsCache | null; claude: { model: string | null; effort: string | null } | null; comparedAt: string };

const UNKNOWN = "기본값(알 수 없음)";

/** 한 칸의 실제 모델 · effort 풀이 — slotText(글 한 줄)와 slotChip(칩)이 같은 풀이를 쓴다. effort가 null이면 알 수 없다. */
function resolveSlot(slot: CallSlotView, ctx: SlotContext): { model: string | null; effort: string | null } {
  // agy는 칸이 비면 CLI 기본으로 본 값(gemini-4-neon · medium)으로 돈다(호출 종류 설계 §13.2 — 호출 조립 llm-call slotFor와 같은 값). claude 개인 설정이 아니다.
  if (slot.provider === "agy") return { model: slot.model ?? AGY_DEFAULT_MODEL, effort: slot.effort ?? AGY_DEFAULT_EFFORT };
  const codex = slot.provider === "codex";
  const model = slot.model ?? (codex ? CODEX_DEFAULT_MODEL : ctx.claude?.model ?? null);
  const effort = slot.effort ?? (codex ? (model ? defaultEffortOf(model, ctx.cache) : null) : ctx.claude?.effort ?? null);
  return { model, effort };
}

/**
 * 한 칸이 **실제로 도는** 값 한 줄 — `모델 · effort(출처)`. 칸이 비어 CLI 기본으로 도는 자리는 설치된 CLI가 아는 값으로 채운다
 * (codex는 기본 모델 CODEX_DEFAULT_MODEL · 모델 목록의 기본 effort, claude는 개인 설정). 출처는 다섯 가지 낱말이다 —
 * 추천 날짜 · 이 종류에 따로 둠 · `<집 잡 이름> 잡에 따로 둠` · 전역 칸 · CLI 기본(codex는 모델 기본값 · claude는 개인 설정).
 * 잡 칸은 종류의 집 잡(homeLabel)의 것이다 — 이 글이 다른 잡 줄 밑에 그려져도(연결 제안 종류가 정리 노트 줄 밑에) 참이어야 해서 "이 잡"이라 쓰지 않는다.
 * 알 수 없는 값은 지어내지 않고 `기본값(알 수 없음)`이라 쓴다.
 */
export function slotText(slot: CallSlotView, ctx: SlotContext, homeLabel: string): string {
  const codex = slot.provider === "codex";
  if (slot.provider === "claude" && slot.source === "default" && ctx.claude == null) return "claude 기본값(알 수 없음)";
  const { model, effort } = resolveSlot(slot, ctx);
  const modelText = model ?? `claude ${UNKNOWN}`;
  const sourceWord = {
    recommended: `추천 ${ctx.comparedAt}`,
    kind: "이 종류에 따로 둠",
    job: `${homeLabel} 잡에 따로 둠`,
    global: "전역 칸",
    default: codex ? "모델 기본값" : slot.provider === "agy" ? "CLI 기본" : "개인 설정",
  }[slot.source];
  if (effort == null) return slot.source === "default" ? `${modelText} · ${UNKNOWN}` : `${modelText} · ${UNKNOWN}(${sourceWord})`;
  // 출처가 default가 아닌데 모델 칸이나 effort 칸이 비었으면 그 값은 CLI가 채운 것이다 — 어디서 왔는지 덧붙인다(알아낸 모델만 — 못 알아낸 모델은 위에서 이미 그렇게 적었다).
  const cliWord = codex ? "모델 기본값" : slot.provider === "agy" ? "CLI 기본" : "개인 설정";
  const filled =
    (slot.model == null && model != null && slot.source !== "default" ? ` · ${codex ? "" : "모델 "}${cliWord}` : "") +
    (slot.effort == null && slot.source !== "default" ? ` · effort ${cliWord}` : "");
  return `${modelText} · ${effort}(${sourceWord}${filled})`;
}

/** 모델 칸의 칩 글 — `짧은 모델 · effort`(출처 낱말 없음 — 출처는 칩 곁의 상태 낱말이 말한다). slotText와 같은 풀이이고 알 수 없는 값도 같은 말이다. */
export function slotChip(slot: CallSlotView, ctx: SlotContext): string {
  if (slot.provider === "claude" && slot.source === "default" && ctx.claude == null) return "claude 기본값(알 수 없음)";
  const { model, effort } = resolveSlot(slot, ctx);
  return `${model == null ? `claude ${UNKNOWN}` : shortModel(model)} · ${effort ?? UNKNOWN}`;
}

export type ModelAlert = {
  kind: CallKindId;
  role: "primary" | "fallback";
  type: "new-model" | "previous" | "legacy" | "retiring" | "missing" | "alias-moved" | "unusable";
  text: string;
};

/** 한 칸의 모델 상태 — 목록에 없으면 missing, 있으면 은퇴 예정 > 지난 모델 > 이전 세대 순으로 하나만. 지금 세대면 null. */
function codexModelAlert(model: string, cache: CodexModelsCache, tz?: string): Pick<ModelAlert, "type" | "text"> | null {
  const info = cache.models.find((m) => m.slug === model);
  if (info == null) return { type: "missing", text: `${model} — 모델 목록에 없음` };
  if (info.upgrade?.retirementAt != null) {
    // 은퇴일은 모델 목록의 ISO 시각을 이 기기의 로컬 날짜로 적는다(fmtYmd — 다른 화면과 한 가지 기준. tz는 시험이 시간대를 못 박는 자리). 글에 조사를 쓰지 않는다(모델 이름 끝소리에 따라 틀린다).
    return { type: "retiring", text: `${model} — ${fmtYmd(new Date(info.upgrade.retirementAt), tz)} 은퇴 예정 · 후속 ${info.upgrade.model}` };
  }
  if (info.generation === "legacy") return { type: "legacy", text: `${model} — 지난 모델(Legacy)` };
  if (info.generation === "previous") return { type: "previous", text: `${model} — 이전 세대` };
  return null;
}

/**
 * 새 모델 · 세대 · 은퇴 · 별칭 이동 · 쓸 수 없는 추천 알림 — **모델을 부르지 않고** 센다(호출 기록 · 모델 목록 · 추천표만 읽는다).
 * 사람이 둔 값이든 추천이든 **지금 실제로 도는 칸**(정책의 주 · 폴백 칸)의 모델로 따진다. 모델 목록이 없으면(cache null) codex 알림은 내지 않는다.
 * 별칭 이동: 별칭(sonnet · opus)을 쓰는 claude 칸에서, 7일 동안 실제로 답한 모델 id가 그 별칭 이름을 담으면서 비교 때의 id와 다를 때다.
 * 쓸 수 없는 추천: 해석기(policy.ts)가 건너뛴 추천 — 모델이 어휘 밖이면 모델을, 모델은 어휘 안인데 effort가 밖이면 effort를 말한다.
 * 알림 글은 조사를 고르지 않는 말로 쓴다(모델 이름 끝소리에 따라 "을/를" · "이/가"가 틀리므로) — 날짜는 YYYY-MM-DD(이 기기의 로컬 날짜 — fmtYmd).
 */
export function modelAlerts(input: {
  policies: Record<CallKindId, EffectiveCallPolicy>;
  recs: ModelRecommendations;
  cache: CodexModelsCache | null;
  answeredIds: Partial<Record<CallKindId, Record<string, number>>>;
  /** 날짜를 읽는 시간대(IANA) — 없으면 이 기기의 로컬. 시험이 시간대를 못 박는 자리다. */
  tz?: string;
}): ModelAlert[] {
  const { policies, recs, cache } = input;
  const newModels = cache?.models.filter((m) => m.listed && m.generation === "current" && !recs.compared.codex.includes(m.slug)) ?? [];
  const out: ModelAlert[] = [];
  for (const kind of CALL_KIND_IDS) {
    const policy = policies[kind];
    const unusable = policy.unusableRecommendation;
    if (unusable != null) {
      const role = unusable.provider === policy.primary.provider ? "primary" : "fallback";
      const effort = recommendationFor(kind, unusable.provider, recs)?.effort;
      const modelUsable = PROVIDER_VOCAB[unusable.provider].models.includes(unusable.model);
      out.push({
        kind, role, type: "unusable",
        text: modelUsable && effort != null
          ? `추천 effort ${effort} — 쓸 수 없어 전역 칸으로 돎`
          : `추천 모델 ${unusable.model} — 쓸 수 없어 전역 칸으로 돎`,
      });
    }
    for (const [role, slot] of [["primary", policy.primary], ["fallback", policy.fallback]] as const) {
      if (slot == null) continue;
      if (slot.provider === "codex") {
        if (cache == null) continue;
        const state = codexModelAlert(slot.model ?? CODEX_DEFAULT_MODEL, cache, input.tz);
        if (state) out.push({ kind, role, ...state });
        for (const m of newModels) out.push({ kind, role, type: "new-model", text: `새 모델 ${m.slug} — ${recs.comparedAt} 비교에 없음` });
      } else if (slot.model != null) {
        const compared = recs.answeredIds.claude[slot.model];
        if (compared == null) continue;
        for (const id of Object.keys(input.answeredIds[kind] ?? {})) {
          if (id.includes(slot.model) && id !== compared) {
            out.push({ kind, role, type: "alias-moved", text: `${slot.model} 별칭이 옮겨 감(비교 때 ${compared}, 지금 ${id})` });
          }
        }
      }
    }
  }
  return out;
}
