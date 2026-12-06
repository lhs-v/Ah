/**
 * 호출을 종류로 부른다(호출 종류 설계 §3·§5) — JobCtx.callLlm 자리의 한 벌.
 *
 * 러너는 호출마다 **무엇을 묻나(호출 종류)**를 말하고, 어느 공급자·모델·폴백으로 갈지는 그 종류의 유효 정책(policy.ts resolveCallPolicy — 종류 칸 → 집 잡 칸 → 추천표 → 전역 칸)이 정한다.
 * 한 잡이 여러 종류를 부를 수 있다(정리 노트 잡이 이어 붙이는 연결 제안 · 저자 검증의 신원과 지금 소속) — 종류마다 자기 칸으로 가므로 잡 하나의 칸이 다른 종류로 새지 않는다
 * (연결 제안은 어느 잡이 부르든 연결 제안 잡의 칸).
 *
 * 정지(공급자 한도·연속 실패 회로 — llm_policy.paused_*_until)는 호출마다가 아니라 **걸음의 시각 하나**로 건다(`now`) — 잡 단위 routedPolicy가 걸음 처음에 한 번 거는 것과 같은 시점이고
 * (데몬의 `paused`도 걸음 처음에 읽은 스냅샷이다), 그래서 JobCtx.callPolicies(routedCallPolicies)와 이 호출이 같은 정지를 본다. 누가 답하나는 loop.ts routedCallPolicy 한 벌이 정한다.
 */
import { CALL_KIND_IDS, type CallKindId } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { toLlmCallPolicy, type LlmCaller } from "@/jobs/llm-call";
import { routedCallPolicy } from "@/jobs/loop";
import type { EffectiveCallPolicy } from "@/jobs/policy";
import type { CallLlm } from "@/jobs/runners/types";
import type { ProviderPause } from "@/jobs/scheduler";
import { ProviderPausedError } from "@/notes/llm-limit";

/**
 * 종류마다 그 종류의 정책으로 호출기를 잇는다. `policies` = 종류 전부의 유효 정책(loadCallPolicies — 정지를 걸기 전 값), `paused` = 데몬이 routeProvider에 넘기는 그 값
 * (`{ claude: llm.pausedClaudeUntil, codex: llm.pausedCodexUntil }`), `now` = 그 걸음의 시각(생략하면 만든 시각).
 *
 * 쓸 공급자가 없는 종류(routedCallPolicy가 null — 주 공급자가 정지인데 폴백이 없거나 폴백 공급자도 정지)는 부르지 않고 막힘으로 끝낸다: LimitError의 하위형(ProviderPausedError)이라 러너가 blocked로
 * 받지만(단위 억제 없음 — 대상 탓이 아니다) **새 한도가 아니다** — 이미 걸려 있는 정지의 사본이라 데몬이 정지를 다시 쓰지도 이력에 한도로 적지도 않는다(runners/common.ts blockedFields).
 * 잡 판정(scheduler blockingProvider)이 같은 판정으로 그런 종류를 가진 잡을 먼저 세우므로 이 갈래는 판정 뒤 정지가 바뀐 경합(사이에 다른 곳이 공급자를 멈췄다)뿐이다.
 */
export function createKindCallLlm(
  policies: Record<CallKindId, EffectiveCallPolicy>,
  caller: Pick<LlmCaller, "forPolicy">,
  paused: ProviderPause,
  now: Date = new Date(),
): CallLlm {
  return async (kind, prompt, opts) => {
    const routed = routedCallPolicy(policies[kind], paused, now);
    if (routed == null) throw noProviderError(policies[kind], paused);
    return caller.forPolicy(toLlmCallPolicy(routed))(prompt, opts);
  };
}

/**
 * JobCtx.callPolicies — 종류마다 정지를 건 정책(createKindCallLlm이 실제로 부르는 칸과 같다). 러너가 읽는 것은 다시 물을 칸(escalation) 하나다(trackLlm.canEscalate(kind)):
 * 폴백으로 바꿔 탄 종류는 다시 물을 큰 모델이 없다. 쓸 공급자가 없는 종류는 큰 모델로 다시만 끈 원래 정책을 둔다 — 그 종류의 호출은 막힘으로 끝나므로 다시 물을 일이 없다.
 */
export function routedCallPolicies(
  policies: Record<CallKindId, EffectiveCallPolicy>, paused: ProviderPause, now: Date = new Date(),
): Record<CallKindId, EffectiveCallPolicy> {
  return Object.fromEntries(CALL_KIND_IDS.map((k) => [k, routedCallPolicy(policies[k], paused, now) ?? { ...policies[k], escalation: null }])) as Record<CallKindId, EffectiveCallPolicy>;
}

/**
 * 쓸 공급자가 없다는 막힘 — 주 공급자와 그 공급자의 지금 정지 시각은 알림용 사본이다(걸려 있는 정지 그대로 — 새 한도가 아니라서 ProviderPausedError). 사유 문장은 어느 종류가 어느 공급자의
 * 정지 때문에 못 불렀는지 말한다. 주 공급자는 정지여서 이 갈래에 왔으니 그 시각은 늘 있다.
 */
function noProviderError(p: EffectiveCallPolicy, paused: ProviderPause): ProviderPausedError {
  const slots = p.fallback == null ? [p.primary] : [p.primary, p.fallback];
  const state = slots.map((s) => `${s.provider} ~${paused[s.provider]?.toISOString() ?? "?"}`).join(" · ");
  const why = p.fallback == null ? `${state} · 폴백 없음` : state;
  return new ProviderPausedError(p.primary.provider, paused[p.primary.provider], `${CALL_KINDS[p.kind].label} — 쓸 공급자가 정지 중이다(${why})`);
}
