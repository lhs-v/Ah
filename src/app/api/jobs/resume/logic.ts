/**
 * POST /api/jobs/resume 본체 — 공급자 한도 정지의 **수동** 재개(실행 구조 리뉴얼 §3 "수동 = resume:<provider>").
 * 자동 재개(paused_<p>_until 도래)는 판정이 스스로 하므로 이 경로는 "추정 시각보다 먼저 풀고 싶다"는 사람의 몫이다.
 * 그 공급자의 칸만 내린다(claude 재개가 codex 정지를 풀면 안 된다 — 칸이 둘인 이유). 신호는 formatSignal 한 벌(R42),
 * 신호 실패는 삼킨다:
 * 칸이 이미 비었으므로 데몬의 다음 판정(늦어도 30초 안전망)이 스스로 통과시킨다. notify 주입은 테스트용.
 */
import type { Db } from "@/db/client";
import { LLM_PROVIDERS, type LlmProvider } from "@/db/schema";
import { loadLlmPolicy, resumeProvider, type LlmPolicy } from "@/jobs/policy";
import { formatSignal } from "@/jobs/signals";
import { notifyNoteRunner } from "@/notes/notify";
import type { ApiFail } from "../shared";
import type { RequestJobRunDeps } from "@/jobs/manual-request";

type NotifyDeps = Pick<RequestJobRunDeps, "notify">;

export async function resumeProviderBody(
  db: Db, body: unknown, deps: NotifyDeps = {},
): Promise<{ ok: true; policy: LlmPolicy } | ApiFail> {
  const obj = body != null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  // 모르는 키는 거부한다(정책 라우트 validate*PolicyPatch와 같은 규약 — 수정 라운드 1 m4): 조용히 버리면
  // { provider, pausedClaudeUntil } 같은 본문이 "정지 시각도 바꿨다"로 오해된다.
  const extra = obj == null ? [] : Object.keys(obj).filter((k) => k !== "provider");
  if (extra.length > 0) return { ok: false, status: 400, error: `알 수 없는 필드: ${extra.join(", ")}` };
  const p = obj?.provider;
  if (typeof p !== "string" || !(LLM_PROVIDERS as readonly string[]).includes(p)) {
    return { ok: false, status: 400, error: `provider는 ${LLM_PROVIDERS.join("|")}만 허용됩니다` };
  }
  const provider = p as LlmProvider;
  await resumeProvider(db, provider);
  try {
    await (deps.notify ?? notifyNoteRunner)(db, formatSignal({ kind: "resume", provider }));
  } catch (e) {
    console.error(`[jobs] resume:${provider} NOTIFY 실패(정지 칸은 이미 비었다)`, e);
  }
  return { ok: true, policy: await loadLlmPolicy(db) };
}
