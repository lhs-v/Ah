/**
 * 스펙 §4.D — 정리(제안) 카드의 처리 API.
 *   1부: 채널 기술자 unlinkAuto(3채널 전부 — note_auto 행만 지운다).
 *   2부: applySuggestionBatch(승인·override·거절·해제·동반 승인·타 논문 400·롤백) + 본문 파서.
 * 승인 규칙 자체(dedup 재통과·origin·source·approvedAs)는 approve-suggestion.test.ts가 이미 핀한다 —
 * 여기서는 "batch가 그 함수를 제대로 부르고 한 트랜잭션으로 묶는가"만 본다(계약 중복 금지).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import {
  benchmarks, classifyInbox, methods, paperBenchmarks, paperMethods, paperTasks, papers, tasks,
} from "@/db/schema";
import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "@/notes/note-channels";
import { applySuggestionBatch, parseSuggestionBatchBody } from "@/notes/suggestion-batch";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const chOf = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;
const NIL = "00000000-0000-4000-8000-000000000000";

async function seedPaper(title = "P") {
  const [p] = await db.insert(papers).values({ title, status: "ready" }).returning();
  return p;
}

/** 채널별 엔티티·링크 픽스처 — 테이블·컬럼이 갈리는 자리만 여기서 갈린다(approve-suggestion.test.ts 관례). */
type Fx = {
  seedEntity: (slug: string) => Promise<string>;
  insertLink: (paperId: string, entityId: string, source: string) => Promise<void>;
  links: (paperId: string) => Promise<Array<{ entityId: string; source: string }>>;
};
const FX: Record<NoteChannelKey, Fx> = {
  task: {
    seedEntity: async (slug) => (await db.insert(tasks).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperTasks).values({ paperId, taskId: entityId, isPrimary: false, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperTasks.taskId, source: paperTasks.source }).from(paperTasks).where(eq(paperTasks.paperId, paperId)),
  },
  concept: {
    seedEntity: async (slug) => (await db.insert(methods).values({ name: slug, slug }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperMethods).values({ paperId, methodId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperMethods.methodId, source: paperMethods.source }).from(paperMethods).where(eq(paperMethods.paperId, paperId)),
  },
  benchmark: {
    seedEntity: async (slug) => (await db.insert(benchmarks).values({ name: slug, slug, origin: "promoted" }).returning())[0].id,
    insertLink: async (paperId, entityId, source) => {
      await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: source as "note_auto" });
    },
    links: async (paperId) =>
      db.select({ entityId: paperBenchmarks.benchmarkId, source: paperBenchmarks.source }).from(paperBenchmarks).where(eq(paperBenchmarks.paperId, paperId)),
  },
};

/** 카드 적립 — payload 형상은 3채널 동형(기술자 도크). */
async function seedCard(ch: NoteChannel, paperId: string, slug: string, isNew: boolean, quotes: string[] = ["q"]) {
  const [row] = await db
    .insert(classifyInbox)
    .values({ kind: ch.inboxKind, status: "pending", payload: { paperId, slug, reason: "r", quotes, isNew } })
    .returning();
  return row.id;
}

describe.each(NOTE_CHANNELS.map((c) => [c.key, c] as const))("unlinkAuto — %s 채널", (key, ch) => {
  const fx = () => FX[key];

  it("source='note_auto' 링크를 지우고 true", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(true);
    expect(await fx().links(p.id)).toHaveLength(0);
  });

  it("사람 승인 링크(cwc 등)는 지우지 않고 false — 해제는 자동 링크에만 쓴다", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(p.id, id, "cwc");

    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
    expect(await fx().links(p.id)).toHaveLength(1);
  });

  it("다른 논문의 같은 엔티티 링크는 건드리지 않는다", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const id = await fx().seedEntity("alpha");
    await fx().insertLink(mine.id, id, "note_auto");
    await fx().insertLink(other.id, id, "note_auto");

    expect(await ch.unlinkAuto(db, { paperId: mine.id, entityId: id })).toBe(true);
    expect(await fx().links(other.id)).toHaveLength(1);
  });

  it("지울 행이 없으면 false(멱등 — 두 번 해제해도 오류가 아니다)", async () => {
    const p = await seedPaper();
    const id = await fx().seedEntity("alpha");
    expect(await ch.unlinkAuto(db, { paperId: p.id, entityId: id })).toBe(false);
  });
});

describe("parseSuggestionBatchBody — 본문 검증(라우트 400의 단일 관문)", () => {
  it("정상 본문", () => {
    const r = parseSuggestionBatchBody({
      paperId: "p1",
      approve: [{ id: "i1", slug: "alpha", name: "Alpha" }],
      reject: [{ id: "i2", reason: "무관" }],
      unlink: [{ kind: "concept", entityId: "e1" }],
      withSiblings: true,
    });
    expect(r).toEqual({
      ok: true,
      body: {
        paperId: "p1",
        approve: [{ id: "i1", slug: "alpha", name: "Alpha" }],
        reject: [{ id: "i2", reason: "무관" }],
        unlink: [{ kind: "concept", entityId: "e1" }],
        withSiblings: true,
      },
    });
  });

  it("배열이 빠지면 빈 배열·withSiblings 기본 false", () => {
    const r = parseSuggestionBatchBody({ paperId: "p1" });
    expect(r).toEqual({ ok: true, body: { paperId: "p1", approve: [], reject: [], unlink: [], withSiblings: false } });
  });

  it("paperId 없음·본문 아님·배열 아님·항목 형 오류·알 수 없는 unlink kind → 오류", () => {
    expect(parseSuggestionBatchBody(null).ok).toBe(false);
    expect(parseSuggestionBatchBody({ approve: [] }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", approve: "x" }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", approve: [{ slug: "a" }] }).ok).toBe(false);
    expect(parseSuggestionBatchBody({ paperId: "p1", unlink: [{ kind: "area", entityId: "e1" }] }).ok).toBe(false);
  });
});

describe("applySuggestionBatch — 승인", () => {
  it("체크한 항목만 승인한다(체크 해제분은 pending 그대로 — §4.D)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    await FX.concept.seedEntity("alpha");
    const keep = await seedCard(concept, p.id, "beta", true);       // 체크 해제분 — 손대지 않는다
    const approve = await seedCard(concept, p.id, "alpha", false);

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: approve }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 0 });

    const [approved] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, approve));
    expect(approved.status).toBe("approved");
    const [kept] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, keep));
    expect(kept.status).toBe("pending");
    expect(await FX.concept.links(p.id)).toHaveLength(1);
  });

  it("slug·name override가 approveNoteLink로 그대로 전달된다(유사 개념으로 접기)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    const existing = await FX.concept.seedEntity("existing-concept");
    const card = await seedCard(concept, p.id, "existng-concpt", true);   // 오타 slug를 기존으로 교정

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: card, slug: "existing-concept" }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(true);

    const links = await FX.concept.links(p.id);
    expect(links).toEqual([{ entityId: existing, source: "note" }]);      // 새 개념을 만들지 않았다
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card));
    expect((row.payload as { approvedAs?: { slug: string } }).approvedAs?.slug).toBe("existing-concept");
  });

  it("잘못된 slug 형식(대문자·공백)은 400 — parseApproveOverride 관문 한 벌", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: card, slug: "Bad Slug" }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
  });

  it("다른 논문의 카드 id가 섞이면 400(교차 승인 차단)", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    await FX.concept.seedEntity("alpha");
    const foreign = await seedCard(chOf("concept"), other.id, "alpha", false);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: foreign }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, foreign));
    expect(row.status).toBe("pending");
  });

  it("없는 카드 id → 404", async () => {
    const p = await seedPaper();
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: NIL }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(404);
  });

  it("중간 실패는 앞선 승인까지 전부 롤백한다(한 트랜잭션)", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    await FX.concept.seedEntity("alpha");
    const good = await seedCard(concept, p.id, "alpha", false);
    const bad = await seedCard(concept, p.id, "ghost", false);     // isNew=false인데 엔티티가 없다 → 실패

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [{ id: good }, { id: bad }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);

    const [first] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, good));
    expect(first.status).toBe("pending");            // 롤백 — approved가 남지 않는다
    expect(await FX.concept.links(p.id)).toHaveLength(0);
  });
});

describe("applySuggestionBatch — 거절·해제", () => {
  it("거절은 rejected + 사유를 payload에 남긴다", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [{ id: card, reason: "논문 고유 이름" }], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 0, rejected: 1, unlinked: 0, siblings: 0 });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card));
    expect(row.status).toBe("rejected");
    expect((row.payload as { rejectReason?: string }).rejectReason).toBe("논문 고유 이름");
  });

  /** M-3 — uuid가 아닌 id가 그대로 where절로 내려가면 Postgres가 던져 **500**이 된다. 이 파일의
   *  다른 실패는 전부 400/404/409로 말하는데 그 한 갈래만 고장으로 보고되면 사람이 못 읽는다. */
  it("uuid가 아닌 id는 400 — 승인·거절·해제 세 갈래 모두(500이 아니다)", async () => {
    const p = await seedPaper();
    const body = { paperId: p.id, approve: [], reject: [], unlink: [], withSiblings: false };
    const approve = await applySuggestionBatch(db, { ...body, approve: [{ id: "not-a-uuid" }] });
    expect(approve).toEqual({ ok: false, status: 400, error: "인박스 id는 uuid 형식이어야 합니다" });
    const reject = await applySuggestionBatch(db, { ...body, reject: [{ id: "42" }] });
    expect(reject).toEqual({ ok: false, status: 400, error: "인박스 id는 uuid 형식이어야 합니다" });
    const unlink = await applySuggestionBatch(db, { ...body, unlink: [{ kind: "concept", entityId: "nope" }] });
    expect(unlink).toEqual({ ok: false, status: 400, error: "entityId는 uuid 형식이어야 합니다" });
  });

  it("이미 처리된 행 거절 → 409(전체 롤백)", async () => {
    const p = await seedPaper();
    const card = await seedCard(chOf("concept"), p.id, "alpha", true);
    await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, card));

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [{ id: card }], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(409);
  });

  it("타 논문의 pending 행을 거절에 섞으면 400 — 그 행은 pending 유지, 같은 본문의 승인도 롤백(리뷰 라운드 1)", async () => {
    const mine = await seedPaper("mine");
    const other = await seedPaper("other");
    const concept = chOf("concept");
    await FX.concept.seedEntity("alpha");
    const mineApprove = await seedCard(concept, mine.id, "alpha", false);
    const foreign = await seedCard(concept, other.id, "beta", true);   // other 소유 — mine의 요청에 섞인다

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineApprove }], reject: [{ id: foreign }], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);

    const [foreignRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, foreign));
    expect(foreignRow.status).toBe("pending");            // 거절되지 않았다 — 조용히 죽이지 않는다
    const [mineRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, mineApprove));
    expect(mineRow.status).toBe("pending");                // 앞선 승인도 롤백(한 트랜잭션)
    expect(await FX.concept.links(mine.id)).toHaveLength(0);
  });

  it("채널 밖 kind(unclassified_paper) 행을 거절하면 400 — rejectSuggestion에 닿기 전에 막는다", async () => {
    const p = await seedPaper();
    const [card] = await db
      .insert(classifyInbox)
      .values({ kind: "unclassified_paper", status: "pending", payload: { paperId: p.id } })
      .returning();

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [{ id: card.id }], unlink: [], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(400);

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("pending");
  });

  it("해제는 note_auto 링크를 지우고 재상정 가드용 rejected 행을 남긴다", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("alpha");
    await FX.concept.insertLink(p.id, id, "note_auto");

    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept", entityId: id }], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 1, siblings: 0 });
    expect(await FX.concept.links(p.id)).toHaveLength(0);

    const rows = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("rejected");
    // 재상정 가드(ingest-note.ts)가 `${kind}:${payload.slug}` + payload.paperId로 읽는다 — 형상 고정.
    expect(rows[0].payload).toEqual({ paperId: p.id, slug: "alpha", reason: "unlinked", quotes: [], isNew: false });
  });

  it("같은 엔티티를 두 번 해제해도 가드 행은 하나(멱등)", async () => {
    const p = await seedPaper();
    const id = await FX.concept.seedEntity("alpha");
    await FX.concept.insertLink(p.id, id, "note_auto");
    const body = { paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept" as const, entityId: id }], withSiblings: false };

    expect(await applySuggestionBatch(db, body)).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 1, siblings: 0 });
    // 두 번째는 지울 링크가 없어 unlinked 0 — 가드 행은 새로 만들지 않는다.
    expect(await applySuggestionBatch(db, body)).toEqual({ ok: true, approved: 0, rejected: 0, unlinked: 0, siblings: 0 });
    expect(await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_concept_link"))).toHaveLength(1);
  });

  it("없는 엔티티 해제 → 404(슬러그를 모르면 가드 행을 만들 수 없다)", async () => {
    const p = await seedPaper();
    const res = await applySuggestionBatch(db, {
      paperId: p.id, approve: [], reject: [], unlink: [{ kind: "concept", entityId: NIL }], withSiblings: false,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(404);
  });
});

describe("applySuggestionBatch — withSiblings(다른 논문 N편도 제안)", () => {
  it("같은 kind+slug의 다른 논문 pending 행도 승인한다", async () => {
    const mine = await seedPaper("mine");
    const sib1 = await seedPaper("sib1");
    const sib2 = await seedPaper("sib2");
    const concept = chOf("concept");
    const mineCard = await seedCard(concept, mine.id, "emergent-abilities", true);
    const c1 = await seedCard(concept, sib1.id, "emergent-abilities", true);
    const c2 = await seedCard(concept, sib2.id, "emergent-abilities", true);
    const unrelated = await seedCard(concept, sib1.id, "other-concept", true);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard }], reject: [], unlink: [], withSiblings: true,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 2 });

    for (const id of [c1, c2]) {
      const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
      expect(row.status).toBe("approved");
    }
    const [other] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, unrelated));
    expect(other.status).toBe("pending");
    // 개념은 한 번만 만들어지고 세 논문이 같은 엔티티에 붙는다.
    const created = await db.select().from(methods).where(eq(methods.slug, "emergent-abilities"));
    expect(created).toHaveLength(1);
    for (const p of [mine, sib1, sib2]) expect(await FX.concept.links(p.id)).toHaveLength(1);
  });

  it("override한 최종 slug 기준으로 동반 대상을 찾는다", async () => {
    const mine = await seedPaper("mine");
    const sib = await seedPaper("sib");
    const concept = chOf("concept");
    await FX.concept.seedEntity("existing-concept");
    const mineCard = await seedCard(concept, mine.id, "typo-concept", true);
    const sibSameFinal = await seedCard(concept, sib.id, "existing-concept", false);   // 최종 slug와 같다 → 동반
    const sibOriginal = await seedCard(concept, sib.id, "typo-concept", true);         // 원 제안 slug → 동반 아님

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard, slug: "existing-concept" }], reject: [], unlink: [], withSiblings: true,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 1 });

    const [same] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibSameFinal));
    expect(same.status).toBe("approved");
    const [orig] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibOriginal));
    expect(orig.status).toBe("pending");
  });

  it("withSiblings=false면 다른 논문 행은 그대로 pending", async () => {
    const mine = await seedPaper("mine");
    const sib = await seedPaper("sib");
    const concept = chOf("concept");
    const mineCard = await seedCard(concept, mine.id, "shared-concept", true);
    const sibCard = await seedCard(concept, sib.id, "shared-concept", true);

    const res = await applySuggestionBatch(db, {
      paperId: mine.id, approve: [{ id: mineCard }], reject: [], unlink: [], withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 0, unlinked: 0, siblings: 0 });
    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, sibCard));
    expect(row.status).toBe("pending");
  });

  it("승인·거절·해제를 한 번에 — 카운트가 각각 맞다", async () => {
    const p = await seedPaper();
    const concept = chOf("concept");
    const benchmark = chOf("benchmark");
    await FX.concept.seedEntity("alpha");
    const autoId = await FX.benchmark.seedEntity("auto-bench");
    await FX.benchmark.insertLink(p.id, autoId, "note_auto");
    const approve = await seedCard(concept, p.id, "alpha", false);
    const reject = await seedCard(benchmark, p.id, "junk-bench", true);

    const res = await applySuggestionBatch(db, {
      paperId: p.id,
      approve: [{ id: approve }],
      reject: [{ id: reject, reason: "논문 고유 이름" }],
      unlink: [{ kind: "benchmark", entityId: autoId }],
      withSiblings: false,
    });
    expect(res).toEqual({ ok: true, approved: 1, rejected: 1, unlinked: 1, siblings: 0 });
    expect(await FX.concept.links(p.id)).toHaveLength(1);
    expect(await FX.benchmark.links(p.id)).toHaveLength(0);
  });
});
