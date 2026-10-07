/**
 * 스포트라이트 선택(스펙 §4) — 순수. 난수는 주입한다(순환 배열 = 결정성).
 * - 덱: 첫 장 = 최고점(동점은 최근 → id) · 가중 비복원(가중치 = max(점수, 0.05), rng 한 번에 한 장) · 최대 8장
 * - 제약: 같은 대상 1장(풀지 않음 — 추첨 전에 대상별 최고점 1장으로 줄인다) · 같은 종류 연달아 금지 · 한 갈래 절반 초과 금지 — 모자라면 갈래 → 종류 순으로 푼다
 * - 목록은 따로 고르지 않는다 — 홈 목록 = 지금 도는 덱(SP9). byScore는 /spotlight 표도 쓰는 점수순 한 벌
 * - 장당 시간: clamp(6000, 2000 + 글자×1000/6, 12000)
 */
import { describe, it, expect } from "vitest";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { ScoredCard } from "@/spotlight/types";
import {
  DECK_MAX, DWELL_BASE_MS, DWELL_CHARS_PER_SEC, DWELL_MAX_MS, DWELL_MIN_MS, READING_DECK_MAX, WEIGHT_FLOOR,
  buildDeck, byScore, dwellMs,
} from "@/spotlight/select";

const T0 = new Date("2026-10-01T00:00:00Z");
const cyc = (xs: number[]) => { let i = 0; return () => xs[i++ % xs.length]; };
const ids = (cs: ScoredCard[]) => cs.map((c) => c.id);

function card(id: string, kind: KindId, score: number, over: Partial<ScoredCard> = {}): ScoredCard {
  return {
    id, key: `${kind}:${id}:x`, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: id,
    payload: { title: id, citedBy: 1 }, href: `/papers/${id}`, anchorKey: null, occurredAt: T0,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: score, status: "active",
    seenCount: 0, lastSeenAt: null, clickedAt: null, createdAt: T0, updatedAt: T0,
    live: { freshness: 1, seen: 1, pref: 1, novelty: 1 }, score, ...over,
  };
}

describe("상수", () => {
  it("덱·바닥·장당 시간 = 스펙 §4 · 읽을 거리 덱 6(한 바퀴 ≤ 72초, 종류 셋 × 2장)", () => {
    expect({ DECK_MAX, READING_DECK_MAX, WEIGHT_FLOOR, DWELL_MIN_MS, DWELL_MAX_MS, DWELL_BASE_MS, DWELL_CHARS_PER_SEC })
      .toEqual({ DECK_MAX: 8, READING_DECK_MAX: 6, WEIGHT_FLOOR: 0.05, DWELL_MIN_MS: 6000, DWELL_MAX_MS: 12000, DWELL_BASE_MS: 2000, DWELL_CHARS_PER_SEC: 6 });
  });
});

describe("buildDeck — 종류 균형(balance 'kind', 읽을 거리 덱)", () => {
  const reading: KindId[] = ["paper_claim", "paper_reception", "bench_contrast"];
  it("한 종류 ⌈max ÷ 3⌉장 상한 — 핵심 주장 6장이 상위권이어도 세 종류가 다 들고, 상한은 ②(연속 금지)보다 먼저 풀린다(갈래 균형과 같은 순서)", () => {
    const cards = [
      ...Array.from({ length: 6 }, (_, i) => card(`c${i}`, "paper_claim", 10 - i)),
      ...Array.from({ length: 3 }, (_, i) => card(`r${i}`, "paper_reception", 0.3 - i * 0.01)),
      ...Array.from({ length: 3 }, (_, i) => card(`b${i}`, "bench_contrast", 0.2 - i * 0.01)),
    ];
    const cap = Math.ceil(READING_DECK_MAX / reading.length);
    expect(cap).toBe(2);
    // rng 0 = 후보 중 최고점: c0 → r0 → c1 → r1 → (핵심 주장 상한) b0 → 여섯째는 남은 종류가 대결뿐인데 직전이 대결이라 ③을 풀고 c2
    expect(ids(buildDeck(cards, () => 0, READING_DECK_MAX, "kind"))).toEqual(["c0", "r0", "c1", "r1", "b0", "c2"]);
    for (const seq of [[0], [0.99], [0.5, 0.2, 0.8]]) {
      const deck = buildDeck(cards, cyc(seq), READING_DECK_MAX, "kind");
      expect(deck).toHaveLength(READING_DECK_MAX);
      expect(deck[0].id).toBe("c0");
      const perKind = new Map<string, number>();
      for (const c of deck) perKind.set(c.kind, (perKind.get(c.kind) ?? 0) + 1);
      expect(perKind.size).toBe(reading.length); // 세 종류 전부 — 갈래 균형(한 갈래뿐)이었다면 핵심 주장이 넷 이상 찬다
      expect(Math.max(...perKind.values())).toBeLessThanOrEqual(cap + 1); // 상한은 ③을 푼 한 장만큼 넘을 수 있다
      expect(deck.every((c, i) => i === 0 || c.kind !== deck[i - 1].kind)).toBe(true); // 같은 종류 연속 금지는 그대로
    }
    const perKindFamily = new Map<string, number>();
    for (const c of buildDeck(cards, () => 0, READING_DECK_MAX)) perKindFamily.set(c.kind, (perKindFamily.get(c.kind) ?? 0) + 1);
    expect(perKindFamily.get("paper_claim")).toBe(3); // 갈래 균형: c0 r0 c1 r1 c2 r2 — 대결은 한 장도 없다
    expect(perKindFamily.get("bench_contrast")).toBeUndefined();
  });
  it("다른 종류가 모자라면 상한을 풀고(③ 먼저) 그다음 연속 금지를 푼다 · 갈래 균형(기본)은 reading 한 갈래에서 아무 일도 하지 않는다", () => {
    const six = Array.from({ length: 6 }, (_, i) => card(`c${i}`, "paper_claim", 6 - i));
    const one = card("r0", "paper_reception", 0.1);
    expect(ids(buildDeck([...six, one], () => 0, READING_DECK_MAX, "kind"))).toEqual(["c0", "r0", "c1", "c2", "c3", "c4"]);
    // 기본(family) 균형은 한 갈래뿐이라 상한(3)이 ② 뒤에야 걸린다 — 이 입력에서는 결과가 같다(종류 상한의 차이는 아래 mixed)
    expect(ids(buildDeck([...six, one], () => 0, READING_DECK_MAX))).toEqual(["c0", "r0", "c1", "c2", "c3", "c4"]);
    const mixed = [card("c0", "paper_claim", 3), card("r0", "paper_reception", 2), card("b0", "bench_contrast", 1), card("c1", "paper_claim", 0.5), card("c2", "paper_claim", 0.4)];
    // 종류 상한 2: c0 r0 b0 c1까지 ①②③ 준수 → 남은 c2는 ③(상한)·②(연속) 둘 다 풀어야 든다
    expect(ids(buildDeck(mixed, () => 0, READING_DECK_MAX, "kind"))).toEqual(["c0", "r0", "b0", "c1", "c2"]);
    // 종류 상한이 갈래 균형과 갈리는 입력 — 여섯째 자리: 종류 상한은 셋째 핵심 주장(c2 0.4)을 막고 대결(b1 0.05)을 넣는다, 갈래 균형은 점수순 c2
    const strict = [
      card("c0", "paper_claim", 3), card("r0", "paper_reception", 2), card("b0", "bench_contrast", 1),
      card("c1", "paper_claim", 0.5), card("r1", "paper_reception", 0.45), card("c2", "paper_claim", 0.4), card("b1", "bench_contrast", 0.05),
    ];
    expect(ids(buildDeck(strict, () => 0, READING_DECK_MAX, "kind"))).toEqual(["c0", "r0", "b0", "c1", "r1", "b1"]);
    expect(ids(buildDeck(strict, () => 0, READING_DECK_MAX))).toEqual(["c0", "r0", "b0", "c1", "r1", "c2"]);
  });
});

describe("buildDeck", () => {
  it("후보 0장 → [] · 1장 → 그 한 장(rng를 부르지 않는다) · max 0 → []", () => {
    let calls = 0;
    const rng = () => { calls++; return 0; };
    expect(buildDeck([], rng)).toEqual([]);
    const one = card("a", "gap", 0.3);
    expect(buildDeck([one], rng)).toEqual([one]);
    expect(calls).toBe(0);
    expect(buildDeck([one], rng, 0)).toEqual([]);
  });

  it("첫 장 = 최고점 · 동점은 최근 것 · 그다음 id", () => {
    const a = card("a", "citation_surge", 0.5);
    const b = card("b", "citation_milestone", 0.9, { occurredAt: new Date(T0.getTime() - 86_400_000) });
    const c = card("c", "gap", 0.9);
    expect(ids(buildDeck([a, b, c], () => 0))).toEqual(["c", "b", "a"]);
    const d2 = card("d2", "why_note", 0.9);
    const d1 = card("d1", "highlight", 0.9);
    expect(buildDeck([d2, d1], () => 0)[0].id).toBe("d1");
  });

  it("가중 비복원 — 누적 가중치를 rng로 걷는다(rng 한 번에 한 장)", () => {
    const f = card("f", "concept_merge", 5);
    const x = card("x", "citation_surge", 0.3);
    const y = card("y", "gap", 0.1);
    // 둘째 장: 후보 [x 0.3, y 0.1], Σ 0.4 — rng 0.7 → r 0.28 < 0.3 → x · rng 0.8 → r 0.32 ≥ 0.3 → y
    expect(ids(buildDeck([f, x, y], () => 0.7))).toEqual(["f", "x", "y"]);
    expect(ids(buildDeck([f, x, y], () => 0.8))).toEqual(["f", "y", "x"]);
  });

  it("가중치 바닥 0.05 — 점수 0도 뽑힐 수 있다", () => {
    const f = card("f", "concept_merge", 1);
    const w = card("w", "citation_surge", 0.95);
    const z = card("z", "gap", 0);
    // 둘째 장: [w 0.95, z 0.05], Σ 1.0 — rng 0.99 → r 0.99 − 0.95 = 0.04 ≥ 0 → z
    expect(ids(buildDeck([f, w, z], () => 0.99))).toEqual(["f", "z", "w"]);
  });

  it("rng 호출 수 = 장수 − 1", () => {
    let calls = 0;
    const rng = () => { calls++; return 0.5; };
    const deck = buildDeck([
      card("a", "concept_merge", 0.9), card("b", "citation_surge", 0.7), card("c", "gap", 0.5), card("d", "why_note", 0.3),
    ], rng);
    expect(deck).toHaveLength(4);
    expect(calls).toBe(3);
  });

  it("결정성 — 같은 입력·같은 rng 수열 = 같은 덱, 입력 순서와 무관 · 입력을 바꾸지 않는다", () => {
    const many = [
      card("m1", "concept_merge", 0.9), card("m2", "citation_surge", 0.7), card("m3", "gap", 0.5),
      card("m4", "why_note", 0.4), card("m5", "citation_surge", 0.3), card("m6", "concept_rename", 0.2),
    ];
    const snapshot = ids(many);
    const seq = [0.3, 0.6, 0.1, 0.9, 0.5];
    const a = buildDeck(many, cyc(seq));
    expect(ids(buildDeck(many, cyc(seq)))).toEqual(ids(a));
    expect(ids(buildDeck([...many].reverse(), cyc(seq)))).toEqual(ids(a));
    expect(a).toHaveLength(6);
    expect(a[0].id).toBe("m1");
    expect(ids(many)).toEqual(snapshot);
  });

  it("같은 대상 1장 — 후보가 모자라도 풀지 않는다 · 서재 밖 대상은 카드마다 따로", () => {
    const a = card("a", "citation_surge", 0.9, { subjectId: "S" });
    const b = card("b", "citation_milestone", 0.5, { subjectId: "S" });
    const c = card("c", "gap", 0.1, { subjectId: "T" });
    expect(ids(buildDeck([a, b, c], () => 0))).toEqual(["a", "c"]);
    const e1 = card("e1", "gap", 0.9, { subjectKind: "external", subjectId: null });
    const e2 = card("e2", "unopened_hub", 0.5, { subjectKind: "external", subjectId: null });
    expect(ids(buildDeck([e1, e2], () => 0))).toEqual(["e1", "e2"]);
  });

  it("같은 대상 여러 장이면 최고점 1장만 후보가 된다(추첨 전 — 대상의 확률이 장수만큼 커지지 않게)", () => {
    const f = card("f", "concept_merge", 10, { subjectId: "F" });
    const s1 = card("s1", "citation_surge", 0.9, { subjectId: "S" });
    const s2 = card("s2", "citation_milestone", 0.5, { subjectId: "S" });
    const s3 = card("s3", "venue_rank", 0.3, { subjectId: "S" });
    // 줄이지 않으면 둘째 장 후보 [s1 0.9, s2 0.5, s3 0.3] — rng 0.99는 s3(최고점이 아닌 장)에 떨어진다
    for (const r of [0, 0.5, 0.99]) expect(ids(buildDeck([s3, f, s2, s1], () => r))).toEqual(["f", "s1"]);
    // 같은 대상의 최고점이 덱 전체의 최고점이면 그것이 첫 장이고, 나머지 같은 대상 카드는 후보가 아니다
    let calls = 0;
    expect(ids(buildDeck([s2, s1, s3], () => { calls++; return 0.99; }))).toEqual(["s1"]);
    expect(calls).toBe(0);
  });

  it("같은 종류 연달아 금지 — 피할 수 있으면 피하고, 못 피하면 푼다", () => {
    const a1 = card("a1", "citation_surge", 1.0);
    const a2 = card("a2", "citation_surge", 0.9);
    const b1 = card("b1", "citation_milestone", 0.1);
    expect(ids(buildDeck([a1, a2, b1], () => 0))).toEqual(["a1", "b1", "a2"]);
    const same = [card("s1", "gap", 0.9), card("s2", "gap", 0.8), card("s3", "gap", 0.7)];
    expect(ids(buildDeck(same, () => 0))).toEqual(["s1", "s2", "s3"]);
  });

  it("갈래 절반 초과 금지 — 먼저 푸는 제약(갈래 4장 상한 → 서재 카드가 끼어든 뒤 풀린다)", () => {
    const deck = buildDeck([
      card("w1", "citation_surge", 1.0), card("w2", "citation_milestone", 0.9), card("w3", "citation_surge", 0.8),
      card("w4", "citation_milestone", 0.7), card("w5", "citation_surge", 0.6), card("w6", "citation_milestone", 0.5),
      card("l1", "concept_merge", 0.02), card("l2", "concept_rename", 0.01),
    ], () => 0);
    // 4장째에서 world가 상한(4)에 닿는다 → l1·l2가 점수와 무관하게 들어온다 → 서재 후보가 다하면 갈래 제약을 풀고 w5·w6
    expect(ids(deck)).toEqual(["w1", "w2", "w3", "w4", "l1", "l2", "w5", "w6"]);
    expect(deck.slice(0, 6).filter((c) => c.family === "world")).toHaveLength(4);
  });

  it("푸는 순서 — 갈래 상한을 종류 연속보다 먼저 푼다(world 4장 · 직전 concept_merge · 남은 후보 {world surge, library merge})", () => {
    const deck = buildDeck([
      card("A", "citation_surge", 100), card("B", "concept_rename", 90), card("C", "citation_milestone", 80),
      card("D", "concept_merge", 70), card("E", "venue_rank", 60), card("F", "author_profile", 50),
      card("G", "concept_merge", 45),
      card("I", "concept_merge", 35), // 서재 · 직전과 같은 종류 — 점수는 H보다 높다
      card("H", "citation_surge", 30), // 바깥 · 갈래 상한(4)에 걸림
    ], () => 0);
    // 7장째까지: A B C D E F(world 4장째) G(concept_merge) — 8장째 후보 {H, I}는 ①②③을 모두 지키는 것이 없다.
    // ③(갈래)을 먼저 풀면 ②를 지키는 H · ②를 먼저 풀거나 둘 다 풀면 점수가 높은 I
    expect(ids(deck)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H"]);
    expect(deck.filter((c) => c.family === "world")).toHaveLength(5);
  });

  it("rng = () => 1 — 누적 걷기가 끝까지 가면 마지막 후보(가장 낮은 점수)로 떨어진다", () => {
    const deck = buildDeck([card("a", "concept_merge", 4), card("b", "citation_surge", 3), card("c", "gap", 2), card("d", "why_note", 1)], () => 1);
    // 둘째 장 후보 [b 3, c 2, d 1] Σ 6 — r = 6에서 3·2·1을 빼면 0(< 0 아님) → 마지막 d · 셋째 [b, c] → c · 넷째 b
    expect(ids(deck)).toEqual(["a", "d", "c", "b"]);
  });

  it("갈래 상한 — 한 갈래에 6장이 몰려도 8장 덱에서 그 갈래는 4장 이하(다른 갈래 후보가 충분할 때)", () => {
    const world: KindId[] = ["citation_surge", "citation_milestone", "venue_rank", "author_profile"];
    const others: KindId[] = ["concept_merge", "gap", "why_note", "concept_rename"];
    const cards = [
      ...Array.from({ length: 6 }, (_, i) => card(`w${i}`, world[i % 4], 10 - i)),        // 점수 10~5 — 상위권 독차지
      ...Array.from({ length: 4 }, (_, i) => card(`o${i}`, others[i], 0.1 - i * 0.01)),  // 점수 0.1 이하
    ];
    for (const seq of [[0], [0.99], [0.5, 0.2, 0.8], [0.3, 0.6, 0.1, 0.9, 0.5]]) {
      const deck = buildDeck(cards, cyc(seq));
      expect(deck).toHaveLength(DECK_MAX);
      expect(deck.filter((c) => c.family === "world").length).toBeLessThanOrEqual(DECK_MAX / 2);
    }
  });

  it("최대 8장 · max 인자 · 피할 수 있으면 종류 연속·갈래 초과가 없다", () => {
    const kinds: KindId[] = ["concept_merge", "citation_surge", "gap", "why_note", "concept_rename", "citation_milestone"];
    const twelve = Array.from({ length: 12 }, (_, i) => card(`k${String(i).padStart(2, "0")}`, kinds[i % 6], 1 - i * 0.05));
    const deck = buildDeck(twelve, cyc([0.5, 0.2, 0.8]));
    expect(deck).toHaveLength(DECK_MAX);
    expect(deck[0].id).toBe("k00");
    expect(deck.every((c, i) => i === 0 || c.kind !== deck[i - 1].kind)).toBe(true);
    const perFamily = new Map<string, number>();
    for (const c of deck) perFamily.set(c.family, (perFamily.get(c.family) ?? 0) + 1);
    expect(Math.max(...perFamily.values())).toBeLessThanOrEqual(DECK_MAX / 2);
    const three = buildDeck(twelve, cyc([0.5]), 3);
    expect(three).toHaveLength(3);
    expect(three[0].id).toBe("k00");
  });
});

describe("byScore — 점수순 한 벌(덱 첫 장·/spotlight 표)", () => {
  it("점수 내림 → 최근 것 → id(코드유닛) · 입력을 바꾸지 않는 비교자", () => {
    const old = card("old", "gap", 0.5, { occurredAt: new Date(T0.getTime() - 86_400_000) });
    const nb = card("nb", "gap", 0.5);
    const na = card("na", "gap", 0.5);
    const top = card("top", "gap", 0.9);
    expect(ids([old, nb, na, top].sort(byScore))).toEqual(["top", "na", "nb", "old"]);
  });
});

describe("dwellMs", () => {
  it("clamp(6000, 2000 + 글자×1000/6, 12000) · 반올림 · 비정상 입력은 0자", () => {
    const cases: [number, number][] = [
      [0, 6000], [24, 6000], [25, 6167], [30, 7000], [36, 8000], [60, 12000], [61, 12000], [500, 12000],
      [-5, 6000], [Number.NaN, 6000],
    ];
    for (const [chars, ms] of cases) expect(dwellMs(chars)).toBe(ms);
  });
});
