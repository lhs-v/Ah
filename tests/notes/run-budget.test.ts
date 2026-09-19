/**
 * Pass D 러너 예산 해석(순수) — argv + 정책 → 두 예산. `scripts/note-run.ts`는 import하면 main()이
 * 도는 데다 claude -p가 execFileSync 직결이라 테스트가 못 부르므로, 판단도 **플래그 이름도** 여기 산다
 * (claude-args.ts·note-run-guard.ts·stage-mode.ts와 같은 관례).
 *
 * 이 파일이 지키는 계약 중 제일 중요한 것은 Task 9의 수용 명령이다:
 *   npm run notes:run -- --pass d --limit 1   → **개념 정확히 1종**
 */
import { describe, it, expect } from "vitest";
import { resolveRunBudget, readFlag } from "@/notes/run-budget";
import { DEFAULT_POLICY } from "@/notes/run-policy";
import type { StageMode } from "@/notes/stage-mode";

const policy = { ...DEFAULT_POLICY, limitPerRun: 10, enrichLimitPerRun: 4, verifyLimitPerRun: 2 };
/** 실제 실행처럼 node·스크립트 경로를 앞에 둔다(플래그 위치에 기대지 않는다). */
const run = (mode: StageMode, ...flags: string[]) =>
  resolveRunBudget({ mode, argv: ["node", "note-run.ts", ...flags], policy });

describe("readFlag", () => {
  it("`--name value`를 읽고 없으면 null", () => {
    expect(readFlag(["node", "x", "--limit", "3"], "limit")).toBe("3");
    expect(readFlag(["node", "x", "--limit", "3"], "enrich-limit")).toBeNull();
    expect(readFlag(["node", "x", "--limit"], "limit")).toBeNull(); // 값이 없으면 없는 것으로
  });
});

describe("resolveRunBudget", () => {
  it("인자가 없으면 세 예산 다 정책값", () => {
    expect(run("both")).toEqual({
      paperLimit: 10, enrichLimit: 4, verifyLimit: 2, paperId: null,
      enrichZeroReason: null, verifyZeroReason: null,
    });
  });

  it("--limit은 논문 예산만 바꾼다(개념 예산은 정책 그대로)", () => {
    expect(run("both", "--limit", "3")).toMatchObject({ paperLimit: 3, enrichLimit: 4 });
  });

  it("--enrich-limit은 개념 예산만 바꾼다(논문 예산은 정책 그대로)", () => {
    expect(run("both", "--enrich-limit", "7")).toMatchObject({ paperLimit: 10, enrichLimit: 7 });
  });

  it("두 인자를 함께 주면 각자 적용된다", () => {
    expect(run("both", "--limit", "2", "--enrich-limit", "9")).toMatchObject({ paperLimit: 2, enrichLimit: 9 });
  });

  // Task 9 수용 명령. `--pass d`에는 논문 큐가 없으므로 --limit이 개념 예산을 뜻한다.
  it("--pass d --limit 1 은 개념 정확히 1종(Task 9 수용 명령)", () => {
    expect(run("d", "--limit", "1")).toMatchObject({ paperLimit: 0, enrichLimit: 1 });
  });

  it("--pass d 에서 --enrich-limit이 --limit보다 우선(더 명시적인 쪽)", () => {
    expect(run("d", "--limit", "1", "--enrich-limit", "6").enrichLimit).toBe(6);
  });

  it("--pass d 에 인자가 없으면 정책의 개념 예산(기본 0이면 아무것도 안 돈다)", () => {
    expect(run("d")).toMatchObject({ paperLimit: 0, enrichLimit: 4 });
    expect(
      resolveRunBudget({ mode: "d", argv: [], policy: { ...policy, enrichLimitPerRun: 0 } }),
    ).toMatchObject({ paperLimit: 0, enrichLimit: 0, enrichZeroReason: "off" });
  });

  it("mode a·b는 개념 예산이 0 — 정책값이 커도 D를 돌리지 않는다", () => {
    expect(run("a")).toMatchObject({ paperLimit: 10, enrichLimit: 0, enrichZeroReason: "mode" });
    expect(run("b")).toMatchObject({ paperLimit: 10, enrichLimit: 0, enrichZeroReason: "mode" });
    // --enrich-limit을 명시해도 마찬가지 — pass 선택이 예산보다 상위 판단이다.
    expect(run("a", "--enrich-limit", "5").enrichLimit).toBe(0);
  });

  it("--paper는 논문 1편 지정이라 개념 예산이 0이다(D 대상은 비어야 한다)", () => {
    expect(run("both", "--paper", "some-id")).toEqual({
      paperLimit: 1, enrichLimit: 0, verifyLimit: 0, paperId: "some-id",
      enrichZeroReason: "paper", verifyZeroReason: "paper",
    });
    expect(run("both", "--paper", "some-id", "--limit", "9").paperLimit).toBe(1); // --paper가 이긴다
  });

  // 논문 id는 D 대상이 될 수 없다(D의 단위는 개념·분야다). 조용히 A→B를 돌면 --pass d를 친
  // 사용자가 예상 못 한 구독을 쓴다 — parseStageMode가 오타를 throw로 막는 것과 같은 이유.
  it("--paper와 --pass d를 함께 주면 throw(조용히 다른 pass를 돌지 않는다)", () => {
    expect(() => run("d", "--paper", "some-id")).toThrow();
  });

  // V 큐(검증 라인) 예산 — **세 번째 숫자**. 단위가 논문도 개념도 아닌 "신규 벤치마크 제안 slug 1종"
  // (1종 = claude -p 1회·WebSearch)라 역시 따로 센다(검증 라인 설계 §3). 해석 규칙은 D와 동형이다.
  describe("검증 예산(verifyLimit — d 규칙 동형)", () => {
    it("--pass v에서 --limit은 검증 예산이다(개념 예산 0)", () => {
      // v 모드엔 논문 큐가 없어 --limit이 가리킬 대상이 검증뿐이다(--pass d --limit 1과 같은 판단).
      expect(run("v", "--limit", "1")).toMatchObject({
        paperLimit: 0, enrichLimit: 0, verifyLimit: 1, enrichZeroReason: "mode",
      });
    });

    it("--verify-limit이 정책보다 이긴다 · both는 네 큐 예산을 다 싣는다", () => {
      expect(run("both", "--verify-limit", "9")).toMatchObject({ paperLimit: 10, enrichLimit: 4, verifyLimit: 9 });
      // both는 인자가 없으면 네 예산 전부 정책값 — V만 빠지면 예약 러너(both)가 V 큐를 영영 못 돈다.
      expect(run("both")).toMatchObject({ paperLimit: 10, enrichLimit: 4, verifyLimit: 2 });
      // --pass v에서 --limit과 함께 오면 더 명시적인 쪽이 이긴다(d의 --enrich-limit 동형).
      expect(run("v", "--limit", "1", "--verify-limit", "6").verifyLimit).toBe(6);
    });

    it("mode a·b·d는 검증 예산이 0 — pass 선택이 예산보다 상위 판단이다", () => {
      expect(run("a").verifyLimit).toBe(0);
      expect(run("b", "--verify-limit", "5").verifyLimit).toBe(0);
      expect(run("d")).toMatchObject({ verifyLimit: 0, verifyZeroReason: "mode" });
    });

    it("--paper는 검증 예산도 0이다 · --pass v와 함께 주면 throw(단위가 다르다 — d 동형)", () => {
      expect(run("both", "--paper", "some-id")).toMatchObject({ verifyLimit: 0, verifyZeroReason: "paper" });
      expect(() => run("v", "--paper", "some-id")).toThrow();
    });

    it("0은 정상 값(끄기 경로) — 이유가 'off'로 드러난다 · 못 읽는 값은 throw", () => {
      expect(run("both", "--verify-limit", "0")).toMatchObject({ verifyLimit: 0, verifyZeroReason: "off" });
      expect(() => run("both", "--verify-limit", "x2")).toThrow("--verify-limit");
      // --pass v에서 --limit이 검증 예산 자리에 설 때도 이름은 --limit이다(사용자가 친 그것 — d 동형).
      expect(() => run("v", "--limit", "abc")).toThrow("--limit");
    });
  });

  /**
   * 잘못된 값을 통과시키면 회차가 **조용히 아무것도 안 한다**: `--enrich-limit e3` 오타는 NaN이 되고
   * `NaN <= 0`이 false라 "예산 0(끔)" 안내조차 안 뜬다. /status는 "개념 보강 대기 251종"이라 말하는데
   * 러너는 `대상 0건`으로 끝난다. 같은 값을 API(validatePolicyPatch)는 이미 정수로 막고 있었다.
   */
  describe("값 검증 — 못 읽는 값은 throw(플래그 이름을 메시지에 담는다)", () => {
    it("숫자가 아니면 throw", () => {
      expect(() => run("both", "--limit", "abc")).toThrow("--limit");
      expect(() => run("both", "--enrich-limit", "e3")).toThrow("--enrich-limit");
      // --pass d에서 --limit이 개념 예산 자리에 설 때도 이름은 --limit이다(사용자가 친 그것).
      expect(() => run("d", "--limit", "abc")).toThrow("--limit");
    });

    it("음수·소수는 throw", () => {
      expect(() => run("both", "--enrich-limit", "-5")).toThrow("--enrich-limit");
      expect(() => run("both", "--limit", "1.7")).toThrow("--limit");
    });

    it("0은 정상 값이다(끄기 경로) — 그리고 그 이유가 'off'로 드러난다", () => {
      expect(run("both", "--enrich-limit", "0"))
        .toMatchObject({ enrichLimit: 0, enrichZeroReason: "off" });
      expect(run("both", "--limit", "0").paperLimit).toBe(0);
    });

    // 상한은 안 둔다 — 수동 디버깅 경로라 밀린 백로그를 한 번에 태우는 것이 정당하다(API는 0~50).
    it("상한은 두지 않는다", () => {
      expect(run("both", "--limit", "500").paperLimit).toBe(500);
    });
  });
});
