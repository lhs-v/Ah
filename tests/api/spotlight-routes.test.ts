/**
 * /api/spotlight/* — 덱 GET + 기록 쓰기 4종(스펙 §4 "노출 기록"·§5 ⋯ 메뉴·§7 API). 본문 형식 오류 = 400 { error: 문장 },
 * 대상 카드 없음 = 404 { error: "not_found", message: "카드 없음" }(오류 계약 감사 B6).
 * 라우트는 @/db/client 싱글턴을 쓰므로 jobs-routes.test.ts와 같은 기법으로 PGlite를 끼운다. 파일 하나 = DB 하나라
 * describe 순서대로 상태가 이어진다(덱 → 노출 → 클릭 → 조절 → 초기화 — 초기화가 마지막이어야 앞의 기록을 지운 것을 본다).
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import { randomUUID } from "node:crypto";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { PayloadOf, ScoredDraft } from "@/spotlight/types";
import { bumpPref, bumpVisit, expireMissing, getCard, listCards, loadPrefs, loadVisits, upsertCards } from "@/spotlight/store";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET as getDeck } from "@/app/api/spotlight/deck/route";
import { POST as postSeen } from "@/app/api/spotlight/seen/route";
import { POST as postClick } from "@/app/api/spotlight/click/route";
import { POST as postFeedback } from "@/app/api/spotlight/feedback/route";
import { POST as postReset } from "@/app/api/spotlight/reset/route";

const post = (path: string, body: unknown) =>
  new Request(`http://localhost/api/spotlight/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const MISSING = "123e4567-e89b-12d3-a456-426614174000";
const NOT_FOUND = { error: "not_found", message: "카드 없음" };
type View = { id: string; href: string; dwellMs: number };
const deckIds = async () => ((await (await getDeck()).json()).deck as View[]).map((c) => c.id);

function draft<K extends KindId>(kind: K, payload: PayloadOf[K], over: Partial<ScoredDraft> = {}): ScoredDraft {
  const subjectId = randomUUID();
  const meta = KIND_META[kind];
  return {
    key: `${kind}:${subjectId}:t`, kind, subjectKind: "paper", subjectId, payload, href: `/papers/${subjectId}`,
    anchorKey: null, occurredAt: new Date(), magnitudeRaw: 1, verify: 1, paperIds: [], actor: "llm", subjectAlive: true,
    family: meta.family, factors: { kind: meta.base, magnitude: 1, rarity: 1, distance: 1, verify: 1 }, baseScore: meta.base,
    ...over,
  } as ScoredDraft;
}

let mergeId = "";
let hubId = "";
let expiredId = "";
let claimId = "";
let receptionId = "";
beforeAll(async () => {
  const db = await dbPromise;
  const old = draft("citation_milestone", { title: "Old News", threshold: 1000, to: 1012, fromAt: null, toAt: new Date().toISOString() });
  await upsertCards(db, [
    draft("concept_merge", { fromName: "Self-Attn", toName: "Self-Attention", papers: 5 }, { subjectKind: "method" }),
    draft("unopened_hub", { title: "BERT", citedInLibrary: 12, citations: 90000 }),
    old,
    // 읽을 거리(10-07 두 덱) — 덱 API는 이 갈래만 돌려준다(변화 카드는 홈 목록 몫)
    draft("paper_claim", { title: "LDM", md: "요약 문장." }),
    draft("paper_reception", { title: "ULMFiT", citingTitle: "Citer", intent: null, text: "t".repeat(80), influential: false, summary: null }),
  ], new Date());
  await expireMissing(db, [], ["citation_milestone"], new Date()); // 이번 회차에 나오지 않은 일 — expired
  const cards = await listCards(db, { statuses: ["active", "expired"] });
  mergeId = cards.find((c) => c.kind === "concept_merge")!.id;
  hubId = cards.find((c) => c.kind === "unopened_hub")!.id;
  expiredId = cards.find((c) => c.key === old.key)!.id;
  claimId = cards.find((c) => c.kind === "paper_claim")!.id;
  receptionId = cards.find((c) => c.kind === "paper_reception")!.id;
});

describe("GET /api/spotlight/deck", () => {
  it("200 { deck: CardView[] }(R10) — 읽을 거리 갈래만(변화 카드는 홈 목록 몫) · 첫 장은 그 덱의 최고점(핵심 주장 0.6 > 남들은 0.5) · href에 ?from 없음", async () => {
    const res = await getDeck();
    expect(res.status).toBe(200);
    const { deck } = (await res.json()) as { deck: View[] };
    expect(deck.map((c) => c.id).sort()).toEqual([claimId, receptionId].sort()); // 병합(1.0)·중심 논문·만료 카드는 없다
    expect(deck[0].id).toBe(claimId);
    expect(typeof deck[0].dwellMs).toBe("number");
    expect(deck.every((c) => !c.href.includes("from="))).toBe(true);
  });
});

describe("POST /api/spotlight/seen { cardIds }", () => {
  it("400 — 깨진 JSON · 비객체 · 배열 아님 · 빈 배열 · 51개 · uuid 아님 · 모르는 키", async () => {
    const many = Array.from({ length: 51 }, () => randomUUID());
    for (const body of ["{", "null", [mergeId], { cardIds: mergeId }, { cardIds: [] }, { cardIds: many }, { cardIds: ["x"] }, { cardIds: [mergeId], extra: 1 }]) {
      const res = await postSeen(post("seen", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("200 { updated } — 같은 id 두 번은 한 번 · 없는 카드는 세지 않는다(404 아님 — 덱을 받은 뒤 만료되는 정상 경합)", async () => {
    const db = await dbPromise;
    const res = await postSeen(post("seen", { cardIds: [mergeId, mergeId] }));
    expect([res.status, await res.json()]).toEqual([200, { updated: 1 }]);
    expect((await getCard(db, mergeId))!.seenCount).toBe(1);
    const mixed = await postSeen(post("seen", { cardIds: [hubId, MISSING] }));
    expect([mixed.status, await mixed.json()]).toEqual([200, { updated: 1 }]);
    const none = await postSeen(post("seen", { cardIds: [MISSING] }));
    expect([none.status, await none.json()]).toEqual([200, { updated: 0 }]);
  });
});

describe("POST /api/spotlight/click { cardId }", () => {
  it("400 — 깨진 JSON · cardId 없음 · uuid 아님 · 모르는 키", async () => {
    for (const body of ["{", {}, { cardId: "nope" }, { cardId: mergeId, x: 1 }]) {
      expect((await postClick(post("click", body))).status).toBe(400);
    }
  });
  it("404 — 없는 카드", async () => {
    const res = await postClick(post("click", { cardId: MISSING }));
    expect([res.status, await res.json()]).toEqual([404, NOT_FOUND]);
  });
  it("200 — clicked_at이 찍힌다 · sendBeacon처럼 content-type이 text/plain이어도 본문 JSON을 읽는다", async () => {
    const res = await postClick(post("click", { cardId: hubId }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect((await getCard(await dbPromise, hubId))!.clickedAt).not.toBeNull();
    const beacon = new Request("http://localhost/api/spotlight/click", {
      method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" }, body: JSON.stringify({ cardId: mergeId }),
    });
    expect((await postClick(beacon)).status).toBe(200);
  });
});

describe("POST /api/spotlight/feedback { cardId, action }", () => {
  it("400 — 어휘 밖 action · uuid 아닌 cardId · 모르는 키", async () => {
    for (const body of [{ cardId: mergeId, action: "hide" }, { cardId: "x", action: "less" }, { cardId: mergeId, action: "less", kind: "weekly_pick" }]) {
      expect((await postFeedback(post("feedback", body))).status).toBe(400);
    }
  });
  it("404 — 없는 카드", async () => {
    const res = await postFeedback(post("feedback", { cardId: MISSING, action: "less" }));
    expect([res.status, await res.json()]).toEqual([404, NOT_FOUND]);
  });
  it("less·more — 그 카드의 **종류**에 누적(×0.5 → ×1.5 = 0.75)", async () => {
    const less = await postFeedback(post("feedback", { cardId: mergeId, action: "less" }));
    expect(await less.json()).toEqual({ ok: true, multiplier: 0.5 });
    const more = await postFeedback(post("feedback", { cardId: mergeId, action: "more" }));
    expect(await more.json()).toEqual({ ok: true, multiplier: 0.75 });
    expect((await loadPrefs(await dbPromise)).get("concept_merge")).toBe(0.75);
  });
  it("dismiss → 덱에서 빠진다 · restore → 되살아난다 · 숨기지 않은 카드의 restore는 아무것도 바꾸지 않는다", async () => {
    const db = await dbPromise;
    expect(await (await postFeedback(post("feedback", { cardId: receptionId, action: "dismiss" }))).json()).toEqual({ ok: true, status: "dismissed" });
    expect(await deckIds()).toEqual([claimId]);
    expect(await (await postFeedback(post("feedback", { cardId: receptionId, action: "restore" }))).json()).toEqual({ ok: true, status: "active" });
    expect((await getCard(db, receptionId))!.status).toBe("active");
    expect((await deckIds()).sort()).toEqual([claimId, receptionId].sort());
    // 변화 카드의 숨김·복구도 같은 라우트 — 덱 API에는 애초에 없으니 덱으로는 보이지 않는다
    expect(await (await postFeedback(post("feedback", { cardId: hubId, action: "dismiss" }))).json()).toEqual({ ok: true, status: "dismissed" });
    expect(await (await postFeedback(post("feedback", { cardId: hubId, action: "restore" }))).json()).toEqual({ ok: true, status: "active" });
    expect(await (await postFeedback(post("feedback", { cardId: mergeId, action: "restore" }))).json()).toEqual({ ok: true, status: "active" });
  });
  it("만료 카드 — dismiss·restore 둘 다 상태를 바꾸지 않고 지금 상태(expired)를 돌려준다(store.setCardStatus 규칙)", async () => {
    for (const action of ["dismiss", "restore"]) {
      expect(await (await postFeedback(post("feedback", { cardId: expiredId, action }))).json()).toEqual({ ok: true, status: "expired" });
    }
    expect((await getCard(await dbPromise, expiredId))!.status).toBe("expired");
  });
});

describe("쓰기 라우트의 content-type — 다른 사이트의 no-cors 폼·beacon(text/plain)을 막는다(feedback·reset만)", () => {
  const plain = (path: string, body: unknown) =>
    new Request(`http://localhost/api/spotlight/${path}`, {
      method: "POST", headers: { "content-type": "text/plain;charset=UTF-8" }, body: JSON.stringify(body),
    });
  it("feedback — application/json이 아니면 400(아무것도 바꾸지 않는다) · charset 붙은 JSON은 통과", async () => {
    const db = await dbPromise;
    const before = (await loadPrefs(db)).get("concept_merge");
    const res = await postFeedback(plain("feedback", { cardId: mergeId, action: "less" }));
    expect(res.status).toBe(400);
    expect(typeof (await res.json()).error).toBe("string");
    expect((await loadPrefs(db)).get("concept_merge")).toBe(before);
    const charset = new Request("http://localhost/api/spotlight/feedback", {
      method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ cardId: mergeId, action: "restore" }),
    });
    expect((await postFeedback(charset)).status).toBe(200);
  });
  it("reset — application/json이 아니면 400(기록을 지우지 않는다)", async () => {
    const db = await dbPromise;
    const res = await postReset(plain("reset", {}));
    expect(res.status).toBe(400);
    expect((await getCard(db, mergeId))!.seenCount).toBe(1);
  });
});

describe("POST /api/spotlight/reset", () => {
  it("400 — 본문 없음(null) · 깨진 JSON · 배열 · 모르는 키 · 어휘 밖 kind", async () => {
    for (const body of ["null", "{", [1], { all: true }, { kind: "nope" }]) {
      expect((await postReset(post("reset", body))).status).toBe(400);
    }
  });
  it("{ kind } — 그 종류의 조절만 되돌린다(다른 종류·노출 기록은 그대로)", async () => {
    const db = await dbPromise;
    await bumpPref(db, "weekly_pick", "less");
    const res = await postReset(post("reset", { kind: "concept_merge" }));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    const prefs = await loadPrefs(db);
    expect(prefs.has("concept_merge")).toBe(false);
    expect(prefs.get("weekly_pick")).toBe(0.5);
    expect((await getCard(db, mergeId))!.seenCount).toBe(1);
  });
  it("{} — 노출·클릭·조절·방문 전부 비우고 숨긴 카드를 되살린다(만료 카드는 만료 그대로)", async () => {
    const db = await dbPromise;
    await bumpVisit(db, "paper", randomUUID(), new Date());
    await postFeedback(post("feedback", { cardId: mergeId, action: "dismiss" }));
    const res = await postReset(post("reset", {}));
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    for (const id of [mergeId, hubId]) {
      expect(await getCard(db, id)).toMatchObject({ seenCount: 0, lastSeenAt: null, clickedAt: null, status: "active" });
    }
    expect((await getCard(db, expiredId))!.status).toBe("expired");
    expect((await loadPrefs(db)).size).toBe(0);
    expect((await loadVisits(db)).size).toBe(0);
  });
});
