/**
 * 잡 레지스트리 전수 핀(설계 §2·§9) — 화면·데몬·이력·API가 전부 이 표를 읽는다.
 *   ① id 전수 = JOB_IDS(구 judge는 2026-09-24 은퇴), 메타는 JOB_META 그대로(레지스트리가 메타를 바꾸지 않는다)
 *   ② 실행 입구 짝: runRound가 있으면 회차(주기 잡 — 수확 6·curate — 와 일감 회차 잡 spotlight·recommend), 없으면 runOne(즉시·배치) — 데몬 디스패치 규칙
 *   ③ VERIFIER_FACTORIES 이름 ↔ verify.* 잡 1:1(검증기를 꽂고 잡을 빠뜨리면 빨강)
 *   ④ 수확 6잡은 HARVEST_RUNNERS를, spotlight는 spotlightRunners를, recommend는 recommendRunners를 그대로 싣는다
 *   ⑤ cheapBacklog 잡(웹 상태 표가 렌더마다 hasWork를 부르는 잡) = note·suggest·verify.*·spotlight — spotlight만 회차 잡이고
 *      그 hasWork는 존재 질의 일곱 줄이다. 비싼 hasWork(enrich 전수 스캔·authors 6표 로드)를 가진 잡이 여기 끼면 빨강.
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS } from "@/jobs/ids";
import { JOB_META, type JobMeta } from "@/jobs/registry-meta";
import { JOB_REGISTRY } from "@/jobs/registry";
import { HARVEST_RUNNERS } from "@/jobs/runners/harvest";
import { spotlightRunners } from "@/jobs/runners/spotlight";
import { recommendRunners } from "@/jobs/runners/recommend";
import { VERIFIER_FACTORIES } from "@/verify/verifier";

describe("JOB_REGISTRY", () => {
  it("① id 전수(개수 핀은 ids.test 한 곳 — 감사 A66) · 메타는 JOB_META 그대로 · hasWork는 전부 함수", () => {
    expect(Object.keys(JOB_REGISTRY).sort()).toEqual([...JOB_IDS].sort());
    for (const id of JOB_IDS) {
      const def = JOB_REGISTRY[id];
      for (const k of Object.keys(JOB_META[id]) as (keyof JobMeta)[]) {
        expect(def[k], `${id}.${String(k)}`).toEqual(JOB_META[id][k]);
      }
      expect(typeof def.hasWork, id).toBe("function");
    }
  });

  it("② runRound가 있으면 회차(periodic · 일감 회차 잡 spotlight·recommend), 없으면 runOne(immediate·batch) — 둘 다 있거나 둘 다 없는 잡은 없다", () => {
    for (const id of JOB_IDS) {
      const def = JOB_REGISTRY[id];
      // spotlight·recommend(2묶음)는 batch 모드의 회차 잡이다 — 도는 때를 주기가 아니라 일감(hasWork)이 정하고, 한 번 돌면 회차 전체가 한 단위다.
      const round = def.mode === "periodic" || id === "spotlight" || id === "recommend";
      expect(typeof def.runRound, id).toBe(round ? "function" : "undefined");
      expect(typeof def.runOne, id).toBe(round ? "undefined" : "function");
    }
  });

  it("③ 검증기 목록의 이름마다 verify.<name> 잡이 있고, 그 밖의 verify.* 잡은 없다", () => {
    const names = VERIFIER_FACTORIES.map((f) => f({ httpCheck: async () => true }).name);
    expect(names.map((n) => `verify.${n}`).sort())
      .toEqual(JOB_IDS.filter((id) => id.startsWith("verify.")).sort());
  });

  it("④ 수확 6잡은 HARVEST_RUNNERS를, spotlight는 spotlightRunners를, recommend는 recommendRunners를 그대로 싣는다", () => {
    expect(JOB_REGISTRY.recommend.runRound).toBe(recommendRunners.runRound);
    expect(JOB_REGISTRY.recommend.hasWork).toBe(recommendRunners.hasWork);
    const harvest = JOB_IDS.filter((id) => JOB_META[id].group === "harvest" && id !== "spotlight" && id !== "recommend");
    expect([...harvest].sort()).toEqual(Object.keys(HARVEST_RUNNERS).sort());
    for (const id of harvest) {
      const runners = HARVEST_RUNNERS[id as keyof typeof HARVEST_RUNNERS];
      expect(JOB_REGISTRY[id].runRound).toBe(runners.runRound);
      expect(JOB_REGISTRY[id].hasWork).toBe(runners.hasWork);
    }
    expect(JOB_REGISTRY.spotlight.runRound).toBe(spotlightRunners.runRound);
    expect(JOB_REGISTRY.spotlight.hasWork).toBe(spotlightRunners.hasWork);
  });

  it("⑤ cheapBacklog = note·suggest·verify.*·spotlight(R40)", () => {
    const cheap = JOB_IDS.filter((id) => JOB_REGISTRY[id].cheapBacklog);
    expect([...cheap].sort()).toEqual(
      ["note", "suggest", "verify.benchmark", "verify.author", "verify.institution", "verify.citation", "verify.venue", "spotlight"].sort(),
    );
  });
});
