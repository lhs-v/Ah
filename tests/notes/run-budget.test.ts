/**
 * Pass D 러너 예산 해석(순수) — `scripts/note-run.ts`는 import하면 main()이 도는 데다 claude -p가
 * execFileSync 직결이라 테스트가 못 부른다. 그래서 "CLI 인자 + 정책 → 이 회차의 두 예산"이라는
 * 판단만 여기로 뺐다(claude-args.ts·note-run-guard.ts·pass-mode.ts와 같은 관례).
 *
 * 이 파일이 지키는 계약 중 제일 중요한 것은 Task 9의 수용 명령이다:
 *   npm run notes:run -- --pass d --limit 1   → **개념 정확히 1종**
 */
import { describe, it, expect } from "vitest";
import { resolveRunBudget } from "@/notes/run-budget";
import { DEFAULT_POLICY } from "@/notes/run-policy";

const policy = { ...DEFAULT_POLICY, limitPerRun: 10, enrichLimitPerRun: 4 };
const base = { mode: "both" as const, limitArg: null, enrichLimitArg: null, paperArg: null, policy };

describe("resolveRunBudget", () => {
  it("인자가 없으면 두 예산 다 정책값", () => {
    expect(resolveRunBudget(base)).toEqual({ paperLimit: 10, enrichLimit: 4 });
  });

  it("--limit은 논문 예산만 바꾼다(개념 예산은 정책 그대로)", () => {
    expect(resolveRunBudget({ ...base, limitArg: "3" })).toEqual({ paperLimit: 3, enrichLimit: 4 });
  });

  it("--enrich-limit은 개념 예산만 바꾼다(논문 예산은 정책 그대로)", () => {
    expect(resolveRunBudget({ ...base, enrichLimitArg: "7" })).toEqual({ paperLimit: 10, enrichLimit: 7 });
  });

  it("두 인자를 함께 주면 각자 적용된다", () => {
    expect(resolveRunBudget({ ...base, limitArg: "2", enrichLimitArg: "9" }))
      .toEqual({ paperLimit: 2, enrichLimit: 9 });
  });

  // Task 9 수용 명령. `--pass d`에는 논문 큐가 없으므로 --limit이 개념 예산을 뜻한다.
  it("--pass d --limit 1 은 개념 정확히 1종(Task 9 수용 명령)", () => {
    expect(resolveRunBudget({ ...base, mode: "d", limitArg: "1" }))
      .toEqual({ paperLimit: 0, enrichLimit: 1 });
  });

  it("--pass d 에서 --enrich-limit이 --limit보다 우선(더 명시적인 쪽)", () => {
    expect(resolveRunBudget({ ...base, mode: "d", limitArg: "1", enrichLimitArg: "6" }).enrichLimit).toBe(6);
  });

  it("--pass d 에 인자가 없으면 정책의 개념 예산(기본 0이면 아무것도 안 돈다)", () => {
    expect(resolveRunBudget({ ...base, mode: "d" })).toEqual({ paperLimit: 0, enrichLimit: 4 });
    expect(resolveRunBudget({ ...base, mode: "d", policy: { ...policy, enrichLimitPerRun: 0 } }))
      .toEqual({ paperLimit: 0, enrichLimit: 0 });
  });

  it("mode a·b는 개념 예산이 0 — 정책값이 커도 D를 돌리지 않는다", () => {
    expect(resolveRunBudget({ ...base, mode: "a" })).toEqual({ paperLimit: 10, enrichLimit: 0 });
    expect(resolveRunBudget({ ...base, mode: "b" })).toEqual({ paperLimit: 10, enrichLimit: 0 });
    // --enrich-limit을 명시해도 마찬가지 — pass 선택이 예산보다 상위 판단이다.
    expect(resolveRunBudget({ ...base, mode: "a", enrichLimitArg: "5" }).enrichLimit).toBe(0);
  });

  it("--paper는 논문 1편 지정이라 개념 예산이 0이다(D 대상은 비어야 한다)", () => {
    expect(resolveRunBudget({ ...base, paperArg: "some-id" })).toEqual({ paperLimit: 1, enrichLimit: 0 });
    // --limit이 함께 와도 --paper가 이긴다(기존 동작).
    expect(resolveRunBudget({ ...base, paperArg: "some-id", limitArg: "9" }).paperLimit).toBe(1);
  });

  // 논문 id는 D 대상이 될 수 없다(D의 단위는 개념·분야다). 조용히 A→B를 돌면 --pass d를 친
  // 사용자가 예상 못 한 구독을 쓴다 — parsePassMode가 오타를 throw로 막는 것과 같은 이유.
  it("--paper와 --pass d를 함께 주면 throw(조용히 다른 pass를 돌지 않는다)", () => {
    expect(() => resolveRunBudget({ ...base, mode: "d", paperArg: "some-id" })).toThrow();
  });
});
