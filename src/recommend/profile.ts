/**
 * 관심 모델(2026-10-21 추천 스펙 §1) — "지금 무엇에 관심이 있나"를 **중심 벡터 묶음**으로. 전부 로컬 재료(mxbai 논문 임베딩·앵커·포착·방문),
 * LLM 0 · 외부 호출은 포착 주제의 이유 문장 임베딩(Ollama — 주제마다 한 번, deps.embed 주입)뿐이다.
 *
 * 중심 넷(스펙 §1 표 · 브리프 B):
 *   앵커       src/anchors/assign.ts anchorCentroid 그대로(연결 논문 + 정의 벡터, centered) — kind = 앵커 엔티티 종류(태스크 → anchor_task,
 *              개념 → anchor_concept) · 가중 1.0(명시적 관심)
 *   포착 주제  paper_captures(되돌리지 않은 것·8주 창)를 topic으로(없으면 같은 날로) 묶어 그 논문들의 임베딩 평균과 이유 문장(why — 최근 것부터
 *              `\n`으로 이은 전체)의 임베딩을 반반 섞는다(이유 임베딩이 실패하면 논문 평균만) · 가중 (1 + log2(포착 수)) × 2^(−나이일/14)
 *   최근 서재  최근 4주 들어온 논문 평균 · 0.5
 *   행동       최근 4주 방문(entity_visits paper)·하이라이트 + 읽기 큐(pinned·later) 논문 평균 · 0.5
 * 임베딩 없는 논문은 뺀다. 모든 중심 벡터는 centered(서재 평균 mean을 뺀 값 — 서재 논문끼리 plain cosine 0.8+라 구분이 안 된다, 앵커 사이클 A8).
 *
 * 점수는 **합이 아니라 최대**(스펙 §1): scoreInterest = max_c w_c · max(0, centeredCos(v − mean, c)) — 한 관심과 강하게 가까운 논문이 모든 관심과
 * 조금씩 가까운 논문을 이긴다. 탐색 자리(§5b "같은 과제·다른 방법")의 두 축 taskAffinity·methodAffinity는 **가중 전** 코사인의 최대다 —
 * 문턱(0.15)과 비율(0.5)이 코사인 척도에서 정한 값이라, 주제 가중(포착이 많으면 1을 크게 넘는다)이 섞이면 문턱이 뜻을 잃는다.
 *
 * 캐시: interest_profile 1행(pk 'default'). 매일 스포트라이트 회차 말단이 refreshInterestProfile로 다시 쓰고(실패해도 회차는 성공),
 * recommend 잡은 캐시를 읽는다(없거나 하루 넘게 낡았으면 다시 만든다).
 */
import { and, desc, eq, gte, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { entityVisits, highlights, interestProfile, paperCaptures, papers } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { anchorCentroid, centeredCosine, meanOf } from "@/anchors/assign";
import { loadPaperAnchors } from "@/anchors/load";
import { fmtYmd } from "@/app/format-time";
import type { Centroid, CentroidKind, InterestProfile, ProfileSnapshot } from "./types";

const DAY_MS = 86_400_000;
/** 포착 주제 창(스펙 §1 "창 8주")·반감기(14일). */
export const TOPIC_WINDOW_DAYS = 56;
export const TOPIC_HALF_LIFE_DAYS = 14;
/** 최근 서재·행동 창(스펙 §1 "4주"). */
export const RECENT_WINDOW_DAYS = 28;
export const ANCHOR_WEIGHT = 1.0;
export const RECENT_WEIGHT = 0.5;
export const BEHAVIOR_WEIGHT = 0.5;
/** 포착 주제 가중의 상한 — 앵커(1.0) 둘 몫. 구현 리뷰 우려 1(2026-10-21 실DB): 한 대화에서 76편이 들어온 주제가 1 + log2(76) ≈ 7.2로
 *  앵커를 압도해 max 규칙에서 활용 자리를 독식했다. "지금 묻는 것"은 올려 주되 명시적 관심(앵커)의 두 배를 넘지 않는다. */
export const TOPIC_WEIGHT_MAX = 2.0;
/** 포착 주제 가중 = min(TOPIC_WEIGHT_MAX, 1 + log2(포착 수)) × 2^(−나이일/반감기). 순수 — 테스트가 직접 본다. */
export function topicWeight(captures: number, ageDays: number): number {
  return Math.min(TOPIC_WEIGHT_MAX, 1 + Math.log2(Math.max(1, captures))) * 2 ** (-Math.max(0, ageDays) / TOPIC_HALF_LIFE_DAYS);
}
/**
 * 새 주제(스펙 §0 주제 트리거 · 2묶음 B) — 포착 주제 중심 중 최근 NEW_TOPIC_WINDOW_HOURS(72시간) 안 포착이 NEW_TOPIC_MIN_CAPTURES(3)행 이상이고
 * **기존 관심 중심 전부**와 centered cosine ≤ NEW_TOPIC_MAX_COS(0.2)인 것. 비교 대상은 앵커(태스크·개념)와 다른 포착 주제다 — 최근 서재·행동 중심은
 * 같은 포착 논문이 막 들어와 섞인 평균이라(새 주제의 논문이 곧 "최근 서재"다) 견주면 새 주제가 늘 가깝게 나온다.
 * 판정은 계산 때 한 번(InterestProfile.newTopics) — recommend 잡의 hasWork가 그 칸을 읽는다(스펙 §5 "데몬 틱에서 조건을 보고").
 */
export const NEW_TOPIC_WINDOW_HOURS = 72;
export const NEW_TOPIC_MIN_CAPTURES = 3;
export const NEW_TOPIC_MAX_COS = 0.2;
const NEW_TOPIC_COMPARE_KINDS: readonly CentroidKind[] = ["anchor_task", "anchor_concept", "topic"];
/** 주제 라벨(topic이 없는 날짜 묶음) — 첫 이유 문장 앞 몇 자. */
const TOPIC_LABEL_CHARS = 24;
const PROFILE_ID = "default";

export type ProfileDeps = { embed: (text: string) => Promise<number[]> };

/** 원 척도 벡터들의 평균에서 mean을 뺀 centered 벡터. 벡터가 없으면 null. */
function centeredMean(vectors: number[][], mean: number[]): number[] | null {
  if (vectors.length === 0) return null;
  return meanOf(vectors).map((x, i) => x - (mean[i] ?? 0));
}

function vectorsOf(ids: Iterable<string>, paperVectors: Map<string, number[]>): { ids: string[]; vectors: number[][] } {
  const out: { ids: string[]; vectors: number[][] } = { ids: [], vectors: [] };
  for (const id of new Set(ids)) {
    const v = paperVectors.get(id);
    if (v) { out.ids.push(id); out.vectors.push(v); }
  }
  return out;
}

/** 대표 논문 — 후보 중 s2_id가 있고 인용 수가 가장 많은 논문(동률은 id 순 — 결정론). */
function mostCited(ids: readonly string[], meta: Map<string, { s2Id: string | null; citationCount: number | null }>): string | null {
  let best: string | null = null;
  let bestN = -1;
  for (const id of [...ids].sort()) {
    const m = meta.get(id);
    if (!m?.s2Id) continue;
    const n = m.citationCount ?? 0;
    if (n > bestN) { best = id; bestN = n; }
  }
  return best;
}

export async function buildInterestProfile(db: Db, now: Date, deps: ProfileDeps): Promise<InterestProfile> {
  const view = await loadPaperAnchors(db);
  const paperVectors = view.paperVectors;
  const mean = meanOf(paperVectors.values());
  const meta = new Map(
    (await db.select({ id: papers.id, s2Id: papers.s2Id, citationCount: papers.citationCount, createdAt: papers.createdAt, queueState: papers.queueState }).from(papers))
      .map((p) => [p.id, p] as const),
  );
  const centroids: Centroid[] = [];

  // ① 앵커 — position 순(view.inputs가 이미 그 순서). 재료 0인 앵커는 anchorCentroid가 null.
  for (const a of view.inputs) {
    const vector = anchorCentroid(a, paperVectors, mean);
    if (!vector) continue;
    const linked = vectorsOf(a.linkedPaperIds, paperVectors).ids;
    const kind: CentroidKind = a.kind === "task" ? "anchor_task" : "anchor_concept";
    centroids.push({ id: `anchor:${a.id}`, kind, label: a.name, vector, weight: ANCHOR_WEIGHT, paperIds: linked, seedPaperId: mostCited(linked, meta), at: null });
  }

  // ② 포착 주제 — 8주 창, 되돌린 행 제외, 최근 것부터(이유 문장을 잇는 순서 = 512토큰 절단에서 최근 것이 남는다).
  const caps = await db.select({ paperId: paperCaptures.paperId, why: paperCaptures.why, topic: paperCaptures.topic, capturedAt: paperCaptures.capturedAt })
    .from(paperCaptures)
    .where(and(isNull(paperCaptures.undoneAt), gte(paperCaptures.capturedAt, new Date(now.getTime() - TOPIC_WINDOW_DAYS * DAY_MS))))
    .orderBy(desc(paperCaptures.capturedAt));
  const groups = new Map<string, { topic: string | null; date: string; rows: typeof caps }>();
  for (const c of caps) {
    const topic = c.topic?.trim() ? c.topic.trim() : null;
    const date = fmtYmd(c.capturedAt);
    const key = topic ?? `date:${date}`;
    const g = groups.get(key) ?? { topic, date, rows: [] };
    g.rows.push(c);
    groups.set(key, g);
  }
  /** 주제 중심 id → 최근 72시간 안 포착 행 수(새 주제 판정 재료). */
  const recentCaptures = new Map<string, number>();
  const newTopicSince = now.getTime() - NEW_TOPIC_WINDOW_HOURS * 3_600_000;
  for (const [key, g] of groups) {
    const papersIn = vectorsOf(g.rows.flatMap((r) => (r.paperId ? [r.paperId] : [])), paperVectors);
    const paperMean = papersIn.vectors.length > 0 ? meanOf(papersIn.vectors) : null;
    const whys = g.rows.map((r) => r.why.trim()).filter((w) => w.length > 0);
    let whyVec: number[] | null = null;
    if (whys.length > 0) {
      try {
        const v = await deps.embed(whys.join("\n"));
        whyVec = paperMean && v.length !== paperMean.length ? null : v; // 차원이 다르면(모델 불일치) 섞지 않는다
      } catch { whyVec = null; } // 이유 임베딩 실패 = 논문 평균만(브리프 B)
    }
    const raw = paperMean && whyVec ? paperMean.map((x, i) => (x + whyVec![i]) / 2) : paperMean ?? whyVec;
    if (!raw) continue;
    const latest = g.rows[0].capturedAt; // desc 정렬 — 첫 행이 마지막 포착
    const ageDays = Math.max(0, (now.getTime() - latest.getTime()) / DAY_MS);
    const weight = topicWeight(g.rows.length, ageDays);
    const label = g.topic ?? (whys[0] ? (whys[0].length > TOPIC_LABEL_CHARS ? `${whys[0].slice(0, TOPIC_LABEL_CHARS)}…` : whys[0]) : `${g.date} 포착`);
    const seed = g.rows.find((r) => r.paperId && meta.get(r.paperId)?.s2Id)?.paperId ?? null;
    centroids.push({
      id: `topic:${key}`, kind: "topic", label, vector: raw.map((x, i) => x - (mean[i] ?? 0)), weight,
      paperIds: papersIn.ids, seedPaperId: seed, at: latest.toISOString(),
    });
    recentCaptures.set(`topic:${key}`, g.rows.filter((r) => r.capturedAt.getTime() >= newTopicSince).length);
  }

  // ③ 최근 서재 — 최근 4주 들어온 논문(경로 무관).
  const since = new Date(now.getTime() - RECENT_WINDOW_DAYS * DAY_MS);
  const recent = vectorsOf([...meta.values()].filter((p) => p.createdAt >= since).map((p) => p.id), paperVectors);
  const recentVec = centeredMean(recent.vectors, mean);
  if (recentVec) centroids.push({ id: "recent", kind: "recent", label: "최근 서재", vector: recentVec, weight: RECENT_WEIGHT, paperIds: recent.ids, seedPaperId: null, at: null });

  // ④ 행동 — 최근 4주 방문한 논문 · 최근 4주 하이라이트 · 읽기 큐(pinned·later).
  const [visits, hls] = await Promise.all([
    db.select({ id: entityVisits.entityId }).from(entityVisits)
      .where(and(eq(entityVisits.entityKind, "paper"), gte(entityVisits.lastVisitedAt, since))),
    db.select({ id: highlights.paperId }).from(highlights).where(gte(highlights.createdAt, since)),
  ]);
  const queued = [...meta.values()].filter((p) => p.queueState != null).map((p) => p.id);
  const behavior = vectorsOf([...visits.map((r) => r.id), ...hls.map((r) => r.id), ...queued], paperVectors);
  const behaviorVec = centeredMean(behavior.vectors, mean);
  if (behaviorVec) centroids.push({ id: "behavior", kind: "behavior", label: "최근 읽은 논문", vector: behaviorVec, weight: BEHAVIOR_WEIGHT, paperIds: behavior.ids, seedPaperId: null, at: null });

  return { computedAt: now.toISOString(), model: embedModelName(), mean, centroids, newTopics: newTopicsOf(centroids, recentCaptures) };
}

/** 순수 — 새 주제 판정(NEW_TOPIC_* 머리주석). recentCaptures = 주제 중심 id → 최근 72시간 안 포착 행 수. 관심 모델 순서 그대로. */
export function newTopicsOf(centroids: readonly Centroid[], recentCaptures: ReadonlyMap<string, number>): string[] {
  return centroids
    .filter((c) => c.kind === "topic" && (recentCaptures.get(c.id) ?? 0) >= NEW_TOPIC_MIN_CAPTURES)
    .filter((c) => centroids.every((o) => o === c || !NEW_TOPIC_COMPARE_KINDS.includes(o.kind) || centeredCosine(c.vector, o.vector) <= NEW_TOPIC_MAX_COS))
    .map((c) => c.id);
}

// ─── 점수 ─────────────────────────────────────────────────────────────────────────────────────────

export type InterestScore = { score: number; similarity: number; centroid: Centroid | null };

function centered(profile: InterestProfile, v: number[]): number[] {
  return v.map((x, i) => x - (profile.mean[i] ?? 0));
}

/** 스펙 §1 — 각 중심에 weight × max(0, centeredCos)의 **최대**. 동률은 앞 중심(앵커 → 주제 → 최근 → 행동 순 — 결정론). 중심이 없으면 0·null. */
export function scoreInterest(profile: InterestProfile, v: number[]): InterestScore {
  const cv = centered(profile, v);
  let best: InterestScore = { score: 0, similarity: 0, centroid: null };
  for (const c of profile.centroids) {
    const sim = centeredCosine(cv, c.vector);
    const s = c.weight * Math.max(0, sim);
    if (s > best.score) best = { score: s, similarity: sim, centroid: c };
  }
  return best;
}

/** 가중 전 코사인의 최대(문턱 척도 그대로) — kinds에 드는 중심만. */
function affinity(profile: InterestProfile, v: number[], kinds: readonly CentroidKind[]): { value: number; centroid: Centroid | null } {
  const cv = centered(profile, v);
  let best: { value: number; centroid: Centroid | null } = { value: 0, centroid: null };
  for (const c of profile.centroids) {
    if (!kinds.includes(c.kind)) continue;
    const sim = Math.max(0, centeredCosine(cv, c.vector));
    if (sim > best.value) best = { value: sim, centroid: c };
  }
  return best;
}

/** §5b 과제 축 — 앵커 태스크·포착 주제 중심과의 최대 코사인. */
export const TASK_KINDS: readonly CentroidKind[] = ["anchor_task", "topic"];
/** §5b 방법 축 — 개념 앵커·최근 서재 중심과의 최대 코사인("서재가 쓰는 방법"). */
export const METHOD_KINDS: readonly CentroidKind[] = ["anchor_concept", "recent"];
export const taskAffinity = (profile: InterestProfile, v: number[]) => affinity(profile, v, TASK_KINDS);
export const methodAffinity = (profile: InterestProfile, v: number[]) => affinity(profile, v, METHOD_KINDS);

/** 묶음에 남길 스냅숏 — 벡터를 뺀 중심·가중. focus = 주제 트리거 묶음이 순위에 쓴 중심 하나(2묶음 B — 그 밖엔 없다). */
export function profileSnapshot(p: InterestProfile, focus?: string): ProfileSnapshot {
  return {
    computedAt: p.computedAt,
    centroids: p.centroids.map((c) => ({ id: c.id, kind: c.kind, label: c.label, weight: c.weight, papers: c.paperIds.length })),
    ...(focus ? { focus } : {}),
  };
}

// ─── 캐시 ─────────────────────────────────────────────────────────────────────────────────────────

export async function saveInterestProfile(db: Db, p: InterestProfile): Promise<void> {
  const computedAt = new Date(p.computedAt);
  await db.insert(interestProfile).values({ id: PROFILE_ID, profile: p, computedAt })
    .onConflictDoUpdate({ target: interestProfile.id, set: { profile: p, computedAt } });
}

export async function loadInterestProfile(db: Db): Promise<InterestProfile | null> {
  const [row] = await db.select({ profile: interestProfile.profile }).from(interestProfile).where(eq(interestProfile.id, PROFILE_ID));
  return row?.profile ?? null;
}

/** 계산 + 저장 한 번(스포트라이트 회차 말단·recommend 잡). 반환은 저장한 프로필. */
export async function refreshInterestProfile(db: Db, now: Date, deps: ProfileDeps): Promise<InterestProfile> {
  const p = await buildInterestProfile(db, now, deps);
  await saveInterestProfile(db, p);
  return p;
}
