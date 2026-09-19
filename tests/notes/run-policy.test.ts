import { describe, it, expect } from "vitest";
import { shouldRunNow, inPolicyWindow, DEFAULT_POLICY, policySavePayload, type NoteRunPolicy } from "@/notes/run-policy";

// F-2 §Task1 — 판단 순수 함수(DB 접근 없음). "언제 깨우나"(OS 틱)와 분리된 "무엇을 할지" 판정.
describe("run-policy/shouldRunNow", () => {
  const at = (h: number) => new Date(2026, 6, 25, h, 0, 0); // 로컬 시각

  it("창 안이면 실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(3)).run).toBe(true);
  });

  it("창 밖이면 실행하지 않고 이유를 준다", () => {
    const r = shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 8 }, at(14));
    expect(r.run).toBe(false);
    expect(r.reason).toContain("시간 창");
  });

  it("자정을 넘는 창(22~6)도 처리", () => {
    const p = { ...DEFAULT_POLICY, windowStartHour: 22, windowEndHour: 6 };
    expect(shouldRunNow(p, at(23)).run).toBe(true);
    expect(shouldRunNow(p, at(2)).run).toBe(true);
    expect(shouldRunNow(p, at(12)).run).toBe(false);
  });

  it("24시간 창(0~0 또는 start==end)은 항상 실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, windowStartHour: 0, windowEndHour: 0 }, at(14)).run).toBe(true);
  });

  it("enabled=false면 창과 무관하게 미실행", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false }, at(3)).run).toBe(false);
  });

  it("runNowRequested면 창 밖·비활성이어도 실행(수동 트리거)", () => {
    expect(shouldRunNow({ ...DEFAULT_POLICY, enabled: false, runNowRequested: true }, at(14)).run).toBe(true);
  });
});

// effort 도입 후에도 "아무것도 안 하면 지금과 동일" — 기본값이 CLI 기본(null)임을 못박는다.
describe("run-policy/DEFAULT_POLICY", () => {
  it("effort 기본값은 null(= claude CLI 기본 — 도입 전 동작 그대로)", () => {
    expect(DEFAULT_POLICY.effort).toBeNull();
  });

  /**
   * 절 보강 기본값이 **0(끔)**인 이유. 이 커밋이 병합되는 순간 예약 러너(1시간 틱)와 /status의
   * "지금 실행"은 `--stage`를 넘기지 않아 all이고, all은 이제 enrich를 포함한다. 기본이 5면 사람이
   * 절 보강 산출을 **한 번도 보기 전에** 하루 120회 호출이 나간다(Task 9가 1종만 돌려 품질을
   * 확인하려는 그 확인보다 배치가 먼저 달린다). 사용자가 산출을 본 뒤 /status에서 올린다.
   */
  it("enrichLimitPerRun 기본값은 0 — 병합만으로는 Pass D가 자동으로 돌지 않는다", () => {
    expect(DEFAULT_POLICY.enrichLimitPerRun).toBe(0);
  });

  // V 큐(검증 라인)도 같은 논거 — 코디네이터가 1종 실측 검수 후 /status에서 올린다(플랜 V-Task 6).
  it("verifyLimitPerRun 기본값도 0 — 병합만으로는 V 큐(신규 벤치마크 검증)가 자동으로 돌지 않는다", () => {
    expect(DEFAULT_POLICY.verifyLimitPerRun).toBe(0);
  });

  it("enrichLimitPerRun·verifyLimitPerRun 도입이 다른 기본값을 흔들지 않는다", () => {
    expect(DEFAULT_POLICY).toEqual({
      enabled: true,
      limitPerRun: 10,
      enrichLimitPerRun: 0,
      verifyLimitPerRun: 0,
      windowStartHour: 0,
      windowEndHour: 8,
      model: null,
      effort: null,
      provider: "claude",
      fallback: true,
      codexModel: null,
      runNowRequested: false,
    });
  });
});

/**
 * /status 저장 폼이 POST하는 필드 목록. 화면의 입력 컨트롤과 **별개 위치**라, 컨트롤만 늘리면
 * 화면은 바뀌는데 저장이 조용히 무시된다(effort 작업에서 실제로 놓칠 뻔한 자리). 그 목록을
 * 순수 함수로 뽑아 두고 여기서 구조로 잡는다 — 필드가 늘 때마다 이 테스트가 먼저 빨개진다.
 */
describe("run-policy/policySavePayload", () => {
  it("runNowRequested를 뺀 정책 전 필드를 그대로 싣는다", () => {
    const p = { ...DEFAULT_POLICY, limitPerRun: 3, enrichLimitPerRun: 7, verifyLimitPerRun: 2, model: "sonnet", effort: "high" };
    expect(policySavePayload(p)).toEqual({
      enabled: true,
      limitPerRun: 3,
      enrichLimitPerRun: 7,
      verifyLimitPerRun: 2,
      windowStartHour: 0,
      windowEndHour: 8,
      model: "sonnet",
      effort: "high",
      provider: "claude",
      fallback: true,
      codexModel: null,
    });
  });

  it("정책에 필드가 늘면 여기도 늘어야 한다 — runNowRequested만 빠진다", () => {
    const missing = Object.keys(DEFAULT_POLICY)
      .filter((k) => k !== "runNowRequested")
      .filter((k) => !(k in policySavePayload(DEFAULT_POLICY)));
    expect(missing).toEqual([]);
    // runNowRequested는 "지금 실행" 버튼의 몫이라 저장 폼이 실으면 안 된다(false는 러너가 소비).
    expect("runNowRequested" in policySavePayload(DEFAULT_POLICY)).toBe(false);
  });
});

// T9 — 데몬은 shouldRunNow 대신 "지금이 배치 창인가"만 따로 묻는다(note·suggest는 창을 안 본다).
// 판정을 여기서 다시 적지 않고 같은 inWindow를 재사용하는 것이 요점이다(규칙 두 벌 금지).
describe("inPolicyWindow — 배치(enrich·verify) 창 판정", () => {
  const P = (start: number, end: number): NoteRunPolicy => ({ ...DEFAULT_POLICY, windowStartHour: start, windowEndHour: end });
  const at = (hour: number) => new Date(2026, 8, 19, hour, 30, 0);

  it("start 포함·end 제외", () => {
    expect(inPolicyWindow(P(0, 8), at(0))).toBe(true);
    expect(inPolicyWindow(P(0, 8), at(7))).toBe(true);
    expect(inPolicyWindow(P(0, 8), at(8))).toBe(false);
  });
  it("자정 넘김(22~6)", () => {
    expect(inPolicyWindow(P(22, 6), at(23))).toBe(true);
    expect(inPolicyWindow(P(22, 6), at(5))).toBe(true);
    expect(inPolicyWindow(P(22, 6), at(12))).toBe(false);
  });
  it("start==end는 24시간 창", () => {
    expect(inPolicyWindow(P(3, 3), at(4))).toBe(true);
  });
  it("enabled·runNowRequested를 보지 않는다(창 판정만 — 그 둘은 호출부의 몫)", () => {
    expect(inPolicyWindow({ ...P(0, 8), enabled: false, runNowRequested: true }, at(3))).toBe(true);
  });
});
