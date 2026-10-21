/**
 * 스포트라이트 점수(스펙 §3 "요인" 두 표) — 순수 함수 경계.
 * - 기록 0이면 개인 요인 전부 1.0(SP5) · 반감기 지점 = 0.5 · 범위 clamp
 * - 크기 = 종류별 중앙값 대비 로그 척도(1 + 0.5·log₂((raw+1)/(median+1)), 0.6~1.6) · 단독 종류는 1.0
 * - 발견 갈래: 신선도 1.0 · 본 횟수 14일 원복 · 안 가본 곳 ×1.15(다른 갈래는 1.0)
 * - 종류별 예외(R4·R27): why_note·highlight는 반감기 null(감쇠·만료 없음) · 원복 주기 highlight 7일 · why_note 14일
 */
import { describe, it, expect } from "vitest";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { Card, CardDraft } from "@/spotlight/types";
import {
  CLICKED_FACTOR, DISTANCE_MAX, DISTANCE_W_ANCHOR, DISTANCE_W_FLAGGED, DISTANCE_W_HIGHLIGHT, DISTANCE_W_VISIT,
  EXPIRE_FRESHNESS, MAGNITUDE_LOG_SLOPE, MAGNITUDE_RANGE, NOVELTY_BOOST, PREF_LESS, PREF_MORE, PREF_RANGE,
  RARITY_MIN, SEEN_DECAY, SEEN_RECOVER_DAYS, VERIFY_MAX,
  distanceFactor, freshness, halfLifeOf, isExpired, magnitudeFactor, nextPref, noveltyFactor, rarityFactor, scoreDrafts,
  scoreLive, seenFactor, seenRecoverDaysOf,
} from "@/spotlight/score";

const NOW = new Date("2026-10-02T00:00:00Z");
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);
const NO_SIG = { isAnchorEntity: false, visits: 0, flaggedPaper: false, hasHighlight: false };

function draft(key: string, kind: KindId, magnitudeRaw: number, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind, subjectKind: "paper", subjectId: key, payload: { title: key, citedInLibrary: 1, citations: null }, href: `/papers/${key}`,
    anchorKey: null, occurredAt: NOW, magnitudeRaw, verify: 1, paperIds: [], actor: "llm", subjectAlive: true, ...over,
  };
}
function card(kind: KindId, over: Partial<Card> = {}): Card {
  return {
    id: "c1", key: `${kind}:s1:x`, kind, family: KIND_META[kind].family, subjectKind: "paper", subjectId: "s1",
    payload: { title: "t", citedInLibrary: 1, citations: null }, href: "/papers/s1", anchorKey: null, occurredAt: NOW,
    factors: { kind: KIND_META[kind].base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.8, status: "active",
    seenCount: 0, lastSeenAt: null, clickedAt: null, createdAt: NOW, updatedAt: NOW, ...over,
  };
}

describe("상수 — 스펙 §3 · Global Constraints 값", () => {
  it("요인 범위·감쇠·조절·만료", () => {
    expect({
      MAGNITUDE_RANGE: [...MAGNITUDE_RANGE], MAGNITUDE_LOG_SLOPE, RARITY_MIN, DISTANCE_MAX, VERIFY_MAX,
      DISTANCE_W_ANCHOR, DISTANCE_W_VISIT, DISTANCE_W_FLAGGED, DISTANCE_W_HIGHLIGHT,
      SEEN_DECAY, CLICKED_FACTOR, SEEN_RECOVER_DAYS, PREF_RANGE: [...PREF_RANGE], PREF_LESS, PREF_MORE, NOVELTY_BOOST, EXPIRE_FRESHNESS,
    }).toEqual({
      MAGNITUDE_RANGE: [0.6, 1.6], MAGNITUDE_LOG_SLOPE: 0.5, RARITY_MIN: 0.4, DISTANCE_MAX: 1.5, VERIFY_MAX: 1.2,
      DISTANCE_W_ANCHOR: 0.4, DISTANCE_W_VISIT: 0.1, DISTANCE_W_FLAGGED: 0.2, DISTANCE_W_HIGHLIGHT: 0.1,
      SEEN_DECAY: 0.5, CLICKED_FACTOR: 0.2, SEEN_RECOVER_DAYS: 14, PREF_RANGE: [0.25, 2], PREF_LESS: 0.5, PREF_MORE: 1.5,
      NOVELTY_BOOST: 1.15, EXPIRE_FRESHNESS: 0.02,
    });
  });
});

describe("종류별 반감기·원복 주기(R4·R27)", () => {
  it("halfLifeOf — 종류 예외(null 포함)가 갈래 값보다 앞선다", () => {
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, halfLifeOf(k)]))).toEqual({
      concept_merge: 5, concept_rename: 5, concept_new: 5, definition_change: 5, author_corrected: 5, institution_change: 5,
      citation_verified: 5,
      citation_surge: 3, citation_milestone: 3, venue_rank: 3, author_profile: 3,
      unopened_hub: null, author_move: null, anchor_bridge: null, weekly_pick: null, // 이번 주 추천(2026-10-21 — 옛 gap 자리)
      why_note: null, highlight: null, // 갈래 mine(7)이 아니라 종류 예외 null — `??`였다면 7로 떨어진다
      captured_from_chat: 7, // 대화 포착은 종류 칸이 없어 갈래 값 mine 7(2026-10-19 사용자 결정)
      // 읽을 거리 8종 — 내용은 늙지 않는다
      paper_claim: null, note_background: null, note_problems: null, note_limitations: null, note_use_cases: null, paper_reception: null,
      author_intro: null, concept_definition: null,
    });
  });

  it("seenRecoverDaysOf — 종류 예외 · 없으면 발견 갈래 14 · 그 밖 null", () => {
    expect(Object.fromEntries(KIND_IDS.map((k) => [k, seenRecoverDaysOf(k)]))).toEqual({
      concept_merge: null, concept_rename: null, concept_new: null, definition_change: null, author_corrected: null, institution_change: null,
      citation_verified: null,
      citation_surge: null, citation_milestone: null, venue_rank: null, author_profile: null,
      unopened_hub: 14, author_move: 14, anchor_bridge: 14, weekly_pick: 7, // 이번 주 추천 — 주 단위 묶음의 리듬
      why_note: 14, highlight: 7, captured_from_chat: 14,
      // 한 번 본 내용은 한 달 뒤 다시
      paper_claim: 30, note_background: 30, note_problems: 30, note_limitations: 30, note_use_cases: 30, paper_reception: 30,
      author_intro: 30, concept_definition: 30,
    });
  });
});

describe("기본 점수 요인", () => {
  it("magnitudeFactor — 중앙값이면 1.0 · 로그 척도 · 0.6~1.6 clamp · 비정상 입력은 1.0", () => {
    expect(magnitudeFactor(3, 3)).toBe(1);
    expect(magnitudeFactor(0, 0)).toBe(1);
    expect(magnitudeFactor(3, 1)).toBeCloseTo(1.5, 10);     // (4/2) → +0.5
    expect(magnitudeFactor(2, 3)).toBeCloseTo(0.79248, 4);  // 1 + 0.5·log₂(3/4)
    expect(magnitudeFactor(7, 1)).toBe(1.6);                // 1 + 0.5·2 = 2 → 상한
    expect(magnitudeFactor(0, 3)).toBe(0.6);                // 1 + 0.5·(−2) = 0 → 하한
    expect(magnitudeFactor(1, 0)).toBeCloseTo(1.5, 10);     // 중앙값 0(R5)도 +1 평활로 유한: 1 + 0.5·log₂(2/1)
    expect(magnitudeFactor(0, 1)).toBe(0.6);                // 원값 0(R5): 1 + 0.5·log₂(1/2) = 0.5 → 하한
    expect(magnitudeFactor(-5, 0)).toBe(1);                 // 음수 원값은 0으로
    expect(magnitudeFactor(Number.NaN, 3)).toBe(1);
  });

  it("rarityFactor — 1/√n, 바닥 0.4", () => {
    expect(rarityFactor(0)).toBe(1);
    expect(rarityFactor(1)).toBe(1);
    expect(rarityFactor(4)).toBe(0.5);
    expect(rarityFactor(6)).toBeCloseTo(0.40825, 4);
    expect(rarityFactor(9)).toBe(0.4);
    expect(rarityFactor(100)).toBe(0.4);
  });

  it("희소 예외(kinds.ts rarityExempt) — 대화 포착은 같은 종류가 몇 장이어도 rarity 1(2026-10-20: 한 대화 6편이 1/√6로 깎여 홈 목록 0장)", () => {
    expect(KIND_META.captured_from_chat.rarityExempt).toBe(true);
    expect(KIND_IDS.filter((k) => KIND_META[k].rarityExempt)).toEqual(["captured_from_chat"]);
    const out = scoreDrafts(
      [draft("c1", "captured_from_chat", 1), draft("c2", "captured_from_chat", 1), draft("c3", "captured_from_chat", 2),
       draft("m1", "concept_merge", 1), draft("m2", "concept_merge", 1)],
      () => NO_SIG,
    );
    expect(out.filter((o) => o.kind === "captured_from_chat").map((o) => o.factors.rarity)).toEqual([1, 1, 1]);
    expect(out.filter((o) => o.kind === "concept_merge").map((o) => o.factors.rarity)).toEqual([1 / Math.sqrt(2), 1 / Math.sqrt(2)]);
  });

  it("distanceFactor — 기록 0 = 1.0 · 가산 · 1.5 상한", () => {
    expect(distanceFactor(NO_SIG)).toBe(1);
    expect(distanceFactor({ ...NO_SIG, isAnchorEntity: true })).toBeCloseTo(1.4, 10);
    expect(distanceFactor({ ...NO_SIG, visits: 1 })).toBeCloseTo(1.1, 10);
    expect(distanceFactor({ ...NO_SIG, visits: 3 })).toBeCloseTo(1.2, 10);
    expect(distanceFactor({ ...NO_SIG, flaggedPaper: true })).toBeCloseTo(1.2, 10);
    expect(distanceFactor({ ...NO_SIG, hasHighlight: true })).toBeCloseTo(1.1, 10);
    expect(distanceFactor({ ...NO_SIG, isAnchorEntity: true, flaggedPaper: true })).toBe(1.5);
    expect(distanceFactor({ isAnchorEntity: true, visits: 100, flaggedPaper: true, hasHighlight: true })).toBe(1.5);
  });

  it("scoreDrafts — 종류별 중앙값·장수 · 단독 종류는 크기 1.0 · 확인 가치 clamp · 입력 순서·칸 보존", () => {
    let calls = 0;
    const sig = (d: CardDraft) => { calls++; return d.key === "a3" ? { ...NO_SIG, isAnchorEntity: true } : NO_SIG; };
    const out = scoreDrafts([
      draft("a1", "concept_merge", 1), draft("a2", "concept_merge", 3), draft("a3", "concept_merge", 7),
      draft("g", "unopened_hub", 25, { verify: 1.3 }), draft("h", "concept_rename", 2, { verify: 0.9 }),
    ], sig);
    expect(calls).toBe(5);
    expect(out.map((o) => o.key)).toEqual(["a1", "a2", "a3", "g", "h"]);
    const r3 = 1 / Math.sqrt(3);
    // concept_merge 3장 — 중앙값 3: raw 1 → 1+0.5·log₂(2/4)=0.5 → 하한 0.6 · raw 3 → 1.0 · raw 7 → 1+0.5·log₂(8/4)=1.5
    expect(out[0].factors.magnitude).toBe(0.6);
    expect(out[0].factors.rarity).toBeCloseTo(r3, 10);
    expect(out[0].baseScore).toBeCloseTo(1.0 * 0.6 * r3, 10);
    expect(out[1].factors.magnitude).toBe(1);
    expect(out[1].baseScore).toBeCloseTo(r3, 10);
    expect(out[2].factors.magnitude).toBeCloseTo(1.5, 10);
    expect(out[2].factors.distance).toBeCloseTo(1.4, 10);
    expect(out[2].baseScore).toBeCloseTo(1.5 * r3 * 1.4, 10);
    // 서재의 중심 논문 1장 — 비교 대상이 없어 크기 1.0 · 드묾 1.0 · 확인 가치 1.3 → 1.2
    expect(out[3].factors).toEqual({ kind: 0.45, magnitude: 1, rarity: 1, distance: 1, verify: 1.2 });
    expect(out[3].baseScore).toBeCloseTo(0.54, 10);
    expect(out[4].factors).toEqual({ kind: 0.7, magnitude: 1, rarity: 1, distance: 1, verify: 1 }); // 0.9 → 1.0
    expect(out[0].family).toBe("library");
    expect(out[3]).toMatchObject({ family: "discovery", magnitudeRaw: 25, actor: "llm", href: "/papers/g" });
  });

  it("scoreDrafts — 낮춤(demote): 기본 점수에 곱하고 factors.demote로 남긴다 · 없으면 1(키 없음) · 0~1 clamp", () => {
    const out = scoreDrafts([
      draft("d", "concept_merge", 1, { demote: 0.6 }), draft("n", "unopened_hub", 1),
      draft("hi", "venue_rank", 1, { demote: 1.5 }), draft("bad", "highlight", 1, { demote: Number.NaN }),
    ], () => NO_SIG);
    expect(out[0].factors).toEqual({ kind: 1.0, magnitude: 1, rarity: 1, distance: 1, verify: 1, demote: 0.6 });
    expect(out[0].baseScore).toBeCloseTo(1.0 * 0.6, 10);
    expect(out[1].factors).not.toHaveProperty("demote"); // 옛 행과 같은 모양 — 읽는 쪽은 없으면 1
    expect(out[1].factors.demote ?? 1).toBe(1);
    expect(out[1].baseScore).toBeCloseTo(KIND_META.unopened_hub.base, 10);
    expect([out[2].factors.demote, out[3].factors.demote]).toEqual([1, 1]);
    expect(out[2].baseScore).toBeCloseTo(KIND_META.venue_rank.base, 10);
  });

  it("scoreDrafts — 짝수 장의 중앙값은 가운데 둘의 평균", () => {
    const out = scoreDrafts([draft("x", "citation_surge", 1), draft("y", "citation_surge", 3)], () => NO_SIG);
    expect(out[0].factors.magnitude).toBeCloseTo(0.70752, 4); // 중앙값 2: 1 + 0.5·log₂(2/3)
    expect(out[1].factors.magnitude).toBeCloseTo(1.20752, 4); // 1 + 0.5·log₂(4/3)
  });

  it("scoreDrafts — 원값 0(R5: 비율형 0%·이관 0편)도 유한한 크기를 받는다", () => {
    const out = scoreDrafts([draft("z0", "definition_change", 0), draft("z1", "definition_change", 0), draft("z2", "definition_change", 3)], () => NO_SIG);
    // 중앙값 0: raw 0 → 1.0 · raw 3 → 1 + 0.5·log₂(4/1) = 2 → 상한 1.6
    expect(out.map((o) => o.factors.magnitude)).toEqual([1, 1, 1.6]);
    expect(out.every((o) => Number.isFinite(o.baseScore))).toBe(true);
  });

  it("scoreDrafts — 유한하지 않은 원값은 중앙값에서 빠지고 그 초안의 크기는 1.0 · 입력 순서와 무관", () => {
    const xs = [
      draft("n1", "citation_surge", 1), draft("bad", "citation_surge", Number.NaN),
      draft("n3", "citation_surge", 3), draft("inf", "citation_surge", Number.POSITIVE_INFINITY), draft("n5", "citation_surge", 5),
    ];
    const mags = (ds: CardDraft[]) =>
      Object.fromEntries(scoreDrafts(ds, () => NO_SIG).map((o) => [o.key, o.factors.magnitude]));
    const want = mags(xs);
    // 중앙값 = 유한한 [1, 3, 5]의 3 — NaN이 정렬을 흐려 순서마다 다른 중앙값이 나오지 않는다
    expect(want).toEqual({ n1: magnitudeFactor(1, 3), bad: 1, n3: 1, inf: 1, n5: magnitudeFactor(5, 3) });
    expect(mags([...xs].reverse())).toEqual(want);
    expect(mags([xs[1], xs[4], xs[0], xs[3], xs[2]])).toEqual(want);
    expect(scoreDrafts([draft("only-bad", "unopened_hub", Number.NaN), draft("b2", "unopened_hub", Number.NaN)], () => NO_SIG)
      .map((o) => o.factors.magnitude)).toEqual([1, 1]); // 유한한 원값이 하나도 없으면 전부 1.0
  });
});

describe("요청 시 요인", () => {
  it("freshness — 반감기 지점 0.5 · 발견 갈래 1.0 · 미래 시각 1.0 · 내 기록(why_note·highlight)은 감쇠 없음", () => {
    expect(freshness("concept_merge", ago(5), NOW)).toBeCloseTo(0.5, 10);
    expect(freshness("concept_merge", ago(10), NOW)).toBeCloseTo(0.25, 10);
    expect(freshness("citation_surge", ago(3), NOW)).toBeCloseTo(0.5, 10);
    expect(freshness("why_note", ago(7), NOW)).toBe(1);   // R27 — 갈래 mine 7일이 아니라 종류 예외 null
    expect(freshness("highlight", ago(365), NOW)).toBe(1);
    expect(freshness("unopened_hub", ago(365), NOW)).toBe(1);
    expect(freshness("concept_merge", NOW, NOW)).toBe(1);
    expect(freshness("concept_merge", new Date(NOW.getTime() + DAY), NOW)).toBe(1);
  });

  it("freshness — 깨진 시각(Invalid Date)은 0 → isExpired true(잡이 닫는다 — 영원히 신선한 카드를 만들지 않는다)", () => {
    const bad = new Date("not-a-date");
    expect(freshness("concept_merge", bad, NOW)).toBe(0);
    expect(freshness("citation_surge", ago(1), bad)).toBe(0);
    expect(isExpired("concept_merge", bad, NOW)).toBe(true);
    expect(freshness("why_note", bad, NOW)).toBe(1); // 감쇠 없는 종류는 시각을 읽지 않는다
  });

  it("isExpired — 신선도 < 0.02(반감기의 약 5.64배) · 발견 갈래·내 기록은 만료 없음", () => {
    expect(isExpired("concept_merge", ago(28), NOW)).toBe(false); // 0.0206
    expect(isExpired("concept_merge", ago(29), NOW)).toBe(true);  // 0.0179
    expect(isExpired("citation_surge", ago(16), NOW)).toBe(false);
    expect(isExpired("citation_surge", ago(17), NOW)).toBe(true);
    expect(isExpired("unopened_hub", ago(3650), NOW)).toBe(false);
    expect(isExpired("why_note", ago(3650), NOW)).toBe(false);
    expect(isExpired("highlight", ago(3650), NOW)).toBe(false);
  });

  it("seenFactor — 기록 0 = 1.0 · 0.5^seen · 눌러 가 봤으면 ×0.2", () => {
    expect(seenFactor(card("citation_surge"), NOW)).toBe(1);
    expect(seenFactor(card("citation_surge", { seenCount: 1, lastSeenAt: ago(1) }), NOW)).toBe(0.5);
    expect(seenFactor(card("citation_surge", { seenCount: 3, lastSeenAt: ago(1) }), NOW)).toBe(0.125);
    expect(seenFactor(card("citation_surge", { seenCount: 1, lastSeenAt: ago(1), clickedAt: ago(1) }), NOW)).toBeCloseTo(0.1, 10);
    expect(seenFactor(card("citation_surge", { clickedAt: ago(1) }), NOW)).toBeCloseTo(0.2, 10);
  });

  it("seenFactor — 발견 갈래는 마지막 노출 14일 뒤 원복(노출·클릭 중 늦은 쪽 기준)", () => {
    expect(seenFactor(card("unopened_hub", { seenCount: 2, lastSeenAt: ago(13) }), NOW)).toBe(0.25);
    expect(seenFactor(card("unopened_hub", { seenCount: 2, lastSeenAt: ago(14) }), NOW)).toBe(1);
    expect(seenFactor(card("unopened_hub", { seenCount: 1, lastSeenAt: ago(20), clickedAt: ago(20) }), NOW)).toBe(1);
    expect(seenFactor(card("unopened_hub", { seenCount: 1, lastSeenAt: ago(20), clickedAt: ago(1) }), NOW)).toBeCloseTo(0.1, 10);
  });

  it("seenFactor — 원복 경계: highlight 7일 · why_note 14일 · 그 밖 갈래는 원복 없음(R27)", () => {
    expect(seenFactor(card("highlight", { seenCount: 2, lastSeenAt: ago(6) }), NOW)).toBe(0.25);
    expect(seenFactor(card("highlight", { seenCount: 2, lastSeenAt: ago(7) }), NOW)).toBe(1);
    expect(seenFactor(card("highlight", { seenCount: 1, lastSeenAt: ago(8), clickedAt: ago(8) }), NOW)).toBe(1);
    expect(seenFactor(card("why_note", { seenCount: 2, lastSeenAt: ago(13) }), NOW)).toBe(0.25);
    expect(seenFactor(card("why_note", { seenCount: 2, lastSeenAt: ago(14) }), NOW)).toBe(1);
    expect(seenFactor(card("anchor_bridge", { seenCount: 1, lastSeenAt: ago(13) }), NOW)).toBe(0.5);
    expect(seenFactor(card("anchor_bridge", { seenCount: 1, lastSeenAt: ago(14) }), NOW)).toBe(1);
    expect(seenFactor(card("concept_merge", { seenCount: 2, lastSeenAt: ago(30) }), NOW)).toBe(0.25);
    expect(seenFactor(card("citation_surge", { seenCount: 1, lastSeenAt: ago(365), clickedAt: ago(365) }), NOW)).toBeCloseTo(0.1, 10);
  });

  it("noveltyFactor — 발견 갈래에서 방문 0회면 ×1.15 · 다른 갈래는 1.0 · 서재 밖 대상은 늘 0회", () => {
    const visits = new Map([["paper:s1", 2]]);
    expect(noveltyFactor(card("unopened_hub", { subjectId: "s1" }), visits)).toBe(1);
    expect(noveltyFactor(card("unopened_hub", { subjectId: "s2" }), visits)).toBe(NOVELTY_BOOST);
    expect(noveltyFactor(card("unopened_hub", { subjectKind: "external", subjectId: null }), visits)).toBe(NOVELTY_BOOST);
    expect(noveltyFactor(card("unopened_hub", { subjectId: "s1" }), visits)).toBe(1);
    expect(noveltyFactor(card("concept_merge", { subjectId: "s2" }), visits)).toBe(1);
    expect(noveltyFactor(card("unopened_hub", { subjectId: "s2" }), new Map())).toBe(NOVELTY_BOOST);
  });

  it("scoreLive — 기록 0이면 live 전부 1.0 · score = baseScore · 목록 점수(feedScore)는 없다", () => {
    const [s] = scoreLive([card("concept_merge")], { now: NOW, prefs: new Map(), visits: new Map() });
    expect(s.live).toEqual({ freshness: 1, seen: 1, pref: 1, novelty: 1 });
    expect(s.score).toBeCloseTo(0.8, 10);
    expect("feedScore" in s).toBe(false); // 목록 = 지금 도는 덱(SP9) — 따로 매기는 점수가 없다
  });

  it("scoreLive — 네 요인의 곱 · 입력 순서", () => {
    const out = scoreLive([
      card("citation_surge", { id: "w", occurredAt: ago(3), seenCount: 1, lastSeenAt: ago(1), clickedAt: ago(1) }),
      card("unopened_hub", { id: "g", subjectId: "s9" }),
    ], { now: NOW, prefs: new Map<KindId, number>([["citation_surge", 0.5]]), visits: new Map() });
    expect(out.map((o) => o.id)).toEqual(["w", "g"]);
    expect(out[0].live.freshness).toBeCloseTo(0.5, 10);
    expect(out[0].live.seen).toBeCloseTo(0.1, 10);
    expect(out[0].live.pref).toBe(0.5);
    expect(out[0].live.novelty).toBe(1);
    expect(out[0].score).toBeCloseTo(0.8 * 0.5 * 0.1 * 0.5, 10);
    expect(out[1].live).toEqual({ freshness: 1, seen: 1, pref: 1, novelty: NOVELTY_BOOST });
    expect(out[1].score).toBeCloseTo(0.92, 10);
  });

  it("nextPref — 덜 ×0.5 · 더 ×1.5 누적, 0.25~2.0", () => {
    expect(nextPref(1, "less")).toBe(0.5);
    expect(nextPref(0.5, "less")).toBe(0.25);
    expect(nextPref(0.25, "less")).toBe(0.25);
    expect(nextPref(1, "more")).toBe(1.5);
    expect(nextPref(1.5, "more")).toBe(2);
    expect(nextPref(2, "more")).toBe(2);
    expect(nextPref(0.25, "more")).toBe(0.375);
    expect(nextPref(2, "less")).toBe(1);
    expect(nextPref(Number.NaN, "less")).toBe(0.5); // 깨진 값은 중립(1.0)에서 다시 시작
  });
});
