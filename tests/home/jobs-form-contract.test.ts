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
  PROVIDERS, jobPolicyPatchOf, kindPolicyPatchOf, llmPatchOf, otherThan, withGlobalProvider, withProviderField,
  type JobPolicyDraft, type KindPolicyDraft, type LlmPolicyForm, type OverrideDraft,
} from "@/app/status/jobs/labels";
import {
  jobFallbackProviderError, kindFallbackProviderError, saveJobPolicy, saveKindPolicy, saveLlmPolicy,
  validateJobPolicyPatch, validateKindPolicyPatch, validateLlmPolicyPatch,
} from "@/jobs/policy";
import { CALL_KIND_IDS } from "@/jobs/call-kind-ids";
import { CALL_KINDS } from "@/jobs/call-kinds";
import { PROVIDER_VOCAB } from "@/jobs/llm-vocab";
import { POLICY_BOUNDS } from "@/jobs/policy-bounds";
import { JOB_META, JOB_ORDER } from "@/jobs/registry-meta";
import { createTestDb } from "../helpers/db";

const OFF: OverrideDraft = { on: false, provider: "claude", model: null, effort: null };
const FB_OFF: OverrideDraft = { on: false, provider: "codex", model: null, effort: null };
/** 한 공급자의 켠 묶음 초안 전부 — 공급자만 · 모델 하나 · effort 하나 · 둘 다(어휘의 모든 값). */
const draftsOf = (p: (typeof PROVIDERS)[number]): OverrideDraft[] => [
  { on: true, provider: p, model: null, effort: null },
  ...PROVIDER_VOCAB[p].models.map((m) => ({ on: true, provider: p, model: m, effort: null })),
  ...PROVIDER_VOCAB[p].efforts.map((e) => ({ on: true, provider: p, model: null, effort: e })),
  { on: true, provider: p, model: PROVIDER_VOCAB[p].models[0], effort: PROVIDER_VOCAB[p].efforts[0] },
];

describe("잡 행 폼 → validateJobPolicyPatch", () => {
  for (const id of JOB_ORDER) {
    const meta = JOB_META[id];
    const b = meta.mode === "periodic" ? POLICY_BOUNDS.intervalDays : POLICY_BOUNDS.perHour;
    it(`${id} — 숫자 칸 경계 양끝·기본값 복귀가 통과한다`, () => {
      for (const [from, to] of [[null, b.min], [null, b.max], [b.min, null]] as const) {
        const patch = jobPolicyPatchOf(meta, { rate: from, override: OFF, fallback: FB_OFF }, { rate: to, override: OFF, fallback: FB_OFF }, "claude");
        const r = validateJobPolicyPatch(id, patch);
        expect({ id, patch, ok: r.ok }).toEqual({ id, patch, ok: true });
      }
    });
    if (!meta.usesProvider) continue;
    it(`${id} — "다르게" 켬(공급자별 어휘 전부)·끔이 통과한다`, () => {
      for (const d of PROVIDERS.flatMap(draftsOf)) {
        const on: JobPolicyDraft = { rate: null, override: d, fallback: FB_OFF };
        const off: JobPolicyDraft = { rate: null, override: OFF, fallback: FB_OFF };
        for (const [from, to] of [[off, on], [on, off]] as const) {
          const patch = jobPolicyPatchOf(meta, from, to, "claude");
          const r = validateJobPolicyPatch(id, patch);
          expect({ id, patch, ok: r.ok }).toEqual({ id, patch, ok: true });
        }
      }
    });
    it(`${id} — 폴백 묶음 켬(공급자별 어휘 전부)·끔이 통과한다`, () => {
      for (const d of PROVIDERS.flatMap(draftsOf)) {
        const off: JobPolicyDraft = { rate: null, override: OFF, fallback: FB_OFF };
        const on: JobPolicyDraft = { rate: null, override: OFF, fallback: d };
        for (const [from, to] of [[off, on], [on, off]] as const) {
          const patch = jobPolicyPatchOf(meta, from, to, "claude");
          const r = validateJobPolicyPatch(id, patch);
          expect({ id, patch, ok: r.ok }).toEqual({ id, patch, ok: true });
        }
      }
    });
  }
});

describe("종류 칸 폼 → validateKindPolicyPatch", () => {
  const blank: KindPolicyDraft = { override: OFF, fallback: FB_OFF };
  for (const kind of CALL_KIND_IDS) {
    it(`${kind} — 주 묶음 · 폴백 묶음의 켬(공급자별 어휘 전부)·끔이 통과한다`, () => {
      for (const d of PROVIDERS.flatMap(draftsOf)) {
        for (const filled of [{ override: d, fallback: FB_OFF }, { override: OFF, fallback: d }, { override: d, fallback: { ...d, provider: otherThan(d.provider), model: null, effort: null } }]) {
          for (const [from, to] of [[blank, filled], [filled, blank]] as const) {
            const patch = kindPolicyPatchOf(from, to, "claude");
            const r = validateKindPolicyPatch(kind, patch);
            expect({ kind, patch, ok: r.ok }).toEqual({ kind, patch, ok: true });
          }
        }
      }
    });
  }
  it("종류 id는 선언(CALL_KINDS)과 한 벌이다", () => {
    expect(Object.keys(CALL_KINDS).sort()).toEqual([...CALL_KIND_IDS].sort());
  });
});

describe("묵은 폴백이 '다르게' 끄기를 막지 않는다 — 폼 결과를 실제 검사(주와 같은 폴백 공급자 거부)에 넣는다", () => {
  /** 전역 주 공급자 claude · 주를 codex로 덮어쓰고 폴백 claude를 저장해 둔 상태에서, 덮어쓰기를 끄는 폼 결과. */
  const primaryCodex: OverrideDraft = { on: true, provider: "codex", model: null, effort: null };
  const storedFallback: OverrideDraft = { on: true, provider: "claude", model: "sonnet", effort: null };

  it("잡 — 폼이 폴백 묶음도 비워 보내면 저장되고, 폴백을 그대로 보내면 서버가 거부한다(그래서 비운다)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude" });
    await saveJobPolicy(db, "note", { provider: "codex", model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null });
    const initial: JobPolicyDraft = { rate: null, override: primaryCodex, fallback: storedFallback };
    const current: JobPolicyDraft = { rate: null, override: OFF, fallback: storedFallback };
    const patch = jobPolicyPatchOf(JOB_META.note, initial, current, "claude");
    const v = validateJobPolicyPatch("note", patch);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(await jobFallbackProviderError(db, "note", v.patch)).toBeNull();
    // 폼이 폴백을 그대로 보냈다면: 덮어쓰기를 끈 주(전역 claude)와 같은 폴백이라 거부된다.
    expect(await jobFallbackProviderError(db, "note", { provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null }))
      .toEqual(expect.any(String));
  });

  it("종류 — 같은 규칙(종류 칸 → 집 잡 칸 → 전역 순으로 푼 주와 견준다)", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude" });
    await saveKindPolicy(db, "author-identity", { provider: "codex", model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null });
    const initial: KindPolicyDraft = { override: primaryCodex, fallback: storedFallback };
    const current: KindPolicyDraft = { override: OFF, fallback: storedFallback };
    const patch = kindPolicyPatchOf(initial, current, "claude");
    const v = validateKindPolicyPatch("author-identity", patch);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(await kindFallbackProviderError(db, "author-identity", v.patch)).toBeNull();
    expect(await kindFallbackProviderError(db, "author-identity", { provider: null, model: null, effort: null, fallbackProvider: "claude", fallbackModel: "sonnet", fallbackEffort: null }))
      .toEqual(expect.any(String));
  });
});

describe("전역 정책 카드 → validateLlmPolicyPatch", () => {
  const base: LlmPolicyForm = {
    provider: "claude", fallbackProvider: "codex", claudeModel: null, claudeEffort: null, codexModel: null, codexEffort: null,
    agyModel: null, agyEffort: null, windowStartHour: POLICY_BOUNDS.hour.min, windowEndHour: POLICY_BOUNDS.hour.max, dailyCap: null,
  };
  it("기본 폼 · 공급자 전환(셋 모두 · 폴백 자리 바꿈 · 폴백 끔) · 공급자별 칸의 어휘 전부 · 일일 총량 경계 양끝이 통과한다", () => {
    const forms: LlmPolicyForm[] = [
      base,
      { ...base, fallbackProvider: null },
      ...PROVIDERS.flatMap((p) => [withGlobalProvider(base, p), withGlobalProvider({ ...base, fallbackProvider: null }, p)]),
      ...PROVIDERS.flatMap((p) => PROVIDERS.filter((f) => f !== p).map((f) => ({ ...base, provider: p, fallbackProvider: f }))),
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
