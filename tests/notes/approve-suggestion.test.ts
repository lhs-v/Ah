/**
 * note 링크 승인 계약 — E-Task 2 의식적 통합(스펙 §3).
 *
 * 구 구조는 approveNoteTaskLink/ConceptLink/BenchmarkLink 3벌 함수의 채널별 describe 3벌이었고,
 * 벤치마크 절 머리주석이 "완전 동형"을 자인하는 복제였다. 구현이 공통 골격(approveNoteLink) +
 * 채널 기술자(note-channels.ts)로 접혔으므로 테스트도 같은 구조로 갱신한다:
 *   ① 공통 골격 계약 — describe.each로 3채널 전부에 같은 단언을 태운다(채널별로 다른 기대값
 *      — 링크 source·엔티티 origin·재승인 source — 은 픽스처 필드로 표면화. 숨은 분기 금지의 테스트판).
 *   ② 골격 단일 경로(loadNoteRow·quotesOf·override) — 채널 무관 코드라 대표 1채널만 태운다.
 *   ③ 채널별 차이 계약 — 기술자 필드가 갈리는 지점(task: isPrimary·source 승격·dedup 무게이트 /
 *      concept: dedup prefix 접기·merged 가드 / benchmark: prefix 접기 없음·merged 가드)만 채널 전용.
 *
 * 흡수 내역(삭제된 구 단언 → 대체):
 *   - task/concept/benchmark "기존 slug 승인"·"isNew 생성"·"isNew=false 미존재 실패"·"coalesce
 *     채움/안 덮음" 3벌 → ①의 공통 4계약 ×3채널.
 *   - task "payload quotes가 신규 링크에 실린다" → ① 기존-승인 계약의 quotes 단언에 합류.
 *   - concept "승인 시 payload quotes가 신규 링크에 실린다(isNew 신규 생성 갈래 포함)" → ① isNew 생성
 *     계약의 quotes 단언(리뷰 라운드에서 흡수 기록 없이 소실됐던 단언의 복원 — 생성 갈래 quotes 동승).
 *   - task "없는 인박스 id"·"이미 처리된 행", benchmark "kind 불일치" → ② 대표 1건씩(loadNoteRow는
 *     골격 공통 — 채널을 바꿔도 같은 코드가 판정한다).
 *   - task·benchmark의 slug override, task의 name override, concept "override 없으면 기존 동작"
 *     → ② concept 대표 1건씩(override 처리·approvedAs 기록은 골격 공통이고, approvedAs 기본 동작은
 *     ① 기존-승인 계약이 채널 전부에서 단언한다).
 *   - benchmark "override.slug가 merged면 실패" → ③ concept 동형 1건만 존치(같은 골격 경로 —
 *     신규 생성 갈래가 slug unique 제약에 막히는 계약. statusCol 가드 자체는 ③ merged 실패가
 *     concept·benchmark 각각 핀).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, tasks, paperTasks, classifyInbox, methods, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { approveNoteLink, rejectSuggestion } from "@/notes/approve-suggestion";
import { NOTE_CHANNELS, type NoteChannel, type NoteChannelKey } from "@/notes/note-channels";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const chOf = (key: NoteChannelKey): NoteChannel => NOTE_CHANNELS.find((c) => c.key === key)!;

async function seedPaper(db: TestDb) {
  const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
  return p;
}

/** 카드 적립 — payload 형상은 3채널 동형(기술자 도크)이라 헬퍼도 한 벌이다(구 seedInbox/seedConcept/
 *  seedBenchmarkCard 3벌의 통합). */
async function seedCard(db: TestDb, ch: NoteChannel, paperId: string, slug: string, isNew: boolean, quotes: string[] = ["q"]) {
  const [row] = await db
    .insert(classifyInbox)
    .values({ kind: ch.inboxKind, status: "pending", payload: { paperId, slug, reason: "r", quotes, isNew } })
    .returning();
  return row.id;
}

async function approvedAsOf(db: TestDb, inboxId: string) {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  return { status: row.status, approvedAs: (row.payload as { approvedAs?: { slug: string; name: string } }).approvedAs };
}

/** 채널 픽스처 — 기대값 차이(linkSource·origin·sourceAfterReapprove)는 기술자의 차이 필드와 1:1이다. */
type Fx = {
  key: NoteChannelKey;
  ch: NoteChannel;
  /** 승인 신규 링크 source — task만 "manual"(사용자 승인 provenance·G), concept·benchmark는 "note". */
  linkSource: string;
  /** 승인 신규 엔티티 origin — task만 "approved"(§5e 어휘 확장), concept·benchmark는 "promoted"(승격). */
  origin: string;
  /** 기존 note_auto 링크에 승인이 겹칠 때 source — task만 manual 승격, 나머지는 불변(quotes만 coalesce). */
  sourceAfterReapprove: string;
  seedEntity: (db: TestDb, slug: string, name: string) => Promise<{ id: string }>;
  readEntity: (db: TestDb, slug: string) => Promise<Record<string, unknown> | undefined>;
  countEntities: (db: TestDb) => Promise<number>;
  seedAutoLink: (db: TestDb, paperId: string, entityId: string, quotes?: string[]) => Promise<void>;
  readLink: (db: TestDb, paperId: string, entityId: string) => Promise<{ source: string; quotes: string[] | null } | undefined>;
  countLinks: (db: TestDb) => Promise<number>;
  /** 채널별 생성 컬럼 계약(cwcId·status) — 공통 계약 ①의 isNew 생성 테스트가 호출. */
  expectCreatedRow: (row: Record<string, unknown>) => void;
};

const FIXTURES: Fx[] = [
  {
    key: "task", ch: chOf("task"), linkSource: "manual", origin: "approved", sourceAfterReapprove: "manual",
    seedEntity: async (db, slug, name) => (await db.insert(tasks).values({ name, slug }).returning())[0],
    readEntity: async (db, slug) => (await db.select().from(tasks).where(eq(tasks.slug, slug)))[0],
    countEntities: async (db) => (await db.select().from(tasks)).length,
    seedAutoLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperTasks).values({ paperId, taskId: entityId, isPrimary: false, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, entityId))))[0],
    countLinks: async (db) => (await db.select().from(paperTasks)).length,
    expectCreatedRow: (row) => { expect(row.cwcId).toBeNull(); }, // tasks엔 status 컬럼이 없다(기술자 statusCol: null)
  },
  {
    key: "concept", ch: chOf("concept"), linkSource: "note", origin: "promoted", sourceAfterReapprove: "note_auto",
    seedEntity: async (db, slug, name) => (await db.insert(methods).values({ name, slug }).returning())[0],
    readEntity: async (db, slug) => (await db.select().from(methods).where(eq(methods.slug, slug)))[0],
    countEntities: async (db) => (await db.select().from(methods)).length,
    seedAutoLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperMethods).values({ paperId, methodId: entityId, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, entityId))))[0],
    countLinks: async (db) => (await db.select().from(paperMethods)).length,
    expectCreatedRow: (row) => { expect(row.cwcId).toBeNull(); expect(row.status).toBe("active"); },
  },
  {
    key: "benchmark", ch: chOf("benchmark"), linkSource: "note", origin: "promoted", sourceAfterReapprove: "note_auto",
    seedEntity: async (db, slug, name) => (await db.insert(benchmarks).values({ name, slug, origin: "cwc" }).returning())[0],
    readEntity: async (db, slug) => (await db.select().from(benchmarks).where(eq(benchmarks.slug, slug)))[0],
    countEntities: async (db) => (await db.select().from(benchmarks)).length,
    seedAutoLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.benchmarkId, entityId))))[0],
    countLinks: async (db) => (await db.select().from(paperBenchmarks)).length,
    expectCreatedRow: (row) => { expect(row.status).toBe("active"); }, // benchmarks엔 cwcId 컬럼이 없다
  },
];

describe.each(FIXTURES)("approveNoteLink 공통 골격 — $key 채널", (fx) => {
  it("기존 slug 승인: 링크 생성(source=채널 정책)·payload quotes 동승·인박스 approved·approvedAs 기록", async () => {
    const p = await seedPaper(db);
    const e = await fx.seedEntity(db, "existing-entry", "Existing Entry");
    const inboxId = await seedCard(db, fx.ch, p.id, "existing-entry", false, ["승인 근거 문장"]);

    const result = await approveNoteLink(db, fx.ch, inboxId);
    expect(result).toEqual({ ok: true });

    const link = await fx.readLink(db, p.id, e.id);
    expect(link).toBeDefined();
    expect(link!.source).toBe(fx.linkSource);
    expect(link!.quotes).toEqual(["승인 근거 문장"]);

    const after = await approvedAsOf(db, inboxId);
    expect(after.status).toBe("approved");
    expect(after.approvedAs).toEqual({ slug: "existing-entry", name: "Existing Entry" });
  });

  it("isNew 승인: 엔티티 생성(origin=채널 정책·labelFromSlug 표시명) 후 연결·payload quotes 동승", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, fx.ch, p.id, "brand-new-entry", true, ["신규 생성 근거"]);

    const result = await approveNoteLink(db, fx.ch, inboxId);
    expect(result).toEqual({ ok: true });

    const created = await fx.readEntity(db, "brand-new-entry");
    expect(created).toBeDefined();
    expect(created!.origin).toBe(fx.origin);
    // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
    expect(created!.name).toBe("Brand New Entry");
    fx.expectCreatedRow(created!); // 채널별 생성 컬럼 계약(cwcId·status)

    const link = await fx.readLink(db, p.id, created!.id as string);
    expect(link).toBeDefined();
    expect(link!.source).toBe(fx.linkSource);
    expect(link!.quotes).toEqual(["신규 생성 근거"]); // 신규 생성 갈래도 카드 quotes가 링크에 실린다
  });

  it("isNew=false인데 slug 미존재면 생성·연결 없이 실패, 인박스는 pending 유지(실존 검증)", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, fx.ch, p.id, "ghost-slug", false);

    const result = await approveNoteLink(db, fx.ch, inboxId);
    expect(result.ok).toBe(false);

    expect(await fx.readEntity(db, "ghost-slug")).toBeUndefined();
    expect(await fx.countLinks(db)).toBe(0);
    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("pending");
  });

  it("기존 note_auto 링크에 승인이 겹치면 quotes null만 채우고 있으면 안 덮는다(coalesce — 채널별 upsert SQL 핀)", async () => {
    const p = await seedPaper(db);
    const eFill = await fx.seedEntity(db, "fill-entry", "Fill");
    const eKeep = await fx.seedEntity(db, "keep-entry", "Keep");
    await fx.seedAutoLink(db, p.id, eFill.id); // quotes null(구 링크)
    await fx.seedAutoLink(db, p.id, eKeep.id, ["원본"]);

    const idFill = await seedCard(db, fx.ch, p.id, "fill-entry", false, ["카드 인용"]);
    const idKeep = await seedCard(db, fx.ch, p.id, "keep-entry", false, ["다른 인용"]);
    expect((await approveNoteLink(db, fx.ch, idFill)).ok).toBe(true);
    expect((await approveNoteLink(db, fx.ch, idKeep)).ok).toBe(true);

    const lFill = await fx.readLink(db, p.id, eFill.id);
    expect(lFill!.quotes).toEqual(["카드 인용"]); // null → 채움
    expect(lFill!.source).toBe(fx.sourceAfterReapprove); // task만 manual 승격 — 채널 차이의 표면화
    const lKeep = await fx.readLink(db, p.id, eKeep.id);
    expect(lKeep!.quotes).toEqual(["원본"]); // 기존 quotes 보존
  });
});

// ── 골격 단일 경로(채널 무관 코드 — 대표 1채널만: loadNoteRow·quotesOf·override는 공통 함수 소속) ──
describe("approveNoteLink 골격 단일 경로", () => {
  it("존재하지 않는 인박스 id → {ok:false}", async () => {
    const result = await approveNoteLink(db, chOf("task"), "00000000-0000-0000-0000-000000000000");
    expect(result.ok).toBe(false);
  });

  it("이미 처리된(approved) 인박스 행 → {ok:false}", async () => {
    const p = await seedPaper(db);
    const [row] = await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "approved",
      payload: { paperId: p.id, slug: "language-modelling", reason: "r", quotes: ["q"], isNew: false },
    }).returning();

    const result = await approveNoteLink(db, chOf("task"), row.id);
    expect(result.ok).toBe(false);
  });

  it("kind 불일치(concept 카드에 task 채널로 호출) → {ok:false}, 부작용 없음(여전히 pending)", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, chOf("concept"), p.id, "attention", false);

    const result = await approveNoteLink(db, chOf("task"), inboxId);
    expect(result.ok).toBe(false);

    const [inboxRow] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(inboxRow.status).toBe("pending");
  });

  // E-1 Task 2: 승인 시점 override — dedup(보수적 결정론)이 일부러 놓치는 "의미 유사"를 사람이 교정.
  it("승인 시 slug override로 다른 기존 엔티티에 연결한다(신규 생성 없음·approvedAs는 최종 slug/name)", async () => {
    const p = await seedPaper(db);
    const fx = FIXTURES[1]; // concept 대표 — override의 원 서식지(E-1)
    const exist = await fx.seedEntity(db, "dilated-convolution", "Dilated Convolution");
    const inboxId = await seedCard(db, fx.ch, p.id, "atrous-algorithm", true);

    const before = await fx.countEntities(db);
    const res = await approveNoteLink(db, fx.ch, inboxId, { slug: "dilated-convolution" });
    expect(res.ok).toBe(true);
    expect(await fx.countEntities(db)).toBe(before); // atrous-algorithm은 생성되지 않음
    expect(await fx.readEntity(db, "atrous-algorithm")).toBeUndefined();
    expect(await fx.readLink(db, p.id, exist.id)).toBeDefined();

    const after = await approvedAsOf(db, inboxId);
    expect(after.approvedAs).toEqual({ slug: "dilated-convolution", name: "Dilated Convolution" });
  });

  it("승인 시 name override로 표시명을 지정한다(신규 생성 — labelFromSlug 기본값 대체)", async () => {
    const p = await seedPaper(db);
    const fx = FIXTURES[1]; // concept 대표
    const inboxId = await seedCard(db, fx.ch, p.id, "atrous-algorithm", true);

    const res = await approveNoteLink(db, fx.ch, inboxId, { name: "Atrous (Dilated) Convolution" });
    expect(res.ok).toBe(true);

    const created = await fx.readEntity(db, "atrous-algorithm");
    expect(created).toBeDefined();
    expect(created!.name).toBe("Atrous (Dilated) Convolution");

    const after = await approvedAsOf(db, inboxId);
    expect(after.approvedAs).toEqual({ slug: "atrous-algorithm", name: "Atrous (Dilated) Convolution" });
  });

  it("override.slug가 미존재 + 원 제안 isNew=false면 오류(실존 검증 유지 — override가 우회로 아님)", async () => {
    const p = await seedPaper(db);
    const fx = FIXTURES[1]; // concept 대표
    const inboxId = await seedCard(db, fx.ch, p.id, "attention", false);

    const res = await approveNoteLink(db, fx.ch, inboxId, { slug: "ghost-concept" });
    expect(res.ok).toBe(false);
    expect(await fx.readEntity(db, "ghost-concept")).toBeUndefined();
    expect(await fx.countLinks(db)).toBe(0);
  });

  // quotes 정규화는 quotesOf 단일 원천이라 대표 1채널(task)로 충분 — []를 저장하면 coalesce가
  // non-null로 보고 이후 재충전을 막는다(구 스위트의 "task 한쪽으로 충분" 선언 그대로).
  it("payload quotes가 빈 배열이면 []가 아니라 null로 착지한다(reason만 있는 카드)", async () => {
    const p = await seedPaper(db);
    const fx = FIXTURES[0];
    const e = await fx.seedEntity(db, "language-modelling", "LM");
    const inboxId = await seedCard(db, fx.ch, p.id, "language-modelling", false, []);

    expect((await approveNoteLink(db, fx.ch, inboxId)).ok).toBe(true);
    const link = await fx.readLink(db, p.id, e.id);
    expect(link!.quotes).toBeNull();
  });

  it("quotes 필드가 없는 구형 payload는 null로 착지한다", async () => {
    const p = await seedPaper(db);
    const fx = FIXTURES[0];
    const e = await fx.seedEntity(db, "language-modelling", "LM");
    const [row] = await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "pending",
      payload: { paperId: p.id, slug: "language-modelling", reason: "r", isNew: false }, // quotes 키 자체가 없음
    }).returning();

    expect((await approveNoteLink(db, fx.ch, row.id)).ok).toBe(true);
    const link = await fx.readLink(db, p.id, e.id);
    expect(link!.quotes).toBeNull();
  });
});

// ── 채널별 차이 계약 — 기술자 필드가 갈리는 지점만(스펙 §3 "차이는 기술자 필드로 표면화"의 테스트판) ──

describe("task 채널 차이 계약", () => {
  it("isPrimary: 선행 primary 없으면 true, 있으면 false(§6b — 승인이 기존 primary 배치를 흔들지 않음)", async () => {
    // 논문 1 — primary 없음: 첫 승인이 primary가 된다.
    const p1 = await seedPaper(db);
    const [t1] = await db.insert(tasks).values({ name: "Language Modelling", slug: "language-modelling" }).returning();
    const id1 = await seedCard(db, chOf("task"), p1.id, "language-modelling", false);
    expect((await approveNoteLink(db, chOf("task"), id1)).ok).toBe(true);
    const [l1] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p1.id), eq(paperTasks.taskId, t1.id)));
    expect(l1.isPrimary).toBe(true);

    // 논문 2 — 선행 primary 보유: 새 행은 false.
    const p2 = await seedPaper(db);
    const [prim] = await db.insert(tasks).values({ name: "Vision", slug: "vision" }).returning();
    await db.insert(paperTasks).values({ paperId: p2.id, taskId: prim.id, isPrimary: true, source: "cwc" });
    const id2 = await seedCard(db, chOf("task"), p2.id, "language-modelling", false);
    expect((await approveNoteLink(db, chOf("task"), id2)).ok).toBe(true);
    const [l2] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p2.id), eq(paperTasks.taskId, t1.id)));
    expect(l2.isPrimary).toBe(false);
  });

  it("기존 cwc paper_task에 승인이 겹치면 source=manual 승격·primary 보존(G — provenance, task만의 upsert set)", async () => {
    const p = await seedPaper(db);
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "LM", slug: "language-modeling" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id, isPrimary: true, source: "cwc" });
    const inboxId = await seedCard(db, chOf("task"), p.id, "language-modeling", false);

    expect((await approveNoteLink(db, chOf("task"), inboxId)).ok).toBe(true);
    const [link] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p.id), eq(paperTasks.taskId, t.id)));
    expect(link.source).toBe("manual"); // 승격
    expect(link.isPrimary).toBe(true);  // primary 보존
  });

  // E-Task 2 신규 핀: task 채널엔 dedup 게이트가 없다(기술자 dedup: null — 스펙 §3 문언과 달리 실코드
  // 실측·순수 리팩터라 게이트를 켜지 않았다). 개념이라면 prefix 접기로 기존에 강등됐을 입력이
  // task에서는 새 엔티티로 생성된다 — 게이트가 조용히 생기면 여기가 빨개진다.
  it("dedup 게이트 없음: 기존 태스크의 prefix 확장 slug도 isNew 승인 시 접지 않고 새로 생성한다", async () => {
    const p = await seedPaper(db);
    await db.insert(tasks).values({ name: "Language Modelling", slug: "language-modelling" });
    const inboxId = await seedCard(db, chOf("task"), p.id, "language-modelling-lm", true);

    expect((await approveNoteLink(db, chOf("task"), inboxId)).ok).toBe(true);
    const [created] = await db.select().from(tasks).where(eq(tasks.slug, "language-modelling-lm"));
    expect(created).toBeDefined(); // 접혔다면 생성되지 않았을 것
    expect(created.origin).toBe("approved");
  });
});

describe("concept 채널 차이 계약", () => {
  it("승인 시 dedup — false-new 개념은 기존 active에 링크(prefix 접기 켬·새 methods 생성 없음, B)", async () => {
    const p = await seedPaper(db);
    const [exist] = await db.insert(methods).values({
      cwcId: "m1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla",
    }).returning();
    const inboxId = await seedCard(db, chOf("concept"), p.id, "multi-latent-attention", true);

    const before = (await db.select().from(methods)).length;
    const res = await approveNoteLink(db, chOf("concept"), inboxId);
    expect(res.ok).toBe(true);
    expect((await db.select().from(methods)).length).toBe(before); // 새 개념 없음
    const links = await db.select().from(paperMethods).where(eq(paperMethods.methodId, exist.id));
    expect(links).toHaveLength(1); // 기존에 링크
  });

  it("merged 개념 slug(isNew=false)는 승인 실패(dead pointer 방지 — statusCol 가드, D)", async () => {
    const p = await seedPaper(db);
    await db.insert(methods).values({ name: "dead", slug: "dead-concept", origin: "promoted", status: "merged" });
    const inboxId = await seedCard(db, chOf("concept"), p.id, "dead-concept", false);

    const res = await approveNoteLink(db, chOf("concept"), inboxId);
    expect(res.ok).toBe(false);
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });

  it("override.slug가 merged 개념이면 연결·생성 둘 다 실패(merged 가드는 override에도 적용)", async () => {
    const p = await seedPaper(db);
    await db.insert(methods).values({ name: "dead", slug: "dead-concept", origin: "promoted", status: "merged" });
    const inboxId = await seedCard(db, chOf("concept"), p.id, "atrous-algorithm", true);

    const res = await approveNoteLink(db, chOf("concept"), inboxId, { slug: "dead-concept" });
    // isNew=true 원 제안이므로 신규 생성 경로로 가지만, slug unique 제약(merged 행이 이미 점유)에 막혀 실패해야 함.
    expect(res.ok).toBe(false);
    const rows = await db.select().from(methods).where(eq(methods.slug, "dead-concept"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("merged"); // 여전히 merged, active로 바뀌지 않음
    expect(await db.select().from(paperMethods)).toHaveLength(0);
  });
});

describe("concept 채널 — 예약 slug", () => {
  it("isNew 승인이 예약 slug(proposals)면 생성 0행 갈래 그대로 실패(개념 생성 실패) · 인박스는 pending 유지", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, chOf("concept"), p.id, "proposals", true);
    const res = await approveNoteLink(db, chOf("concept"), inboxId);
    expect(res).toEqual({ ok: false, error: chOf("concept").createFailedError });
    expect(await db.select().from(methods)).toHaveLength(0);
    expect((await approvedAsOf(db, inboxId)).status).toBe("pending");
  });
});

describe("benchmark 채널 차이 계약", () => {
  it("승인 시 dedup — 토큰집합 동일(순서 무관)이면 기존 active에 접는다(exact·alias만 쓰는 벤치마크판 배선 핀)", async () => {
    const p = await seedPaper(db);
    const [exist] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    const inboxId = await seedCard(db, chOf("benchmark"), p.id, "2024-aime", true);

    const before = (await db.select().from(benchmarks)).length;
    const res = await approveNoteLink(db, chOf("benchmark"), inboxId);
    expect(res.ok).toBe(true);
    expect((await db.select().from(benchmarks)).length).toBe(before); // 새 벤치마크 없음
    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, exist.id));
    expect(links).toHaveLength(1); // 기존에 링크
  });

  it("벤치마크 패밀리 접미는 기존에 접지 않고 새로 생성한다(prefix 접기 없음 — 리뷰 실측 5쌍 반영)", async () => {
    const p = await seedPaper(db);
    const [base] = await db.insert(benchmarks).values({ name: "SWE-bench", slug: "swe-bench", origin: "cwc" }).returning();
    const inboxId = await seedCard(db, chOf("benchmark"), p.id, "swe-bench-verified", true);

    const res = await approveNoteLink(db, chOf("benchmark"), inboxId);
    expect(res.ok).toBe(true);
    // Verified는 SWE-bench의 표기 변형이 아니라 별개 벤치마크 — 기존으로 접으면 잘못된 링크가 된다.
    const [created] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "swe-bench-verified"));
    expect(created).toBeDefined();
    expect(created.origin).toBe("promoted");
    const links = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, p.id), eq(paperBenchmarks.benchmarkId, created.id)));
    expect(links).toHaveLength(1);
    expect(await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, base.id))).toHaveLength(0);
  });

  it("사람이 승격한 개념은 created_by='user'다 — userTouched ⓪·0049 백필과 같은 불변식(최종 물결 재리뷰 #1)", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, chOf("concept"), p.id, "brand-new-idea", true);
    const res = await approveNoteLink(db, chOf("concept"), inboxId);
    expect(res.ok).toBe(true);
    const [created] = await db.select().from(methods).where(eq(methods.slug, "brand-new-idea"));
    expect(created.origin).toBe("promoted");
    expect(created.createdBy).toBe("user");
  });

  it("merged 벤치마크 slug(isNew=false)는 승인 실패(dead pointer 방지 — statusCol 가드, 개념 동형)", async () => {
    const p = await seedPaper(db);
    await db.insert(benchmarks).values({ name: "dead", slug: "dead-bench", origin: "promoted", status: "merged" });
    const inboxId = await seedCard(db, chOf("benchmark"), p.id, "dead-bench", false);

    const res = await approveNoteLink(db, chOf("benchmark"), inboxId);
    expect(res.ok).toBe(false);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });

  // E-Task 2 리뷰 라운드 핀: benchmarkChannel.insertEntity의 onConflictDoNothing — 생성 경로가 merged
  // 행과 충돌해도 부활시키지 않는다. concept 쪽만 핀돼 있던 비대칭의 보수(insertEntity가 채널별
  // 클로저라 SQL도 채널별 — DoNothing이 DoUpdate(status 복원)로 바뀌면 이 테스트만 빨갛다. 뮤턴트 킬 실측).
  it("merged 벤치마크 slug와 충돌하는 isNew 생성은 dead pointer를 되살리지 않는다(생성 경로 비부활)", async () => {
    const p = await seedPaper(db);
    await db.insert(benchmarks).values({ name: "dead", slug: "dead-bench", origin: "promoted", status: "merged" });
    const inboxId = await seedCard(db, chOf("benchmark"), p.id, "dead-bench", true);

    const res = await approveNoteLink(db, chOf("benchmark"), inboxId);
    // active 조회·dedup(active 어휘라 merged 무히트) 모두 못 찾고 생성 경로로 가지만, slug unique
    // 제약(merged 행 점유)에 DoNothing으로 막혀 실패해야 한다 — 부활(active 전환)은 병합 해제 행위다.
    expect(res.ok).toBe(false);
    const rows = await db.select().from(benchmarks).where(eq(benchmarks.slug, "dead-bench"));
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("merged"); // active로 부활하지 않는다
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });
});

describe("rejectSuggestion", () => {
  it("사유가 있으면 payload.rejectReason에 저장하고 status를 rejected로 바꾼다", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, chOf("task"), p.id, "language-modelling", false);

    const result = await rejectSuggestion(db, inboxId, "안 맞음");
    expect(result).toEqual({ ok: true });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(row.status).toBe("rejected");
    expect((row.payload as { rejectReason?: string }).rejectReason).toBe("안 맞음");
  });

  it("사유가 빈 문자열/미제공이면 rejectReason 키를 추가하지 않고 payload 원형을 유지한다", async () => {
    const p = await seedPaper(db);
    const inboxId = await seedCard(db, chOf("task"), p.id, "language-modelling", false);
    const [before] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));

    const result = await rejectSuggestion(db, inboxId);
    expect(result).toEqual({ ok: true });

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
    expect(row.status).toBe("rejected");
    expect(row.payload).toEqual(before.payload);
    expect(Object.prototype.hasOwnProperty.call(row.payload as object, "rejectReason")).toBe(false);
  });

  it("존재하지 않는 인박스 id → {ok:false, status:404}", async () => {
    const result = await rejectSuggestion(db, "00000000-0000-0000-0000-000000000000", "r");
    expect(result).toEqual({ ok: false, status: 404, error: expect.any(String) });
  });

  it("이미 처리된(approved) 행 → {ok:false, status:409}", async () => {
    const p = await seedPaper(db);
    const [row] = await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "approved",
      payload: { paperId: p.id, slug: "language-modelling", reason: "r", quotes: ["q"], isNew: false },
    }).returning();

    const result = await rejectSuggestion(db, row.id, "r");
    expect(result).toEqual({ ok: false, status: 409, error: expect.any(String) });
  });
});
