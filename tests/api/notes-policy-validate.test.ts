// F-2 Task 3 — POST /api/notes/policy 바디 검증(순수 함수). limitPerRun 1~50(구독 폭주 차단)·
// hour 0~23·model 화이트리스트(null|sonnet|opus)·runNowRequested는 true로만 세울 수 있다(false는 러너 몫).
import { describe, it, expect } from "vitest";
import { validatePolicyPatch, isResumeRequest, EFFORT_LEVELS } from "@/app/api/notes/policy/logic";
import { CLAUDE_EFFORTS } from "@/notes/llm-provider";

describe("validatePolicyPatch", () => {
  it("정상 부분 갱신을 그대로 통과시킨다", () => {
    const r = validatePolicyPatch({ enabled: false, limitPerRun: 5, windowStartHour: 22, windowEndHour: 6, model: "sonnet" });
    expect(r).toEqual({
      ok: true,
      patch: { enabled: false, limitPerRun: 5, windowStartHour: 22, windowEndHour: 6, model: "sonnet" },
    });
  });

  it("model null(CLI 기본)도 허용", () => {
    const r = validatePolicyPatch({ model: null });
    expect(r).toEqual({ ok: true, patch: { model: null } });
  });

  it("limitPerRun 범위 밖(0, 51)은 400 사유", () => {
    expect(validatePolicyPatch({ limitPerRun: 0 }).ok).toBe(false);
    expect(validatePolicyPatch({ limitPerRun: 51 }).ok).toBe(false);
    expect(validatePolicyPatch({ limitPerRun: 1.5 }).ok).toBe(false);
  });

  it("limitPerRun 경계값 1·50은 허용", () => {
    expect(validatePolicyPatch({ limitPerRun: 1 }).ok).toBe(true);
    expect(validatePolicyPatch({ limitPerRun: 50 }).ok).toBe(true);
  });

  // 개념 예산은 **0을 허용**한다(논문 예산과 다른 점). 기본이 0(끔)인데 API가 0을 거부하면
  // 한 번 올린 사용자가 다시 끌 수 없다 — 화면에 있는 값은 화면에서 되돌릴 수 있어야 한다.
  it("enrichLimitPerRun은 0~50만 허용(0 = 끔)", () => {
    expect(validatePolicyPatch({ enrichLimitPerRun: 0 })).toEqual({ ok: true, patch: { enrichLimitPerRun: 0 } });
    expect(validatePolicyPatch({ enrichLimitPerRun: 50 }).ok).toBe(true);
    expect(validatePolicyPatch({ enrichLimitPerRun: -1 }).ok).toBe(false);
    expect(validatePolicyPatch({ enrichLimitPerRun: 51 }).ok).toBe(false);
    expect(validatePolicyPatch({ enrichLimitPerRun: 1.5 }).ok).toBe(false);
    expect(validatePolicyPatch({ enrichLimitPerRun: "3" }).ok).toBe(false);
  });

  it("enrichLimitPerRun을 안 보내면 patch에 키가 생기지 않는다(부분 갱신이 기존 값을 지우지 않음)", () => {
    const r = validatePolicyPatch({ limitPerRun: 5 });
    expect(r.ok && "enrichLimitPerRun" in r.patch).toBe(false);
  });

  // 검증 예산(V 큐)도 0을 허용한다 — 같은 이유(기본 0=끔인데 API가 0을 거부하면 되돌릴 수 없다).
  it("verifyLimitPerRun은 0~50만 허용(0 = 끔)", () => {
    expect(validatePolicyPatch({ verifyLimitPerRun: 0 })).toEqual({ ok: true, patch: { verifyLimitPerRun: 0 } });
    expect(validatePolicyPatch({ verifyLimitPerRun: 50 }).ok).toBe(true);
    expect(validatePolicyPatch({ verifyLimitPerRun: -1 }).ok).toBe(false);
    expect(validatePolicyPatch({ verifyLimitPerRun: 51 }).ok).toBe(false);
    expect(validatePolicyPatch({ verifyLimitPerRun: 1.5 }).ok).toBe(false);
    expect(validatePolicyPatch({ verifyLimitPerRun: "3" }).ok).toBe(false);
  });

  it("verifyLimitPerRun을 안 보내면 patch에 키가 생기지 않는다(부분 갱신이 기존 값을 지우지 않음)", () => {
    const r = validatePolicyPatch({ limitPerRun: 5 });
    expect(r.ok && "verifyLimitPerRun" in r.patch).toBe(false);
  });

  it("두 예산은 서로 독립이다 — 논문 예산 0은 여전히 거절", () => {
    expect(validatePolicyPatch({ limitPerRun: 0 }).ok).toBe(false);
    expect(validatePolicyPatch({ enrichLimitPerRun: 0 }).ok).toBe(true);
  });

  it("windowStartHour/EndHour 범위 밖(-1, 24)은 오류", () => {
    expect(validatePolicyPatch({ windowStartHour: -1 }).ok).toBe(false);
    expect(validatePolicyPatch({ windowStartHour: 24 }).ok).toBe(false);
    expect(validatePolicyPatch({ windowEndHour: -1 }).ok).toBe(false);
    expect(validatePolicyPatch({ windowEndHour: 24 }).ok).toBe(false);
  });

  it("model이 화이트리스트 밖이면 오류", () => {
    expect(validatePolicyPatch({ model: "gpt-4" }).ok).toBe(false);
    expect(validatePolicyPatch({ model: "" }).ok).toBe(false);
  });

  it("effort 화이트리스트 5단계를 모두 허용", () => {
    for (const e of ["low", "medium", "high", "xhigh", "max"]) {
      expect(validatePolicyPatch({ effort: e })).toEqual({ ok: true, patch: { effort: e } });
    }
  });

  it("effort null(CLI 기본)도 허용", () => {
    expect(validatePolicyPatch({ effort: null })).toEqual({ ok: true, patch: { effort: null } });
  });

  it("effort가 화이트리스트 밖이면 오류", () => {
    expect(validatePolicyPatch({ effort: "ultra" }).ok).toBe(false);
    expect(validatePolicyPatch({ effort: "" }).ok).toBe(false);
    expect(validatePolicyPatch({ effort: "LOW" }).ok).toBe(false);
    expect(validatePolicyPatch({ effort: 3 }).ok).toBe(false);
  });

  it("effort를 안 보내면 patch에 키가 생기지 않는다(부분 갱신이 기존 값을 지우지 않음)", () => {
    const r = validatePolicyPatch({ model: "sonnet" });
    expect(r.ok && "effort" in r.patch).toBe(false);
  });

  it("model과 effort를 함께 갱신할 수 있다", () => {
    expect(validatePolicyPatch({ model: "opus", effort: "high" })).toEqual({
      ok: true,
      patch: { model: "opus", effort: "high" },
    });
  });

  it("runNowRequested는 true만 허용 — false는 러너 몫이라 거절", () => {
    expect(validatePolicyPatch({ runNowRequested: true })).toEqual({ ok: true, patch: { runNowRequested: true } });
    const r = validatePolicyPatch({ runNowRequested: false });
    expect(r.ok).toBe(false);
  });

  it("갱신할 필드가 없으면 오류", () => {
    expect(validatePolicyPatch({}).ok).toBe(false);
  });

  it("본문이 객체가 아니면 오류", () => {
    expect(validatePolicyPatch(null).ok).toBe(false);
    expect(validatePolicyPatch("x").ok).toBe(false);
  });

  it("provider는 claude|codex만 — 밖이면 400 사유", () => {
    expect(validatePolicyPatch({ provider: "codex" })).toEqual({ ok: true, patch: { provider: "codex" } });
    expect(validatePolicyPatch({ provider: "gpt" }).ok).toBe(false);
  });
  it("fallback은 boolean만", () => {
    expect(validatePolicyPatch({ fallback: false })).toEqual({ ok: true, patch: { fallback: false } });
    expect(validatePolicyPatch({ fallback: "no" }).ok).toBe(false);
  });
  it("codexModel은 null|CODEX_MODELS — 밖이면 400 사유", () => {
    expect(validatePolicyPatch({ codexModel: null })).toEqual({ ok: true, patch: { codexModel: null } });
    expect(validatePolicyPatch({ codexModel: "gpt-5.5" })).toEqual({ ok: true, patch: { codexModel: "gpt-5.5" } });
    expect(validatePolicyPatch({ codexModel: "gpt-4o" }).ok).toBe(false);
  });
  it("세 필드를 안 보내면 patch에 키가 생기지 않는다(부분 갱신)", () => {
    const r = validatePolicyPatch({ enabled: true });
    expect(r.ok && !("provider" in r.patch) && !("fallback" in r.patch) && !("codexModel" in r.patch)).toBe(true);
  });
});

/**
 * 재개(§8.4) — `{ resume: true }`는 **단독 본문**이다. 부분 갱신과 섞으면 저장 폼이 실수로
 * resume을 실었을 때 값을 고치는 김에 일시정지가 풀린다(그 순간 한도 중에 러너가 다시 달린다).
 * route는 이 술어로 먼저 가르고, validatePolicyPatch는 resume이 섞인 본문을 **거절**한다.
 */
describe("isResumeRequest", () => {
  it("{ resume: true } 단독만 참", () => {
    expect(isResumeRequest({ resume: true })).toBe(true);
  });
  it("다른 필드가 섞이면 거짓(재개는 한 동작이다)", () => {
    expect(isResumeRequest({ resume: true, limitPerRun: 5 })).toBe(false);
  });
  it("resume이 true가 아니거나 없으면 거짓", () => {
    expect(isResumeRequest({ resume: false })).toBe(false);
    expect(isResumeRequest({ resume: 1 })).toBe(false);
    expect(isResumeRequest({})).toBe(false);
    expect(isResumeRequest(null)).toBe(false);
    expect(isResumeRequest([{ resume: true }])).toBe(false);
  });
});

describe("validatePolicyPatch — resume 혼입", () => {
  it("resume이 섞인 본문은 400 — 정책 편집이 일시정지를 조용히 풀 수 없다", () => {
    const r = validatePolicyPatch({ resume: true, limitPerRun: 5 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("resume");
    expect(validatePolicyPatch({ resume: false }).ok).toBe(false);
  });
});

// 실행 구조 리뉴얼 T2 — 이 파일이 T9에서 은퇴할 때까지 effort 어휘는 llm-provider.ts 한 벌이다.
describe("EFFORT_LEVELS 원천", () => {
  it("구 정책 API의 EFFORT_LEVELS는 CLAUDE_EFFORTS 그 자체다", () => {
    expect(EFFORT_LEVELS).toBe(CLAUDE_EFFORTS);
  });
});
