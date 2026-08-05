/**
 * Pass D 프롬프트 크기 상한(러너의 판단 — 순수).
 *
 * 프롬프트 빌더는 받은 것을 다 쓴다(그게 맞다). 자를 곳은 러너이고, 자를 때 **기준선도 함께 잘라야**
 * 한다 — `ingestPassD`가 `target.allPaperIds`를 그 회차의 기준선으로 저장하기 때문이다. 잘라 놓고
 * 기준선에 전량을 적으면 LLM이 본 적 없는 논문이 "검토했다"로 남아 영원히 다시 안 보인다.
 */
import { describe, it, expect } from "vitest";
import { capEnrichTarget, ENRICH_MAX_PAPERS } from "@/notes/enrich-cap";
import type { EnrichTarget } from "@/classify/enrich-targets";

/** 코드포인트 정렬 = 번호 순서가 되도록 자리수를 고정한다(게이트가 그 순서로 실어 보낸다). */
const pid = (n: number) => `p${n.toString().padStart(3, "0")}`;

function mkTarget(all: string[], newOnes: string[]): EnrichTarget {
  return {
    kind: "method", id: "m-1", slug: "m-1", name: "M1",
    cwcDescription: null, aliases: [], sections: {},
    newPaperIds: newOnes, allPaperIds: all,
  };
}

describe("capEnrichTarget", () => {
  it("상한 이하면 아무것도 자르지 않는다(오늘의 동작을 바꾸지 않는다)", () => {
    const all = [pid(1), pid(2), pid(3)];
    const t = mkTarget(all, [pid(3)]);
    const capped = capEnrichTarget(t, 10);
    expect(capped.shownPaperIds).toEqual(all);
    expect(capped.target.allPaperIds).toEqual(all); // 기준선 = 전량(기존 계약 그대로)
    expect(capped.target.newPaperIds).toEqual([pid(3)]);
    expect(capped.deferredNew).toBe(0);
    expect(capped.deferredSeen).toBe(0);
  });

  it("상한 초과면 상한만큼만 보여주고 나머지는 이월 수로 센다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, all), 3);
    expect(capped.shownPaperIds).toHaveLength(3);
    expect(capped.deferredNew).toBe(2); // 전부 새 논문이었으니 남은 둘은 다음 회차에 다시 온다
    expect(capped.deferredSeen).toBe(0);
  });

  /**
   * 이월을 **두 칸으로 가른** 이유. 상한에 걸린 논문의 운명이 두 갈래인데 한 숫자로 세면 로그가
   * 거짓말을 한다. 새 논문은 기준선에 안 들어가 다음 회차에 다시 오지만, **이미 검토된 논문은
   * 안 보여줘도 기준선에 남으므로 다시 오지 않는다**(게이트의 버전 조건이 논문별이 아니라
   * 엔티티별이라 구조상 그렇다 — enrich-cap.ts 헤더).
   */
  it("버전 재검토(새 논문 0)에서 잘린 논문은 '다음 회차'가 없다 — 이월 두 칸이 갈린다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, []), 3); // 프롬프트 개정으로 뽑힌 후보
    expect(capped.deferredNew).toBe(0); // 다시 올 논문이 없다
    expect(capped.deferredSeen).toBe(2); // 이 버전으로는 영영 안 보이는 논문
    expect(capped.target.allPaperIds).toEqual(all); // 기준선이 전량으로 굳어 게이트에서 빠진다
  });

  it("새 논문과 기존 논문이 함께 잘리면 두 칸이 각각 센다", () => {
    const all = [1, 2, 3, 4, 5, 6].map(pid);
    // 새 논문 4편 중 2편만 자리에 들어가고, 기존 2편은 한 편도 못 들어간다.
    const capped = capEnrichTarget(mkTarget(all, [pid(3), pid(4), pid(5), pid(6)]), 2);
    expect(capped.shownPaperIds).toEqual([pid(3), pid(4)]);
    expect(capped.deferredNew).toBe(2); // p005·p006 — 다음 회차에 다시 온다
    expect(capped.deferredSeen).toBe(2); // p001·p002 — 기준선에 남아 다시 안 온다
  });

  it("새 논문을 먼저 보여준다 — 이 회차를 촉발한 논문이 상한에 밀려 잘리지 않는다", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    // 새 논문은 정렬 뒤쪽(p004·p005) — 앞에서부터 자르면 이번 회차에 한 편도 안 보인다.
    const capped = capEnrichTarget(mkTarget(all, [pid(4), pid(5)]), 3);
    expect(capped.shownPaperIds).toContain(pid(4));
    expect(capped.shownPaperIds).toContain(pid(5));
    expect(capped.shownPaperIds).toHaveLength(3); // 남은 한 자리는 기존 논문이 채운다
  });

  // ⚠ 이 파일에서 제일 중요한 계약. 이게 깨지면 잘린 논문이 "검토됨"으로 굳어 영영 안 보인다.
  it("자른 회차의 기준선은 보여준 논문까지만 전진한다(전량보다 작다)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, all), 3); // 첫 보강 — 전부가 새 논문
    const baseline = capped.target.allPaperIds;
    expect(baseline).toEqual(capped.shownPaperIds); // 이미 검토한 것이 없으니 기준선 = 보여준 집합
    expect(baseline.length).toBeLessThan(all.length);
    for (const id of all) {
      if (!capped.shownPaperIds.includes(id)) expect(baseline).not.toContain(id);
    }
  });

  it("이미 검토한 논문은 안 보여줘도 기준선에 남는다(기준선은 누적 — 수렴의 열쇠)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    // p001~p003은 지난 회차에 이미 검토됨(= new가 아니다), p004·p005만 새 논문.
    const capped = capEnrichTarget(mkTarget(all, [pid(4), pid(5)]), 3);
    // 이번에 보여준 것은 3편뿐이지만 기준선은 "예전에 본 것 ∪ 이번에 본 것" = 전량이라 수렴한다.
    expect(capped.target.allPaperIds).toEqual(all);
    expect(capped.shownPaperIds).toHaveLength(3);
  });

  it("회차를 거듭하면 새 논문이 0이 되어 수렴한다(무한 재검토가 아니다)", () => {
    const all = Array.from({ length: 10 }, (_, i) => pid(i + 1));
    let baseline: string[] = []; // 첫 보강 — 검토 이력 없음
    const seen = new Set<string>();
    let rounds = 0;
    for (;;) {
      const newOnes = all.filter((id) => !baseline.includes(id));
      if (newOnes.length === 0) break; // 게이트가 더는 이 개념을 뽑지 않는다
      expect(++rounds).toBeLessThanOrEqual(4); // ⌈10/3⌉ — 늘어나면 수렴하지 않는 것
      const capped = capEnrichTarget(mkTarget(all, newOnes), 3);
      for (const id of capped.shownPaperIds) seen.add(id);
      expect(capped.target.allPaperIds.length).toBeGreaterThan(baseline.length); // 매 회차 전진
      baseline = capped.target.allPaperIds;
    }
    expect(rounds).toBe(4);
    expect([...seen].sort()).toEqual(all); // 잘린 논문도 결국 전부 LLM에 보였다
  });

  it("newPaperIds는 보여준 것만 남는다(이력의 sourcePaperId가 안 보여준 논문을 지목하지 않게)", () => {
    const all = [1, 2, 3, 4, 5].map(pid);
    const capped = capEnrichTarget(mkTarget(all, [pid(2), pid(4), pid(5)]), 2);
    expect(capped.shownPaperIds).toEqual([pid(2), pid(4)]); // 새 논문 셋 중 앞의 둘만 자리에 들어간다
    expect(capped.target.newPaperIds).toEqual([pid(2), pid(4)]); // 못 보여준 p005는 빠진다
    // 기준선 = 이미 검토한 p001·p003 ∪ 이번에 보여준 p002·p004. p005는 다음 회차에 새 논문으로 남는다.
    expect(capped.target.allPaperIds).toEqual([pid(1), pid(2), pid(3), pid(4)]);
  });

  it("보여줄 목록과 기준선은 코드포인트 정렬을 유지한다(프롬프트 순서 = 이력 순서)", () => {
    const all = [1, 2, 3, 4, 5, 6].map(pid);
    const capped = capEnrichTarget(mkTarget(all, [pid(5), pid(6)]), 4);
    expect(capped.shownPaperIds).toEqual([...capped.shownPaperIds].sort());
    expect(capped.target.allPaperIds).toEqual([...capped.target.allPaperIds].sort());
  });

  // 실측(2026-08-05, 실DB): 후보 251종 중 최대 링크 58편·최대 프롬프트 30584자.
  // 상한이 그보다 커야 이 커밋이 오늘의 프롬프트를 한 건도 바꾸지 않는다(순수한 꼬리 위험 방어).
  it("기본 상한은 실측 최대(58편)보다 크다 — 오늘은 한 종도 잘리지 않는다", () => {
    expect(ENRICH_MAX_PAPERS).toBeGreaterThan(58);
  });
});
