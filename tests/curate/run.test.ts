/**
 * 큐레이터 한 회차의 **배선**(개념 층 §3.1·§5) — 어떤 인자로 누구를 부르고 무엇을 요약에 싣는가.
 *
 * 후보 선별(T4)·파싱·적용(T5)의 **의미**는 각자의 테스트가 지킨다. 여기서 그것까지 실경로로
 * 태우면 이 파일이 T4·T5의 둘째 스펙이 되어 한쪽이 바뀔 때마다 무관한 빨강이 난다. 그래서 세
 * 모듈만 목으로 바꾸고, 이 태스크가 실제로 소유하는 것 — 임베딩 전수 갱신 — 은 PGlite 실경로로 둔다.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { asc, inArray } from "drizzle-orm";
import { embedModelName } from "@/embeddings/model";
import { createTestDb, type TestDb } from "../helpers/db";
import { anchors, curatePairVerdicts, jobRuns, methods, methodEmbeddings, tasks } from "@/db/schema";
import { collectCandidates, type CurateCandidates, type CandidateConcept } from "@/curate/candidates";
import { buildCuratePrompt } from "@/curate/prompt";
import { parseCurateOutput, type CurateDecision, type CurateParse } from "@/curate/parse";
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

const EMPTY: CurateCandidates = { fresh: [], recheck: [], pairs: [] };
const NO_DECISION: CurateDecision = { merge: [], rename: [], split: [], discard: [] };
/** 정상 빈 답(읽었고 할 일이 없다) — 못 읽은 출력(unreadable=true)과 하류 행동이 다르다. */
const READ_EMPTY: CurateParse = { decision: NO_DECISION, unreadable: false, droppedMergePairs: [] };
const UNREADABLE: CurateParse = { decision: NO_DECISION, unreadable: true, droppedMergePairs: [] };
const concept = (id: string, slug: string, papers: { id: string; title: string | null }[] = [], textHash = ""): CandidateConcept =>
  ({ id, slug, name: slug, origin: "auto", paperCount: 1, definition: null, papers, textHash });
const mid = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;
const at = (day: number) => new Date(`2026-09-${String(day).padStart(2, "0")}T00:00:00Z`);

/** 기본 deps — 호출 여부 자체가 단언이라 둘 다 목으로 센다. */
function deps(reply: string = "{}") {
  return { embed: vi.fn(async (_t: string) => [1, 0, 0]), callLlm: vi.fn(async (_prompt: string) => reply) };
}

beforeEach(() => {
  // 이 리포는 clearMocks를 켜지 않는다(vitest.config.ts) — 목 호출 기록이 파일 안에서 누적되므로
  // `mock.calls[0]`·toHaveBeenCalledOnce가 앞 it의 호출을 같이 센다. 회차 단위로 비우고 시작한다.
  vi.clearAllMocks();
  vi.mocked(collectCandidates).mockResolvedValue(EMPTY);
  vi.mocked(parseCurateOutput).mockReturnValue(READ_EMPTY);
  vi.mocked(applyCurateDecision).mockResolvedValue({ merged: 0, renamed: 0, proposed: 0, skipped: [] });
});

describe("runCurate — 후보 0이면 호출하지 않는다(§3.1 일감이 호출 수를 정한다)", () => {
  it("후보 0: called=false·전 칸 0 · callLlm 미호출", async () => {
    const db = await createTestDb();
    const d = deps();
    expect(await runCurate(db, d)).toEqual({
      candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed: 0,
      freshRemaining: 0,
    });
    expect(d.callLlm).not.toHaveBeenCalled();
  });
});

describe("runCurate — 후보 선별은 job_runs를 읽지 않는다(since 폐지)", () => {
  it("collectCandidates 인자는 (db, model, 쌍 제외 집합)뿐 — ok 회차 이력이 있어도 넘기지 않는다", async () => {
    const db = await createTestDb();
    // 구 코드였다면 이 행의 startedAt이 3번째 인자로 갔다. fresh의 기준이 노출 여부(curated_at)로
    // 바뀌면서 이 조회 자체가 사라졌다 — 남겨 두면 "이 값이 후보를 바꾼다"는 거짓 신호가 된다.
    // 3번째 자리는 이제 회차 ①의 임베딩 실패 개념(embed-fix) — 시각이 아니다.
    await db.insert(jobRuns).values({ job: "curate", status: "ok", startedAt: at(10), finishedAt: at(10) });
    await runCurate(db, deps());
    const call = vi.mocked(collectCandidates).mock.calls[0];
    expect(call).toHaveLength(3);
    expect(call[2]).toEqual({ excludeFromPairs: new Set() });
  });
});

/**
 * 묶음별 호출(2026-09-21 사용자 결정) — 한 회차가 묶음 한 장마다 프롬프트 하나·호출 하나를 낸다(fresh만 여러 장일 수 있다 — 10-04).
 * 왜 한 장으로 합치지 않는가: 합치면 상한 30이 세 묶음의 **경쟁**이 되고, 09-20 실측처럼 쌍·단일이
 * 자리를 다 먹으면 새 개념은 한 장도 못 들어간다. 묶음을 갈라야 각자의 30이 보장된다.
 */
describe("runCurate — 묶음마다 호출 1회(pairs → fresh → recheck)", () => {
  const fixture: CurateCandidates = {
    fresh: [concept(mid(1), "kv-cache", [{ id: mid(0x11), title: "P11" }])],
    recheck: [concept(mid(2), "rope-scaling", [{ id: mid(0x12), title: "P12" }, { id: mid(0x13), title: "P13" }])],
    pairs: [{
      a: concept(mid(3), "moe", [{ id: mid(0x14), title: "P14" }]),
      // mid(0x14)를 a·b가 같이 나열한다 — 두 후보가 같은 논문을 공유해도 knownPaperIds는 한 번만 센다(Set).
      b: concept(mid(4), "mixture-of-experts", [{ id: mid(0x14), title: "P14" }, { id: mid(0x15), title: "P15" }]),
      sim: 0.91,
    }],
  };
  /** 한 묶음만 채운 CurateCandidates — 나머지는 빈 배열(프롬프트가 이미 "(없음)"으로 세운다). */
  const only = (k: "fresh" | "recheck" | "pairs"): CurateCandidates =>
    ({ ...EMPTY, [k]: fixture[k] }) as CurateCandidates;

  it("세 묶음이 다 있으면 세 번 — 순서는 pairs → fresh → recheck이고 각 프롬프트엔 그 묶음만 실린다", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    const d = deps("RAW-OUTPUT");
    const summary = await runCurate(db, d);
    expect(summary.calls).toBe(3);
    expect(d.callLlm.mock.calls.map((call) => call[0])).toEqual([
      buildCuratePrompt(only("pairs")),
      buildCuratePrompt(only("fresh")),
      buildCuratePrompt(only("recheck")),
    ]);
  });

  it("파서 문지기는 **그 호출의 묶음**만 안다(R3) — 다른 묶음의 id는 이 호출에서 미지다", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    await runCurate(db, deps("RAW-OUTPUT"));
    expect(vi.mocked(parseCurateOutput).mock.calls).toEqual([
      ["RAW-OUTPUT", new Set([mid(3), mid(4)]), new Set([mid(0x14), mid(0x15)])],
      ["RAW-OUTPUT", new Set([mid(1)]), new Set([mid(0x11)])],
      ["RAW-OUTPUT", new Set([mid(2)]), new Set([mid(0x12), mid(0x13)])],
    ]);
  });

  it("빈 묶음은 부르지 않는다 — 쌍만 있으면 호출 1회(§3.1 일감이 호출 수를 정한다)", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, pairs: fixture.pairs });
    const d = deps();
    const summary = await runCurate(db, d);
    expect(d.callLlm).toHaveBeenCalledOnce();
    expect(summary).toMatchObject({ candidates: 1, called: true, calls: 1 });
  });

  it("요약은 호출들의 **합**이다 — candidates는 세 묶음 합계(쌍은 1건 = 1)", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    vi.mocked(applyCurateDecision)
      .mockResolvedValueOnce({ merged: 1, renamed: 0, proposed: 0, skipped: [{ id: mid(4), why: "round_duplicate" }] })
      .mockResolvedValueOnce({ merged: 0, renamed: 2, proposed: 1, skipped: [] })
      .mockResolvedValueOnce({ merged: 0, renamed: 0, proposed: 3, skipped: [{ id: mid(2), why: "not_active" }] });
    expect(await runCurate(db, deps())).toEqual({
      candidates: 3, called: true, calls: 3, unreadable: 0, merged: 1, renamed: 2, proposed: 4, skipped: 2, embedFailed: 0,
      freshRemaining: 0,
    });
  });

  /** 밀림 방지(10-04) — fresh가 한 장(30)을 넘는 분량으로 오면 장마다 호출한다. 몇 장 분량인지는 collectCandidates가 정한다. */
  it("fresh가 여러 장 분량이면 30종씩 잘라 장마다 호출한다 — 순서는 pairs → fresh 장들 → recheck, 문지기는 그 장만 안다", async () => {
    const db = await createTestDb();
    const many = Array.from({ length: 65 }, (_, i) => concept(mid(0x100 + i), `fresh-${String(i).padStart(2, "0")}`));
    vi.mocked(collectCandidates).mockResolvedValue({ ...fixture, fresh: many });
    const d = deps("RAW-OUTPUT");
    const summary = await runCurate(db, d);
    expect(summary).toMatchObject({ candidates: 67, calls: 5 }); // 쌍 1 + fresh 65 + recheck 1 · 호출 = 쌍 1 + fresh 3장 + recheck 1
    const freshOnly = (list: CandidateConcept[]): CurateCandidates => ({ ...EMPTY, fresh: list });
    expect(d.callLlm.mock.calls.map((call) => call[0])).toEqual([
      buildCuratePrompt(only("pairs")),
      buildCuratePrompt(freshOnly(many.slice(0, 30))),
      buildCuratePrompt(freshOnly(many.slice(30, 60))),
      buildCuratePrompt(freshOnly(many.slice(60))),
      buildCuratePrompt(only("recheck")),
    ]);
    expect(vi.mocked(parseCurateOutput).mock.calls[2][1]).toEqual(new Set(many.slice(30, 60).map((m) => m.id)));
  });

  /** 다시 볼 개념도 여러 장(10-05 — 편수 조건이 빠지면서 한 장으로는 모자라게 됐다). 몇 종까지 실을지(안전판)는 collectCandidates가 정한다. */
  it("recheck가 31종 이상이면 30종씩 잘라 장마다 순서대로 호출한다 — fresh 장들 뒤에, 장마다 도장도 따로", async () => {
    const db = await createTestDb();
    const again = Array.from({ length: 65 }, (_, i) => concept(mid(0x200 + i), `again-${String(i).padStart(2, "0")}`, [], `h-${i}`));
    await db.insert(methods).values(again.map((m) => ({ id: m.id, name: m.slug, slug: m.slug, curatedAt: at(1) })));
    vi.mocked(collectCandidates).mockResolvedValue({ ...fixture, recheck: again });
    // 마지막 장(셋째 recheck 장)만 못 읽는다 — 앞 두 장의 도장은 남고 그 장만 다음 회차로 간다.
    vi.mocked(parseCurateOutput)
      .mockReturnValueOnce(READ_EMPTY).mockReturnValueOnce(READ_EMPTY)
      .mockReturnValueOnce(READ_EMPTY).mockReturnValueOnce(READ_EMPTY)
      .mockReturnValueOnce(UNREADABLE);
    const d = deps("RAW-OUTPUT");
    const summary = await runCurate(db, d);

    expect(summary).toMatchObject({ candidates: 67, calls: 5, unreadable: 1 }); // 쌍 1 + fresh 1 + recheck 65 · 호출 = 쌍 1 + fresh 1 + recheck 3장
    const recheckOnly = (list: CandidateConcept[]): CurateCandidates => ({ ...EMPTY, recheck: list });
    expect(d.callLlm.mock.calls.map((call) => call[0])).toEqual([
      buildCuratePrompt(only("pairs")),
      buildCuratePrompt(only("fresh")),
      buildCuratePrompt(recheckOnly(again.slice(0, 30))),
      buildCuratePrompt(recheckOnly(again.slice(30, 60))),
      buildCuratePrompt(recheckOnly(again.slice(60))),
    ]);
    expect(vi.mocked(parseCurateOutput).mock.calls[3][1]).toEqual(new Set(again.slice(30, 60).map((m) => m.id)));
    const hashes = new Map((await db.select({ id: methods.id, hash: methods.curatedTextHash }).from(methods)).map((r) => [r.id, r.hash]));
    expect(again.slice(0, 60).every((m) => hashes.get(m.id) === m.textHash)).toBe(true);
    expect(again.slice(60).every((m) => hashes.get(m.id) === null)).toBe(true);
  });

  it("다시 볼 개념이 안전판에 잘렸으면(recheckDeferred) 로그 한 줄을 남긴다 — 넘긴 수를 적는다", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, recheck: fixture.recheck, recheckDeferred: 7 });
    const lines: string[] = [];
    await runCurate(db, { ...deps(), log: (l: string) => lines.push(l) });
    expect(lines).toEqual(["다시 볼 개념 묶음이 안전판 10장에 잘렸다 — 이번 회차는 1종만 싣고 7종은 다음 회차로 넘긴다"]);
  });

  it("freshRemaining = 회차가 끝난 뒤에도 한 번도 안 실린 활성 개념 수 — 못 읽은 장은 도장이 없어 그대로 남는다", async () => {
    const db = await createTestDb();
    // 활성·미노출 4종(둘은 이번 회차 카드에 선다) + 이미 실린 1종 + 미노출이지만 병합돼 사라진 1종.
    await db.insert(methods).values([
      { id: mid(1), name: "A", slug: "a" }, { id: mid(2), name: "B", slug: "b" },
      { id: mid(3), name: "C", slug: "c" }, { id: mid(4), name: "D", slug: "d" },
      { id: mid(5), name: "E", slug: "e", curatedAt: at(1) },
      { id: mid(6), name: "F", slug: "f", status: "merged" as const },
    ]);
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, fresh: [concept(mid(1), "a"), concept(mid(2), "b")] });
    expect((await runCurate(db, deps())).freshRemaining).toBe(2); // c·d가 남았다

    // 같은 카드를 못 읽으면 도장이 없다 — 남은 수가 줄지 않는다.
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, fresh: [concept(mid(3), "c"), concept(mid(4), "d")] });
    vi.mocked(parseCurateOutput).mockReturnValue(UNREADABLE);
    expect(await runCurate(db, deps())).toMatchObject({ unreadable: 1, freshRemaining: 2 });
  });

  it("파싱이 빈손이어도 적용은 부른다 — 묶음마다 한 번씩(아무 것도 안 했다도 회차의 사실이다)", async () => {
    const db = await createTestDb();
    vi.mocked(collectCandidates).mockResolvedValue(fixture);
    await runCurate(db, deps());
    expect(applyCurateDecision).toHaveBeenCalledTimes(3);
  });
});

/**
 * 카드 노출 기록(0050) — 카드에 실린 개념은 **세 묶음 전부** curated_at을 받는다. 이 도장이
 * fresh(한 번도 안 실림)와 recheck 정렬(가장 오래 안 보인 것부터)의 좌표다.
 */
describe("runCurate — 카드에 실린 개념은 curated_at을 받는다", () => {
  it("세 묶음 전부 도장을 받고, 카드에 없던 개념은 null 그대로다", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { id: mid(1), name: "KV Cache", slug: "kv-cache" },
      { id: mid(2), name: "RoPE", slug: "rope-scaling" },
      { id: mid(3), name: "MoE", slug: "moe" },
      { id: mid(4), name: "Mixture of Experts", slug: "mixture-of-experts" },
      { id: mid(9), name: "안 실린 개념", slug: "not-shown" },
    ]);
    vi.mocked(collectCandidates).mockResolvedValue({
      fresh: [concept(mid(1), "kv-cache")],
      recheck: [concept(mid(2), "rope-scaling")],
      pairs: [{ a: concept(mid(3), "moe"), b: concept(mid(4), "mixture-of-experts"), sim: 0.9 }],
    });
    const before = Date.now() - 1000;
    await runCurate(db, deps());

    const at = new Map((await db.select({ id: methods.id, curatedAt: methods.curatedAt }).from(methods))
      .map((r) => [r.id, r.curatedAt]));
    for (const id of [mid(1), mid(2), mid(3), mid(4)]) {
      expect(at.get(id), id).toBeInstanceOf(Date);
      expect(at.get(id)!.getTime()).toBeGreaterThanOrEqual(before);
    }
    expect(at.get(mid(9))).toBeNull();
  });

  /**
   * 개별 카드의 본문 지문(0066) — recheck가 "변한 것만" 다시 싣는 근거. 쌍 카드는 "이 둘이 같은가"만 묻고 개념 하나는 보지 않으므로
   * 지문을 남기지 않는다(그래서 쌍으로만 실린 개념이 다음 회차 recheck에 선다 — tests/curate/recheck-on-change.test.ts).
   */
  it("fresh·recheck 카드는 후보가 실어 온 지문을 curated_text_hash에 적고, 쌍 카드는 그 칸을 건드리지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { id: mid(1), name: "KV Cache", slug: "kv-cache" },
      { id: mid(2), name: "RoPE", slug: "rope-scaling", curatedTextHash: "옛-지문" },
      { id: mid(3), name: "MoE", slug: "moe" },
      { id: mid(4), name: "Mixture of Experts", slug: "mixture-of-experts", curatedTextHash: "개별로-본-지문" },
      { id: mid(5), name: "임베딩 없음", slug: "no-vec" },
    ]);
    vi.mocked(collectCandidates).mockResolvedValue({
      // 지문은 **후보를 고를 때 읽은 값**이다 — 회차 ①이 method_embeddings에 실제로 쓴 sha256과 일부러 다른 값을 실어,
      // 도장이 그 표를 다시 읽지 않는다는 것을 못박는다(그 사이 재임베딩된 본문을 "본 것"으로 적지 않는다).
      fresh: [concept(mid(1), "kv-cache", [], "고를-때-지문-1"), concept(mid(5), "no-vec", [], "")],
      recheck: [concept(mid(2), "rope-scaling", [], "고를-때-지문-2")],
      pairs: [{ a: concept(mid(3), "moe", [], "쌍-지문-3"), b: concept(mid(4), "mixture-of-experts", [], "쌍-지문-4"), sim: 0.9 }],
    });
    await runCurate(db, deps());

    const rows = new Map((await db.select({ id: methods.id, curatedAt: methods.curatedAt, hash: methods.curatedTextHash }).from(methods))
      .map((r) => [r.id, r]));
    expect(rows.get(mid(1))!.hash).toBe("고를-때-지문-1");
    expect(rows.get(mid(2))!.hash).toBe("고를-때-지문-2"); // 옛 지문을 덮어쓴다
    expect(rows.get(mid(5))!.hash).toBe("");               // 임베딩 없음도 **값**이다(null = 개별 기록 없음과 다르다)
    expect(rows.get(mid(3))!.hash).toBeNull();             // 쌍 카드 — 개별 기록 없음 그대로
    expect(rows.get(mid(4))!.hash).toBe("개별로-본-지문");   // 쌍 카드 — 예전 개별 기록을 지우지도 않는다
    for (const id of [mid(1), mid(2), mid(3), mid(4), mid(5)]) expect(rows.get(id)!.curatedAt, id).toBeInstanceOf(Date);
  });

  it("못 읽은 개별 묶음은 지문도 안 찍는다 — curated_at과 같은 규율", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([{ id: mid(2), name: "RoPE", slug: "rope-scaling", curatedAt: at(1), curatedTextHash: "옛-지문" }]);
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, recheck: [concept(mid(2), "rope-scaling", [], "새-지문")] });
    vi.mocked(parseCurateOutput).mockReturnValue(UNREADABLE);
    await runCurate(db, deps("모르겠다"));
    const [row] = await db.select({ curatedAt: methods.curatedAt, hash: methods.curatedTextHash }).from(methods);
    expect(row).toEqual({ curatedAt: at(1), hash: "옛-지문" });
  });
});

/**
 * "다르다" 기억(0050) — 쌍 호출의 결정에서 merge(어느 방향이든)에 안 걸린 쌍은 distinct로 남는다.
 * 이게 없으면 그 쌍이 매주 같은 유사도로 되돌아와 묶음 상한을 먹는다(09-20 실측: 쌍 4건 전부).
 */
/**
 * 수정 라운드 1 C — 못 읽은 출력은 **묻지 못한 묶음**이다. 도장을 찍으면 그 개념들이 다음 회차
 * fresh 앞줄에서 사라지고, 쌍이면 "다르다"가 박제돼 이름·정의가 바뀔 때까지 영영 안 돌아온다.
 */
describe("runCurate — 못 읽은 출력은 도장도 기억도 남기지 않는다", () => {
  const pairOnly: CurateCandidates = {
    ...EMPTY,
    pairs: [{ a: concept(mid(1), "a-one"), b: concept(mid(2), "b-two"), sim: 0.95 }],
  };
  async function seedTwo(db: TestDb) {
    await db.insert(methods).values([
      { id: mid(1), name: "A", slug: "a-one" }, { id: mid(2), name: "B", slug: "b-two" },
    ]);
  }

  it("깨진 출력: verdict 0행 · curated_at null · 적용도 안 부른다 · 요약 unreadable 1", async () => {
    const db = await createTestDb();
    await seedTwo(db);
    vi.mocked(collectCandidates).mockResolvedValue(pairOnly);
    vi.mocked(parseCurateOutput).mockReturnValue(UNREADABLE);

    const summary = await runCurate(db, deps("모르겠다"));

    expect(summary).toMatchObject({ called: true, calls: 1, unreadable: 1 });
    expect(await db.select().from(curatePairVerdicts)).toEqual([]);
    const rows = await db.select({ curatedAt: methods.curatedAt }).from(methods);
    expect(rows.map((r) => r.curatedAt)).toEqual([null, null]);
    expect(applyCurateDecision).not.toHaveBeenCalled();
  });

  it("정상 빈 답({}): 같은 무동작이지만 기억과 도장은 남는다 — 두 사실을 가르는 자리다", async () => {
    const db = await createTestDb();
    await seedTwo(db);
    vi.mocked(collectCandidates).mockResolvedValue(pairOnly);
    // 목 기본값(READ_EMPTY)이 곧 "읽었고 할 일이 없다"이다.

    const summary = await runCurate(db, deps("{}"));

    expect(summary).toMatchObject({ called: true, calls: 1, unreadable: 0 });
    expect((await db.select().from(curatePairVerdicts)).map((r) => [r.aId, r.bId])).toEqual([[mid(1), mid(2)]]);
    const rows = await db.select({ curatedAt: methods.curatedAt }).from(methods);
    expect(rows.every((r) => r.curatedAt instanceof Date)).toBe(true);
    expect(applyCurateDecision).toHaveBeenCalledOnce();
  });

  it("둘째 묶음이 터져도 첫째 묶음의 도장은 남는다 — 회차가 통째로 되감기지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([
      { id: mid(1), name: "A", slug: "a-one" }, { id: mid(2), name: "B", slug: "b-two" },
      { id: mid(3), name: "F", slug: "fresh-one" },
    ]);
    vi.mocked(collectCandidates).mockResolvedValue({ ...pairOnly, fresh: [concept(mid(3), "fresh-one")] });
    const d = {
      embed: vi.fn(async (_t: string) => [1, 0, 0]),
      // 쌍 호출은 답하고, fresh 호출에서 공급자가 죽는다(한도·네트워크).
      callLlm: vi.fn(async (_prompt: string): Promise<string> => { throw new Error("공급자 죽음"); }),
    };
    d.callLlm.mockImplementationOnce(async () => "{}");

    await expect(runCurate(db, d)).rejects.toThrow("공급자 죽음");

    const at = new Map((await db.select({ id: methods.id, curatedAt: methods.curatedAt }).from(methods))
      .map((r) => [r.id, r.curatedAt]));
    expect(at.get(mid(1))).toBeInstanceOf(Date); // 쌍 묶음은 끝났다
    expect(at.get(mid(2))).toBeInstanceOf(Date);
    expect(at.get(mid(3))).toBeNull();           // fresh 묶음은 물어보지도 못했다
    expect(await db.select().from(curatePairVerdicts)).toHaveLength(1);
  });
});

describe("runCurate — 쌍 호출 뒤 다르다를 기억한다", () => {
  const pairFixture: CurateCandidates = {
    ...EMPTY,
    pairs: [
      { a: concept(mid(1), "a-one"), b: concept(mid(2), "b-two"), sim: 0.95 },
      { a: concept(mid(3), "c-three"), b: concept(mid(4), "d-four"), sim: 0.9 },
    ],
  };
  async function seedPairs(db: TestDb) {
    await db.insert(methods).values([
      { id: mid(1), name: "A", slug: "a-one" }, { id: mid(2), name: "B", slug: "b-two" },
      { id: mid(3), name: "C", slug: "c-three" }, { id: mid(4), name: "D", slug: "d-four" },
    ]);
  }

  it("merge에 걸린 쌍은 남기지 않는다 — 방향은 무관하고, 해시는 그 시점 임베딩의 것이다", async () => {
    const db = await createTestDb();
    await seedPairs(db);
    vi.mocked(collectCandidates).mockResolvedValue(pairFixture);
    // 첫 쌍은 b → a 방향으로 병합됐다(카드 표기 순서의 반대) — 그래도 "걸린 쌍"이다.
    vi.mocked(parseCurateOutput).mockReturnValue({
      decision: { merge: [{ from: mid(2), to: mid(1), reason: "같은 것의 약어" }], rename: [], split: [], discard: [] },
      unreadable: false, droppedMergePairs: [],
    });

    await runCurate(db, deps());

    const rows = await db.select().from(curatePairVerdicts);
    expect(rows.map((r) => [r.aId, r.bId, r.verdict])).toEqual([[mid(3), mid(4), "distinct"]]);
    // 해시는 그 시점 method_embeddings의 것 — 하나라도 바뀌면 다음 회차가 그 쌍을 다시 묻는다.
    const vecs = new Map((await db.select().from(methodEmbeddings)).map((v) => [v.methodId, v.textHash]));
    expect([rows[0].textHashA, rows[0].textHashB]).toEqual([vecs.get(mid(3)), vecs.get(mid(4))]);
  });

  it("이미 있던 판정은 덮어쓴다(upsert) — 옛 해시가 지금 해시로 갱신된다", async () => {
    const db = await createTestDb();
    await seedPairs(db);
    await db.insert(curatePairVerdicts).values({
      aId: mid(3), bId: mid(4), textHashA: "옛-해시", textHashB: "옛-해시", verdict: "distinct",
    });
    vi.mocked(collectCandidates).mockResolvedValue(pairFixture);

    await runCurate(db, deps());

    const rows = await db.select().from(curatePairVerdicts);
    expect(rows).toHaveLength(2); // 두 쌍 모두 distinct — 중복 행이 아니라 갱신이다
    const updated = rows.find((r) => r.aId === mid(3))!;
    expect(updated.textHashA).not.toBe("옛-해시");
  });

  /**
   * 수정 라운드 1 M1 — 순환(A→B ∧ B→A)은 파서가 **둘 다** 버리므로 decision.merge가 비지만, LLM은
   * 그 둘을 같다고 말한 것이다. droppedMergePairs를 안 보면 그 쌍이 distinct로 박제된다.
   */
  it("파서가 버린 merge 쌍(순환 등)도 '다르다'가 아니다 — 기억하지 않는다", async () => {
    const db = await createTestDb();
    await seedPairs(db);
    vi.mocked(collectCandidates).mockResolvedValue(pairFixture);
    vi.mocked(parseCurateOutput).mockReturnValue({
      decision: NO_DECISION, // 순환이라 살아남은 결정이 없다
      unreadable: false,
      droppedMergePairs: [{ from: mid(1), to: mid(2) }, { from: mid(2), to: mid(1) }],
    });

    await runCurate(db, deps());

    // 둘째 쌍(mid3·mid4)만 남는다 — 첫째 쌍은 "애매했을 뿐 같다고 말한" 쌍이라 다음 회차에 다시 묻는다.
    expect((await db.select().from(curatePairVerdicts)).map((r) => [r.aId, r.bId])).toEqual([[mid(3), mid(4)]]);
  });

  it("쌍 묶음이 비어 있으면 아무것도 기억하지 않는다(fresh·recheck 호출은 쌍을 모른다)", async () => {
    const db = await createTestDb();
    await seedPairs(db);
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, fresh: [concept(mid(1), "a-one")] });
    await runCurate(db, deps());
    expect(await db.select().from(curatePairVerdicts)).toEqual([]);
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
  // 행만 골라 읽는다). 저장된 행의 model과 collectCandidates 2번째 인자를 맞대어 못박는다.
  it("임베딩에 쓴 모델과 collectCandidates에 넘긴 모델이 같다(어긋나면 쌍 후보 0)", async () => {
    const db = await createTestDb();
    await seed(db);
    await runCurate(db, deps());
    const rows = await db.select().from(methodEmbeddings);
    const passed = vi.mocked(collectCandidates).mock.calls[0][1];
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

/**
 * embed-fix(2026-10) — Ollama 0.35 뒤 정의 절 1,092자인 "Fine-tuning" 하나의 임베딩이 500을 내자 ① 루프가
 * 첫 예외에서 회차 전체를 던졌다(09-27부터 매 회차 실패 · 태스크 앵커 def도 전부 null). 개념 하나의
 * 실패는 그 개념만 건너뛰고, **연속** 3회 실패(서버가 죽음)만 회차 실패로 남긴다.
 */
describe("runCurate ① — 임베딩 실패 격리", () => {
  async function seedThree(db: TestDb) {
    await db.insert(methods).values([
      { id: mid(1), name: "KV Cache", slug: "kv-cache" },
      { id: mid(2), name: "Fine-tuning", slug: "fine-tuning" },
      { id: mid(3), name: "RoPE", slug: "rope" },
    ]);
  }
  /** "Fine-tuning"으로 시작하는 입력만 500 — 나머지는 정상 벡터. */
  const flaky = () => vi.fn(async (t: string) => {
    if (t.startsWith("Fine-tuning")) throw new Error("ollama embed 500: the input length exceeds the context length");
    return [1, 0, 0];
  });

  it("가운데 개념 하나만 던지면 나머지는 갱신되고 회차가 끝까지 간다 — embedFailed 1·이름과 사유를 알린다", async () => {
    const db = await createTestDb();
    await seedThree(db);
    vi.mocked(collectCandidates).mockResolvedValue({ ...EMPTY, fresh: [concept(mid(1), "kv-cache")] });
    const seen: unknown[] = [];
    const d = { embed: flaky(), callLlm: vi.fn(async (_p: string) => "{}"), onEmbedFailure: (f: unknown) => seen.push(f) };

    const summary = await runCurate(db, d);

    expect(d.embed).toHaveBeenCalledTimes(3);
    expect((await db.select().from(methodEmbeddings)).map((r) => r.methodId).sort()).toEqual([mid(1), mid(3)]);
    expect(summary).toMatchObject({ embedFailed: 1, called: true, calls: 1 }); // ②~④가 그대로 돌았다
    expect(seen).toEqual([{
      kind: "method", id: mid(2), name: "Fine-tuning",
      error: "ollama embed 500: the input length exceeds the context length",
    }]);
  });

  it("실패한 개념은 이번 회차의 쌍 후보에서 뺀다 — 옛 텍스트의 벡터로 이웃을 판정하지 않는다", async () => {
    const db = await createTestDb();
    await seedThree(db);
    await runCurate(db, { embed: flaky(), callLlm: vi.fn(async (_p: string) => "{}") });
    expect(vi.mocked(collectCandidates).mock.calls[0][2]).toEqual({ excludeFromPairs: new Set([mid(2)]) });
  });

  it("연속 3회 실패면 회차가 던진다 — 4번째 embed는 없고 후보 수집·호출도 없다(Ollama가 꺼진 경우)", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([1, 2, 3, 4, 5].map((n) => ({ id: mid(n), name: `M${n}`, slug: `m-${n}` })));
    const d = deps();
    d.embed.mockImplementation(async () => { throw new Error("fetch failed"); });

    await expect(runCurate(db, d)).rejects.toThrow("fetch failed");
    expect(d.embed).toHaveBeenCalledTimes(3);
    expect(collectCandidates).not.toHaveBeenCalled();
    expect(d.callLlm).not.toHaveBeenCalled();
  });

  // "연속"의 뜻을 통합 수준에서 못박는다 — 갱신 순서는 ① select의 id 오름(run.ts)이라 mid(n) 순서가 곧 호출 순서다.
  it("성공이 연속을 끊는다 — 실패·성공·실패·실패·성공·실패면 끝까지 가고 embedFailed 4", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([1, 2, 3, 4, 5, 6].map((n) => ({ id: mid(n), name: `M${n}`, slug: `m-${n}` })));
    const failing = new Set(["M1", "M3", "M4", "M6"]);
    const embed = vi.fn(async (t: string) => {
      if (failing.has(t)) throw new Error(`ollama embed 500: ${t}`);
      return [1, 0, 0];
    });

    const summary = await runCurate(db, { embed, callLlm: vi.fn(async (_p: string) => "{}") });

    expect(embed.mock.calls.map((c) => c[0])).toEqual(["M1", "M2", "M3", "M4", "M5", "M6"]);
    expect(summary.embedFailed).toBe(4);
    expect(vi.mocked(collectCandidates).mock.calls[0][2])
      .toEqual({ excludeFromPairs: new Set([mid(1), mid(3), mid(4), mid(6)]) });
  });

  it("unchanged는 연속을 끊지 않는다 — 실패·unchanged·실패·실패면 던진다(embed를 안 부른 건은 서버 상태를 모른다)", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([1, 2, 3, 4].map((n) => ({ id: mid(n), name: `M${n}`, slug: `m-${n}` })));
    await runCurate(db, deps()); // 넷 다 임베딩해 둔다
    // M2만 해시·모델이 맞는 채로 두고 나머지 벡터를 지워 다시 부르게 한다.
    await db.delete(methodEmbeddings).where(inArray(methodEmbeddings.methodId, [mid(1), mid(3), mid(4)]));
    vi.clearAllMocks();
    const d = deps();
    d.embed.mockImplementation(async () => { throw new Error("fetch failed"); });

    await expect(runCurate(db, d)).rejects.toThrow("fetch failed");
    expect(d.embed.mock.calls.map((c) => c[0])).toEqual(["M1", "M3", "M4"]);
    expect(collectCandidates).not.toHaveBeenCalled();
  });

  it("연속은 개념 루프와 태스크 앵커가 한 벌로 센다 — 개념 2회 + 앵커 1회 연속이면 던진다", async () => {
    const db = await createTestDb();
    await db.insert(methods).values([{ id: mid(1), name: "M1", slug: "m-1" }, { id: mid(2), name: "M2", slug: "m-2" }]);
    const [t] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning" }).returning();
    await db.insert(anchors).values({ kind: "task", entityId: t.id, position: 0 });
    const d = deps();
    d.embed.mockImplementation(async () => { throw new Error("fetch failed"); });

    await expect(runCurate(db, d)).rejects.toThrow("fetch failed");
    expect(d.embed).toHaveBeenCalledTimes(3);
  });

  it("태스크 앵커 한 건의 실패도 격리된다 — 다른 앵커는 채워지고 embedFailed에 함께 센다", async () => {
    const db = await createTestDb();
    const [t1] = await db.insert(tasks).values({ name: "Broken", slug: "broken" }).returning();
    const [t2] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning" }).returning();
    await db.insert(anchors).values([
      { kind: "task", entityId: t1.id, position: 0 },
      { kind: "task", entityId: t2.id, position: 1 },
    ]);
    const embed = vi.fn(async (t: string) => {
      if (t === "Broken") throw new Error("ollama embed 500: boom");
      return [1, 0, 0];
    });

    const summary = await runCurate(db, { embed, callLlm: vi.fn(async (_p: string) => "{}") });

    expect(summary.embedFailed).toBe(1);
    const rows = await db.select().from(anchors).orderBy(asc(anchors.position));
    expect(rows.map((r) => r.defVector)).toEqual([null, [1, 0, 0]]);
    // 앵커 실패는 쌍 제외 대상이 아니다(쌍은 개념끼리다).
    expect(vi.mocked(collectCandidates).mock.calls[0][2]).toEqual({ excludeFromPairs: new Set() });
  });
});

describe("runCurate ① — 태스크 앵커 정의 임베딩(앵커 묶음 §2)", () => {
  it("개념 최신화 뒤 빈 def의 태스크 앵커를 채운다 — def_model은 회차 모델 · 다음 회차는 부르지 않는다", async () => {
    const db = await createTestDb();
    const [t] = await db.insert(tasks).values({ name: "Reasoning", slug: "reasoning", description: "다단계 추론" }).returning();
    await db.insert(methods).values({ id: mid(9), name: "CoT", slug: "cot" });
    await db.insert(anchors).values([
      { kind: "task", entityId: t.id, position: 0 },
      { kind: "method", entityId: mid(9), position: 1 },
    ]);
    const d = deps();
    await runCurate(db, d);
    expect(d.embed.mock.calls.map((c) => c[0])).toEqual(["CoT", "Reasoning\n\n다단계 추론"]); // 개념 먼저, 태스크 앵커 뒤
    const rows = await db.select().from(anchors).orderBy(asc(anchors.position));
    expect(rows[0]).toMatchObject({ defVector: [1, 0, 0], defModel: embedModelName() });
    expect(rows[1].defVector).toBeNull();

    const d2 = deps();
    await runCurate(db, d2);
    expect(d2.embed).not.toHaveBeenCalled();
  });
});
