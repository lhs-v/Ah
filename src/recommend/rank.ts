/**
 * 순위와 묶음(2026-10-21 추천 스펙 §3·§5b · 브리프 D) — **순수**(DB·네트워크 0). 입력 = 관심 모델 + 후보(임베딩 포함), 출력 = 묶음 5편.
 *
 * 점수: score = interest × (0.5 + 0.5·pct(structural)) — 관심이 주, 구조가 보조(pct = 풀 안 백분위). 초록 없이 제목만 임베딩한 후보는
 * interest 0.8배(스펙 §2). 빈 프로필(중심 0)이면 구조 점수만(score = 0.5 + 0.5·pct(structural)) — 이유 "관심 모델 없음 · 서재 N편이 인용".
 *
 * 자리 3 + 1 + 1(§5b):
 *   활용(exploit) 3        score 상위(점수 0은 뽑지 않는다 — 관심과 무관한 편을 "가까움"으로 부르지 않는다)
 *   같은 과제·다른 방법 1  taskAffinity ≥ 0.15 ∧ methodAffinity ≤ taskAffinity × 0.5 중 taskAffinity × (0.5 + 0.5·pct(velocity)) 최대 —
 *                          LLM이 "서재와 다른 접근"이라 답한 후보(llm_hint.otherApproach — 2묶음 A)는 ×1.5, 이유 문장에 그 접근 한 줄 + "(LLM)"
 *   흐름(momentum) 1       최근 2년(올해·작년) ∧ interest ≥ 0.1 중 velocity 최대
 *   자리를 못 채우면 활용 다음 순위로 메운다(slot = exploit, components.slotFallback = 원래 자리).
 * 다양성: 같은 중심(centroidId) 최대 2 · 같은 1저자 최대 1 — 묶음 전체에 걸쳐.
 * 인용 속도 velocity(주당): 앞 관측(prev)이 있으면 (citation_count − prev) / 두 관측 사이 주 수, 없으면 citation_count / max(1, 연수) / 연당 주 수
 * (브리프의 "citation_count / max(1, 연수)"를 주 단위로 맞췄다 — 두 갈래가 한 풀에서 백분위로 섞이므로 단위가 같아야 한다).
 *
 * 이유 한 줄(결정론 템플릿 — LLM 없음, 숫자는 소수 둘째): 활용 "앵커 '…'와 가까움(0.42) · 서재 3편이 인용" / 주제 "대화 '…'(10-20)와 가까움(0.38) ·
 * 서재 2편을 인용" / 다른 방법 "같은 과제(앵커 '…')지만 서재의 방법과 멂 · 인용 속도 상위" / 흐름 "분야에서 인용이 빨리 느는 논문(주 +12) · 관심 유사 0.21".
 * 가까움의 숫자는 가중 전 코사인(similarity)이다 — 가중(주제는 1을 넘는다)이 섞이면 같은 0.4가 중심마다 다른 뜻이 된다.
 */
import { fmtDate } from "@/app/format-time";
import { methodAffinity, scoreInterest, taskAffinity } from "./profile";
import type { CandidateSources, Centroid, InterestProfile, LlmHint, PickComponents } from "./types";
import type { RecommendSlot } from "./vocab";

export type RankCandidate = {
  s2Id: string;
  arxivId: string | null;
  title: string | null;
  year: number | null;
  citationCount: number | null;
  prevCitationCount: number | null;
  countedAt: Date | null;
  prevCountedAt: Date | null;
  sources: CandidateSources;
  structural: number;
  embedding: number[] | null;
  titleOnly: boolean;
  firstAuthor: string | null;
  /** LLM 가점(2묶음 A — llm-hint.ts). 다른 방법 자리에서 otherApproach면 ×LLM_HINT_FACTOR + 이유에 approach. 없으면 가점 없음. */
  llmHint?: LlmHint | null;
  /** 공개 PDF(0071) — 순위는 읽지 않고 묶음 행에 복사만 한다(arXiv 없는 편의 수집 경로). */
  openAccessPdfUrl?: string | null;
};

export type RankedPick = {
  candidate: RankCandidate;
  position: number;
  slot: RecommendSlot;
  score: number;
  components: PickComponents;
  reason: string;
};

export type SlotCounts = { exploit: number; otherMethod: number; momentum: number };
export const DEFAULT_SLOTS: SlotCounts = { exploit: 3, otherMethod: 1, momentum: 1 };
/** maxPerCentroid — 같은 중심 상한 덮어쓰기(2묶음 B 주제 트리거 회차: 중심이 하나뿐이라 기본 2면 3편을 못 채운다). */
export type RankOpts = { now: Date; slots?: SlotCounts; tz?: string; maxPerCentroid?: number };

/** §5b 문턱 — 과제 축 하한 · 방법 축 상한 비율 · 흐름의 관심 하한 · 최근 연수. */
export const OTHER_TASK_MIN = 0.15;
export const OTHER_METHOD_RATIO = 0.5;
export const MOMENTUM_INTEREST_MIN = 0.1;
export const MOMENTUM_RECENT_YEARS = 2;
/** 다양성 — 같은 중심 · 같은 1저자 상한. */
export const MAX_PER_CENTROID = 2;
export const MAX_PER_AUTHOR = 1;
/** 제목만 임베딩한 후보의 관심 배수(스펙 §2). */
export const TITLE_ONLY_FACTOR = 0.8;
/** LLM이 "서재와 다른 접근"이라 답한 후보의 다른 방법 자리 가점(스펙 §5b "×1.5 — 판정은 가점이지 단독 선정이 아니다"). */
export const LLM_HINT_FACTOR = 1.5;

const WEEK_MS = 7 * 86_400_000;
const WEEKS_PER_YEAR = 365.25 / 7;

/** 두 관측으로 속도를 재려면 이만큼은 떨어져 있어야 한다(일). 2026-10-21 실사고: 1묶음 회차(02:03)와 2묶음 회차(03:47) 사이 1.7시간에
 *  인용 수가 1,037 → 1,160으로 뛰었는데(앞 값은 참고문헌 표의 묵은 값, 뒤 값은 S2 일괄 조회의 현재 값 — 원천이 다르다) 0.01주로 나눠
 *  "주 +11,910"이 흐름 자리를 차지했다. 6일 미만이면 두 관측을 믿지 않고 연평균 근사로 돌아간다. */
export const MIN_VELOCITY_INTERVAL_DAYS = 6;

/** 인용 속도(주당). 앞 관측이 MIN_VELOCITY_INTERVAL_DAYS 이상 떨어져 있으면 두 관측의 차 / 주 수, 아니면 연평균을 주로 환산.
 *  인용 수가 없거나 연도도 없으면 null. */
export function velocityOf(c: Pick<RankCandidate, "citationCount" | "prevCitationCount" | "countedAt" | "prevCountedAt" | "year">, now: Date): number | null {
  if (c.citationCount == null) return null;
  if (c.prevCitationCount != null && c.prevCountedAt && c.countedAt
    && c.countedAt.getTime() - c.prevCountedAt.getTime() >= MIN_VELOCITY_INTERVAL_DAYS * 86_400_000) {
    const weeks = (c.countedAt.getTime() - c.prevCountedAt.getTime()) / WEEK_MS;
    return (c.citationCount - c.prevCitationCount) / weeks;
  }
  if (c.year == null) return null;
  const years = Math.max(1, now.getUTCFullYear() - c.year);
  return c.citationCount / years / WEEKS_PER_YEAR;
}

/** 풀 안 백분위 — x보다 작은 값의 비율(0~1, 최댓값 = 1). 값이 하나뿐이면 1. null은 0. */
export function percentile(sorted: readonly number[], x: number | null): number {
  if (x == null) return 0;
  if (sorted.length <= 1) return 1;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < x) lo = mid + 1; else hi = mid; }
  return lo / (sorted.length - 1);
}

const f2 = (x: number) => x.toFixed(2);
/** 속도 표기 — 소수 둘째에서 반올림하고 뒤 0은 버린다("12"·"0.43"). */
const fv = (x: number) => String(Math.round(x * 100) / 100);

function evidence(s: CandidateSources): string | null {
  if (s.citers > 0) return `서재 ${s.citers}편이 인용`;
  if (s.citedBy > 0) return `서재 ${s.citedBy}편을 인용`;
  if (s.kinds.includes("s2rec")) return "S2 추천";
  return null;
}

/** 중심 이름 — 이유 문구의 주어. */
function centroidRef(c: Centroid, tz?: string): string {
  if (c.kind === "anchor_task" || c.kind === "anchor_concept") return `앵커 '${c.label}'`;
  if (c.kind === "topic") return `대화 '${c.label}'${c.at ? `(${fmtDate(new Date(c.at), tz)})` : ""}`;
  if (c.kind === "recent") return "최근 서재";
  return "최근 읽은 논문";
}

const join = (...parts: (string | null)[]) => parts.filter((p): p is string => p != null && p !== "").join(" · ");

type Scored = {
  c: RankCandidate;
  interest: number;
  similarity: number;
  centroid: Centroid | null;
  task: { value: number; centroid: Centroid | null };
  method: { value: number; centroid: Centroid | null };
  velocity: number | null;
  pctS: number;
  pctV: number;
  score: number;
};

export function rankCandidates(profile: InterestProfile, candidates: readonly RankCandidate[], opts: RankOpts): RankedPick[] {
  const slots = opts.slots ?? DEFAULT_SLOTS;
  const empty = profile.centroids.length === 0;
  const pool = candidates.filter((c) => c.title != null && c.title.trim() !== "" && (empty || (c.embedding != null && c.embedding.length > 0)));
  const structurals = pool.map((c) => c.structural).sort((a, b) => a - b);
  const velocities = pool.map((c) => velocityOf(c, opts.now));
  const vSorted = velocities.filter((v): v is number => v != null).sort((a, b) => a - b);

  const scored: Scored[] = pool.map((c, i) => {
    const s = c.embedding && !empty ? scoreInterest(profile, c.embedding) : { score: 0, similarity: 0, centroid: null };
    const interest = s.score * (c.titleOnly ? TITLE_ONLY_FACTOR : 1);
    const pctS = percentile(structurals, c.structural);
    const velocity = velocities[i];
    return {
      c, interest, similarity: s.similarity, centroid: s.centroid,
      task: c.embedding && !empty ? taskAffinity(profile, c.embedding) : { value: 0, centroid: null },
      method: c.embedding && !empty ? methodAffinity(profile, c.embedding) : { value: 0, centroid: null },
      velocity, pctS, pctV: percentile(vSorted, velocity),
      score: empty ? 0.5 + 0.5 * pctS : interest * (0.5 + 0.5 * pctS),
    };
  });
  const byScore = [...scored].sort((a, b) => b.score - a.score || (a.c.s2Id < b.c.s2Id ? -1 : a.c.s2Id > b.c.s2Id ? 1 : 0));

  // 다양성 장부 — 묶음 전체에 걸쳐 센다.
  const picked = new Set<string>();
  const perCentroid = new Map<string, number>();
  const perAuthor = new Map<string, number>();
  const maxPerCentroid = opts.maxPerCentroid ?? MAX_PER_CENTROID;
  const fits = (s: Scored, centroidId: string | null) =>
    !picked.has(s.c.s2Id)
    && (centroidId == null || (perCentroid.get(centroidId) ?? 0) < maxPerCentroid)
    && (s.c.firstAuthor == null || (perAuthor.get(s.c.firstAuthor) ?? 0) < MAX_PER_AUTHOR);
  const take = (s: Scored, centroidId: string | null) => {
    picked.add(s.c.s2Id);
    if (centroidId != null) perCentroid.set(centroidId, (perCentroid.get(centroidId) ?? 0) + 1);
    if (s.c.firstAuthor != null) perAuthor.set(s.c.firstAuthor, (perAuthor.get(s.c.firstAuthor) ?? 0) + 1);
  };

  const components = (s: Scored, centroid: Centroid | null, slotFallback?: PickComponents["slotFallback"]): PickComponents => ({
    interest: s.interest, similarity: s.similarity, structural: s.c.structural, velocity: s.velocity,
    centroidId: centroid?.id ?? null, centroidLabel: centroid?.label ?? null, centroidKind: centroid?.kind ?? null,
    sources: s.c.sources, taskAffinity: s.task.value, methodAffinity: s.method.value, titleOnly: s.c.titleOnly,
    pctStructural: s.pctS, pctVelocity: s.pctV,
    ...(slotFallback ? { slotFallback } : {}),
  });
  const exploitReason = (s: Scored) =>
    empty || !s.centroid ? join("관심 모델 없음", evidence(s.c.sources)) : join(`${centroidRef(s.centroid, opts.tz)}와 가까움(${f2(s.similarity)})`, evidence(s.c.sources));

  const out: Omit<RankedPick, "position">[] = [];
  /** 활용 다음 순위 하나(점수 > 0 — 빈 프로필은 구조 점수라 늘 양수). */
  const nextExploit = (): Scored | null => byScore.find((s) => s.score > 0 && fits(s, s.centroid?.id ?? null)) ?? null;
  const pushExploit = (s: Scored, slotFallback?: PickComponents["slotFallback"]) => {
    take(s, s.centroid?.id ?? null);
    out.push({ candidate: s.c, slot: "exploit", score: s.score, components: components(s, s.centroid, slotFallback), reason: exploitReason(s) });
  };

  // ① 활용
  for (let k = 0; k < slots.exploit; k++) {
    const s = nextExploit();
    if (!s) break;
    pushExploit(s);
  }
  // ② 같은 과제·다른 방법
  const special: { slot: Exclude<RecommendSlot, "exploit">; n: number }[] = [
    { slot: "other_method", n: slots.otherMethod },
    { slot: "momentum", n: slots.momentum },
  ];
  const unfilled: Exclude<RecommendSlot, "exploit">[] = [];
  for (const { slot, n } of special) {
    for (let k = 0; k < n; k++) {
      let best: { s: Scored; key: number } | null = null;
      for (const s of scored) {
        if (empty) break;
        if (slot === "other_method") {
          if (!(s.task.value >= OTHER_TASK_MIN && s.method.value <= s.task.value * OTHER_METHOD_RATIO)) continue;
          if (!fits(s, s.task.centroid?.id ?? null)) continue;
          const key = s.task.value * (0.5 + 0.5 * s.pctV) * (s.c.llmHint?.otherApproach ? LLM_HINT_FACTOR : 1);
          if (!best || key > best.key || (key === best.key && s.c.s2Id < best.s.c.s2Id)) best = { s, key };
        } else {
          if (s.c.year == null || s.c.year < opts.now.getUTCFullYear() - (MOMENTUM_RECENT_YEARS - 1)) continue;
          if (s.interest < MOMENTUM_INTEREST_MIN || s.velocity == null) continue;
          if (!fits(s, s.centroid?.id ?? null)) continue;
          if (!best || s.velocity > best.key || (s.velocity === best.key && s.c.s2Id < best.s.c.s2Id)) best = { s, key: s.velocity };
        }
      }
      if (best) {
        const s = best.s;
        if (slot === "other_method") {
          const tc = s.task.centroid!;
          take(s, tc.id);
          const approach = s.c.llmHint?.otherApproach ? s.c.llmHint.approach : null;
          out.push({
            candidate: s.c, slot, score: best.key, components: { ...components(s, tc), ...(approach ? { llmApproach: approach } : {}) },
            reason: approach
              ? `같은 과제(${centroidRef(tc, opts.tz)})지만 서재의 방법과 멂 · ${approach}(LLM) · 인용 속도 상위`
              : `같은 과제(${centroidRef(tc, opts.tz)})지만 서재의 방법과 멂 · 인용 속도 상위`,
          });
        } else {
          take(s, s.centroid?.id ?? null);
          out.push({
            candidate: s.c, slot, score: best.key, components: components(s, s.centroid),
            reason: `분야에서 인용이 빨리 느는 논문(주 +${fv(s.velocity!)}) · 관심 유사 ${f2(s.similarity)}`,
          });
        }
        continue;
      }
      unfilled.push(slot);
    }
  }
  // ③ 못 채운 자리 → 활용 다음 순위로. 특수 자리를 **먼저 다 고른 뒤** 메운다 — 앞 자리의 대체가 뒤 자리의 후보를 가로채지 않게.
  for (const slot of unfilled) {
    const s = nextExploit();
    if (s) pushExploit(s, slot);
  }
  return out.map((p, position) => ({ ...p, position }));
}
