/** §10 recordedWeeklySteps — 각 스텝이 자기 JobName으로 1:1 기록되는지(오배선 회귀 방지).
 * 잡 이름은 리터럴 문자열이라 tsc가 오배선을 못 잡는다 — 신선도 대시보드 조용한 오염 방지 테스트. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { recordedWeeklySteps, buildWeeklySteps } from "@/ops/weekly-steps";
import type { WeeklySteps } from "@/ops/weekly-handler";
import { jobRuns, papers, benchmarks, paperBenchmarks, institutions, institutionAliases, paperInstitutions } from "@/db/schema";
import { eq } from "drizzle-orm";

// 각 스텝이 자기 이름을 반환하는 목 — 기록된 job과 summary가 일치해야 오배선이 아니다.
function taggedBase(): WeeklySteps {
  const tag = (name: string) => async () => ({ from: name });
  return {
    cwc: tag("cwc"),
    github: tag("github"),
    conferences: tag("conferences"),
    s2: tag("s2"),
    authors: tag("authors"),
    rebuild: tag("rebuild"),
    judge: tag("judge"),
  };
}

describe("buildWeeklySteps.cwc — 벤치마크 시드 합류 (§4-1)", () => {
  it("cwc 스텝이 수확 뒤 seedCwcBenchmarks를 돌려 리포트에 집계를 싣는다", async () => {
    const db = await createTestDb();
    // arxivId 없는 논문 — harvestCwcBatch 대상 선정에서 제외돼(S-Task B3 where) 외부 콜 0,
    // 시드 입력(benchmark_dataset)만 남는다.
    // 이 배선이 없으면 주간 러너는 수확만 하고 승격을 영영 안 한다(cwcSync 라우트는 수동 전용).
    await db.insert(papers).values({ title: "P", benchmarkDataset: "AIME 2024" });
    const report = (await buildWeeklySteps(db).cwc()) as Record<string, unknown>;
    expect(report.benchmarkSeed).toEqual({ benchmarks: 1, links: 1 });
    expect(await db.select().from(benchmarks)).toHaveLength(1);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(1);
  });
});

describe("buildWeeklySteps.s2 — 재수확 뒤 기관 별칭 인입·링크 재구축(기관 스펙 §3.6·§7·§12)", () => {
  it("s2 스텝이 수확 뒤 applySeedAliases를 돌려 새 raw는 pending으로 들어오고 paper_institutions가 다시 만들어진다 — 리포트는 s2Filled만 추가", async () => {
    const db = await createTestDb();
    // s2Id 없는 논문 — harvestBatch 대상 선정(isNotNull s2Id)에서 제외돼 외부 콜 0. 재구축 입력만 남는다.
    const [acme] = await db.insert(institutions).values({ slug: "acme", name: "Acme" }).returning({ id: institutions.id });
    await db.insert(institutionAliases).values({ raw: "Acme", institutionId: acme.id, source: "manual", layer: "paper_org", decidedAt: new Date() });
    await db.insert(papers).values({ title: "P1", org: "Acme" });
    await db.insert(papers).values({ title: "P2", org: "Zzz Qqq Nowhere Institute" });
    const report = await buildWeeklySteps(db).s2();
    // s2Filled = 폴백 논문(s2Id null ∧ arxivId 있음) S2 채움 건수(2026-09-20 메타 폴백 사슬).
    // 여기 두 논문은 arxivId가 없어 대상 0 — 외부 콜도 0이다.
    expect(report).toEqual({ done: 0, skipped: 0, failed: [], remaining: 0, s2Filled: 0 });
    expect(await db.select().from(paperInstitutions)).toHaveLength(1);
    const [pending] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "Zzz Qqq Nowhere Institute"));
    expect([pending.source, pending.layer, pending.institutionId]).toEqual(["pending", "paper_org", null]);
  });
});

describe("recordedWeeklySteps 1:1 배선", () => {
  it("각 스텝을 실행하면 그 스텝 이름으로 job_run이 남고 summary도 그 스텝 값이다", async () => {
    const db = await createTestDb();
    const steps = recordedWeeklySteps(db, taggedBase());
    const names = Object.keys(steps) as (keyof WeeklySteps)[];

    for (const name of names) {
      // evolution이 선택 필드가 되며 인덱싱 타입이 optional — names는 Object.keys 파생이라 전부 실재한다.
      await steps[name]?.();
    }

    for (const name of names) {
      const rows = await db.select().from(jobRuns).where(eq(jobRuns.job, name));
      expect(rows.length, `${name} 잡 1건 기록`).toBe(1);
      expect(rows[0].ok).toBe(true);
      // summary.from 이 job 이름과 같아야 함 — 다르면 base 함수가 엉뚱한 잡으로 배선된 것.
      expect((rows[0].summary as Record<string, unknown>).from, `${name} 배선 일치`).toBe(name);
    }
  });
});

describe("buildWeeklySteps — 폐지된 스텝(인박스 여정 §6.1)", () => {
  it("evolution 스텝이 목록에 없다(job_runs 명부·JOB_INTERVAL_DAYS의 evolution은 과거 행용으로 존치)", async () => {
    const db = await createTestDb();
    expect(Object.keys(buildWeeklySteps(db)).sort()).toEqual(
      ["authors", "conferences", "cwc", "github", "judge", "rebuild", "s2"].sort(),
    );
  });
});
