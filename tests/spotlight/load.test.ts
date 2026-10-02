/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4 · §5 요소 4·8·11) — PGlite에 카드·조절·방문·앵커를 심고 화면형(CardView)을 읽는다.
 * 점수·선택 규칙 자체는 score·select 테스트 몫이다. 여기서는 ① 로더가 같은 재료(활성 카드·조절·방문)로 그 함수들을 부르나,
 * ② 화면형 조립(앵커 이름·색 · 문장 · 장당 시간 · 가 봤나 · 입력 순서 유지)을, ③ 요청 시점 거르기(R47 — 방문으로 풀린 카드)와
 * ④ 깨진 재료 한 장의 격리(R44)를 본다.
 * 카드는 수집기 없이 upsertCards로 직접 심는다(baseScore·factors를 손으로 정해 덱 첫 장을 확정하려고).
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createTestDb, type TestDb } from "../helpers/db";
import { seedMethodAnchor, seedTaskAnchor } from "../helpers/anchors";
import { anchors } from "@/db/schema";
import { hueForPosition, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { MISSING_NAME } from "@/anchors/load";
import { FAMILY_GLYPH, KIND_META, type KindId } from "@/spotlight/kinds";
import type { Card, PayloadOf, ScoredDraft } from "@/spotlight/types";
import {
  bumpPref, bumpVisit, listCards, loadVisits, markClicked, setCardStatus, upsertCards,
} from "@/spotlight/store";
import { buildDeck, buildFeed, dwellMs, DECK_MAX } from "@/spotlight/select";
import { cardChars, cardText } from "@/spotlight/text";
import { loadDeck, loadFeed, loadHomeSpotlight, loadScoredCards, toCardViews } from "@/spotlight/load";

const NOW = new Date("2026-10-02T09:00:00Z");

let seq = 0;
/** 점수까지 끝난 수집기 출력 한 장 — 기본: 서재 논문 대상 · 지금 일어남 · 요인 전부 1 × 종류 기본값. */
function draft<K extends KindId>(kind: K, payload: PayloadOf[K], over: Partial<ScoredDraft> = {}): ScoredDraft {
  seq += 1;
  const subjectId = over.subjectId === undefined ? randomUUID() : over.subjectId;
  const meta = KIND_META[kind];
  return {
    key: `${kind}:${subjectId ?? "ext"}:${seq}`,
    kind, subjectKind: "paper", subjectId, payload,
    href: subjectId == null ? "/gaps" : `/papers/${subjectId}`,
    anchorKey: null, occurredAt: NOW, magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true,
    family: meta.family,
    factors: { kind: meta.base, magnitude: 1, rarity: 1, distance: 1, verify: 1 },
    baseScore: meta.base,
    ...over,
  } as ScoredDraft;
}
/** 고정 수열 rng — 같은 수열이면 같은 덱(난수 주입 결정성, 스펙 §4). 호출마다 새로 만들어 처음부터 읽게 한다. */
const RNG = [0.13, 0.71, 0.42, 0.95, 0.07, 0.58];
const rng = () => { let i = 0; return () => RNG[i++ % RNG.length]; };

/** 갈래가 다른 네 장 — 병합(1.0)이 최고점이 되게 심는다(인용 급증 0.9 · 빈틈 0.6×1.15 · 서재의 중심 논문 0.45×1.15). */
async function seedFour(db: TestDb): Promise<Record<"merge" | "surge" | "hub" | "gap", Card>> {
  const d = {
    merge: draft("concept_merge", { fromName: "Self-Attn", toName: "Self-Attention", papers: 5 }, { subjectKind: "method" }),
    surge: draft("citation_surge", { title: "Attention Is All You Need", from: 100, to: 180, citedInLibrary: 3 }),
    hub: draft("unopened_hub", { title: "BERT", citedInLibrary: 12, citations: 90000 }),
    gap: draft("gap", { title: "Outside Paper", citedBy: 4 }, { subjectKind: "external", subjectId: null }),
  };
  await upsertCards(db, Object.values(d), NOW);
  const byKey = new Map((await listCards(db)).map((c) => [c.key, c]));
  return { merge: byKey.get(d.merge.key)!, surge: byKey.get(d.surge.key)!, hub: byKey.get(d.hub.key)!, gap: byKey.get(d.gap.key)! };
}

describe("loadScoredCards", () => {
  it("빈 서재 — 덱·목록·홈 모두 빈 배열(0장이면 홈이 자리를 그리지 않는다 — §4)", async () => {
    const db = await createTestDb();
    expect(await loadScoredCards(db, NOW)).toEqual([]);
    expect(await loadDeck(db, NOW, rng())).toEqual([]);
    expect(await loadFeed(db, NOW)).toEqual([]);
    expect(await loadHomeSpotlight(db, NOW, rng())).toEqual({ deck: [], feed: [] });
  });

  it("활성 카드만 · 내 조절이 요청 시 요인에 실린다(숨긴 카드는 빠진다)", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await setCardStatus(db, c.gap.id, "dismissed");
    await bumpPref(db, "concept_merge", "less");
    const scored = await loadScoredCards(db, NOW);
    expect(scored.map((s) => s.id).sort()).toEqual([c.merge.id, c.surge.id, c.hub.id].sort());
    expect(scored.find((s) => s.id === c.merge.id)!.live.pref).toBe(0.5);
    expect(scored.find((s) => s.id === c.surge.id)!.live.pref).toBe(1);
  });

  it("R47 — 대상을 방문한 서재의 중심 논문·왜 보나 메모는 잡이 다시 돌기 전에도 뺀다(다른 종류는 방문해도 남는다)", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const note = draft("why_note", { title: "BERT", note: "비교 기준", addedAt: NOW.toISOString() });
    const quiet = draft("why_note", { title: "GPT", note: "나중에", addedAt: NOW.toISOString() });
    await upsertCards(db, [note, quiet], NOW);
    for (const id of [c.hub.subjectId!, note.subjectId!, c.surge.subjectId!]) await bumpVisit(db, "paper", id, NOW);
    const kept = (await loadScoredCards(db, NOW)).map((s) => s.key).sort();
    expect(kept).toEqual([c.merge.key, c.surge.key, c.gap.key, quiet.key].sort());
    // 덱·목록·홈 모두 같은 거르기를 거친다(행은 남아 있다 — 잡의 다음 회차가 닫는다).
    const all = await listCards(db);
    expect(all.length).toBe(6);
    const gone = new Set(all.filter((x) => x.key === c.hub.key || x.key === note.key).map((x) => x.id));
    const home = await loadHomeSpotlight(db, NOW, rng());
    for (const views of [await loadDeck(db, NOW, rng()), await loadFeed(db, NOW), home.deck, home.feed]) {
      expect(views.length).toBeGreaterThan(0);
      expect(views.some((v) => gone.has(v.id))).toBe(false);
    }
  });
});

describe("toCardViews — 화면형 조립", () => {
  it("종류 낱말·글리프·자동 · 문장(cardText) · 장당 시간(dwellMs(cardChars)) · ISO 시각 — 입력 순서·길이 그대로", async () => {
    const db = await createTestDb();
    await seedFour(db);
    const scored = (await loadScoredCards(db, NOW)).reverse(); // 순서를 뒤집어 넣어도 그 순서로 나온다
    const views = await toCardViews(db, scored, await loadVisits(db));
    expect(views.map((v) => v.id)).toEqual(scored.map((s) => s.id));
    for (const [i, v] of views.entries()) {
      const s = scored[i];
      const t = cardText(s);
      expect(v).toMatchObject({
        kind: s.kind, family: s.family, kindLabel: KIND_META[s.kind].label, glyph: FAMILY_GLYPH[s.family],
        auto: KIND_META[s.kind].auto, subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason,
        href: s.href, occurredAt: NOW.toISOString(), dwellMs: dwellMs(cardChars(t)),
      });
      expect(v.href).not.toContain("from="); // ?from은 화면이 붙인다(R10)
    }
  });

  it("앵커 — 앵커 id면 엔티티 이름 + position 색 · residual·null·표에 없는 id는 null(R37) · 대상 없는 앵커는 자리표시 이름", async () => {
    const db = await createTestDb();
    const task = await seedTaskAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [] }); // position 0
    const method = await seedMethodAnchor(db, { slug: "attention", name: "Attention", paperIds: [] }); // position 1
    const [ghost] = await db.insert(anchors).values({ kind: "task", entityId: randomUUID(), position: 2 }).returning();
    const keys = [task.anchorId, method.anchorId, RESIDUAL_ANCHOR.key, randomUUID(), ghost.id, null];
    await upsertCards(db, keys.map((anchorKey) => draft("citation_surge", { title: "T", from: 1, to: 2, citedInLibrary: 0 }, { anchorKey })), NOW);
    const scored = await loadScoredCards(db, NOW);
    const views = await toCardViews(db, scored, new Map());
    const anchorOfKey = (k: string | null) => views[scored.findIndex((s) => s.anchorKey === k)].anchor;
    expect(anchorOfKey(task.anchorId)).toEqual({ name: "Reasoning", hue: hueForPosition(0) });
    expect(anchorOfKey(method.anchorId)).toEqual({ name: "Attention", hue: hueForPosition(1) });
    // 잔여는 앵커가 아니라 상태다 — 화면은 null을 받아 막대를 잔여 회색으로 칠하고 "잔여" 낱말을 띄우지 않는다(R37).
    expect(anchorOfKey(RESIDUAL_ANCHOR.key)).toBeNull();
    expect(anchorOfKey(keys[3])).toBeNull(); // 잡이 쓴 뒤 앵커가 내려갔다 — 색을 지어내지 않는다
    expect(anchorOfKey(ghost.id)).toEqual({ name: MISSING_NAME.task, hue: hueForPosition(2) });
    expect(anchorOfKey(null)).toBeNull();
  });

  it("가 봤나 — 대상 방문 > 0 또는 카드 클릭. 서재 밖(external)은 방문 대상이 아니다", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await bumpVisit(db, "paper", c.surge.subjectId!, NOW);
    await markClicked(db, c.gap.id, NOW);
    const scored = await loadScoredCards(db, NOW);
    const views = await toCardViews(db, scored, await loadVisits(db));
    const visited = Object.fromEntries(views.map((v) => [v.id, v.visited]));
    expect(visited).toEqual({ [c.merge.id]: false, [c.surge.id]: true, [c.hub.id]: false, [c.gap.id]: true });
  });

  it("R44 — 문장 조립이 던지는 카드 한 장만 빠지고 나머지는 순서대로 나온다(서버 로그 한 줄)", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    // 깨진 재료: citation_surge인데 숫자가 없다 — num(undefined)가 던진다.
    const broken = draft("citation_surge", { title: "Broken" } as never, { baseScore: 5 });
    await upsertCards(db, [broken], NOW);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const scored = await loadScoredCards(db, NOW);
      expect(scored.some((s) => s.key === broken.key)).toBe(true);
      const views = await toCardViews(db, scored, new Map());
      expect(views.map((v) => v.id)).toEqual(scored.filter((s) => s.key !== broken.key).map((s) => s.id));
      // 깨진 장이 최고점이어도 덱 첫 장은 그다음 최고점 — 홈의 스포트라이트가 비지 않는다.
      expect((await loadDeck(db, NOW, rng()))[0].id).toBe(c.merge.id);
      const home = await loadHomeSpotlight(db, NOW, rng());
      expect(home.deck.length).toBeGreaterThan(0);
      expect(home.feed.every((v) => v != null)).toBe(true);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("loadDeck · loadFeed · loadHomeSpotlight", () => {
  it("loadDeck = buildDeck(loadScoredCards, 같은 rng) · 첫 장 = 최고점 · ≤ DECK_MAX", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const deck = await loadDeck(db, NOW, rng());
    expect(deck.map((v) => v.id)).toEqual(buildDeck(await loadScoredCards(db, NOW), rng()).map((s) => s.id));
    expect(deck[0].id).toBe(c.merge.id);
    expect(deck.length).toBeLessThanOrEqual(DECK_MAX);
    expect((await loadDeck(db, NOW, rng())).map((v) => v.id)).toEqual(deck.map((v) => v.id)); // 같은 rng = 같은 덱
  });

  it("loadFeed = buildFeed(loadScoredCards) 순서", async () => {
    const db = await createTestDb();
    await seedFour(db);
    expect((await loadFeed(db, NOW)).map((v) => v.id)).toEqual(buildFeed(await loadScoredCards(db, NOW)).map((s) => s.id));
  });

  it("loadHomeSpotlight — 한 번 읽어 loadDeck·loadFeed와 같은 결과", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await bumpVisit(db, "paper", c.surge.subjectId!, NOW);
    const home = await loadHomeSpotlight(db, NOW, rng());
    expect(home.deck).toEqual(await loadDeck(db, NOW, rng()));
    expect(home.feed).toEqual(await loadFeed(db, NOW));
    expect(home.feed.find((v) => v.id === c.surge.id)!.visited).toBe(true);
  });
});
