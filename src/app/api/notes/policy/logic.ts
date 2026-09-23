/**
 * F-2 Task 3 — /api/notes/policy 검증 로직(테스트 가능 분리, queue-state logic 동형).
 *   route.ts는 얇은 HTTP 어댑터만 — 검증은 여기 순수 함수.
 */
import { CODEX_MODELS, LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import type { Db } from "@/db/client";
import { updatePolicy, type PolicyPatch, type StoredPolicy } from "@/notes/policy-store";
import { notifyNoteRunner } from "@/notes/notify";
import { CLAUDE_EFFORTS } from "@/notes/llm-provider";

export type ValidatePolicyPatchResult = { ok: true; patch: PolicyPatch } | { ok: false; error: string };

/** `claude -p --effort <level>`가 받는 값 — 원천은 llm-provider.ts CLAUDE_EFFORTS(실행 구조 리뉴얼 T2). null이면 플래그 미전달. */
export const EFFORT_LEVELS = CLAUDE_EFFORTS;

/**
 * POST 바디 검증. 구독 폭주 차단(limitPerRun 1~50 · enrichLimitPerRun 0~50 · verifyLimitPerRun 0~50)·시간 값 정합(0~23)·
 * 모델/effort/공급자/codex 모델 화이트리스트·runNowRequested는 true로만 세울 수 있게 한다(false로 내리는 건 러너의
 * 1회성 소비 몫 — §Plan Task2).
 */
/**
 * `{ resume: true }` **단독** 본문인가(§8.4). 단독을 요구하는 이유는 사고 방지다 — 저장 폼이
 * 언젠가 resume을 함께 싣게 되면 값 편집이 일시정지를 조용히 풀어 버린다. 재개는 [재개] 한 길.
 */
export function isResumeRequest(body: unknown): body is { resume: true } {
  return body != null && typeof body === "object" && !Array.isArray(body)
    && Object.keys(body).length === 1
    && (body as { resume?: unknown }).resume === true;
}

export function validatePolicyPatch(body: unknown): ValidatePolicyPatchResult {
  if (body == null || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "잘못된 요청 본문" };
  }
  const b = body as Record<string, unknown>;
  const patch: PolicyPatch = {};

  // resume은 부분 갱신 필드가 아니다(3컬럼을 내리고 NOTIFY까지 가는 별도 동작) — route가
  // isResumeRequest로 먼저 가르고, 여기 오는 resume은 "섞여 들어온 것"이라 거절한다.
  if ("resume" in b) return { ok: false, error: "resume은 { resume: true } 단독 본문으로만 보냅니다" };

  if ("enabled" in b) {
    if (typeof b.enabled !== "boolean") return { ok: false, error: "enabled는 boolean이어야 합니다" };
    patch.enabled = b.enabled;
  }

  if ("limitPerRun" in b) {
    const n = b.limitPerRun;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 50) {
      return { ok: false, error: "limitPerRun은 1~50 사이 정수여야 합니다" };
    }
    patch.limitPerRun = n;
  }

  // 개념 예산은 **0을 허용**한다(논문 예산과 다른 점). 기본이 0(끔)인데 API가 0을 거부하면 한 번
  // 올린 사용자가 화면에서 다시 끌 수 없다 — 화면에 있는 값은 화면에서 되돌릴 수 있어야 한다.
  if ("enrichLimitPerRun" in b) {
    const n = b.enrichLimitPerRun;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 50) {
      return { ok: false, error: "enrichLimitPerRun은 0~50 사이 정수여야 합니다(0 = 끔)" };
    }
    patch.enrichLimitPerRun = n;
  }

  // 검증 예산(V 큐)도 0을 허용한다 — 같은 이유(기본 0=끔인데 API가 0을 거부하면 되돌릴 수 없다).
  if ("verifyLimitPerRun" in b) {
    const n = b.verifyLimitPerRun;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 50) {
      return { ok: false, error: "verifyLimitPerRun은 0~50 사이 정수여야 합니다(0 = 끔)" };
    }
    patch.verifyLimitPerRun = n;
  }

  if ("windowStartHour" in b) {
    const n = b.windowStartHour;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 23) {
      return { ok: false, error: "windowStartHour는 0~23 사이 정수여야 합니다" };
    }
    patch.windowStartHour = n;
  }

  if ("windowEndHour" in b) {
    const n = b.windowEndHour;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > 23) {
      return { ok: false, error: "windowEndHour는 0~23 사이 정수여야 합니다" };
    }
    patch.windowEndHour = n;
  }

  if ("model" in b) {
    const m = b.model;
    if (m !== null && m !== "sonnet" && m !== "opus") {
      return { ok: false, error: "model은 null|sonnet|opus만 허용됩니다" };
    }
    patch.model = m;
  }

  if ("effort" in b) {
    const e = b.effort;
    if (e !== null && (typeof e !== "string" || !(EFFORT_LEVELS as readonly string[]).includes(e))) {
      return { ok: false, error: `effort는 null|${EFFORT_LEVELS.join("|")}만 허용됩니다` };
    }
    patch.effort = e;
  }

  // ── LLM 공급자 이중화(설계 §3) — 어휘는 스키마가 단일 원천이라 여기서 다시 적지 않는다. ──
  if ("provider" in b) {
    const p = b.provider;
    if (typeof p !== "string" || !(LLM_PROVIDERS as readonly string[]).includes(p)) {
      return { ok: false, error: `provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다` };
    }
    patch.provider = p as LlmProvider;
  }
  if ("fallback" in b) {
    if (typeof b.fallback !== "boolean") return { ok: false, error: "fallback은 boolean이어야 합니다" };
    patch.fallback = b.fallback;
  }
  if ("codexModel" in b) {
    const m = b.codexModel;
    if (m !== null && (typeof m !== "string" || !(CODEX_MODELS as readonly string[]).includes(m))) {
      return { ok: false, error: `codexModel은 null|${CODEX_MODELS.join("|")}만 허용됩니다` };
    }
    patch.codexModel = m;
  }

  if ("runNowRequested" in b) {
    // 러너(scripts/note-run.ts)가 1회성으로 false를 내린다 — 웹은 true 세팅(요청)만 할 수 있다.
    if (b.runNowRequested !== true) {
      return { ok: false, error: "runNowRequested는 true로만 세울 수 있습니다(false는 러너가 처리)" };
    }
    patch.runNowRequested = true;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "갱신할 필드가 없습니다" };
  }
  return { ok: true, patch };
}

/**
 * 검증 통과한 patch를 **적용**한다 — 저장 + 러너 깨우기(T9 §7.8).
 *
 * route.ts가 아니라 여기 있는 이유: "지금 실행이 무엇을 남기는가"는 데몬과의 계약이고, route는
 * import만으로 Next 런타임을 끌고 오는 파일이라 테스트가 못 닿는다(검증을 이 파일로 뺀 것과 같은 이유).
 * notify는 주입 가능 — 실 NOTIFY는 테스트에 수신자가 없다.
 *
 * 재개(§8.4)의 NOTIFY는 여기가 아니라 `resumePolicy`(policy-store) 안에 있다 — 3컬럼 내리기와
 * 신호가 한 동작이라 갈라 두면 한쪽만 도는 경로가 생긴다. 즉 "정책 변경이 러너에 무엇을 보내는가"는
 * 이 함수(run_now)와 resumePolicy(resume) 둘뿐이고, 둘 다 자기 동작과 같은 자리에 산다.
 */
export async function applyPolicyPatch(
  db: Db,
  patch: PolicyPatch,
  deps: { notify?: (db: Db, payload: string) => Promise<void> } = {},
): Promise<StoredPolicy> {
  const saved = await updatePolicy(db, patch);
  if (patch.runNowRequested === true) {
    const notify = deps.notify ?? notifyNoteRunner;
    // 실패를 삼키는 근거: 플래그는 이미 DB에 남았고 데몬은 30초 안전망에서 그것도 읽는다(§7.4).
    try { await notify(db, "run_now"); } catch (e) { console.error("[policy] run_now NOTIFY 실패(플래그는 남는다)", e); }
  }
  return saved;
}
