/**
 * 스포트라이트 요청 시점 로더(스펙 §2 load · §4 · §5 요소 4·8·11) — PGlite에 카드·조절·방문·앵커를 심고 화면형(CardView)을 읽는다.
 * 점수·선택 규칙 자체는 score·select 테스트 몫이다. 여기서는 ① 로더가 같은 재료(활성 카드·조절·방문)로 그 함수들을 부르나,
 * ② 화면형 조립(앵커 이름·색 · 문장 · 장당 시간 · 가 봤나 · 입력 순서 유지)을, ③ 요청 시점 거르기(R47 — 방문으로 풀린 카드)와
 * ④ 깨진 재료 한 장의 격리(R44), ⑤ 두 덱 분리(10-07 — deck = 읽을 거리 갈래만 · news = 변화 네 갈래, loadDeck = 읽을 거리)를 본다.
 * 카드는 수집기 없이 upsertCards로 직접 심는다(baseScore·factors를 손으로 정해 덱 첫 장을 확정하려고).
 */
import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createTestDb, type TestDb } from "../helpers/db";
import { seedMethodAnchor, seedTaskAnchor } from "../helpers/anchors";
import { anchors } from "@/db/schema";
import { hueForPosition, RESIDUAL_ANCHOR } from "@/anchors/palette";
import { MISSING_NAME } from "@/anchors/load";
import { CARD_STATUSES, FAMILY_GLYPH, KIND_META, type KindId } from "@/spotlight/kinds";
import type { Card, PayloadOf, ScoredDraft } from "@/spotlight/types";
import {
  bumpPref, bumpVisit, expireMissing, listCards, loadPrefs, loadVisits, markClicked, markSeen, resetRecords, setCardStatus, upsertCards,
} from "@/spotlight/store";
import { buildDeck, dwellMs, DECK_MAX, READING_DECK_MAX } from "@/spotlight/select";
import { cardChars, cardText } from "@/spotlight/text";
import * as store from "@/spotlight/store";
import * as anchorStore from "@/anchors/store";
import {
  loadDeck, loadHomeSpotlight, loadScoredCards, loadScoredWithContext, recordCountsOf, renderableText, toCardViews,
} from "@/spotlight/load";

const NOW = new Date("2026-10-02T09:00:00Z");
/** 인용 급증·기록 갱신의 기간 재료 — 기록 없는 꼴(fromAt null: 근거 조각에 기간이 붙지 않는다). */
const NO_PERIOD = { fromAt: null, toAt: NOW.toISOString() };

let seq = 0;
/** 점수까지 끝난 수집기 출력 한 장 — 기본: 서재 논문 대상 · 지금 일어남 · 요인 전부 1 × 종류 기본값. */
function draft<K extends KindId>(kind: K, payload: PayloadOf[K], over: Partial<ScoredDraft> = {}): ScoredDraft {
  seq += 1;
  const subjectId = over.subjectId === undefined ? randomUUID() : over.subjectId;
  const meta = KIND_META[kind];
  return {
    key: `${kind}:${subjectId ?? "ext"}:${seq}`,
    kind, subjectKind: "paper", subjectId, payload,
    href: subjectId == null ? "/recommend" : `/papers/${subjectId}`,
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

/** 읽을 거리 세 장(10-07 두 덱 · 2차 종류) — 핵심 주장(0.6)이 그 덱의 최고점. 변화 덱(seedFour)과 섞이지 않는다. */
async function seedReading(db: TestDb): Promise<Record<"claim" | "reception" | "concept", Card>> {
  const d = {
    claim: draft("paper_claim", { title: "LDM", md: "요약 문장." }),
    reception: draft("paper_reception", { title: "ULMFiT", citingTitle: "Citer", intent: "methodology", text: "a".repeat(80), influential: true, summary: "요약 첫 문단." }),
    concept: draft("concept_definition", { name: "Attention", md: "정의.\n\n쓰임.", papers: 3 }, { subjectKind: "method" }),
  };
  await upsertCards(db, Object.values(d), NOW);
  const byKey = new Map((await listCards(db)).map((c) => [c.key, c]));
  return { claim: byKey.get(d.claim.key)!, reception: byKey.get(d.reception.key)!, concept: byKey.get(d.concept.key)! };
}

/** 이번 주 추천 카드 재료(2026-10-21 — 옛 수집 후보 gap 자리의 external 대상 카드). */
const WP = (firstTitle: string): PayloadOf["weekly_pick"] => ({
  picks: 5, anchor: 2, topic: 1, recent: 0, behavior: 0, none: 0, otherMethod: 1, momentum: 1, open: 5, firstTitle, trigger: "weekly",
});

/** 갈래가 다른 네 장 — 병합(1.0)이 최고점이 되게 심는다(이번 주 추천 0.8×1.15 · 인용 급증 0.9 · 서재의 중심 논문 0.45×1.15). */
async function seedFour(db: TestDb): Promise<Record<"merge" | "surge" | "hub" | "gap", Card>> {
  const d = {
    merge: draft("concept_merge", { fromName: "Self-Attn", toName: "Self-Attention", papers: 5 }, { subjectKind: "method" }),
    surge: draft("citation_surge", { title: "Attention Is All You Need", from: 100, to: 180, citedInLibrary: 3, ...NO_PERIOD }),
    hub: draft("unopened_hub", { title: "BERT", citedInLibrary: 12, citations: 90000 }),
    gap: draft("weekly_pick", WP("Outside Paper"), { subjectKind: "external", subjectId: null }),
  };
  await upsertCards(db, Object.values(d), NOW);
  const byKey = new Map((await listCards(db)).map((c) => [c.key, c]));
  return { merge: byKey.get(d.merge.key)!, surge: byKey.get(d.surge.key)!, hub: byKey.get(d.hub.key)!, gap: byKey.get(d.gap.key)! };
}

describe("loadScoredCards", () => {
  it("빈 서재 — 덱·홈 모두 빈 배열(0장이면 홈이 자리를 그리지 않는다 — §4)", async () => {
    const db = await createTestDb();
    expect(await loadScoredCards(db, NOW)).toEqual([]);
    expect(await loadDeck(db, NOW, rng())).toEqual([]);
    expect(await loadHomeSpotlight(db, NOW, rng())).toEqual({ deck: [], news: [] });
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

  it("요청 시점 만료 — 신선도가 만료 문턱 아래인 카드는 잡이 닫기 전에도 뺀다(데몬이 멈춰도 지난 소식이 덱에 섞이지 않게)", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const DAY = 86_400_000;
    // 바깥 변화(반감기 3일) 30일 전 = 0.5^10 < 0.02 → 만료 · 2일 전은 살아 있다 · 발견·내 기록은 늙지 않는다
    const stale = draft("citation_surge", { title: "Old News", from: 1, to: 9, citedInLibrary: 0, ...NO_PERIOD }, { occurredAt: new Date(NOW.getTime() - 30 * DAY) });
    const recent = draft("citation_surge", { title: "Recent", from: 1, to: 9, citedInLibrary: 0, ...NO_PERIOD }, { occurredAt: new Date(NOW.getTime() - 2 * DAY) });
    const oldGap = draft("weekly_pick", WP("Old Pick"), { subjectKind: "external", subjectId: null, occurredAt: new Date(NOW.getTime() - 300 * DAY) });
    await upsertCards(db, [stale, recent, oldGap], NOW);
    const keys = (await loadScoredCards(db, NOW)).map((s) => s.key);
    expect(keys).not.toContain(stale.key);
    expect(keys).toEqual(expect.arrayContaining([recent.key, oldGap.key, c.merge.key]));
    const staleId = (await listCards(db)).find((x) => x.key === stale.key)!.id; // 행은 active 그대로 — 닫는 것은 잡이다
    expect((await loadHomeSpotlight(db, NOW, rng())).news.some((v) => v.id === staleId)).toBe(false);
  });

  it("세 표(카드·조절·방문)는 순차로 읽는다 — 웹 풀 직렬 관례(연결을 동시에 셋 잡지 않는다)", () => {
    const src = readFileSync(path.join(process.cwd(), "src/spotlight/load.ts"), "utf8");
    const fn = src.slice(src.indexOf("export async function loadScoredWithContext"), src.indexOf("export function recordCountsOf"));
    expect(fn).not.toContain("Promise.all");
    expect(fn).toContain("isExpired(");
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
    // 덱·홈 모두 같은 거르기를 거친다(행은 남아 있다 — 잡의 다음 회차가 닫는다).
    const all = await listCards(db);
    expect(all.length).toBe(6);
    const gone = new Set(all.filter((x) => x.key === c.hub.key || x.key === note.key).map((x) => x.id));
    const home = await loadHomeSpotlight(db, NOW, rng());
    expect(home.news.length).toBeGreaterThan(0);
    expect(home.news.some((v) => gone.has(v.id))).toBe(false);
    expect(home.deck).toEqual([]); // 읽을 거리 카드를 심지 않았다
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
        auto: KIND_META[s.kind].auto, subject: t.subject, payload: t.payload, delta: t.delta, reason: t.reason, bodyStyle: "figure", attribution: "", context: "",
        href: s.href, occurredAt: NOW.toISOString(), dwellMs: dwellMs(cardChars(t)),
        // 점수 재료(홈 카드 도움말의 점수 줄 — /spotlight와 같은 글자판)
        factors: s.factors, baseScore: s.baseScore, live: s.live, score: s.score,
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
    await upsertCards(db, keys.map((anchorKey) => draft("citation_surge", { title: "T", from: 1, to: 2, citedInLibrary: 0, ...NO_PERIOD }, { anchorKey })), NOW);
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
      // 깨진 장이 최고점이어도 덱 첫 장은 그다음 최고점 — 홈의 서재 소식이 비지 않는다.
      const home = await loadHomeSpotlight(db, NOW, rng());
      expect(home.news[0].id).toBe(c.merge.id);
      expect(home.news.length).toBeGreaterThan(0);
      expect(home.news.every((v) => v != null)).toBe(true);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("R44 — 문자열 칸이 빠진 재료(이번 주 추천인데 첫 편 제목 없음)도 그 장만 빠진다 — 문장 조립은 통과해도 뷰 조립 전체가 격리된다", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    // cardText는 payload: undefined로 통과하고 장당 시간(cardChars)이 던지던 모양.
    const hollow = draft("weekly_pick", { picks: 4 } as never, { subjectKind: "external", subjectId: null, baseScore: 5 });
    await upsertCards(db, [hollow], NOW);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const scored = await loadScoredCards(db, NOW);
      const views = await toCardViews(db, scored, new Map());
      expect(views.map((v) => v.id)).toEqual(scored.filter((s) => s.key !== hollow.key).map((s) => s.id));
      const { news } = await loadHomeSpotlight(db, NOW, rng());
      expect(news[0].id).toBe(c.merge.id);
      expect(news.length).toBe(4);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});

describe("renderableText — 그릴 수 있는 문장인가(R44 · /spotlight 숨긴 카드도 같은 판정)", () => {
  it("대상·변화 값이 문자열이 아니거나 대상이 빈 문자열이면 null · 근거 조각은 빈 문자열 허용 · 문장 조립이 던져도 null", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const ok = renderableText({ kind: "unopened_hub", payload: { title: "Outside", citedInLibrary: 4, citations: null } });
    expect(ok).toEqual(cardText({ kind: "unopened_hub", payload: { title: "Outside", citedInLibrary: 4, citations: null } }));
    expect(renderableText({ kind: "unopened_hub", payload: { citedInLibrary: 4 } as never })).toBeNull(); // 대상 undefined
    expect(renderableText({ kind: "unopened_hub", payload: { title: "", citedInLibrary: 4, citations: null } })).toBeNull(); // 대상 빈 문자열
    expect(renderableText({ kind: "unopened_hub", payload: { title: 7, citedInLibrary: 4 } as never })).toBeNull(); // 대상이 숫자
    expect(renderableText({ kind: "weekly_pick", payload: { picks: 4 } as never })).toBeNull(); // 변화 값(첫 편 제목) undefined
    expect(renderableText({ kind: "citation_surge", payload: { title: "Broken" } as never })).toBeNull(); // 조립이 던진다
    // 근거 조각 빈 문자열은 정상(R40 — venue_rank 서재 인용 0).
    const venue = renderableText({ kind: "venue_rank", payload: { title: "Paper", line: "#3 → #1", citedInLibrary: 0 } });
    expect(venue?.reason).toBe("");
    vi.mocked(console.warn).mockRestore();
  });

  it("숨긴 카드 — 재료가 깨진 dismissed 행도 null로 걸러진다(/spotlight hiddenRowOf가 이것만 쓴다)", async () => {
    const db = await createTestDb();
    const fine = draft("weekly_pick", WP("Outside"), { subjectKind: "external", subjectId: null });
    const hollow = draft("weekly_pick", { picks: 4 } as never, { subjectKind: "external", subjectId: null });
    await upsertCards(db, [fine, hollow], NOW);
    for (const c of await listCards(db)) await setCardStatus(db, c.id, "dismissed");
    const hidden = await listCards(db, { statuses: ["dismissed"] });
    expect(hidden.length).toBe(2);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const subjects = hidden.map((c) => renderableText(c)?.subject ?? null);
    warn.mockRestore();
    expect(subjects.filter((x) => x != null)).toEqual(["이번 주 추천 5편 — 앵커 2 · 대화 1 · 다른 방법 1 · 흐름 1"]);
    expect(subjects.length).toBe(2);
  });
});

describe("recordCountsOf — /spotlight 기록 수 = 초기화가 지우는 범위", () => {
  it("만료·숨긴·방문으로 빠진 카드의 노출·클릭도 센다 · 초기화 뒤에는 0", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const old = draft("citation_milestone", { title: "Old", threshold: 1000, to: 1012, ...NO_PERIOD });
    await upsertCards(db, [old], NOW);
    const oldId = (await listCards(db)).find((x) => x.key === old.key)!.id;
    await markSeen(db, [oldId, c.hub.id, c.merge.id], NOW);
    await markClicked(db, oldId, NOW);
    await expireMissing(db, [], ["citation_milestone"], NOW); // 만료 — 활성 목록에서 빠진다
    await bumpVisit(db, "paper", c.hub.subjectId!, NOW); // 서재의 중심 논문 — 방문으로 풀려 점수 카드에서 빠진다(R47)
    await setCardStatus(db, c.merge.id, "dismissed");
    const every = await listCards(db, { statuses: [...CARD_STATUSES] });
    const visits = await loadVisits(db);
    expect(recordCountsOf(every, visits)).toEqual({ seen: 3, clicked: 1, visited: 1 });
    // 점수 카드(활성 — 풀린 것 제외)만 세면 세 노출이 전부 사라진다 — 그래서 전 상태를 넘긴다.
    expect(recordCountsOf((await loadScoredWithContext(db, NOW)).scored, visits).seen).toBe(0);
    await resetRecords(db);
    expect(recordCountsOf(await listCards(db, { statuses: [...CARD_STATUSES] }), await loadVisits(db))).toEqual({ seen: 0, clicked: 0, visited: 0 });
  });
});

describe("loadDeck · loadHomeSpotlight(두 덱 — 10-07 시안 C)", () => {
  it("loadDeck = 읽을 거리 덱 — buildDeck(reading 카드만, READING_DECK_MAX, kind 균형) · 첫 장 = 읽을 거리 최고점 · 변화 카드 없음", async () => {
    const db = await createTestDb();
    await seedFour(db); // 변화 카드(병합 1.0이 전체 최고점)는 이 덱에 들지 않는다
    const r = await seedReading(db);
    const deck = await loadDeck(db, NOW, rng());
    const reading = (await loadScoredCards(db, NOW)).filter((s) => s.family === "reading");
    expect(deck.map((v) => v.id)).toEqual(buildDeck(reading, rng(), READING_DECK_MAX, "kind").map((s) => s.id));
    expect(deck.map((v) => v.id).sort()).toEqual([r.claim.id, r.reception.id, r.concept.id].sort());
    expect(deck[0].id).toBe(r.claim.id);
    expect(deck.every((v) => v.family === "reading")).toBe(true);
    // 본문 모양(2차): md 종류는 markdown(서명 줄 없음) · 남들은 어떻게 쓰나는 quote + 서명 줄 + 보조 문맥(context — 리드 요약 첫 문단) · 변화 카드는 figure
    const by = Object.fromEntries(deck.map((v) => [v.id, v]));
    expect(by[r.claim.id]).toMatchObject({ bodyStyle: "markdown", attribution: "", context: "", payload: "요약 문장." });
    expect(by[r.concept.id]).toMatchObject({ bodyStyle: "markdown", attribution: "", context: "", payload: "정의.\n\n쓰임.", reason: "개념 페이지 · 논문 3편" });
    expect(by[r.reception.id]).toMatchObject({ bodyStyle: "quote", attribution: "— Citer · 방법 · 영향력 있는 인용", context: "요약 첫 문단.", reason: "인용 맥락" });
    expect(deck.length).toBeLessThanOrEqual(READING_DECK_MAX);
    expect((await loadDeck(db, NOW, rng())).map((v) => v.id)).toEqual(deck.map((v) => v.id)); // 같은 rng = 같은 덱
  });

  it("loadScoredWithContext — 점수 카드와 같은 스냅숏의 조절·방문을 함께 · loadScoredCards는 그 scored", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    await bumpPref(db, "weekly_pick", "less");
    await bumpVisit(db, "paper", c.surge.subjectId!, NOW);
    const ctx = await loadScoredWithContext(db, NOW);
    expect(ctx.prefs).toEqual(await loadPrefs(db));
    expect(ctx.visits).toEqual(await loadVisits(db));
    expect(ctx.scored).toEqual(await loadScoredCards(db, NOW));
  });

  it("loadHomeSpotlight — 카드·조절·방문 표를 한 번씩만 읽고 앵커는 얇은 읽기(정의 임베딩 없이)로 푼다", async () => {
    const db = await createTestDb();
    const task = await seedTaskAnchor(db, { slug: "reasoning", name: "Reasoning", paperIds: [] });
    await upsertCards(db, [draft("citation_surge", { title: "T", from: 1, to: 2, citedInLibrary: 0, ...NO_PERIOD }, { anchorKey: task.anchorId })], NOW);
    const spies = [vi.spyOn(store, "listCards"), vi.spyOn(store, "loadPrefs"), vi.spyOn(store, "loadVisits")];
    const full = vi.spyOn(anchorStore, "listAnchors");
    const slots = vi.spyOn(anchorStore, "listAnchorSlots");
    try {
      const home = await loadHomeSpotlight(db, NOW, rng());
      expect(home.news[0].anchor).toEqual({ name: "Reasoning", hue: hueForPosition(0) });
      for (const s of spies) expect(s).toHaveBeenCalledTimes(1); // 두 덱이어도 표는 한 번씩
      expect(full).not.toHaveBeenCalled();
      expect(slots).toHaveBeenCalledTimes(1);
    } finally {
      for (const s of [...spies, full, slots]) s.mockRestore();
    }
  });

  it("loadHomeSpotlight — 두 덱: deck = 읽을 거리(loadDeck과 같은 결과) · news = 변화 네 갈래(DECK_MAX, 규칙 그대로) · 겹침 없음", async () => {
    const db = await createTestDb();
    const c = await seedFour(db);
    const r = await seedReading(db);
    await bumpVisit(db, "paper", c.surge.subjectId!, NOW);
    const home = await loadHomeSpotlight(db, NOW, rng());
    expect(Object.keys(home)).toEqual(["deck", "news"]);
    expect(home.deck).toEqual(await loadDeck(db, NOW, rng()));
    expect(home.deck.map((v) => v.id).sort()).toEqual([r.claim.id, r.reception.id, r.concept.id].sort());
    expect(home.news.map((v) => v.id).sort()).toEqual([c.merge.id, c.surge.id, c.hub.id, c.gap.id].sort());
    expect(home.news[0].id).toBe(c.merge.id);
    expect(home.news.every((v) => v.family !== "reading")).toBe(true);
    expect(home.news.length).toBeLessThanOrEqual(DECK_MAX);
    expect(home.news.find((v) => v.id === c.surge.id)!.visited).toBe(true);
  });

  it("한쪽이 비어도 다른 쪽은 그대로 — 읽을 거리만 있으면 news [] · 변화만 있으면 deck []", async () => {
    const onlyReading = await createTestDb();
    await seedReading(onlyReading);
    const a = await loadHomeSpotlight(onlyReading, NOW, rng());
    expect(a.deck.length).toBe(3);
    expect(a.news).toEqual([]);
    const onlyNews = await createTestDb();
    await seedFour(onlyNews);
    const b = await loadHomeSpotlight(onlyNews, NOW, rng());
    expect(b.deck).toEqual([]);
    expect(b.news.length).toBe(4);
  });
});
