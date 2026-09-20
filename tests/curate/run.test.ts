/**
 * 큐레이터 한 회차의 **배선**(개념 층 §3.1·§5) — 어떤 인자로 누구를 부르고 무엇을 요약에 싣는가.
 *
 * 후보 선별(T4)·파싱·적용(T5)의 **의미**는 각자의 테스트가 지킨다. 여기서 그것까지 실경로로
 * 태우면 이 파일이 T4·T5의 둘째 스펙이 되어 한쪽이 바뀔 때마다 무관한 빨강이 난다. 그래서 세
 * 모듈만 목으로 바꾸고, 이 태스크가 실제로 소유하는 두 가지 — job_runs에서 읽는 `since`와
 * 임베딩 전수 갱신 — 는 PGlite 실경로로 둔다.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { jobRuns, methods, methodEmbeddings } from "@/db/schema";
import { collectCandidates, type CurateCandidates, type CandidateConcept } from "@/curate/candidates";
import { buildCuratePrompt } from "@/curate/prompt";
import { parseCurateOutput, type CurateDecision } from "@/curate/parse";
import { applyCurateDecision } from "@/curate/apply";
import { runCurate } from "@/curate/run";

vi.mock("@/curate/candidates", async (orig) => ({
  ...(await orig<typeof import("@/curate/candidates")>()),
  collectCandidates: vi.fn(),
}));
vi.mock("@/curate/parse", async (orig) => ({
  ...(await orig<typeof import("@/curate/parse")>()),
  parseCurateOutput: vi.fn(),
}));
vi.mock("@/curate/apply", async (orig) => ({
  ...(await orig<typeof import("@/curate/apply")>()),
  applyCurateDecision: vi.fn(),
}));

const EMPTY: CurateCandidates = { fresh: [], single: [], pairs: [] };
const NO_DECISION: CurateDecision = { merge: [], rename: [], split: [], discard: [] };
const concept = (id: string, slug: string, papers: { id: string; title: string | null }[] = []): CandidateConcept =>
  ({ id, slug, name: slug, origin: "auto", paperCount: 1, definition: null, papers });
const mid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

/** 기본 deps — 호출 여부 자체가 단언이라 둘 다 목으로 센다. */
function deps(reply: string = "{}") {
  return { embed: vi.fn(async () => [1, 0, 0]), callLlm: vi.fn(async () => reply) };
}

beforeEach(() => {
  // 이 리포는 clearMocks를 켜지 않는다(vitest.config.ts) — 목 호출 기록이 파일 안에서 누적되므로
  // `mock.calls[0]`·toHaveBeenCalledOnce가 앞 it의 호출을 같이 센다. 회차 단위로 비우고 시작한다.
  vi.clearAllMocks();
  vi.mocked(collectCandidates).mockResolvedValue(EMPTY);
  vi.mocked(parseCurateOutput).mockReturnValue(NO_DECISION);
  vi.mocked(applyCurateDecision).mockResolvedValue({ merged: 0, renamed: 0, proposed: 0, skipped: [] });
});

describe("runCurate — 후보 0이면 호출하지 않는다(§3.1 일감이 호출 수를 정한다)", () => {
  it("후보 0: called=false·전 칸 0 · callLlm 미호출", async () => {
    const db = await createTestDb();
    const d = deps();
    expect(await runCurate(db, d)).toEqual({
      candidates: 0, called: false, merged: 0, renamed: 0, proposed: 0, skipped: 0,
    });
    expect(d.callLlm).not.toHaveBeenCalled();
  });
});

describe("runCurate — since는 job_runs의 마지막 ok curate", () => {
  it("이력이 없으면 null(첫 회차 = 전량)", async () => {
    const db = await createTestDb();
    await runCurate(db, deps());
    expect(vi.mocked(collectCandidates).mock.calls[0][1]).toBeNull();
  });

  it("실패 회차·다른 잡은 세지 않는다 — ok인 curate 행의 startedAt만", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values([
      { job: "curate", ok: true, startedAt: at(10), finishedAt: at(10) },
      { job: "curate", ok: false, startedAt: at(12), finishedAt: at(12) }, // 실패 회차는 창을 안 닫는다
      { job: "notes", ok: true, startedAt: at(14), finishedAt: at(14) },   // 다른 잡
    ]);
    await runCurate(db, deps());
    expect(vi.mocked(collectCandidates).mock.calls[0][1]).toEqual(at(10));
  });
});

describe("runCurate — 판정 1회 → 파싱 → 적용 → 요약", () => {
  const fixture: CurateCandidates = {
    fresh: [concept(mid(1), "kv-cache", [{ id: mid(0x11), title: "P11" }])],
    single: [concept(mid(2), "rope-scaling", [{ id: mid(0x12), title: "P12" }, { id: mid(0x13), title: "P13" }])],
    pairs: [{
      a: concept(mid(3), "moe", [{ id: mid(0x14), title: "P14" }]),
      // mid(0x14)를 a·b가 같이 나열한다 — 두 후보가 같은 논문을 공유해도 knownPaperIds는 한 번만 센다(Set).
      b: concept(mid(4), "mixture-of-experts", [{ id: mid(0x14), title: "P14" }, { id: mid(0x15), title: "P15" }]),
      sim: 0.91,
    }],
  };

  it("프롬프트는 buildCuratePrompt 그대로 1회 · 파서엔 후보 전량의 개념 id·논문 id 집합(R3)", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    const d = deps("RAW-OUTPUT");
    await runCurate(db, d);
    expect(d.callLlm).toHaveBeenCalledOnce();
    expect(d.callLlm).toHaveBeenCalledWith(buildCuratePrompt(fixture));
    expect(parseCurateOutput).toHaveBeenCalledWith(
      "RAW-OUTPUT",
      new Set([mid(1), mid(2), mid(3), mid(4)]),
      new Set([mid(0x11), mid(0x12), mid(0x13), mid(0x14), mid(0x15)]),
    );
  });

  it("요약은 후보 수(개념+쌍)와 적용 리포트를 그대로 싣는다 — skipped는 건수", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    vi.mocked(applyCurateDecision).mockResolvedValue({
      merged: 1, renamed: 2, proposed: 1,
      skipped: [{ id: mid(2), why: "user_touched" }, { id: mid(3), why: "cwc_pair" }],
    });
    expect(await runCurate(db, deps())).toEqual({
      candidates: 3, called: true, merged: 1, renamed: 2, proposed: 1, skipped: 2,
    });
  });

  it("파싱이 빈손이어도 적용은 부른다 — '아무 것도 안 했다'도 회차의 사실이다", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    const summary = await runCurate(db, deps());
    expect(applyCurateDecision).toHaveBeenCalledOnce();
    expect(summary).toEqual({ candidates: 3, called: true, merged: 0, renamed: 0, proposed: 0, skipped: 0 });
  });
});

describe("runCurate ① — 활성 개념 임베딩 전수 최신화(§3.1 이웃 쌍의 재료)", () => {
  async function seed(db: TestDb) {
    await db.insert(methods).values([
      { id: mid(1), name: "KV Cache", slug: "kv-cache" },                       // status 기본 active
      { id: mid(2), name: "RoPE", slug: "rope" },
      { id: mid(3), name: "옛 이름", slug: "old-moe", status: "merged" as const }, // 흡수된 개념
    ]);
  }

  it("active만 임베딩한다 — merged 개념은 부르지 않는다", async () => {
    const db = await createTestDb();
    await seed(db);
    const d = deps();
    await runCurate(db, d);
    expect(d.embed).toHaveBeenCalledTimes(2);
    expect(await db.select().from(methodEmbeddings)).toHaveLength(2);
  });

  it("두 번째 회차는 다시 부르지 않는다 — 해시가 같으면 unchanged(비용은 바뀐 것만)", async () => {
    const db = await createTestDb();
    await seed(db);
    await runCurate(db, deps());
    const d2 = deps();
    await runCurate(db, d2);
    expect(d2.embed).not.toHaveBeenCalled();
  });

  // 코디네이터 판정 — 임베딩을 **쓴** 모델 이름과 후보 선별이 **읽는** 모델 이름은 같은 회차 값
  // 하나여야 한다. 갈리면 저장은 되는데 쌍 후보가 조용히 0이 된다(collectCandidates가 그 모델
  // 행만 골라 읽는다). 저장된 행의 model과 collectCandidates 3번째 인자를 맞대어 못박는다.
  it("임베딩에 쓴 모델과 collectCandidates에 넘긴 모델이 같다(어긋나면 쌍 후보 0)", async () => {
    const db = await createTestDb();
    await seed(db);
    await runCurate(db, deps());
    const rows = await db.select().from(methodEmbeddings);
    const passed = vi.mocked(collectCandidates).mock.calls[0][2];
    expect(rows.map((r) => r.model)).toEqual([passed, passed]);
  });
});

describe("runCurate ① — 종료 요청은 스윕을 멈춘다(§7.6 종료 대기 상한)", () => {
  it("shouldStop이 참이 된 뒤로는 더 부르지 않는다 — 남은 개념은 다음 회차가 잇는다", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { id: mid(1), name: "KV Cache", slug: "kv-cache" },
      { id: mid(2), name: "RoPE", slug: "rope" },
      { id: mid(3), name: "MoE", slug: "moe" },
    ]);
    let seen = 0;
    const d = { ...deps(), shouldStop: () => seen++ > 0 }; // 첫 개념만 통과시키고 그다음부터 멈춘다
    await runCurate(db, d);
    expect(d.embed).toHaveBeenCalledTimes(1);
  });
});
