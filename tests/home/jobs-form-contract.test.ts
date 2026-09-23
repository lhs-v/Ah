/**
 * /status/jobs 폼 → 저장 검증기 계약(Task 9 수정 라운드 1).
 *
 * 왜: 화면의 본문 조립(labels.llmPatchOf·jobPolicyPatchOf)과 라우트의 검증(@/jobs/policy validate*)은 다른 파일이다.
 * 폼이 검증기가 거부하는 모양을 만들면(주기 잡에 perHour · provider 없는 model · 경계 밖 숫자) 사람은 [저장]마다
 * "저장 실패"만 본다. 전 잡 × 대표 편집(숫자 경계 양끝·덮어쓰기 켬/끔·공급자 전환)을 검증기에 그대로 넣어 본다.
 * 선택지·경계가 PROVIDER_VOCAB·POLICY_BOUNDS 한 벌이라 이 표도 그 둘에서 값을 뽑는다.
 */
import { describe, it, expect } from "vitest";
import {
  PROVIDERS, jobPolicyPatchOf, llmPatchOf, withProviderField,
  type JobPolicyDraft, type LlmPolicyForm, type OverrideDraft,
} from "@/app/status/jobs/labels";
import { validateJobPolicyPatch, validateLlmPolicyPatch } from "@/jobs/policy";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";

const OFF: OverrideDraft = { on: false, provider: "claude", model: null, effort: null };

describe("잡 행 폼 → validateJobPolicyPatch", () => {
  for (const id of JOB_ORDER) {
    const meta = JOB_META[id];
    const b = meta.mode === "periodic" ? POLICY_BOUNDS.intervalDays : POLICY_BOUNDS.perHour;
    it(`${id} — 숫자 칸 경계 양끝·기본값 복귀가 통과한다`, () => {
      for (const [from, to] of [[null, b.min], [null, b.max], [b.min, null]] as const) {
        const patch = jobPolicyPatchOf(meta, { rate: from, override: OFF }, { rate: to, override: OFF });
        const r = validateJobPolicyPatch(id, patch);
        expect({ id, patch, ok: r.ok }).toEqual({ id, patch, ok: true });
      }
    });
    if (!meta.usesProvider) continue;
    it(`${id} — "다르게" 켬(공급자별 어휘 전부)·끔이 통과한다`, () => {
      const drafts: OverrideDraft[] = PROVIDERS.flatMap((p) => [
        { on: true, provider: p, model: null, effort: null },
        ...PROVIDER_VOCAB[p].models.map((m) => ({ on: true, provider: p, model: m, effort: null })),
        ...PROVIDER_VOCAB[p].efforts.map((e) => ({ on: true, provider: p, model: null, effort: e })),
      ]);
      for (const d of drafts) {
        const on: JobPolicyDraft = { rate: null, override: d };
        for (const [from, to] of [[{ rate: null, override: OFF }, on], [on, { rate: null, override: OFF }]] as const) {
          const patch = jobPolicyPatchOf(meta, from, to);
          const r = validateJobPolicyPatch(id, patch);
          expect({ id, patch, ok: r.ok }).toEqual({ id, patch, ok: true });
        }
      }
    });
  }
});

describe("전역 정책 카드 → validateLlmPolicyPatch", () => {
  const base: LlmPolicyForm = {
    provider: "claude", fallback: true, claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
    windowStartHour: POLICY_BOUNDS.hour.min, windowEndHour: POLICY_BOUNDS.hour.max, dailyCap: null,
  };
  it("기본 폼 · 공급자 전환 · 공급자별 칸의 어휘 전부 · 일일 총량 경계 양끝이 통과한다", () => {
    const forms: LlmPolicyForm[] = [
      base,
      { ...base, provider: "codex", fallback: false },
      { ...base, dailyCap: POLICY_BOUNDS.dailyCap.min },
      { ...base, dailyCap: POLICY_BOUNDS.dailyCap.max },
      ...PROVIDERS.flatMap((p) => [
        ...PROVIDER_VOCAB[p].models.map((m) => withProviderField(base, p, "model", m)),
        ...PROVIDER_VOCAB[p].efforts.map((e) => withProviderField(base, p, "effort", e)),
      ]),
    ];
    for (const f of forms) {
      const body = llmPatchOf(f);
      const r = validateLlmPolicyPatch(body);
      expect({ body, ok: r.ok }).toEqual({ body, ok: true });
    }
  });
});
