/**
 * POST /api/harvest — 수확 조립 단일 원천 핀(S-Task B1 · ARCHITECTURE 위험 R2, 라우트 실물 관통).
 *
 * 존재 이유(08-22 실측): 조립이 두 곳(구 주간 스텝·이 라우트)으로 갈라져 수동 conferences 분기가
 * deps 한 칸(당시의 미라벨 재시도용 filter — 그 단계는 10-04에 걷었다)을 빠뜨린 채 표류했다. 로직 단위 테스트는 라우트의
 * 독자 조립을 지나치므로, classify-route-dispatch와 같은 기법(vi.mock @/db/client → PGlite)으로
 * 라우트 POST를 그대로 부르고, 각 수확 함수가 **수확 잡 회차(JOB_REGISTRY[id].runRound)와 동일한 deps
 * (동일 참조 ===)**를 받는지 단언한다 — 어느 진입점이든 독자 조립을 되살리면 여기서 빨개진다.
 * limit·paceMs·maxScans 운영 노브는 라우트 고유 동작이라 별도로 핀한다(조립≠노브).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

// vi.mock은 파일 최상단으로 호이스트된다 — 팩토리가 참조할 값은 vi.hoisted로 함께 끌어올린다.
const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

// 수확 함수만 스파이로 바꾸고 나머지(실 fetch 조립 재료)는 실물 유지 — deps 인자 캡처가 목적.
vi.mock("@/ingest/harvest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ingest/harvest")>();
  return {
    ...actual,
    harvestBatch: vi.fn(async () => ({ done: 0, skipped: 0, missing: 0, failed: [], remaining: 0, refsSkipped: 0, receptionSkipped: 0 })),
    harvestAuthorProfiles: vi.fn(async () => 0),
  };
});
vi.mock("@/ingest/harvest-cwc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ingest/harvest-cwc")>();
  return { ...actual, harvestCwcBatch: vi.fn(async () => ({ done: 0, skipped: 0, failed: [], remaining: 0 })) };
});
vi.mock("@/ingest/github", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ingest/github")>();
  return {
    ...actual,
    harvestGithubStats: vi.fn(async () => ({ targets: 0, done: 0, skipped: 0, rateStopped: false, rateRemaining: null, points: 0 })),
  };
});
vi.mock("@/ingest/conferences", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ingest/conferences")>();
  return {
    ...actual,
    harvestConferences: vi.fn(async () => ({
      conferences: 0, scanned: [], deferred: 0, matched: 0, labeled: 0, unlabeled: 0, retried: 0, errors: [],
    })),
  };
});
// cwcSync 분기는 runCwcSync 실물을 관통시키되(수확과 달리 로컬 DB 시드가 본체), 외부 fetch 2종만
// 빈 응답으로 목한다 — 실 네트워크 금지.
vi.mock("@/ingest/cwc", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/ingest/cwc")>();
  return {
    ...actual,
    cwcAreasWithTasks: vi.fn(async () => ({ areas: [], tasks: [] })),
    cwcMethodsPage: vi.fn(async () => ({ methods: [], nextPage: null })),
  };
});

import { POST } from "@/app/api/harvest/route";
import { JOB_REGISTRY, type JobCtx } from "@/jobs/registry";
import { authorHarvestDeps, REAL_HARVEST_FNS } from "@/jobs/runners/harvest";
import { TARGET_MAX_AGE_DAYS, countTargets, roundSizeFor } from "@/jobs/coverage";
import { harvestBatch, harvestAuthorProfiles } from "@/ingest/harvest";
import { s2AuthorsBatch, s2AuthorHarvest } from "@/ingest/semantic-scholar";
import { harvestCwcBatch } from "@/ingest/harvest-cwc";
import { harvestGithubStats } from "@/ingest/github";
import { harvestConferences } from "@/ingest/conferences";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { papers, benchmarks, paperBenchmarks, institutions, institutionAliases, paperInstitutions } from "@/db/schema";

const post = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/harvest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }) as unknown as NextRequest,
  );

/** 수확 잡 회차 1번 — 데몬이 부르는 것과 같은 진입점(runRound). 수확 잡은 usesProvider=false라 callLlm·policy를
 *  읽지 않으므로 ctx는 db·log·shouldStop·manual만 채운다(Task 5 harvest.ts). */
async function jobRound(id: "cwc" | "github" | "conferences" | "s2" | "authors", own?: Db) {
  const db = own ?? await dbPromise;
  // policy.intervalDays null = 메타 기본 주기(러너가 회차 크기에 곱한다 — 수확 잡은 1일).
  const ctx = { db, policy: { intervalDays: null }, log: () => {}, shouldStop: () => false, manual: true } as unknown as JobCtx;
  const def = JOB_REGISTRY[id];
  if (!def.runRound) throw new Error(`${id}는 주기 잡이라 runRound가 있어야 한다`);
  return def.runRound(ctx);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/harvest — 조립 단일 원천(수확 잡 회차와 deps 동일성)", () => {
  it("conferences: 수동 라우트가 잡 회차와 같은 deps를 받는다", async () => {
    const res = await post({ conferences: true });
    expect(res.status).toBe(200);
    await jobRound("conferences");

    const calls = vi.mocked(harvestConferences).mock.calls;
    expect(calls).toHaveLength(2);
    const routeDeps = calls[0][1];
    const jobDeps = calls[1][1];
    // 미라벨 재조회 단계는 10-04에 걷었다 — 두 경로 모두 filter를 넘기지 않는다.
    expect(routeDeps).not.toHaveProperty("filter");
    // 조립 단일 원천: 두 진입점이 동일 참조를 넘긴다.
    expect(routeDeps).toBe(jobDeps);
  });

  it("conferences: maxScans 노브는 라우트 고유 동작으로 유지된다", async () => {
    await post({ conferences: true, maxScans: 99 });
    const call = vi.mocked(harvestConferences).mock.calls.at(-1)!;
    expect(call[2]).toEqual({ maxScans: 99 });
    // 미지정 시 undefined(harvestConferences 기본 DEFAULT_MAX_SCANS에 위임)
    await post({ conferences: true });
    expect(vi.mocked(harvestConferences).mock.calls.at(-1)![2]).toBeUndefined();
  });

  it("cwc: 동일 deps + limit 노브(수동 기본 20 · 잡 회차 = ⌈대상 × 주기 ÷ 목표 최대 나이⌉ — coverage.ts)", async () => {
    // 대상 15편(arXiv 보유) — 회차 크기가 상수 1이 아니라 대상 수에서 나오는지 보이게(수확 함수는 목이라 외부 콜 0).
    // s2Id도 단다 — s2Id 없는 arXiv 논문은 공유 DB에서 뒤 s2 회차의 폴백 채움(실물·실 네트워크) 대상이 된다.
    const db = await dbPromise;
    await db.insert(papers).values(Array.from({ length: 15 }, (_, i) => ({
      title: `cwc ${i}`, arxivId: `2410.${String(i).padStart(5, "0")}`, s2Id: `s2-cwc-${i}`,
    })));
    await post({ cwc: true });
    await jobRound("cwc");
    const calls = vi.mocked(harvestCwcBatch).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][2]).toBe(20);
    expect(calls[1][2]).toBe(2); // ⌈15 × 1일 ÷ 목표 14일⌉
  });

  it("github: 동일 deps + limit 노브", async () => {
    await post({ github: true, limit: 7 });
    await jobRound("github");
    const calls = vi.mocked(harvestGithubStats).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][2]).toBe(7);
  });

  it("s2(기본 분기): 3연쇄 fetch 조립 동일 + paceMs·limit 노브 유지", async () => {
    const db = await dbPromise;
    await db.insert(papers).values(Array.from({ length: 25 }, (_, i) => ({ title: `s2 ${i}`, s2Id: `s2-route-${i}` })));
    await post({ limit: 3, paceMs: 3000 });
    await jobRound("s2");
    const calls = vi.mocked(harvestBatch).mock.calls;
    expect(calls).toHaveLength(2);
    const routeDeps = calls[0][1];
    const jobDeps = calls[1][1];
    // paceMs는 운영 노브라 객체 동일성 대신 fetch 3종의 동일성으로 조립을 핀한다. 잡 회차는 fetch를 S2 429 회로(s2Circuit — 2026-10-25)로
    // 감싸 넘기므로 authors와 같이 **원천** 동일성이다: 라우트의 fetch = 잡 러너 실전 조립의 s2Deps fetch.
    expect(routeDeps.paper).toBe(REAL_HARVEST_FNS.s2Deps.paper);
    expect(routeDeps.batch).toBe(REAL_HARVEST_FNS.s2Deps.batch); // 계량 묶음 선조회(2026-11-25)도 두 진입점 같은 원천
    expect(routeDeps.references).toBe(REAL_HARVEST_FNS.s2Deps.references);
    expect(routeDeps.reception).toBe(REAL_HARVEST_FNS.s2Deps.reception);
    expect(Object.keys(jobDeps).sort()).toEqual(["batch", "paceMs", "paper", "reception", "references"]);
    expect(routeDeps.paceMs).toBe(3000); // 수동 노브(1100~10000 클램프)
    expect(jobDeps.paceMs).toBe(1100); // 잡 회차 고정
    expect(calls[0][2]).toBe(3);
    // 신선도(2026-10-25 후속 5): 수동도 기본은 잡 회차와 같은 술어(목표 나이 문턱) — body.force면 신선도 무관(종전 동작).
    const day = 86_400_000;
    expect(Date.now() - calls[0][3]!.staleBefore!.getTime()).toBeGreaterThanOrEqual(TARGET_MAX_AGE_DAYS.s2 * day);
    expect(calls[1][3]!.staleBefore).toBeInstanceOf(Date);
    await post({ limit: 3, force: true });
    expect(vi.mocked(harvestBatch).mock.calls.at(-1)![3]).toEqual({});
    // 잡 회차 = ⌈s2 대상 40(앞 cwc 테스트의 15 + 여기 25 — 같은 파일 안 순서가 정해져 있다. `-t`로 이 it만 돌리면 25편이라 3) × 1일 ÷ 목표 10일⌉
    expect(calls[1][2]).toBe(4);
  });

  // 회차 본문 결과 핀(구 tests/ops/weekly-steps.test.ts가 지키던 것 — 수정 라운드 1 m1). 수확 함수는 목이라 외부 콜 0,
  // 뒤따르는 로컬 DB 단계(벤치마크 시드·기관 별칭 인입)는 실물이 돈다. 공유 DB(dbPromise)를 쓰면 뒤의 cwcSync 응답
  // (시드 0건)을 오염시키므로 각자 새 DB를 넘긴다.
  it("cwc 회차: 수확 뒤 seedCwcBenchmarks가 돌아 벤치마크 1행·링크 1행 — 카운터에 실린다", async () => {
    const db = await createTestDb();
    // arxivId 없는 논문 — 수확 대상 밖이라 시드 입력(benchmark_dataset)만 남는다. 이 배선이 없으면 회차는
    // 수확만 하고 승격을 영영 안 한다(cwcSync 라우트는 수동 전용).
    await db.insert(papers).values({ title: "P", benchmarkDataset: "AIME 2024" });
    const r = await jobRound("cwc", db as unknown as Db);
    expect(r.status).toBe("ok");
    expect(r.counters).toMatchObject({ benchmarks: 1, links: 1 });
    expect(await db.select().from(benchmarks)).toHaveLength(1);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(1);
  });

  it("s2 회차: 재수확 뒤 applySeedAliases — 새 raw는 pending 별칭으로 들어오고 paper_institutions가 다시 만들어진다", async () => {
    const db = await createTestDb();
    // s2Id·arxivId 없는 논문 — 채움·재수확 대상 밖이라 외부 콜 0. 재구축 입력만 남는다.
    const [acme] = await db.insert(institutions).values({ slug: "acme", name: "Acme" }).returning({ id: institutions.id });
    await db.insert(institutionAliases).values({ raw: "Acme", institutionId: acme.id, source: "manual", layer: "paper_org", decidedAt: new Date() });
    await db.insert(papers).values({ title: "P1", org: "Acme" });
    await db.insert(papers).values({ title: "P2", org: "Zzz Qqq Nowhere Institute" });
    const r = await jobRound("s2", db as unknown as Db);
    expect(r.status).toBe("ok");
    expect(r.counters).toMatchObject({ filled: 0, done: 0, failed: 0 });
    expect(await db.select().from(paperInstitutions)).toHaveLength(1);
    const [pending] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "Zzz Qqq Nowhere Institute"));
    expect([pending.source, pending.layer, pending.institutionId]).toEqual(["pending", "paper_org", null]);
  });

  it("cwcSync: 수동 전체 재시드 분기 — 응답 6키 형상 유지(수동 재시드 절차가 읽는 계약)", async () => {
    const res = await post({ cwcSync: true });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      areas: 0,
      tasks: 0,
      methodsSeeded: 0,
      benchmarksSeeded: 0,
      benchmarkLinks: 0,
      descriptionChanges: { methods: 0, tasks: 0 },
    });
  });

  it("authors: 동일 deps(묶음 batch + 한 명 one) + paceMs 기본 1100 — 저자 스펙 §8.2 두 진입점 같은 harvestAuthorProfiles", async () => {
    await post({ authors: true });
    await jobRound("authors");
    const calls = vi.mocked(harvestAuthorProfiles).mock.calls;
    expect(calls).toHaveLength(2);
    // 잡 회차는 deps를 실패 감시 래퍼(failureWatcher)로 감싸 넘긴다 — harvestAuthorProfiles가 개별 실패를 삼켜
    // 러너가 일시 실패를 볼 창이 그것뿐이다(Task 5). 그래서 객체 동일성 대신 **원천** 동일성을 핀한다: 라우트가
    // 넘긴 객체 = 잡 러너 실전 조립의 authorDeps = authorHarvestDeps(한 곳).
    expect(calls[0][1]).toBe(authorHarvestDeps);
    expect(REAL_HARVEST_FNS.authorDeps).toBe(authorHarvestDeps);
    expect(Object.keys(calls[1][1]).sort()).toEqual(["batch", "one"]);
    expect(calls[1][2]).toBe(1100);
    // 표류 실사고의 핀(conferences filter 동형): 프로필 + 논문 목록 묶음 fetch가 어느 진입점에서도 빠지지 않는다.
    expect(calls[0][1].batch).toBe(s2AuthorsBatch);
    expect(calls[0][1].one).toBe(s2AuthorHarvest);
    expect(calls[0][2]).toBe(1100);
    // 회차 크기(10-04): 수동은 limit 없이 전부, 잡 회차는 ⌈대상 × 주기 ÷ 목표 최대 나이⌉(coverage.ts — 고정 숫자가 아니다).
    expect(calls[0][3]).toBeUndefined();
    expect(calls[1][3]).toBe(roundSizeFor(await countTargets(await dbPromise, "authors"), TARGET_MAX_AGE_DAYS.authors, 1));
  });
});
