/**
 * 실행 정책 두 표의 읽기·쓰기·검증(실행 구조 리뉴얼 설계 §4 · J3 "전역 한 벌 + 잡별 덮어쓰기(선택)").
 *
 * - llm_policy(한 행 'default'): 공급자·폴백·공급자별 모델/effort·조용한 시간·일일 총량·공급자 정지.
 * - job_policy(잡별 행): 켜짐·시간당 상한/주기·공급자 덮어쓰기·수동 실행 표지. **행이 없는 것이 정상**이다 —
 *   없으면 레지스트리 메타 기본값으로 읽고, 사람이 무언가 바꾸는 순간 upsert로 생긴다(읽기는 행을 만들지 않는다).
 *
 * 유효 정책 해석(resolveJobPolicy)을 순수 함수로 따로 두는 이유: "덮어쓰기 null = 전역" 상속을 데몬 판정(T3·T6)과
 * 화면(T7·T8)이 각자 다시 적으면 갈라진다 — 여기서 한 번 풀고 둘 다 결과만 읽는다.
 *
 * 덮어쓰기는 **공급자 단위 묶음**이다: job_policy.model·effort는 같은 행의 provider가 있을 때만 뜻이 있다.
 * provider 없이 model만 두면 전역 공급자가 바뀌는 순간 "codex에 sonnet" 같은 조합이 조용히 생긴다 — 검증이
 * 그 조합을 거부하고(provider 동반 필수), provider가 오면 model·effort를 늘 함께 쓴다(null = 그 공급자의 전역값).
 *
 * 공급자 정지(paused_<p>_until)와 수동 표지(manual_requested_at)는 저장 폼 필드가 아니다 — 값 편집이 정지를 조용히
 * 풀거나 실행을 걸면 안 된다(구 노트 정책 저장소의 PolicyPause와 같은 규율). 전용 함수로만 바뀐다. `updatedAt`은 사람의
 * 저장(save* 두 함수)만 갱신한다. NOTIFY는 여기서 보내지 않는다 — 이 모듈은 DB I/O만이고 깨우기는 API 라우트(T7) 몫이다.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { CODEX_DEFAULT_MODEL, jobPolicy, llmPolicy, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { JOB_IDS, isJobId, type JobId } from "./ids";
import { PROVIDER_VOCAB, isLlmProvider, otherProvider } from "./llm-vocab";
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
  /** 폴백 호출(주 호출이 죽거나 한도면 1회)의 공급자 = provider의 상대. fallback=false면 null(아래 두 칸도 null).
   *  러너(T5)가 폴백 호출을 조립할 때 다시 전역을 읽지 않도록 여기서 함께 푼다. */
  fallbackProvider: LlmProvider | null;
  /** 보조 공급자의 **전역** 모델·effort 칸(llm_policy.<p>Model·<p>Effort) — 잡 덮어쓰기는 주 공급자에만 걸린다. */
  fallbackModel: string | null;
  fallbackEffort: string | null;
  /** 어려우면 큰 모델로 다시(2026-11-26 — 사용자 "어려운 저자 검증이나 어려운 task가 있을 거고 … 줄일 수 있으면 줄이는 것이 좋지").
   *  잡이 주 공급자의 모델을 덮어썼고(빠른 모델) 그 모델이 전역 모델과 다를 때만 = 주 공급자의 **전역** 칸(비면 CLI 기본 — codex는
   *  CODEX_DEFAULT_MODEL). 러너는 답이 애매·없음·못 읽음일 때 이 칸으로 한 번 더 묻는다(runners/common.ts trackLlm callStrong — 조건은 잡마다
   *  파서 옆). null = 따로 물을 큰 모델이 없다(잡이 이미 전역 칸으로 돈다 · 공급자를 안 쓰는 잡). 다른 공급자로 바꿔 타면(loop routedPolicy) null. */
  escalation: { model: string | null; effort: string | null } | null;
  manualRequestedAt: Date | null;
};

export type LlmPolicyPatch = Partial<Pick<LlmPolicy,
  "provider" | "fallback" | "claudeModel" | "claudeEffort" | "codexModel" | "codexEffort"
  | "windowStartHour" | "windowEndHour" | "dailyCap">>;
export type JobPolicyPatch = Partial<Pick<JobPolicyRow,
  "enabled" | "perHour" | "intervalDays" | "provider" | "model" | "effort">>;

/** reset_at을 모르는 한도 정지의 길이(판정 R2). `paused_<p>_until` null은 "정지 아님"이라 무기한을 표현할 칸이
 *  없다 — 1시간 뒤 판정이 탐침처럼 다시 시도하고, 또 막히면 다시 1시간(비용은 막힌 호출 1회). 0051 백필과 같은 값. */
export const PROVIDER_PAUSE_UNKNOWN_RESET_MS = 60 * 60_000;

/** 숫자 입력 경계. 0은 받지 않는다 — "끔"은 enabled 한 길이다(상한 0이 사실상 끔이 되면 화면이 두 스위치를 갖는다).
 *  값은 순수 모듈 policy-bounds.ts 한 벌 — /status/jobs 입력칸 min·max도 같은 표를 읽는다(여기는 재수출). */
export { POLICY_BOUNDS };

// ─── 해석(순수) ──────────────────────────────────────────────────────────────

/** 전역 행에서 그 공급자의 모델·effort 칸. */
function globalSlots(llm: LlmPolicy, p: LlmProvider): { model: string | null; effort: string | null } {
  return p === "claude"
    ? { model: llm.claudeModel, effort: llm.claudeEffort }
    : { model: llm.codexModel, effort: llm.codexEffort };
}

/** 잡 밖의 호출(웹 논문 질문·구절 해설 — 2026-09-24 LLM 스택 통합)이 쓰는 호출 정책: 잡 덮어쓰기가 없으니 주 칸도 전역 칸이고,
 *  폴백 칸은 resolveJobPolicy와 같은 규칙(반대편 공급자의 전역 칸). 정지·라우팅은 호출부(scheduler routeProvider·loop routedPolicy)가 건다. */
export function globalCallPolicy(
  llm: LlmPolicy,
): Pick<EffectiveJobPolicy, "provider" | "fallback" | "model" | "effort" | "fallbackProvider" | "fallbackModel" | "fallbackEffort"> {
  const provider = llm.provider;
  const g = globalSlots(llm, provider);
  const fallbackProvider = llm.fallback ? otherProvider(provider) : null;
  const fb = fallbackProvider ? globalSlots(llm, fallbackProvider) : { model: null, effort: null };
  return {
    provider, fallback: llm.fallback, model: g.model, effort: g.effort,
    fallbackProvider, fallbackModel: fb.model, fallbackEffort: fb.effort,
  };
}

/** 덮어쓰기 값이 그 공급자의 어휘 안이면 그 값, 밖(검증 우회 행 — "codex에 sonnet")이거나 null이면 전역값. */
function inVocabOr(v: string | null, vocab: readonly string[], fallbackValue: string | null): string | null {
  return v != null && vocab.includes(v) ? v : fallbackValue;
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
  const fallback = meta.usesProvider ? llm.fallback : false;
  const fallbackProvider = fallback ? otherProvider(provider) : null;
  const fallbackSlots = fallbackProvider ? globalSlots(llm, fallbackProvider) : { model: null, effort: null };
  // 다시 물을 칸 — 잡이 덮어쓴 모델(어휘 안)이 전역 모델의 실제 이름과 다를 때만(codex 전역 null = CODEX_DEFAULT_MODEL, claude 전역 null = CLI 기본).
  const jobModel = meta.usesProvider ? inVocabOr(override?.model ?? null, vocab.models, null) : null;
  const globalName = global.model ?? (provider === "codex" ? CODEX_DEFAULT_MODEL : null);
  const escalation = jobModel != null && jobModel !== globalName ? { model: global.model, effort: global.effort } : null;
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
    escalation,
    manualRequestedAt: row?.manualRequestedAt ?? null,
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

/** 잡 전부(`JOB_IDS` — judge 은퇴 · spotlight·verify.citation·verify.venue 추가)의 유효 정책. llm을 이미 읽었으면 넘겨 한 번 덜 읽는다(데몬 틱마다 부른다). */
export async function loadJobPolicies(db: Db, llm?: LlmPolicy): Promise<Record<JobId, EffectiveJobPolicy>> {
  const global = llm ?? (await loadLlmPolicy(db));
  const rows = await loadJobPolicyRows(db);
  return Object.fromEntries(
    JOB_IDS.map((id) => [id, resolveJobPolicy(JOB_META[id], rows[id], global)]),
  ) as Record<JobId, EffectiveJobPolicy>;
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

/** 한도 감지 시 그 공급자를 정지한다(스펙 §3). until = CLI가 알려준 reset_at, 모르면 now + 1시간(R2).
 *  덮어쓴다 — 가장 최근 한도 응답이 가장 정확한 재설정 시각이다. */
export async function pauseProvider(
  db: Db, provider: LlmProvider, until: Date | null, now: Date = new Date(),
): Promise<LlmPolicy> {
  const at = until ?? new Date(now.getTime() + PROVIDER_PAUSE_UNKNOWN_RESET_MS);
  await loadLlmPolicy(db); // 첫 호출이 한도일 수 있다
  const [row] = await db
    .update(llmPolicy)
    .set(provider === "claude" ? { pausedClaudeUntil: at } : { pausedCodexUntil: at })
    .where(eq(llmPolicy.id, "default"))
    .returning();
  return row;
}

/** 수동 재개(멱등). 데몬 깨우기(`resume:<provider>` NOTIFY)는 호출자(T7 라우트)가 한다. */
export async function resumeProvider(db: Db, provider: LlmProvider): Promise<LlmPolicy> {
  await loadLlmPolicy(db);
  const [row] = await db
    .update(llmPolicy)
    .set(provider === "claude" ? { pausedClaudeUntil: null } : { pausedCodexUntil: null })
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
  "provider", "fallback", "claudeModel", "claudeEffort", "codexModel", "codexEffort",
  "windowStartHour", "windowEndHour", "dailyCap",
];
const JOB_PATCH_KEYS: readonly string[] = ["enabled", "perHour", "intervalDays", "provider", "model", "effort"];

/** 모르는 키는 거부한다 — 정지·수동 표지·구 정책 필드가 저장 폼에 섞여 들어오면 조용히 버리지 않고 알린다. */
function unknownKeyError(b: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(b).filter((k) => !allowed.includes(k));
  if (extra.length === 0) return null;
  if (extra.some((k) => k.startsWith("paused"))) return "공급자 정지는 저장 폼으로 바꾸지 않습니다(재개 버튼 한 길)";
  if (extra.includes("manualRequestedAt")) return "수동 실행은 [지금 실행] 경로로만 요청합니다";
  return `알 수 없는 필드: ${extra.join(", ")}`;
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
  if ("fallback" in body) {
    if (typeof body.fallback !== "boolean") return reject("fallback은 boolean이어야 합니다");
    patch.fallback = body.fallback;
  }
  // 공급자별 칸 — 그 공급자의 어휘만(codex 모델을 claude 칸에 넣지 못한다). null = 그 CLI 기본.
  const vocabFields = [
    ["claudeModel", PROVIDER_VOCAB.claude.models],
    ["claudeEffort", PROVIDER_VOCAB.claude.efforts],
    ["codexModel", PROVIDER_VOCAB.codex.models],
    ["codexEffort", PROVIDER_VOCAB.codex.efforts],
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

  // 공급자 덮어쓰기 묶음(머리주석) — provider가 오면 model·effort를 늘 함께 쓴다.
  if ("provider" in body || "model" in body || "effort" in body) {
    if (!meta.usesProvider) return reject(`${meta.label}은(는) claude/codex 공급자를 쓰지 않습니다`);
    if (!("provider" in body)) return reject("model·effort는 provider와 함께 보냅니다(덮어쓰기는 공급자 단위)");
    const p = body.provider;
    const m = body.model ?? null;
    const e = body.effort ?? null;
    if (p === null) {
      if (m !== null || e !== null) return reject("provider를 비우면(전역 상속) model·effort도 비워야 합니다");
      patch.provider = null;
      patch.model = null;
      patch.effort = null;
    } else {
      if (!isLlmProvider(p)) return reject(`provider는 null|${LLM_PROVIDERS.join("|")}만 허용됩니다`);
      const vocab = PROVIDER_VOCAB[p];
      if (m !== null && !inVocab(m, vocab.models)) return reject(`${p} model은 null|${vocab.models.join("|")}만 허용됩니다`);
      if (e !== null && !inVocab(e, vocab.efforts)) return reject(`${p} effort는 null|${vocab.efforts.join("|")}만 허용됩니다`);
      patch.provider = p;
      patch.model = m as string | null;
      patch.effort = e as string | null;
    }
  }

  if (Object.keys(patch).length === 0) return reject("갱신할 필드가 없습니다");
  return { ok: true, jobId: meta.id, patch };
}
