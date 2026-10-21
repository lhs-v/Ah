/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2·§8 "잡") — collect → filter → score → upsert → expire.
 * 재실행 멱등(키 중복 없음) · 노출 칸 보존 · 이번에 안 나온 카드 만료 · 수집기 한 종 실패 격리(그 종류는 만료 범위 밖) ·
 * 신선도가 만료 문턱 아래인 일은 카드가 아니다 · 숨긴 카드의 키는 점수 전에 빠진다(R43) · 수집기 전부가 같은 ctx 객체를 받는다 ·
 * 선언한 kinds 밖의 초안은 버린다(만료 범위 밖에 영구히 남지 않게) · 등록된 종류 밖의 active 행(은퇴한 종류)은 회차 끝에 닫힌다 ·
 * 거르기에서 빠진 키의 기존 카드는 닫힌다 ·
 * 거리 요인 배선(핀·하이라이트·메모·앵커·방문 — 내 기록 갈래는 자기 근거로 거리를 올리지 않는다) ·
 * hasWork(원천 새 행 ∨ 성공 없음 ∨ 24시간 — 새 행은 카드를 바꿀 수 있는 행만, R34·R45 · 저자 스냅숏 수확 시각 · LLM 인용 판정 포함).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  anchors, authorIdentityRevisions, authors, citations, entityRevisions, highlights, institutionAliasRevisions, institutionAliases, jobRuns,
  methodRevisions, methods, paperEvents, papers, recommendationBatches, recommendations, spotlightCards,
} from "@/db/schema";
import { EXPIRED_KEEP_DAYS, SPOTLIGHT_STALE_MS, runSpotlight, spotlightHasWork } from "@/spotlight/run";
import { bumpVisit, expireMissing, listCards, markSeen, setCardStatus, upsertCards } from "@/spotlight/store";
import { distanceFactor } from "@/spotlight/score";
import type { CollectCtx, Collector } from "@/spotlight/collectors/ctx";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const SUBJ = "11111111-1111-4111-8111-111111111111";
const INST_A = "22222222-2222-4222-8222-222222222222";
const INST_B = "33333333-3333-4333-8333-333333333333";
const HOUR = 3_600_000;

function draft(key: string, kind: KindId, over: Partial<CardDraft> = {}): CardDraft {
  return {
    key, kind, subjectKind: "paper", subjectId: SUBJ,
    payload: { title: key, quote: "q", at: NOW.toISOString() }, // 저장·점수는 payload를 읽지 않는다 — 모양만 맞춘다(highlight 형)
    href: `/papers/${SUBJ}`, anchorKey: null, occurredAt: NOW, magnitudeRaw: 1, verify: 1,
    paperIds: [], actor: "system", subjectAlive: true, ...over,
  };
}
const fixed = (name: string, kinds: KindId[], drafts: CardDraft[]): Collector => ({ name, kinds, collect: async () => drafts });
const broken = (name: string, kinds: KindId[]): Collector => ({
  name, kinds, collect: async () => { throw new Error(`${name} 고장`); },
});

describe("runSpotlight — 한 회차", () => {
  it("collect → filter → score → upsert — 사람이 한 변경·목적지 없는 대상은 표에 안 들어간다", async () => {
    const db = await createTestDb();
    const s = await runSpotlight(db, {
      now: NOW,
      collectors: [fixed("lib", ["concept_merge"], [
        draft("concept_merge:a:1", "concept_merge"),
        draft("concept_merge:b:2", "concept_merge", { actor: "user" }),
        draft("concept_merge:c:3", "concept_merge", { subjectAlive: false }),
      ])],
    });
    expect(s).toEqual({ collected: 3, kept: 1, inserted: 1, updated: 0, expired: 0, failedCollectors: [] });
    const cards = await listCards(db);
    expect(cards.map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect(cards[0]).toMatchObject({ family: "library", status: "active" });
    expect(cards[0].baseScore).toBeGreaterThan(0);
  });

  it("재실행 멱등 — 키 중복 없음 · 노출 칸(seen_count)은 잡이 건드리지 않는다", async () => {
    const db = await createTestDb();
    const cols = [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge"), draft("concept_merge:b:2", "concept_merge")])];
    await runSpotlight(db, { now: NOW, collectors: cols });
    const [first] = await listCards(db);
    await markSeen(db, [first.id], NOW);
    const s = await runSpotlight(db, { now: NOW, collectors: cols });
    expect(s).toMatchObject({ inserted: 0, updated: 2, expired: 0 });
    const after = await listCards(db);
    expect(after).toHaveLength(2);
    expect(after.find((c) => c.id === first.id)!.seenCount).toBe(1);
  });

  it("이번에 나오지 않은 active 카드는 expired로 닫힌다", async () => {
    const db = await createTestDb();
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge"), draft("concept_merge:b:2", "concept_merge")])] });
    const s = await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge")])] });
    expect(s.expired).toBe(1);
    expect((await listCards(db)).map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect((await listCards(db, { statuses: ["expired"] })).map((c) => c.key)).toEqual(["concept_merge:b:2"]);
  });

  it("수집기 한 종 실패 격리 — 그 수집기만 건너뛰고 이름을 남긴다 · 그 종류의 카드는 만료 범위 밖이라 살아 있다", async () => {
    const db = await createTestDb();
    const A = draft("concept_merge:a:1", "concept_merge");
    const C = draft("citation_surge:c:1", "citation_surge");
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [A]), fixed("world", ["citation_surge"], [C])] });
    const onFail = vi.fn();
    const s = await runSpotlight(db, {
      now: NOW, onCollectorFailure: onFail,
      collectors: [fixed("lib", ["concept_merge"], []), broken("world", ["citation_surge"])],
    });
    expect(s.failedCollectors).toEqual(["world"]);
    expect(s.expired).toBe(1); // A만 닫힌다 — 실패한 world의 C는 이번에 판정하지 않았다
    expect((await listCards(db)).map((c) => c.key)).toEqual([C.key]);
    expect(onFail).toHaveBeenCalledWith("world", expect.any(Error));
  });

  it("신선도가 만료 문턱 아래인 일은 카드가 아니다(서재가 바뀜 60일 전)", async () => {
    const db = await createTestDb();
    const s = await runSpotlight(db, {
      now: NOW,
      collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:old:1", "concept_merge", { occurredAt: new Date(NOW.getTime() - 60 * 24 * HOUR) })])],
    });
    expect(s).toMatchObject({ collected: 1, kept: 0, inserted: 0 });
    expect(await listCards(db)).toEqual([]);
  });

  it("숨긴 카드의 키는 점수 전에 빠진다(R43) — 행은 dismissed 그대로 · 드묾은 활성 카드만 센다", async () => {
    const db = await createTestDb();
    const cols = [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge"), draft("concept_merge:b:2", "concept_merge")])];
    await runSpotlight(db, { now: NOW, collectors: cols });
    const before = await listCards(db);
    expect(before.map((c) => c.factors.rarity)).toEqual([1 / Math.SQRT2, 1 / Math.SQRT2]);
    const hidden = before.find((c) => c.key === "concept_merge:b:2")!;
    expect(await setCardStatus(db, hidden.id, "dismissed")).toBe(true);

    const s = await runSpotlight(db, { now: NOW, collectors: cols });
    expect(s).toEqual({ collected: 2, kept: 1, inserted: 0, updated: 1, expired: 0, failedCollectors: [] });
    const active = await listCards(db);
    expect(active.map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect(active[0].factors.rarity).toBe(1); // 같은 종류 활성 1장 — 숨긴 카드가 드묾을 깎지 않는다
    const [still] = await listCards(db, { statuses: ["dismissed"] });
    expect(still).toMatchObject({ id: hidden.id, key: hidden.key, baseScore: hidden.baseScore });
    expect(still.updatedAt.getTime()).toBe(hidden.updatedAt.getTime()); // upsert 대상에서도 빠졌다
  });

  it("숨긴 사건 카드 — 이번 회차에 없고 저장된 시각이 만료 문턱을 넘겼을 때만 닫는다(판정한 종류만)", async () => {
    const db = await createTestDb();
    const A = draft("concept_merge:a:1", "concept_merge");
    const B = draft("concept_merge:b:1", "concept_merge");
    const C = draft("citation_surge:c:1", "citation_surge");
    const D = draft("concept_merge:d:1", "concept_merge");
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [A, B, D]), fixed("world", ["citation_surge"], [C])] });
    for (const c of await listCards(db)) await setCardStatus(db, c.id, "dismissed");
    // 한참 뒤(만료 문턱을 넘긴 시각): A는 여전히 초안이 나온다 · B·D는 사라졌다 · C의 수집기는 실패했다
    const later = new Date(NOW.getTime() + 60 * 24 * HOUR);
    const s = await runSpotlight(db, {
      now: later, onCollectorFailure: () => {},
      collectors: [fixed("lib", ["concept_merge"], [{ ...A, occurredAt: later }]), broken("world", ["citation_surge"])],
    });
    expect(s).toMatchObject({ kept: 0, expired: 2 });
    const status = Object.fromEntries((await listCards(db, { statuses: ["active", "expired", "dismissed"] })).map((c) => [c.key, c.status]));
    expect(status).toEqual({ [A.key]: "dismissed", [B.key]: "expired", [D.key]: "expired", [C.key]: "dismissed" });
  });

  it("숨긴 사건 카드 — 아직 신선한 동안은 한 회차 빠져도 닫지 않는다(지표가 흔들렸다 돌아와도 숨김 유지)", async () => {
    const db = await createTestDb();
    const P = draft("author_profile:a:base", "author_profile");
    await runSpotlight(db, { now: NOW, collectors: [fixed("prof", ["author_profile"], [P])] });
    for (const c of await listCards(db)) await setCardStatus(db, c.id, "dismissed");
    const nextWeek = new Date(NOW.getTime() + 7 * 24 * HOUR);
    await runSpotlight(db, { now: nextWeek, collectors: [fixed("prof", ["author_profile"], [])] }); // 한 주 빠짐
    const twoWeeks = new Date(NOW.getTime() + 14 * 24 * HOUR);
    await runSpotlight(db, { now: twoWeeks, collectors: [fixed("prof", ["author_profile"], [{ ...P, occurredAt: twoWeeks }])] }); // 다시 나옴
    const status = Object.fromEntries((await listCards(db, { statuses: ["active", "expired", "dismissed"] })).map((c) => [c.key, c.status]));
    expect(status).toEqual({ [P.key]: "dismissed" });
  });

  it("숨긴 카드 — 감쇠 없는 종류(발견·내 기록)는 한 회차 빠져도 닫지 않는다(되살아나며 숨김이 풀리지 않게)", async () => {
    const db = await createTestDb();
    const G = draft("unopened_hub:g", "unopened_hub");
    await runSpotlight(db, { now: NOW, collectors: [fixed("hub", ["unopened_hub"], [G])] });
    for (const c of await listCards(db)) await setCardStatus(db, c.id, "dismissed");
    // 상위 N의 경계에서 이번 회차에는 빠졌다 → 숨김 유지
    await runSpotlight(db, { now: NOW, collectors: [fixed("hub", ["unopened_hub"], [])] });
    // 다음 회차에 다시 나와도 숨긴 채다(active로 되살아나지 않는다)
    await runSpotlight(db, { now: NOW, collectors: [fixed("hub", ["unopened_hub"], [G])] });
    const status = Object.fromEntries((await listCards(db, { statuses: ["active", "expired", "dismissed"] })).map((c) => [c.key, c.status]));
    expect(status).toEqual({ [G.key]: "dismissed" });
  });

  it("숨긴 카드의 사실이 만료 문턱 아래로 늙으면(초안은 나와도 거르기에서 빠진다) 닫는다", async () => {
    const db = await createTestDb();
    const fresh = draft("citation_surge:c:1", "citation_surge");
    await runSpotlight(db, { now: NOW, collectors: [fixed("world", ["citation_surge"], [fresh])] });
    const [c] = await listCards(db);
    await setCardStatus(db, c.id, "dismissed");
    // 60일 뒤 — 수집기가 같은 초안을 여전히 내도(시각은 그대로) 신선도 거르기가 빼고, 저장된 시각도 문턱을 넘겼으니 닫는다
    const later = new Date(NOW.getTime() + 60 * 24 * HOUR);
    await runSpotlight(db, { now: later, collectors: [fixed("world", ["citation_surge"], [fresh])] });
    expect((await listCards(db, { statuses: ["expired"] })).map((x) => x.key)).toEqual([fresh.key]);
  });

  it(`회차 끝에 EXPIRED_KEEP_DAYS(${EXPIRED_KEEP_DAYS}일) 넘게 닫혀 있던 expired 행을 지운다 — 그보다 최근 것은 남는다`, async () => {
    expect(EXPIRED_KEEP_DAYS).toBe(30);
    const db = await createTestDb();
    const DAY = 24 * HOUR;
    const base = { family: "library" as const, factors: { kind: 1, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 1 };
    await upsertCards(db, [
      { ...draft("concept_merge:old:1", "concept_merge"), ...base },
      { ...draft("concept_merge:recent:1", "concept_merge"), ...base },
    ], NOW);
    await expireMissing(db, ["concept_merge:recent:1"], ["concept_merge"], new Date(NOW.getTime() - (EXPIRED_KEEP_DAYS + 1) * DAY));
    await expireMissing(db, [], ["concept_merge"], new Date(NOW.getTime() - (EXPIRED_KEEP_DAYS - 1) * DAY));
    const lines: string[] = [];
    await runSpotlight(db, { now: NOW, collectors: [fixed("world", ["citation_surge"], [])], log: (l) => lines.push(l) });
    expect((await listCards(db, { statuses: ["active", "expired", "dismissed"] })).map((c) => c.key)).toEqual(["concept_merge:recent:1"]);
    expect(lines).toEqual([`스포트라이트 만료 카드 1장 정리(${EXPIRED_KEEP_DAYS}일 경과)`]); // 요약 counters가 아니라 로그 한 줄
    lines.length = 0;
    await runSpotlight(db, { now: NOW, collectors: [fixed("world", ["citation_surge"], [])], log: (l) => lines.push(l) });
    expect(lines).toEqual([]); // 지울 것이 없으면 조용하다
  });

  it("수집기 전부가 회차의 같은 ctx 객체를 받는다(internalCites 메모가 ctx를 키로 한다)", async () => {
    const db = await createTestDb();
    const seen: CollectCtx[] = [];
    const spy = (name: string): Collector => ({ name, kinds: ["unopened_hub"], collect: async (ctx) => { seen.push(ctx); return []; } });
    await runSpotlight(db, { now: NOW, collectors: [spy("a"), spy("b"), spy("c")] });
    expect(seen).toHaveLength(3);
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[0].now).toBe(NOW);
  });

  it("선언한 kinds 밖의 종류를 낸 초안은 버린다 — 수집기는 실패가 아니고(나머지는 반영) 같은 경로로 한 줄 알린다", async () => {
    const db = await createTestDb();
    const onFail = vi.fn();
    const s = await runSpotlight(db, {
      now: NOW, onCollectorFailure: onFail,
      collectors: [fixed("lib", ["concept_merge"], [
        draft("concept_merge:a:1", "concept_merge"),
        draft("concept_new:x", "concept_new"), // 선언 밖 — 남기면 어느 회차의 만료 범위에도 들지 않아 영영 active다
      ])],
    });
    expect(s).toEqual({ collected: 1, kept: 1, inserted: 1, updated: 0, expired: 0, failedCollectors: [] });
    expect((await listCards(db)).map((c) => c.key)).toEqual(["concept_merge:a:1"]);
    expect(onFail).toHaveBeenCalledTimes(1);
    expect(onFail.mock.calls[0][0]).toBe("lib");
    expect(String(onFail.mock.calls[0][1])).toContain("concept_new");
  });

  it("초안은 나왔지만 거르기에서 빠진 키(actor=user)의 기존 active 카드는 expired로 닫힌다", async () => {
    const db = await createTestDb();
    await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge")])] });
    const s = await runSpotlight(db, {
      now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge", { actor: "user" })])],
    });
    expect(s).toMatchObject({ collected: 1, kept: 0, expired: 1 });
    expect(await listCards(db)).toEqual([]);
    expect((await listCards(db, { statuses: ["expired"] })).map((c) => c.key)).toEqual(["concept_merge:a:1"]);
  });

  it("거리 요인 배선 — 핀·하이라이트·메모 논문 · 앵커 엔티티 · 방문 수가 저장된 factors.distance로 간다(내 기록 갈래는 제 근거 제외)", async () => {
    const db = await createTestDb();
    const [p1] = await db.insert(papers).values({ title: "P1", queueState: "pinned" }).returning();
    const [p2] = await db.insert(papers).values({ title: "P2" }).returning();
    const [p3] = await db.insert(papers).values({ title: "P3", whyNote: "왜 담았나" }).returning();
    await db.insert(highlights).values({ paperId: p2.id, page: 1, position: { page: 1, rects: [], anchorText: "x" }, selectedText: "밑줄" });
    const TASK = "44444444-4444-4444-8444-444444444444";
    const AUTHOR = "55555555-5555-4555-8555-555555555555";
    await db.insert(anchors).values({ kind: "task", entityId: TASK, position: 0 });
    for (let i = 0; i < 3; i++) await bumpVisit(db, "author", AUTHOR, NOW);
    for (let i = 0; i < 2; i++) await bumpVisit(db, "paper", p2.id, NOW);

    const sig = (over: Partial<Parameters<typeof distanceFactor>[0]> = {}) =>
      distanceFactor({ isAnchorEntity: false, visits: 0, flaggedPaper: false, hasHighlight: false, ...over });
    const cases: [CardDraft, number][] = [
      [draft("concept_merge:p1:1", "concept_merge", { paperIds: [p1.id] }), sig({ flaggedPaper: true })],
      [draft("concept_merge:p2:1", "concept_merge", { paperIds: [p2.id] }), sig({ hasHighlight: true })],
      [draft("concept_merge:p3:1", "concept_merge", { paperIds: [p3.id] }), sig({ flaggedPaper: true })],
      [draft("concept_merge:none:1", "concept_merge", { paperIds: [] }), sig()],
      [draft("concept_merge:anchor:1", "concept_merge", { subjectKind: "task", subjectId: TASK }), sig({ isAnchorEntity: true })],
      [draft("author_corrected:visited:1", "author_corrected", { subjectKind: "author", subjectId: AUTHOR }), sig({ visits: 3 })],
      // 내 기록 갈래 — 메모 카드의 논문엔 늘 메모가, 하이라이트 카드의 논문엔 늘 하이라이트가 있다(자기 자신이 근거).
      // 핀·하이라이트를 세면 종류 기본값을 올린 것과 같다 → 둘 다 끈다. 앵커·방문은 그대로 센다.
      [draft("why_note:p3", "why_note", { subjectId: p3.id, paperIds: [p3.id] }), sig()],
      [draft("highlight:p1", "highlight", { subjectId: p1.id, paperIds: [p1.id] }), sig()],
      [draft("highlight:p2", "highlight", { subjectId: p2.id, paperIds: [p2.id] }), sig({ visits: 2 })],
    ];
    expect(new Set(cases.map(([, d]) => d)).size).toBeGreaterThan(3); // 기대값이 서로 갈린다(상수 하나로 우연히 맞지 않게)
    await runSpotlight(db, {
      now: NOW,
      collectors: [fixed("all", ["concept_merge", "author_corrected", "why_note", "highlight"], cases.map(([d]) => d))],
    });
    const byKey = new Map((await listCards(db)).map((c) => [c.key, c.factors.distance]));
    expect(Object.fromEntries(cases.map(([d]) => [d.key, byKey.get(d.key)])))
      .toEqual(Object.fromEntries(cases.map(([d, want]) => [d.key, want])));
  });

  it("등록된 종류 밖의 active 행(은퇴한 종류 — 어느 수집기도 선언하지 않는다)은 회차 끝에 expired로 닫힌다 · 숨긴 행은 그대로", async () => {
    const db = await createTestDb();
    const base = {
      family: "reading", status: "active", subjectKind: "paper", subjectId: SUBJ, payload: {} as never, href: "/x", occurredAt: NOW,
      factors: { kind: 0.5, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: 0.5,
    } as const;
    // kind는 text enum — DDL이 막지 않는다(실DB의 bench_contrast 102장이 이 꼴). 표에 직접 심는다(upsertCards는 KindId만 받는다).
    // 2026-10-21 추천 2묶음 C — 수집 후보(gap)도 은퇴했다: 옛 active 카드(실DB `gap:<줄기>` 키)가 같은 길로 닫힌다.
    await db.insert(spotlightCards).values([
      { ...base, key: "bench_contrast:old:1", kind: "bench_contrast" as never },
      { ...base, key: "bench_contrast:old:2", kind: "bench_contrast" as never, status: "dismissed" as const },
      { ...base, family: "discovery", subjectKind: "external", subjectId: null, key: "gap:ext-1", kind: "gap" as never, href: "/gaps#gap-ext-1" },
    ]);
    const s = await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge")])] });
    expect(s).toMatchObject({ inserted: 1, expired: 2 });
    const rows = await db.select({ key: spotlightCards.key, status: spotlightCards.status }).from(spotlightCards);
    expect(Object.fromEntries(rows.map((r) => [r.key, r.status]))).toEqual({
      "bench_contrast:old:1": "expired", "bench_contrast:old:2": "dismissed", "gap:ext-1": "expired", "concept_merge:a:1": "active",
    });
    // 다음 회차는 더 닫을 것이 없다(expired는 건드리지 않는다 — 30일 뒤 purgeExpired가 지운다)
    expect((await runSpotlight(db, { now: NOW, collectors: [fixed("lib", ["concept_merge"], [draft("concept_merge:a:1", "concept_merge")])] })).expired).toBe(0);
  });

  it("기본 수집기 목록(COLLECTORS — 수집기 20개 · 종류 26)이 빈 서재에서 던지지 않고 0장", async () => {
    const db = await createTestDb();
    expect(await runSpotlight(db, { now: NOW })).toEqual({
      collected: 0, kept: 0, inserted: 0, updated: 0, expired: 0, failedCollectors: [],
    });
  });
});

describe("spotlightHasWork — 원천 새 행 ∨ 성공 회차 없음 ∨ 24시간", () => {
  async function round(db: TestDb, status: "ok" | "failed", startedAt: Date) {
    await db.insert(jobRuns).values({ job: "spotlight", status, startedAt, finishedAt: new Date(startedAt.getTime() + 1000) });
  }

  it("성공 회차가 없으면 돈다 — 실패 회차만 있어도", async () => {
    const db = await createTestDb();
    expect(await spotlightHasWork(db, NOW)).toBe(true);
    await round(db, "failed", new Date(NOW.getTime() - HOUR));
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });

  it("진행 중인 ok 행(finished_at null)은 성공 회차가 아니다", async () => {
    const db = await createTestDb();
    await db.insert(jobRuns).values({ job: "spotlight", status: "ok", startedAt: new Date(NOW.getTime() - HOUR) });
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });

  it("성공 뒤 새 행이 없으면 쉰다 · 회차 시작 전의 행은 새 행이 아니다", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    await db.insert(paperEvents).values({ paperId: p.id, kind: "citation_surge", title: "x", createdAt: new Date(NOW.getTime() - 2 * HOUR) });
    await round(db, "ok", new Date(NOW.getTime() - HOUR));
    expect(await spotlightHasWork(db, NOW)).toBe(false);
  });

  it("24시간이 지나면 새 행 없이도 돈다", async () => {
    const db = await createTestDb();
    await round(db, "ok", new Date(NOW.getTime() - SPOTLIGHT_STALE_MS));
    expect(await spotlightHasWork(db, NOW)).toBe(true);
  });

  async function author(db: TestDb) {
    const [a] = await db.insert(authors).values({ name: "A", slug: "a" }).returning();
    return a.id;
  }
  async function alias(db: TestDb) {
    await db.insert(institutionAliases).values({ raw: "Lab", source: "pending", layer: "paper_org" });
  }
  async function paper(db: TestDb) {
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    return p.id;
  }

  // 카드를 바꿀 수 있는 행(R34·R45) — 성공 회차 시작 뒤 하나라도 생기면 돈다.
  const SOURCES: [string, (db: TestDb, at: Date) => Promise<unknown>][] = [
    ["method_revisions(전부)", async (db, at) => {
      const [m] = await db.insert(methods).values({ name: "M", slug: "m" }).returning();
      await db.insert(methodRevisions).values({ methodId: m.id, action: "rename", status: "applied", actor: "llm", createdAt: at });
    }],
    ["entity_revisions update", async (db, at) => {
      await db.insert(entityRevisions).values({
        entityKind: "method", entityId: SUBJ, sectionKey: "definition", action: "update", actor: "llm", createdAt: at,
      });
    }],
    ["entity_revisions user_edit", async (db, at) => {
      await db.insert(entityRevisions).values({
        entityKind: "task", entityId: SUBJ, sectionKey: "definition", action: "user_edit", actor: "user", createdAt: at,
      });
    }],
    ["author_identity_revisions correct", async (db, at) => {
      await db.insert(authorIdentityRevisions).values({ authorId: await author(db), action: "correct", actor: "llm", createdAt: at });
    }],
    ["author_identity_revisions revert", async (db, at) => {
      await db.insert(authorIdentityRevisions).values({ authorId: await author(db), action: "revert", actor: "user", createdAt: at });
    }],
    ["institution_alias_revisions 재지정(before ≠ after)", async (db, at) => {
      await alias(db);
      await db.insert(institutionAliasRevisions).values({
        raw: "Lab", action: "reassign", beforeId: INST_A, afterId: INST_B, actor: "llm", createdAt: at,
      });
    }],
    ["institution_alias_revisions revert", async (db, at) => {
      await alias(db);
      await db.insert(institutionAliasRevisions).values({
        raw: "Lab", action: "revert", beforeId: INST_B, afterId: INST_A, actor: "user", createdAt: at,
      });
    }],
    ["paper_events venue_change", async (db, at) => {
      await db.insert(paperEvents).values({ paperId: await paper(db), kind: "venue_change", title: "P — x", createdAt: at });
    }],
    // authors 수확이 profile_snapshot을 바꿨다 — author_profile이 24시간을 기다리지 않게.
    ["authors.author_fetched_at", async (db, at) => {
      await db.insert(authors).values({ name: "A", slug: "a", authorFetchedAt: at });
    }],
    // LLM 인용 판정(citation_verified — CITATION_LLM_DECIDED)이 그 뒤에 내려졌다.
    ["citations LLM 판정(decidedBy llm)", async (db, at) => {
      await db.insert(citations).values({
        citingId: await paper(db), citedId: await paper(db), origin: "local", status: "rejected",
        signals: { decidedBy: "llm" }, decidedAt: at,
      });
    }],
    // 이번 주 추천(weekly_pick — 2026-10-21): 새 묶음(카드가 생긴다) · 편 처리(남은 편 수가 바뀌고 다 처리하면 닫힌다).
    ["recommendation_batches 새 묶음", async (db, at) => {
      await db.insert(recommendationBatches).values({ trigger: "weekly", profile: { computedAt: at.toISOString(), centroids: [] }, poolSize: 1, createdAt: at });
    }],
    ["recommendations 처리(acted_at)", async (db, at) => {
      const [b] = await db.insert(recommendationBatches).values({ trigger: "weekly", profile: { computedAt: at.toISOString(), centroids: [] }, poolSize: 1, createdAt: new Date(at.getTime() - 24 * HOUR) }).returning();
      await db.insert(recommendations).values({
        batchId: b.id, position: 0, s2Id: "s", title: "t", slot: "exploit", score: 1, reason: "r", action: "dismissed", actedAt: at,
        components: { interest: 0, similarity: 0, structural: 0, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null, sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false },
      });
    }],
  ];
  for (const [name, seed] of SOURCES) {
    it(`원천 ${name}이 성공 회차 시작 뒤 생기면 돈다`, async () => {
      const db = await createTestDb();
      await round(db, "ok", new Date(NOW.getTime() - HOUR));
      expect(await spotlightHasWork(db, NOW)).toBe(false);
      await seed(db, new Date(NOW.getTime() - HOUR / 2));
      expect(await spotlightHasWork(db, NOW)).toBe(true);
    });
  }

  // 카드를 바꾸지 못하는 행 — 여기에 반응하면 enrich·verify가 도는 동안 시간당 상한까지 헛돈다(R34).
  const NOISE: [string, (db: TestDb, at: Date) => Promise<unknown>][] = [
    ["entity_revisions no_change·create", async (db, at) => {
      await db.insert(entityRevisions).values([
        { entityKind: "method", entityId: SUBJ, sectionKey: "definition", action: "no_change", actor: "llm", createdAt: at },
        { entityKind: "method", entityId: SUBJ, sectionKey: "history", action: "create", actor: "llm", createdAt: at },
      ]);
    }],
    // definition_change가 읽는 것은 개념·태스크의 정의 절뿐 — enrich·verify가 다른 절·다른 개체를 고칠 때마다 돌면 헛돈다.
    ["entity_revisions 정의가 아닌 절(history) update·user_edit", async (db, at) => {
      await db.insert(entityRevisions).values([
        { entityKind: "method", entityId: SUBJ, sectionKey: "history", action: "update", actor: "llm", createdAt: at },
        { entityKind: "task", entityId: SUBJ, sectionKey: "history", action: "user_edit", actor: "user", createdAt: at },
      ]);
    }],
    ["entity_revisions author 개체의 update", async (db, at) => {
      await db.insert(entityRevisions).values({
        entityKind: "author", entityId: SUBJ, sectionKey: "definition", action: "update", actor: "llm", createdAt: at,
      });
    }],
    ["author_identity_revisions verify·profile_set", async (db, at) => {
      const id = await author(db);
      await db.insert(authorIdentityRevisions).values([
        { authorId: id, action: "verify", actor: "llm", createdAt: at },
        { authorId: id, action: "profile_set", actor: "llm", createdAt: at },
      ]);
    }],
    ["institution_alias_revisions 건너뜀·첫 결정·같은 기관 재선택", async (db, at) => {
      await alias(db);
      await db.insert(institutionAliasRevisions).values([
        { raw: "Lab", action: "skip", beforeId: null, afterId: null, actor: "llm", createdAt: at },
        { raw: "Lab", action: "promote", beforeId: null, afterId: INST_A, actor: "llm", createdAt: at },
        { raw: "Lab", action: "reassign", beforeId: INST_A, afterId: INST_A, actor: "llm", createdAt: at },
      ]);
    }],
    ["paper_events absorbed_duplicate", async (db, at) => {
      await db.insert(paperEvents).values({ paperId: await paper(db), kind: "absorbed_duplicate", title: "흡수", createdAt: at });
    }],
    // 수확 시각이 회차 시작 전이거나 없는(미수확·교정 직후) 저자 — 새 스냅숏이 아니다.
    ["authors.author_fetched_at 회차 시작 전·null", async (db, at) => {
      await db.insert(authors).values([
        { name: "A", slug: "a", authorFetchedAt: new Date(at.getTime() - HOUR) },
        { name: "B", slug: "b", authorFetchedAt: null },
      ]);
    }],
    // 사람 판정(decidedBy 없음)·LLM 판정이 되돌려져 pending으로 돌아간 행(decidedBy가 남아 있어도 status가 pending)은 카드 재료가 아니다.
    ["citations 사람 판정 · pending 행", async (db, at) => {
      const [a, b, c] = [await paper(db), await paper(db), await paper(db)];
      await db.insert(citations).values([
        { citingId: a, citedId: b, origin: "local", status: "approved", signals: {}, decidedAt: at },
        { citingId: a, citedId: c, origin: "local", status: "pending", signals: { decidedBy: "llm" }, decidedAt: at },
      ]);
    }],
  ];
  for (const [name, seed] of NOISE) {
    it(`카드를 못 바꾸는 행(${name})에는 돌지 않는다`, async () => {
      const db = await createTestDb();
      await round(db, "ok", new Date(NOW.getTime() - HOUR));
      await seed(db, new Date(NOW.getTime() - HOUR / 2));
      expect(await spotlightHasWork(db, NOW)).toBe(false);
    });
  }
});
