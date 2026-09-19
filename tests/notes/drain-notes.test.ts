/**
 * 최종 리뷰 I-6 — **돈이 걸린 배선**의 첫 테스트. 이 루프가 러너(scripts/note-run.ts) 안에 있을 때는
 * callProvider가 execFileSync 직결이라 아래 셋 중 무엇도 테스트가 볼 수 없었다:
 *   ① 한도(LimitError)는 논문 단위로 격리하지 **않고** 정책을 일시정지한 뒤 그 시점 집계를 실은
 *      BlockedSignal로 던진다(job_runs는 여기서 안 건드린다 — 호출부 recordRun의 몫 · {error} 금지),
 *   ② 그 밖의 실패만 억제(지수 백오프)에 등록하고 failed로 센다,
 *   ③ 정상 경로는 note→suggest를 논문당 연속으로 돌고 done을 센다.
 * 덤으로 라운드 중 정책 중단(I-5)도 여기서 못 박는다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, jobRuns, noteRunPolicy } from "@/db/schema";
import { drainNotesRound, emptyDrainTally, type DrainJob, type DrainDeps } from "@/notes/drain-notes";
import { createFailureCooldown } from "@/notes/failure-cooldown";
import { LimitError } from "@/notes/llm-limit";
import { BlockedSignal, type NoteRunSummary } from "@/ops/job-runs";
import type { Db } from "@/db/client";
import type { RunOpts } from "@/notes/run-opts";
import type { SuggestInput } from "@/notes/suggest-input";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const OPTS: RunOpts = { provider: "claude", fallback: true, model: null, codexModel: null, effort: null };

/** 빈 제안 입력 — 이 파일은 배선만 본다(신호 내용은 suggest-parse/ingest-note의 몫). */
const EMPTY_INPUT: SuggestInput = { signals: { concepts: [], methods: [], problems: [] }, sectionsDigest: "" };

const mkPaper = async (title: string) =>
  (await db.insert(papers).values({ title, status: "ready", mapStatus: "active", fullText: "본문" }).returning())[0];

/** 요약 조립은 호출부의 몫이라(칸이 입구마다 다르다) 테스트는 집계만 담은 최소 봉투를 준다. */
const summaryOf = (t: ReturnType<typeof emptyDrainTally>) =>
  ({ done: t.doneA + t.doneB, failed: t.failed, deposited: t.deposited } as unknown as NoteRunSummary);

const ingestResult = () => ({
  deposited: 2, autoApplied: 0, skippedUnknown: 0, skippedRejected: 0, droppedOverCap: 0,
} as Awaited<ReturnType<DrainDeps["runSuggest"]>>);

/** 기본 deps — 각 케이스가 필요한 조각만 덮어쓴다. */
function deps(over: Partial<DrainDeps> = {}): DrainDeps {
  return {
    runNote: async () => (EMPTY_INPUT),
    runSuggest: async () => ingestResult(),
    loadSuggestInput: async () => (EMPTY_INPUT),
    readPolicy: async () => ({ opts: OPTS, stop: null }),
    cooldown: createFailureCooldown(60 * 60_000),
    log: () => {},
    now: () => new Date("2026-09-20T00:00:00Z"),
    summary: summaryOf,
    ...over,
  };
}

const jobsOf = (...ids: string[]): DrainJob[] =>
  ids.map((id) => ({ t: { id, title: "T" }, stages: "note_suggest" as const }));

describe("drainNotesRound — 한도(①)", () => {
  it("runNote가 LimitError면 정책을 일시정지하고 job_runs 없이 BlockedSignal로 던진다(집계 보존)", async () => {
    const ok = await mkPaper("먼저 끝나는 편");
    const wall = await mkPaper("한도에 부딪히는 편");
    const never = await mkPaper("시도조차 안 되는 편");
    let calls = 0;
    const d = deps({
      runNote: async () => {
        calls++;
        if (calls === 1) return EMPTY_INPUT;
        throw new LimitError("claude", new Date("2026-09-20T05:00:00Z"), "usage limit reached");
      },
    });

    const err = await drainNotesRound(db, jobsOf(ok.id, wall.id, never.id), d).then(
      () => null, (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BlockedSignal);
    const signal = err as BlockedSignal;
    // 집계 보존 — 막히기 전에 끝낸 1편이 이력에서 사라지면 안 된다({error} 요약 금지의 이유).
    expect(signal.summary.done).toBe(1);
    expect(signal.summary.blockedReason).toBe("limit:claude");
    expect(signal.summary.resetAt).toBe("2026-09-20T05:00:00.000Z");
    // 셋째 편은 시도하지 않는다(다음 것도 같은 벽을 맞는다 — 08-06 거짓 실패 18건의 교훈)
    expect(calls).toBe(2);

    const [policy] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(policy.pausedReason).toBe("limit:claude");
    expect(policy.resetAt?.toISOString()).toBe("2026-09-20T05:00:00.000Z");
    // 이력은 호출부(recordRun)의 몫 — 이 함수는 job_runs를 건드리지 않는다
    expect(await db.select().from(jobRuns)).toEqual([]);
    // 한도는 논문 탓이 아니다 — 억제에 넣지 않는다(재개 후 그 논문만 더 굶는다)
    expect(d.cooldown.size()).toBe(0);
  });
});

describe("drainNotesRound — 일반 실패(②)", () => {
  it("한도가 아닌 throw는 논문 단위로 격리되고 억제에 등록된다(done 0·failed 1)", async () => {
    const bad = await mkPaper("파서가 터지는 편");
    const d = deps({ runNote: async () => { throw new Error("JSON 파싱 실패"); } });

    const tally = await drainNotesRound(db, jobsOf(bad.id), d);
    expect(tally.failed).toBe(1);
    expect(tally.doneA + tally.doneB).toBe(0);
    expect(d.cooldown.shouldSkip(bad.id, new Date("2026-09-20T00:30:00Z"))).toBe(true);
    // 일반 실패는 정책을 건드리지 않는다(일시정지는 한도 전용 — §8.3)
    const [policy] = await db.select().from(noteRunPolicy).where(eq(noteRunPolicy.id, "default"));
    expect(policy?.pausedReason ?? null).toBe(null);
  });
});

describe("drainNotesRound — 정상 경로(③)", () => {
  it("논문당 note→suggest를 연속으로 돌고 2편이면 done 2(적립도 합산)", async () => {
    const p1 = await mkPaper("첫 편");
    const p2 = await mkPaper("둘째 편");
    const seen: string[] = [];
    const d = deps({
      runNote: async (p) => { seen.push(`note:${p.title}`); return EMPTY_INPUT; },
      runSuggest: async (p) => { seen.push(`suggest:${p.title}`); return ingestResult(); },
    });

    const tally = await drainNotesRound(db, jobsOf(p1.id, p2.id), d);
    expect(tally.doneA).toBe(2);
    expect(tally.doneB).toBe(0);
    expect(tally.failed).toBe(0);
    expect(tally.deposited).toBe(4);
    // 논문당 연속(§0) — note 둘을 먼저 몰아 돌지 않는다
    expect(seen).toEqual(["note:첫 편", "suggest:첫 편", "note:둘째 편", "suggest:둘째 편"]);
  });

  it("suggest 큐는 저장된 노트를 복원해 쓴다(note 미호출 = 구독 소모 절반)", async () => {
    const p = await mkPaper("B 전용");
    let noteCalls = 0;
    const tally = await drainNotesRound(db, [{ t: { id: p.id, title: "B" }, stages: "suggest" }], deps({
      runNote: async () => { noteCalls++; return EMPTY_INPUT; },
    }));
    expect(noteCalls).toBe(0);
    expect(tally.doneB).toBe(1);
  });

  it("fullText가 없는 논문은 skip(집계 어디에도 안 든다)", async () => {
    const [p] = await db.insert(papers).values({ title: "빈손", status: "ready", mapStatus: "active" }).returning();
    const tally = await drainNotesRound(db, jobsOf(p.id), deps());
    expect(tally).toEqual(emptyDrainTally());
  });
});

describe("drainNotesRound — 라운드 중 정책 변경(I-5)", () => {
  it("논문마다 정책을 다시 읽어 비활성·일시정지면 라운드를 끊는다", async () => {
    const p1 = await mkPaper("첫 편");
    const p2 = await mkPaper("둘째 편");
    let reads = 0;
    const tally = await drainNotesRound(db as unknown as Db, jobsOf(p1.id, p2.id), deps({
      readPolicy: async () => {
        reads++;
        return { opts: OPTS, stop: reads === 1 ? null : "정책 비활성" };
      },
    }));
    expect(tally.doneA).toBe(1); // 첫 편만 돌고 멈춘다 — 남은 편은 다음 라운드가 잇는다
    expect(reads).toBe(2);
  });
});
