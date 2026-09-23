/**
 * POST /api/harvest — 수확 조립 단일 원천 핀(S-Task B1 · ARCHITECTURE 위험 R2, 라우트 실물 관통).
 *
 * 존재 이유(08-22 실측): 조립이 두 곳(구 주간 스텝·이 라우트)으로 갈라져 수동 conferences 분기가
 * filter(hfFilterArxiv — 미라벨 재시도 안전망)를 빠뜨린 채 표류했다. 로직 단위 테스트는 라우트의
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
    harvestBatch: vi.fn(async () => ({ done: 0, skipped: 0, failed: [], remaining: 0 })),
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
    harvestGithubStats: vi.fn(async () => ({ targets: 0, done: 0, skipped: 0, rateStopped: false, rateRemaining: null })),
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
import { harvestBatch, harvestAuthorProfiles } from "@/ingest/harvest";
import { s2AuthorDetails, s2AuthorPapers } from "@/ingest/semantic-scholar";
import { harvestCwcBatch } from "@/ingest/harvest-cwc";
import { harvestGithubStats } from "@/ingest/github";
import { harvestConferences, hfFilterArxiv } from "@/ingest/conferences";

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
async function jobRound(id: "cwc" | "github" | "conferences" | "s2" | "authors") {
  const db = await dbPromise;
  const ctx = { db, log: () => {}, shouldStop: () => false, manual: true } as unknown as JobCtx;
  const def = JOB_REGISTRY[id];
  if (!def.runRound) throw new Error(`${id}는 주기 잡이라 runRound가 있어야 한다`);
  return def.runRound(ctx);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("POST /api/harvest — 조립 단일 원천(수확 잡 회차와 deps 동일성)", () => {
  it("conferences: 수동 라우트가 잡 회차와 같은 deps를 받는다 — filter(미라벨 재시도 안전망) 포함", async () => {
    const res = await post({ conferences: true });
    expect(res.status).toBe(200);
    await jobRound("conferences");

    const calls = vi.mocked(harvestConferences).mock.calls;
    expect(calls).toHaveLength(2);
    const routeDeps = calls[0][1];
    const jobDeps = calls[1][1];
    // 표류 실사고의 핀: 수동 경로에도 미라벨 재시도 안전망이 배선된다.
    expect(routeDeps.filter).toBe(hfFilterArxiv);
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

  it("cwc: 동일 deps + limit 노브(수동 기본 20 · 잡 회차 30)", async () => {
    await post({ cwc: true });
    await jobRound("cwc");
    const calls = vi.mocked(harvestCwcBatch).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][1]).toBe(calls[1][1]);
    expect(calls[0][2]).toBe(20);
    expect(calls[1][2]).toBe(30);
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
    await post({ limit: 3, paceMs: 3000 });
    await jobRound("s2");
    const calls = vi.mocked(harvestBatch).mock.calls;
    expect(calls).toHaveLength(2);
    const routeDeps = calls[0][1];
    const jobDeps = calls[1][1];
    // paceMs는 운영 노브라 객체 동일성 대신 fetch 3종의 동일성으로 조립을 핀한다.
    expect(routeDeps.paper).toBe(jobDeps.paper);
    expect(routeDeps.references).toBe(jobDeps.references);
    expect(routeDeps.reception).toBe(jobDeps.reception);
    expect(routeDeps.paceMs).toBe(3000); // 수동 노브(1100~10000 클램프)
    expect(jobDeps.paceMs).toBe(1100); // 잡 회차 고정
    expect(calls[0][2]).toBe(3);
    expect(calls[1][2]).toBe(10);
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

  it("authors: 동일 deps(details+papers) + paceMs 기본 1100 — 저자 스펙 §8.2 두 진입점 같은 harvestAuthorProfiles", async () => {
    await post({ authors: true });
    await jobRound("authors");
    const calls = vi.mocked(harvestAuthorProfiles).mock.calls;
    expect(calls).toHaveLength(2);
    // 잡 회차는 deps를 실패 감시 래퍼(failureWatcher)로 감싸 넘긴다 — harvestAuthorProfiles가 개별 실패를 삼켜
    // 러너가 일시 실패를 볼 창이 그것뿐이다(Task 5). 그래서 객체 동일성 대신 **원천** 동일성을 핀한다: 라우트가
    // 넘긴 객체 = 잡 러너 실전 조립의 authorDeps = authorHarvestDeps(한 곳).
    expect(calls[0][1]).toBe(authorHarvestDeps);
    expect(REAL_HARVEST_FNS.authorDeps).toBe(authorHarvestDeps);
    expect(Object.keys(calls[1][1]).sort()).toEqual(["details", "papers"]);
    expect(calls[1][2]).toBe(1100);
    // 표류 실사고의 핀(conferences filter 동형): papers fetch가 어느 진입점에서도 빠지지 않는다.
    expect(calls[0][1].details).toBe(s2AuthorDetails);
    expect(calls[0][1].papers).toBe(s2AuthorPapers);
    expect(calls[0][2]).toBe(1100);
  });
});
