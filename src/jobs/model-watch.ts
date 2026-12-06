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
import { codexHome } from "@/notes/codex-home";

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
