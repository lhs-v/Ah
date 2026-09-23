/**
 * T9 리뷰 R1 ① — 실패 논문 억제(프로세스 내 기억). 실패한 논문은 노트가 안 생겨 **다음 선별에도
 * 또 뽑힌다**: 억제가 없으면 결정적으로 실패하는 1편이 30초 안전망마다 LLM을 다시 부른다(종전엔
 * 작업 스케줄러의 매시 재기동이 그 간격을 대신 줬다). 시각을 주입받는 순수 조각이라 진짜 1시간을 기다리지 않는다.
 */
import { describe, it, expect } from "vitest";
import { NOTE_RUNNER_FAIL_COOLDOWN_MS, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS } from "@/db/schema";
import { createFailureCooldown, failureWaitMs } from "@/notes/failure-cooldown";

const at = (ms: number) => new Date(2026, 8, 20, 0, 0, 0, 0 + ms);
const HOUR = 60 * 60_000;

describe("createFailureCooldown", () => {
  it("기본 주기는 상수 한 원천이다(러너에 리터럴을 적지 않는다)", () => {
    expect(NOTE_RUNNER_FAIL_COOLDOWN_MS).toBe(HOUR);
  });

  it("모르는 id는 억제하지 않는다", () => {
    const c = createFailureCooldown(HOUR);
    expect(c.shouldSkip("p1", at(0))).toBe(false);
  });

  it("실패를 기록하면 주기 동안 건너뛰고, 지나면 다시 시도한다(경계 포함)", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    expect(c.shouldSkip("p1", at(0))).toBe(true);
    expect(c.shouldSkip("p1", at(HOUR - 1))).toBe(true);
    // 경계에서 풀린다 — "1시간 뒤 재시도"가 1시간 1ms가 되면 안내와 어긋난다.
    expect(c.shouldSkip("p1", at(HOUR))).toBe(false);
  });

  it("다른 논문은 말려들지 않는다(억제는 논문 단위 격리의 연장이다)", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    expect(c.shouldSkip("p2", at(0))).toBe(false);
  });

  it("다시 실패하면 그 시각부터 새로 센다", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    c.add("p1", at(HOUR));
    expect(c.shouldSkip("p1", at(HOUR + 1))).toBe(true);
  });

  /**
   * 최종 리뷰 I-4 — 평탄한 60분이면 결정적으로 고장난 논문 1편이 하루 24번 같은 실패를 반복한다
   * (구독을 태우고 이력을 실패로 채운다). 대기는 `base * 2^(n-1)`, 상한 24시간.
   */
  describe("지수 백오프(표)", () => {
    const rows: Array<[번째: number, 대기: number]> = [
      [1, HOUR],            // 첫 실패는 종전과 같은 리듬(일시 장애가 늦게 재시도되지 않는다)
      [2, 2 * HOUR],        // 2회째 = 2시간
      [3, 4 * HOUR],
      [6, 24 * HOUR],       // 32시간이 될 자리 — 상한에서 잘린다
      [12, 24 * HOUR],      // 상한에 닿은 뒤로는 계속 상한
    ];
    for (const [n, wait] of rows) {
      it(`${n}회째 실패의 대기는 ${wait / HOUR}시간`, () => {
        expect(failureWaitMs(n, HOUR, NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS)).toBe(wait);
      });
    }

    it("상한 상수는 24시간 한 원천(러너·억제에 리터럴을 적지 않는다)", () => {
      expect(NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS).toBe(24 * HOUR);
    });

    it("두 번째 실패는 실제로 2시간을 억제한다(횟수가 만료를 넘어 살아남는다)", () => {
      const c = createFailureCooldown(HOUR);
      c.add("p1", at(0));
      expect(c.shouldSkip("p1", at(HOUR))).toBe(false); // 1회째 억제가 경계에서 풀린다
      c.add("p1", at(HOUR));                            // 재시도 → 또 실패(2회째)
      expect(c.shouldSkip("p1", at(HOUR + 2 * HOUR - 1))).toBe(true);
      expect(c.shouldSkip("p1", at(HOUR + 2 * HOUR))).toBe(false);
    });

    it("clear는 횟수까지 0으로 되돌린다(사람이 '지금 다시'라고 했다)", () => {
      const c = createFailureCooldown(HOUR);
      c.add("p1", at(0));
      c.add("p1", at(HOUR));       // 2회째 — 다음 대기는 4시간이 될 자리
      c.clear();
      c.add("p1", at(2 * HOUR));   // 비운 뒤 첫 실패라 다시 1시간
      expect(c.shouldSkip("p1", at(3 * HOUR))).toBe(false);
    });
  });

  it("clear는 전부 비운다(run_now·resume = '사람이 지금 다시 해 보라 했다')", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    c.add("p2", at(0));
    c.clear();
    expect(c.shouldSkip("p1", at(0))).toBe(false);
    expect(c.shouldSkip("p2", at(0))).toBe(false);
    expect(c.size()).toBe(0);
  });

  /** 청소 기준은 "대기 만료"가 아니라 **상한(24h) 무소식**이다(I-4): 대기가 풀렸다고 지우면
   *  재시도 → 재실패 때 횟수가 0에서 다시 시작해 백오프가 영원히 1단계에 묶인다. */
  it("상한까지 조용했던 항목은 지워진다(며칠 사는 프로세스에서 Map이 무한히 자라지 않게)", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    expect(c.size()).toBe(1);
    c.add("p2", at(HOUR)); // p1은 대기만 풀렸을 뿐 — 횟수를 지키려 기억은 남긴다
    expect(c.size()).toBe(2);
    expect(c.shouldSkip("p1", at(HOUR))).toBe(false);
    c.add("p3", at(NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS)); // p1은 24시간 무소식 — 청소된다(p2는 23시간이라 아직)
    expect(c.size()).toBe(2);
    expect(c.shouldSkip("p3", at(NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS))).toBe(true);
    c.add("p4", at(NOTE_RUNNER_FAIL_COOLDOWN_MAX_MS + HOUR)); // 이제 p2도 24시간 무소식
    expect(c.size()).toBe(2); // p3·p4만 남는다
  });
});

/**
 * T9 리뷰 R2 — 억제 목록을 백로그 판정(지금은 잡 hasWork의 countPaperQueue excludeIds)에 넘기기 위한 창. 이게 없으면 억제 중인
 * 논문이 백로그 수에 계속 잡혀, 데몬이 30초마다 비싼 선별(full_text 전량)을 되살린다.
 */
describe("createFailureCooldown.activeIds", () => {
  it("아직 억제 중인 id만 준다(만료된 것은 빠진다)", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    c.add("p2", at(HOUR / 2));
    expect(c.activeIds(at(HOUR / 2)).sort()).toEqual(["p1", "p2"]);
    expect(c.activeIds(at(HOUR))).toEqual(["p2"]); // p1은 경계에서 풀렸다
    expect(c.activeIds(at(HOUR * 2))).toEqual([]);
  });

  it("비어 있으면 빈 배열(호출부는 그때 조건을 아예 걸지 않는다)", () => {
    expect(createFailureCooldown(HOUR).activeIds(at(0))).toEqual([]);
  });
});
