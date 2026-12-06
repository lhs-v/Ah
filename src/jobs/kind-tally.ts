/**
 * 종류별 기록의 한 벌(호출 종류 설계 §6) — `job_runs.summary.kinds`의 모양 · 합치기 · 합계 · DB에서 읽기.
 *
 * 한 종류의 칸(KindTally)은 **호출 추적기**(runners/common.ts trackLlm.kinds)가 단위(회차) 하나를 센 값이고, 묶음 행이 단위마다 더한다(run-record.ts recordUnitEnd).
 * 칸의 뜻은 여기 한 곳이다 — 화면 로더(7일 합)도 같은 함수로 더한다:
 *   · calls = 그 종류의 LLM 호출 수. **답이 온** 호출만 센다(주 · 폴백 · 큰 모델로 다시 모두) — 막혀서 못 나간 호출 · 답 없이 죽은 호출은 어느 집계에도 안 든다.
 *     그래서 종류별 calls의 합 = llmClaude + llmCodex(같은 호출을 두 곳에서 따로 세지 않는다 — 테스트가 핀).
 *   · byModel = **실제로 답한** "공급자:모델"별 호출 수(replyLabel — 폴백이면 폴백 쪽 모델, 모델을 안 정한 CLI는 센티널). 값의 합 = calls. job_runs.model은 묶음마다 마지막 답 하나뿐이라 따로 센다.
 *   · escalated = 그중 큰 모델로 다시 물은 호출 · fallbacks = 폴백 공급자가 답한 호출.
 *   · units = 그 종류를 **물은** 단위(회차) 수 — 답이 오지 않은 호출(한도 · 이미 정지 중이라 안 부른 막힘 · 실행 오류)만 낸 단위도 그 종류의 단위 1이다.
 *     unitsFailed = 그중 실패(failed)로 끝난 단위. 한도 · 정지로 멈춘 단위(blocked)는 실패가 아니다. 단위 하나가 여러 종류를 물었으면 종류마다 같은 결과로 센다.
 *     회차 잡(첫 쪽 소속 읽기 · 큐레이션 · 추천)은 회차 하나가 한 단위다.
 *
 * ⚠ "use client" 화면과 서버 로더가 함께 읽는다 — drizzle · @/db 값 import 금지(tests/jobs/registry-meta.test.ts "클라 번들 규율"). 값 import는 import가 0개인 call-kind-ids.ts뿐이다.
 */
import { CALL_KIND_IDS, type CallKindId } from "./call-kind-ids";

export type KindTally = {
  calls: number;
  byModel: Record<string, number>;
  escalated: number;
  fallbacks: number;
  units: number;
  unitsFailed: number;
};

/** 종류별 기록 — 물은 종류만 칸이 있다(Partial). 키 순서는 종류 선언 순서(CALL_KIND_IDS)다. */
export type KindTallies = Partial<Record<CallKindId, KindTally>>;

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const isObject = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);

/** 두 칸을 더한다 — 입력은 안 바꾸고 새 칸을 낸다(byModel 객체도 사본). 칸이 늘면 여기와 readKindTallies 두 곳을 같이 고친다. */
function addTally(a: KindTally | undefined, b: KindTally | undefined): KindTally {
  const byModel: Record<string, number> = { ...a?.byModel };
  for (const [label, n] of Object.entries(b?.byModel ?? {})) byModel[label] = (byModel[label] ?? 0) + n;
  return {
    calls: (a?.calls ?? 0) + (b?.calls ?? 0),
    byModel,
    escalated: (a?.escalated ?? 0) + (b?.escalated ?? 0),
    fallbacks: (a?.fallbacks ?? 0) + (b?.fallbacks ?? 0),
    units: (a?.units ?? 0) + (b?.units ?? 0),
    unitsFailed: (a?.unitsFailed ?? 0) + (b?.unitsFailed ?? 0),
  };
}

/** 종류별 기록 둘을 더한다 — 같은 종류는 칸마다(byModel은 모델 이름별로), 한쪽에만 있는 종류는 그대로. 입력을 바꾸지 않고 항상 새 객체를 낸다. 더하는 순서와 묶는 방식은 결과를 바꾸지 않는다. */
export function mergeKindTallies(a?: KindTallies, b?: KindTallies): KindTallies {
  const out: KindTallies = {};
  for (const kind of CALL_KIND_IDS) {
    if (a?.[kind] != null || b?.[kind] != null) out[kind] = addTally(a?.[kind], b?.[kind]);
  }
  return out;
}

/** 종류별 calls의 합 — job_runs.summary의 llmClaude + llmCodex와 같아야 한다(run-record.ts llmCallsOf). */
export function kindCallsTotal(t?: KindTallies): number {
  let n = 0;
  for (const kind of CALL_KIND_IDS) n += t?.[kind]?.calls ?? 0;
  return n;
}

/**
 * DB jsonb(`job_runs.summary.kinds`)를 읽는다 — 종류 칸이 생기기 전 행에는 칸이 없고, 모양이 틀린 값(문자열 · 숫자가 아닌 칸)이 와도 기록이 죽지 않게 방어적으로 읽는다.
 * 모르는 종류 id는 버리고(id는 한 번 정하면 옮기지 않는다 — call-kind-ids.ts), 숫자가 아닌 칸은 0, byModel은 숫자 칸만 남긴다. 결과의 키는 종류 선언 순서다.
 */
export function readKindTallies(v: unknown): KindTallies {
  const out: KindTallies = {};
  if (!isObject(v)) return out;
  for (const kind of CALL_KIND_IDS) {
    const t = v[kind];
    if (!isObject(t)) continue;
    const byModel: Record<string, number> = {};
    if (isObject(t.byModel)) for (const [label, n] of Object.entries(t.byModel)) if (typeof n === "number" && Number.isFinite(n)) byModel[label] = n;
    out[kind] = { calls: num(t.calls), byModel, escalated: num(t.escalated), fallbacks: num(t.fallbacks), units: num(t.units), unitsFailed: num(t.unitsFailed) };
  }
  return out;
}
