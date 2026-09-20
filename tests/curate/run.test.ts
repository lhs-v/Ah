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
