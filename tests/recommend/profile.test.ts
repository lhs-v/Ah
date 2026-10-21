/**
 * 관심 모델(추천 스펙 §1 · 브리프 B) — PGlite + 가짜 embed.
 *   ① 중심 종류별 생성(앵커 태스크·개념 / 포착 주제(topic·날짜 묶음) / 최근 서재 / 행동) · 가중 · 대표 논문 · 창(8주·되돌림 제외)
 *   ② 이유 임베딩 실패 = 논문 평균만(회차를 세우지 않는다)
 *   ③ scoreInterest = 가중 코사인의 **최대**(합이 아니다) · 음수 코사인은 0 · taskAffinity·methodAffinity는 종류별·가중 전
 *   ④ 빈 프로필(임베딩 0) · 캐시 저장·읽기(upsert)
 */
import { describe, it, expect } from "vitest";
import { anchors, embeddings, entityVisits, methods, paperCaptures, paperMethods, papers, paperTasks, tasks } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { embedModelName } from "@/embeddings/model";
import { fmtYmd } from "@/app/format-time";
import {
  NEW_TOPIC_MIN_CAPTURES, TOPIC_WEIGHT_MAX, buildInterestProfile, loadInterestProfile, methodAffinity, newTopicsOf, saveInterestProfile, scoreInterest,
  taskAffinity, topicWeight,
} from "@/recommend/profile";

describe("topicWeight — 포착 수는 log로, 상한은 앵커 둘 몫(2026-10-21 실DB: 한 대화 76편이 7.2로 앵커를 압도)", () => {
  it("1편 1.0 · 2편 2.0 · 76편도 2.0(상한) · 반감기 14일", () => {
    expect(TOPIC_WEIGHT_MAX).toBe(2);
    expect(topicWeight(1, 0)).toBe(1);
    expect(topicWeight(2, 0)).toBe(2);
    expect(topicWeight(76, 0)).toBe(2);
    expect(topicWeight(76, 14)).toBeCloseTo(1, 9);
    expect(topicWeight(0, 0)).toBe(1); // 방어 — 0편은 1편처럼
  });
});
import type { Centroid, InterestProfile } from "@/recommend/types";

const NOW = new Date("2026-10-21T12:00:00Z");
const DAY = 86_400_000;
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const VEC: Record<string, number[]> = { pA: [1, 0, 0], pB: [0, 1, 0], pC: [0, 0, 1], pD: [1, 1, 0] };
const MEAN = [0.5, 0.5, 0.25];
const minus = (v: number[]) => v.map((x, i) => x - MEAN[i]);
const close = (a: number[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i], 9));

async function world() {
  const db = await createTestDb();
  const model = embedModelName();
  const id: Record<string, string> = {};
  const meta: Record<string, { createdAt: Date; s2Id?: string; citationCount?: number; queueState?: "pinned" }> = {
    pA: { createdAt: ago(60) },
    pB: { createdAt: ago(60), s2Id: "S2B", citationCount: 10, queueState: "pinned" },
    pC: { createdAt: ago(5), s2Id: "S2C" },
    pD: { createdAt: ago(5), s2Id: "S2D" },
  };
  for (const k of Object.keys(VEC)) {
    const [p] = await db.insert(papers).values({ title: k, status: "ready", ...meta[k] }).returning();
    id[k] = p.id;
    await db.insert(embeddings).values({ paperId: p.id, model, vector: VEC[k] });
  }
  const [alpha] = await db.insert(methods).values({ slug: "alpha", name: "Alpha" }).returning();
  const [beta] = await db.insert(tasks).values({ slug: "beta", name: "Beta" }).returning();
  await db.insert(paperMethods).values({ paperId: id.pA, methodId: alpha.id });
  await db.insert(paperTasks).values({ paperId: id.pB, taskId: beta.id });
  const [a0] = await db.insert(anchors).values({ kind: "method", entityId: alpha.id, position: 0 }).returning();
  const [a1] = await db.insert(anchors).values({ kind: "task", entityId: beta.id, position: 1 }).returning();
  return { db, id, a0, a1 };
}

/** 가짜 embed — 받은 글을 기록하고 고정 벡터를 준다. */
function fakeEmbed(vec: number[] | Error = [0, 0, 2]) {
  const texts: string[] = [];
  return { texts, embed: async (t: string) => { texts.push(t); if (vec instanceof Error) throw vec; return vec; } };
}

describe("buildInterestProfile", () => {
  it("중심 종류별 생성 — 앵커(개념·태스크) → 포착 주제(topic·날짜) → 최근 서재 → 행동, 가중·대표 논문·창", async () => {
    const { db, id, a0, a1 } = await world();
    await db.insert(paperCaptures).values([
      { paperId: id.pC, refRaw: "c1", resolvedBy: "arxiv", why: "옛 이유", topic: "메모리", capturedAt: ago(2) },
      { paperId: id.pC, refRaw: "c2", resolvedBy: "arxiv", why: "새 이유", topic: "메모리", capturedAt: ago(1) },
      { paperId: id.pD, refRaw: "c3", resolvedBy: "arxiv", why: "주제 없는 날의 이유 문장입니다 — 앞 스물네 자만 라벨이 된다", topic: null, capturedAt: ago(3) },
      { paperId: id.pA, refRaw: "undone", resolvedBy: "arxiv", why: "되돌림", topic: "메모리", capturedAt: ago(1), undoneAt: ago(0) },
      { paperId: id.pA, refRaw: "old", resolvedBy: "arxiv", why: "창 밖", topic: "옛 주제", capturedAt: ago(57) },
    ]);
    await db.insert(entityVisits).values({ entityKind: "paper", entityId: id.pA, count: 1, firstVisitedAt: ago(3), lastVisitedAt: ago(3) });
    const fe = fakeEmbed([0, 0, 2]);
    const p = await buildInterestProfile(db, NOW, { embed: fe.embed });

    close(p.mean, MEAN);
    expect(p.centroids.map((c) => [c.id, c.kind, c.label])).toEqual([
      [`anchor:${a0.id}`, "anchor_concept", "Alpha"],
      [`anchor:${a1.id}`, "anchor_task", "Beta"],
      ["topic:메모리", "topic", "메모리"],
      [`topic:date:${fmtYmd(ago(3))}`, "topic", "주제 없는 날의 이유 문장입니다 — 앞 스물…"],
      ["recent", "recent", "최근 서재"],
      ["behavior", "behavior", "최근 읽은 논문"],
    ]);
    const [alpha, beta, topic, dated, recent, behavior] = p.centroids;
    // 앵커 = anchorCentroid(연결 1편 · 정의 없음) − μ
    close(alpha.vector, minus(VEC.pA));
    close(beta.vector, minus(VEC.pB));
    expect([alpha.weight, beta.weight]).toEqual([1, 1]);
    expect([alpha.seedPaperId, beta.seedPaperId]).toEqual([null, id.pB]); // pA는 s2_id가 없다
    // 주제: 논문 평균(pC) + 이유 임베딩([0,0,2])을 반반 − μ · 가중 (1 + log2(2)) × 2^(−1/14) · 이유는 최근 것부터 한 번에
    close(topic.vector, minus([0, 0, 1.5]));
    expect(topic.weight).toBeCloseTo(2 * 2 ** (-1 / 14), 9);
    expect(topic.paperIds).toEqual([id.pC]);
    expect(topic.seedPaperId).toBe(id.pC);
    expect(topic.at).toBe(ago(1).toISOString());
    expect(fe.texts).toContain("새 이유\n옛 이유");
    expect(fe.texts.some((t) => t.includes("되돌림") || t.includes("창 밖"))).toBe(false);
    expect(fe.texts).toHaveLength(2); // 주제마다 한 번
    expect(dated.weight).toBeCloseTo(1 * 2 ** (-3 / 14), 9);
    // 최근 서재 = 최근 4주 들어온 pC·pD 평균 − μ · 0.5
    close(recent.vector, minus([0.5, 0.5, 0.5]));
    expect(recent.weight).toBe(0.5);
    expect([...recent.paperIds].sort()).toEqual([id.pC, id.pD].sort());
    // 행동 = 방문 pA + 읽기 큐 pB 평균 − μ · 0.5
    close(behavior.vector, minus([0.5, 0.5, 0]));
    expect(behavior.weight).toBe(0.5);
    expect(p.computedAt).toBe(NOW.toISOString());
  });

  it("새 주제(2묶음 B) — 72시간 안 3행 이상 ∧ 앵커·다른 주제와 모두 cos ≤ 0.2면 newTopics · 2행이면 아니다", async () => {
    const { db, id } = await world();
    const cap = (refRaw: string, days: number) => ({ paperId: id.pC, refRaw, resolvedBy: "arxiv" as const, why: "이유", topic: "메모리", capturedAt: ago(days) });
    await db.insert(paperCaptures).values([cap("a", 0.5), cap("b", 1), cap("old", 4)]); // 72시간 안 둘 + 밖 하나
    expect((await buildInterestProfile(db, NOW, fakeEmbed())).newTopics).toEqual([]);
    await db.insert(paperCaptures).values(cap("c", 2));
    // 주제 벡터 −0.5·−0.5·1.25 는 두 앵커(pA·pB − μ)와 음의 코사인 — 기존 관심과 멀다(최근 서재·행동과는 견주지 않는다)
    expect((await buildInterestProfile(db, NOW, fakeEmbed())).newTopics).toEqual(["topic:메모리"]);
  });

  it("이유 임베딩 실패 = 그 주제는 논문 평균만(던지지 않는다)", async () => {
    const { db, id } = await world();
    await db.insert(paperCaptures).values({ paperId: id.pC, refRaw: "c", resolvedBy: "arxiv", why: "이유", topic: "메모리", capturedAt: ago(1) });
    const p = await buildInterestProfile(db, NOW, fakeEmbed(new Error("ollama down")));
    const topic = p.centroids.find((c) => c.kind === "topic")!;
    close(topic.vector, minus(VEC.pC));
    expect(topic.weight).toBeCloseTo(1 * 2 ** (-1 / 14), 9); // 포착 1건 → 1 + log2(1) = 1
  });

  it("임베딩이 하나도 없으면 빈 프로필(중심 0) — 이유만 있는 주제도 μ가 없어 원 척도 그대로", async () => {
    const db = await createTestDb();
    const p = await buildInterestProfile(db, NOW, fakeEmbed());
    expect(p.centroids).toEqual([]);
    expect(p.mean).toEqual([]);
    expect(scoreInterest(p, [1, 0, 0])).toEqual({ score: 0, similarity: 0, centroid: null });
  });
});

const c = (id: string, kind: Centroid["kind"], vector: number[], weight: number): Centroid =>
  ({ id, kind, label: id, vector, weight, paperIds: [], seedPaperId: null, at: null });
const PROFILE: InterestProfile = {
  computedAt: NOW.toISOString(), model: "m", mean: [0, 0, 0],
  centroids: [c("task", "anchor_task", [1, 0, 0], 1), c("topic", "topic", [0, 1, 0], 0.5), c("concept", "anchor_concept", [0, 0, 1], 1), c("recent", "recent", [1, 1, 0], 0.5)],
};

describe("scoreInterest — 최대 규칙(스펙 §1)", () => {
  it("가장 큰 weight × cos 한 중심이 이긴다 — 합이 아니다", () => {
    const s = scoreInterest(PROFILE, [1, 0.2, 0]);
    expect(s.centroid!.id).toBe("task");
    expect(s.score).toBeCloseTo(1 / Math.sqrt(1.04), 9);
    expect(s.similarity).toBeCloseTo(1 / Math.sqrt(1.04), 9);
    // 합이었다면 task + topic·0.5 + recent·0.5 — 그보다 작다
    expect(s.score).toBeLessThan(1);
  });

  it("가중이 작은 중심은 코사인이 커도 질 수 있다 · similarity는 가중 전 값", () => {
    const s = scoreInterest(PROFILE, [0.3, 1, 0]);
    // task: 0.3/√1.09 ≈ 0.287 · topic: 0.5 × 1/√1.09 ≈ 0.479 · recent: 0.5 × 1.3/(√1.09·√2) ≈ 0.440
    expect(s.centroid!.id).toBe("topic");
    expect(s.score).toBeCloseTo(0.5 / Math.sqrt(1.09), 9);
    expect(s.similarity).toBeCloseTo(1 / Math.sqrt(1.09), 9);
  });

  it("음수 코사인은 0으로 — 모든 중심과 반대면 점수 0·중심 없음", () => {
    expect(scoreInterest(PROFILE, [-1, -1, -1])).toEqual({ score: 0, similarity: 0, centroid: null });
  });

  it("taskAffinity = 앵커 태스크·주제 중 최대 · methodAffinity = 개념 앵커·최근 서재 중 최대 — 가중 전", () => {
    const v = [0.2, 1, 0];
    const t = taskAffinity(PROFILE, v);
    expect(t.centroid!.id).toBe("topic"); // 가중 0.5여도 가중 전 코사인으로 잰다
    expect(t.value).toBeCloseTo(1 / Math.sqrt(1.04), 9);
    const m = methodAffinity(PROFILE, v);
    expect(m.centroid!.id).toBe("recent");
    expect(m.value).toBeCloseTo(1.2 / (Math.sqrt(1.04) * Math.sqrt(2)), 9);
  });
});

describe("newTopicsOf — 새 주제 판정(순수 · 2묶음 B)", () => {
  const T = (id: string, vector: number[]) => c(id, "topic", vector, 1);
  it("72시간 안 3행 문턱 · 앵커(태스크·개념)·다른 주제와 cos ≤ 0.2 · 최근 서재·행동과는 견주지 않는다", () => {
    const base = [c("task", "anchor_task", [1, 0, 0], 1), c("concept", "anchor_concept", [0, 1, 0], 1), c("recent", "recent", [0, 0, 1], 0.5)];
    const near = T("t:near", [0.3, 0, -1]); // task와 cos ≈ 0.287 > 0.2
    const edge = T("t:edge", [0.19, 0, 0.98]); // task와 cos ≈ 0.19 — 문턱 아래(near와는 음의 코사인)
    const fresh = T("t:fresh", [0, 0, 1]); // recent와 같은 방향이어도 새 주제
    const few = T("t:few", [0, -1, 0]);
    const counts = new Map([["t:near", 5], ["t:edge", 3], ["t:fresh", 3], ["t:few", 2]]);
    expect(newTopicsOf([...base, near, edge, few], counts)).toEqual(["t:edge"]);
    expect(newTopicsOf([...base, fresh], counts)).toEqual(["t:fresh"]);
    // 새 주제끼리 가까우면 둘 다 아니다(다른 주제도 기존 관심이다)
    expect(newTopicsOf([...base, fresh, T("t:twin", [0, 0.1, 1])], new Map([["t:fresh", 3], ["t:twin", 3]]))).toEqual([]);
    expect(NEW_TOPIC_MIN_CAPTURES).toBe(3);
  });
});

describe("캐시", () => {
  it("저장·읽기 — 1행 upsert(두 번 써도 한 행, 나중 값)", async () => {
    const db = await createTestDb();
    expect(await loadInterestProfile(db)).toBeNull();
    await saveInterestProfile(db, PROFILE);
    const next = { ...PROFILE, computedAt: ago(-1).toISOString(), centroids: [] };
    await saveInterestProfile(db, next);
    expect(await loadInterestProfile(db)).toEqual(next);
  });
});
