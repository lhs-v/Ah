/**
 * 잡 spotlight 한 회차(홈 스포트라이트 스펙 §2·§8 "잡") — collect → filter → score → upsert → expire.
 * 재실행 멱등(키 중복 없음) · 노출 칸 보존 · 이번에 안 나온 카드 만료 · 수집기 한 종 실패 격리(그 종류는 만료 범위 밖) ·
 * 신선도가 만료 문턱 아래인 일은 카드가 아니다 · 숨긴 카드의 키는 점수 전에 빠진다(R43) · 수집기 전부가 같은 ctx 객체를 받는다 ·
 * hasWork(원천 새 행 ∨ 성공 없음 ∨ 24시간 — 새 행은 카드를 바꿀 수 있는 행만, R34·R45).
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases, jobRuns,
  methodRevisions, methods, paperEvents, papers,
} from "@/db/schema";
import { SPOTLIGHT_STALE_MS, runSpotlight, spotlightHasWork } from "@/spotlight/run";
import { listCards, markSeen, setCardStatus } from "@/spotlight/store";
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

  it("수집기 전부가 회차의 같은 ctx 객체를 받는다(internalCites 메모가 ctx를 키로 한다)", async () => {
    const db = await createTestDb();
    const seen: CollectCtx[] = [];
    const spy = (name: string): Collector => ({ name, kinds: ["gap"], collect: async (ctx) => { seen.push(ctx); return []; } });
    await runSpotlight(db, { now: NOW, collectors: [spy("a"), spy("b"), spy("c")] });
    expect(seen).toHaveLength(3);
    expect(seen[1]).toBe(seen[0]);
    expect(seen[2]).toBe(seen[0]);
    expect(seen[0].now).toBe(NOW);
  });

  it("기본 수집기 목록(COLLECTORS 16종)이 빈 서재에서 던지지 않고 0장", async () => {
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
