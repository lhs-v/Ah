/**
 * T9 리뷰 R1 ① — 실패 논문 억제(프로세스 내 기억). 실패한 논문은 노트가 안 생겨 **다음 선별에도
 * 또 뽑힌다**: 억제가 없으면 결정적으로 실패하는 1편이 30초 안전망마다 LLM을 다시 부른다(종전엔
 * OS 60분 틱이 그 간격을 대신 줬다). 시각을 주입받는 순수 조각이라 진짜 1시간을 기다리지 않는다.
 */
import { describe, it, expect } from "vitest";
import { NOTE_RUNNER_FAIL_COOLDOWN_MS } from "@/db/schema";
import { createFailureCooldown } from "@/notes/failure-cooldown";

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

  it("clear는 전부 비운다(run_now·resume = '사람이 지금 다시 해 보라 했다')", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    c.add("p2", at(0));
    c.clear();
    expect(c.shouldSkip("p1", at(0))).toBe(false);
    expect(c.shouldSkip("p2", at(0))).toBe(false);
    expect(c.size()).toBe(0);
  });

  it("만료된 항목은 스스로 지워진다(며칠 사는 프로세스에서 Map이 무한히 자라지 않게)", () => {
    const c = createFailureCooldown(HOUR);
    c.add("p1", at(0));
    expect(c.size()).toBe(1);
    c.add("p2", at(HOUR)); // 이때 p1은 이미 만료 — 새 기록이 들어오는 김에 청소한다
    expect(c.size()).toBe(1);
    expect(c.shouldSkip("p2", at(HOUR))).toBe(true);
  });
});

/**
 * T9 리뷰 R2 — 억제 목록을 백로그 판정(countBacklog)에 넘기기 위한 창. 이게 없으면 억제 중인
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
