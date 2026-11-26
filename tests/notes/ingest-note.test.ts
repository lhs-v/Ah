/**
 * Pass A/B 인입 계약 — E-Task 2 의식적 통합(스펙 §3).
 *
 * 구 구조는 ingestSuggestions의 task/concept 겸용 테스트 + "개념 채널과 완전 동형" 벤치마크 미러 절이었다.
 * 구현이 채널 기술자 순회(note-channels.ts) 1벌로 접혔으므로 테스트도 같은 구조로 갱신한다:
 *   ① 공통 채널 루프 계약 — describe.each로 3채널 전부에 같은 단언(자동 링크·재실행 coalesce·
 *      §5d 가드·미존재 드롭·적립 보호)을 태운다. 채널별 시드 차이는 픽스처 필드로 표면화.
 *   ② 채널별 차이 계약 — 기술자 필드가 갈리는 지점만(task: 자동 primary·dedup 무게이트 /
 *      concept: prefix 접기 강등 배선 / benchmark: alias 강등·prefix 접기 없음·merged 드롭).
 *   ③ 채널 무관 계약(area 재상정 가드·배치 내 중복·suggestVersion·카운터 합산)은 개별 유지.
 *
 * 흡수 내역(삭제된 구 단언 → 대체):
 *   - "isNew=false 자동 적용 + isNew=true 인박스"(task·concept 겸용)와 벤치마크판, "자동 적용 링크에
 *     quotes가 실린다" → ①-자동링크 ×3채널(quotes 단언 포함).
 *   - "재실행이 quotes 없는 링크를 채운다"·"이미 quotes 있으면 안 덮는다"와 벤치마크판(한 테스트로
 *     합쳐져 있던 것) → ①-coalesce ×3채널.
 *   - "거절된 (paperId,kind,slug) 자동 적용 안 함"·"pending 제안도 자동 적용 안 함"·"거절/pending이
 *     재충전도 차단"과 벤치마크판 → ①-§5d 가드 ×3채널(rejected·pending 카드를 한 테스트에서 둘 다 시드).
 *   - "isNew=false 미존재 드롭"과 벤치마크판의 ghost 부분 → ①-미존재 드롭 ×3채널(벤치마크 merged
 *     드롭은 statusCol 채널 고유라 ②에 존치).
 *   - "이미 연결된 task/concept은 재제안하지 않고 신규만 적립"·"isNew=true라도 이미 연결된 slug는
 *     적립 안 함"과 벤치마크판 → ①-적립 보호 ×3채널(dedup 어휘 밖 시드 이유는 픽스처 주석) +
 *     ③-혼합 카운터(교차 채널 합산이 남긴 몫).
 *   - task isPrimary 계약 → ②-task(선행 primary 불변 · primary 0이면 첫 자동 링크가 주 태스크).
 *   - quotes 빈 제안 → null(task·method 겸용) → 정규화는 공통 루프 1벌 소속이라 ③에 task 대표 1건 존치.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, classifyInbox, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { ingestNote, ingestSuggestions, sourceHashOf } from "@/notes/ingest-note";
import { SUGGEST_PROMPT_VERSION } from "@/notes/prompts";

type TestDb = Awaited<ReturnType<typeof createTestDb>>;
let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

const RAW_A = JSON.stringify({
  summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});

describe("ingest-note", () => {
  it("ingestNote: 파스→앵커 검증→upsert, 재실행 시 교체(중복 행 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: { areaSlugs: ["lm"] } });
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: { areaSlugs: ["lm"] } });
    const rows = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(rows).toHaveLength(1);
    const secs = rows[0].sections as Record<string, { anchors: Array<{ verified: boolean }> }>;
    const bg = secs.background;
    expect(bg.anchors[0].verified).toBe(true); // fullText 실존 → verified
    expect(rows[0].sourceHash).toBe(sourceHashOf("we study scaling laws."));
    // h1-4 A: summary는 sections._summary 특수 키로 저장(마이그레이션 회피), 앵커도 검증된다.
    const summary = secs._summary as unknown as { md: string; anchors: Array<{ verified: boolean }> };
    expect(summary.md).toBe("scaling law를 실증한 논문.");
    expect(summary.anchors[0].verified).toBe(true);
  });

  it("ingestNote: 한국어가 아닌 절이 있으면 저장하지 않고 실패한다(잡이 실패로 세어 나중에 다시 묻는다 — 기존 노트는 그대로)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const zh = JSON.stringify({
      summary: { md: "本文提出一种新的 scaling law 分析方法，并在多个 benchmark 上验证其有效性，结果表明模型规模与性能之间存在稳定关系。", anchors: [] },
      sections: { background: { md: "**scaling law** 연구.", anchors: [], status: "ok" } },
      signals: {},
    });
    await expect(ingestNote(db, p.id, zh, { model: "codex", effort: "cli-default", contextSnapshot: {} })).rejects.toThrow(/한국어가 아니다.*_summary/);
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(((row.sections as Record<string, { md: string }>)._summary).md).toBe("scaling law를 실증한 논문."); // 앞 노트 그대로
    expect(row.model).toBe("opus");
  });

  it("ingestNote: summary 없는 출력도 sections._summary 빈값으로 안전 저장(구 노트 하위호환)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    const rawNoSummary = JSON.stringify({ sections: { background: { md: "본문.", anchors: [], status: "ok" } }, signals: {} });
    await ingestNote(db, p.id, rawNoSummary, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    const summary = (row.sections as Record<string, unknown>)._summary as { md: string; anchors: unknown[] };
    expect(summary).toEqual({ md: "", anchors: [] });
  });

  it("ingestSuggestions: 제안을 인박스에 적립하고, rejected 동일 제안은 재상정 가드로 스킵", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // 구 버전은 이 자리를 note_area_suggest로 셨다 — area kind는 앵커 묶음에서 은퇴했으므로 링크 채널로 옮긴다
    // (가드 자체는 채널 무관 로직이다: (paperId, kind, slug) 대조).
    await db.insert(classifyInbox).values({ kind: "note_concept_link", status: "rejected", payload: { paperId: p.id, slug: "vision" } });
    const raw = JSON.stringify({
      conceptLinks: [{ slug: "vision", reason: "재상정 시도", quotes: ["x"], isNew: true }], // 거절된 것 — 스킵돼야
      taskLinks: [{ slug: "language-modelling", reason: "LM task", quotes: ["language model"], isNew: true }],
    });
    const res = await ingestSuggestions(db, p.id, raw);
    expect(res.deposited).toBe(1); // taskLink 1건만 적립
    expect(res.autoApplied).toBe(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_task_link");
    expect((pend[0].payload as { paperId: string }).paperId).toBe(p.id);
  });

  it("ingestSuggestions: 같은 출력 안에 동일 (kind,slug)가 반복돼도 1건만 적립한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "language-modelling", reason: "r1", quotes: ["q1"], isNew: true },
        { slug: "language-modelling", reason: "r2", quotes: ["q2"], isNew: true }, // 배치 내 중복 — LLM 출력 불신
      ],
      conceptLinks: [],
    });
    const res = await ingestSuggestions(db, p.id, raw);
    expect(res.deposited).toBe(1);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  it("ingestSuggestions: 같은 pending 제안이 이미 있으면 중복 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ taskLinks: [{ slug: "lm", reason: "r", quotes: ["q"], isNew: true }], conceptLinks: [] });
    await ingestSuggestions(db, p.id, raw);
    await ingestSuggestions(db, p.id, raw);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  // T6(§5) — area 제안 폐지. 앵커 묶음이 그 kind 값을 enum에서 지웠다(0053 행 삭제 · T9 enum) — 이 it은 구 프롬프트 출력
  // 필드(areaSuggest)가 와도 카드가 0임을 핀한다.
  it("ingestSuggestions: 구 프롬프트 출력의 areaSuggest가 와도 area 카드를 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      areaSuggest: { slug: "lm", reason: "구 출력", quotes: ["q"] },
      taskLinks: [], conceptLinks: [], benchmarkLinks: [],
    });
    const res = await ingestSuggestions(db, p.id, raw);
    expect(res.deposited).toBe(0);
    const rows = await db.select().from(classifyInbox);
    expect(rows).toHaveLength(0); // 구 area 카드가 아예 안 생긴다
  });

  it("ingestSuggestions: 상한 초과 드롭 수(droppedOverCap)를 결과로 전달한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      taskLinks: [],
      conceptLinks: [
        { slug: "new-c1", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c2", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c3", reason: "r", quotes: ["q"], isNew: true },
        { slug: "new-c4", reason: "r", quotes: ["q"], isNew: true }, // 상한 초과 — 파서가 자른다
      ],
      benchmarkLinks: [],
    });
    const res = await ingestSuggestions(db, p.id, raw);
    expect(res.droppedOverCap).toBe(1);
    expect(res.deposited).toBe(3); // 상한 안쪽 3건만 인박스 원장에 닿는다(상한은 여전히 파서 층 SUGGEST_NEW_CAP)
    // 개념 층 §2.1(K2) — 새 개념은 더 이상 pending으로 대기하지 않는다. 원장 행은 approved로 남고
    // 개념은 즉시 생긴다(new-c1/new-c2/new-c3는 `new` 토큰 1개를 공유하지만 Jaccard 1/3 < 0.6이라
    // 접히지 않는다 — fold 없이 전부 생성).
    const rows = await db.select().from(classifyInbox);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.status === "approved")).toBe(true);
    expect(rows.map((r) => (r.payload as { slug: string }).slug).sort()).toEqual(["new-c1", "new-c2", "new-c3"]);
    const made = await db.select().from(methods).orderBy(methods.slug);
    expect(made.map((m) => m.slug)).toEqual(["new-c1", "new-c2", "new-c3"]);
    expect(made.every((m) => m.origin === "auto" && m.createdBy === "auto" && m.firstPaperId === p.id)).toBe(true);
  });

  // 카운터는 채널 합산이다(IngestSuggestionsResult 도크 — task+concept+benchmark) — 공통 루프가 채널을
  // 하나씩 돌아도 합산 의미가 유지되는지의 대표 1건(구 task·concept 겸용 테스트의 교차 채널 몫 흡수).
  it("ingestSuggestions: 세 채널 혼합 출력에서 autoApplied·deposited가 채널 합산으로 집계된다", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" });
    await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" });
    await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }],
      conceptLinks: [
        { slug: "attention", reason: "r", quotes: ["q"], isNew: false },
        { slug: "brand-new-concept", reason: "r", quotes: ["q"], isNew: true },
      ],
      benchmarkLinks: [{ slug: "aime-2024", reason: "r", quotes: ["q"], isNew: false }],
    });
    const res = await ingestSuggestions(db, paper.id, raw);
    expect(res.autoApplied).toBe(3); // 세 채널 즉시 링크 합산(자동 승인 생성분은 이 카운터가 아니다)
    expect(res.deposited).toBe(1); // 발명 1건 — 개념 층 §2.1 뒤로는 pending 카드가 아니라 자동 승인 원장 행
    const inbox = await db.select().from(classifyInbox);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].status).toBe("approved");
    expect((inbox[0].payload as { slug: string }).slug).toBe("brand-new-concept");
    const [made] = await db.select().from(methods).where(eq(methods.slug, "brand-new-concept"));
    expect(made.origin).toBe("auto"); // 즉시 생성 — 사람 승인(promoted)이 아니다
  });

  // quotes 정규화([] → null)는 공통 루프 1벌 소속이라 대표 1채널(task)로 충분 — []를 저장하면
  // coalesce가 non-null로 보고 이후 재충전을 막는다(구 task·method 겸용 단언 흡수).
  it("ingestSuggestions: quotes 빈 제안은 []가 아니라 null로 착지(빈 배열이 이후 재충전을 막지 않게)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    // reason만 있고 quotes는 빈 제안 — 파서는 살리지만(근거=reason) 저장은 null이어야 한다.
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "retrieval", reason: "r", quotes: [], isNew: false }], conceptLinks: [] });
    await ingestSuggestions(db, paper.id, raw);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toBeNull();
  });

  it("ingestNote: 재생성 시 updatedAt이 createdAt 이후(이상)로 갱신된다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [n1] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    // 두 저장이 같은 밀리초에 찍히면 아래 "뒤 시각 > 앞 시각"이 우연히 깨졌다(가끔 실패 — 2026-11-26 전체 회차) · 시계가 넘어가게 둔다
    await new Promise((r) => setTimeout(r, 2));
    await ingestNote(db, p.id, RAW_A, { model: "opus2", effort: "cli-default", contextSnapshot: {} }); // 재생성
    const [n2] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(n2.updatedAt.getTime()).toBeGreaterThanOrEqual(n1.createdAt.getTime());
    expect(n2.updatedAt.getTime()).toBeGreaterThan(n1.updatedAt.getTime());
    expect(n2.model).toBe("opus2");
    // ⚠ createdAt은 재생성에도 **불변**이다(upsert set에 createdAt이 없다 — ingest-note.ts values
    // 주석). 기준선 오염 카운터(enrich-targets.ts candidatesOfKind)가 이 불변에 기댄다: 판정이
    // "노트 생성이 기준선 기록보다 늦은가"라, 재생성이 createdAt을 밀면 정상 재생성 전량이 오염
    // 오탐이 되고 유일 처방(ENRICH_PROMPT_VERSION 상향 = 전량 LLM 재검토)이 유령 신호로 집행된다.
    expect(n2.createdAt.getTime()).toBe(n1.createdAt.getTime());
  });

  // effort provenance — model과 정확히 대칭. "effort를 올렸더니 노트가 나아졌나"를 노트 단위로
  // 비교하려면 회차 단위 job_runs.summary가 아니라 노트 행에 남아야 한다.
  it("ingestNote: meta.effort를 paper_notes.effort에 기록한다(model과 대칭)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "high", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.model).toBe("opus");
    expect(row.effort).toBe("high");
  });

  it("ingestNote: 재생성 시 effort도 교체된다(model과 같은 upsert set)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "xhigh", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.effort).toBe("xhigh");
  });

  // 백필하지 않는다는 계약의 못: 컬럼은 nullable이라 "effort 미기록"(도입 전 생성된 노트)이
  // NULL로 정직하게 남는다. NOT NULL + 기본값으로 바꾸면 안 쓴 effort를 쓴 것처럼 속인다.
  it("paper_notes.effort는 nullable — effort 미기록 노트는 NULL로 남는다(백필 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await db.insert(paperNotes).values({
      paperId: p.id, sections: {}, signals: {}, contextSnapshot: {},
      model: "m", promptVersion: "pv", sourceHash: sourceHashOf("x"),
    }); // effort 미전달 = 도입 전에 생성된 노트
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.effort).toBeNull();
  });

  // A/B 버전 분리 — 노트는 Pass A 산출물이고 Pass B의 입력이다. A가 재실행되면 노트가 바뀌므로
  // 그 노트에 대한 B 결과도 무효 → suggestVersion을 null로 리셋해 B 대상 판정이 자동으로 참이 된다.
  it("ingestNote: suggestVersion을 null로 리셋한다(노트가 바뀌면 B도 무효)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    await ingestSuggestions(db, p.id, JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [] }));
    const [before] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(before.suggestVersion).toBe(SUGGEST_PROMPT_VERSION); // B가 처리한 상태

    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} }); // A 재실행
    const [after] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(after.suggestVersion).toBeNull();
  });

  it("ingestNote: 최초 삽입 시 suggestVersion은 null(아직 B가 처리 안 함)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.suggestVersion).toBeNull();
  });

  it("ingestSuggestions: 제안이 0건이어도 suggestVersion을 기록한다(빈 출력도 정상 처리 — 재실행 방지)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestNote(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const res = await ingestSuggestions(db, p.id, JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [] }));
    expect(res.deposited).toBe(0);
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.suggestVersion).toBe(SUGGEST_PROMPT_VERSION);
  });
});

// ── 공통 채널 루프 계약(E-Task 2) — 3채널 전부 같은 단언, 시드 차이는 픽스처 필드 ────────────────

type IngestFx = {
  key: "task" | "concept" | "benchmark";
  kind: "note_task_link" | "note_concept_link" | "note_benchmark_link";
  raw: (proposals: unknown[]) => string;
  seedEntity: (db: TestDb, slug: string, name: string) => Promise<{ id: string }>;
  /** dedup 어휘(active 카탈로그)에 안 잡히는 엔티티 시드 — 적립 보호 테스트용: active면 dedup이
   *  slug 동일을 먼저 isNew=false로 강등해 적립 가드에 도달하지 못한다. linked 대조는 status 무관이라
   *  isNew=true인 채 "이미 링크됨"에 걸리는 실제 갈래는 non-active 링크다(task는 dedup 자체가 없어
   *  일반 시드 그대로 — 채널 차이의 표면화). */
  seedEntityOutsideDedupVocab: (db: TestDb, slug: string) => Promise<{ id: string }>;
  seedLink: (db: TestDb, paperId: string, entityId: string, quotes?: string[]) => Promise<void>;
  readLink: (db: TestDb, paperId: string, entityId: string) => Promise<{ source: string; quotes: string[] | null } | undefined>;
  /** 발명(isNew=true) 제안의 착지 — 개념만 자동 승인(개념 층 §2.1·K2)이라 인박스 행이 pending 카드가
   *  아니라 approved 원장으로 남고 개념이 즉시 생긴다. 나머지 두 채널은 여전히 사람 대기 카드다
   *  (기술자 필드 autoApproveNew의 테스트판 — 값이 뒤집히면 여기가 빨개진다). */
  newProposalLands: "pending_card" | "auto_approved";
};

const INGEST_FIXTURES: IngestFx[] = [
  {
    key: "task", kind: "note_task_link",
    newProposalLands: "pending_card",
    raw: (proposals) => JSON.stringify({ areaSuggest: null, taskLinks: proposals, conceptLinks: [] }),
    seedEntity: async (db, slug, name) => (await db.insert(tasks).values({ name, slug }).returning())[0],
    seedEntityOutsideDedupVocab: async (db, slug) => (await db.insert(tasks).values({ name: slug, slug }).returning())[0],
    seedLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperTasks).values({ paperId, taskId: entityId, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, entityId))))[0],
  },
  {
    key: "concept", kind: "note_concept_link",
    newProposalLands: "auto_approved",
    raw: (proposals) => JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: proposals }),
    seedEntity: async (db, slug, name) => (await db.insert(methods).values({ name, slug }).returning())[0],
    seedEntityOutsideDedupVocab: async (db, slug) =>
      (await db.insert(methods).values({ name: slug, slug, origin: "promoted", status: "pending" }).returning())[0],
    seedLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperMethods).values({ paperId, methodId: entityId, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, entityId))))[0],
  },
  {
    key: "benchmark", kind: "note_benchmark_link",
    newProposalLands: "pending_card",
    raw: (proposals) => JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [], benchmarkLinks: proposals }),
    seedEntity: async (db, slug, name) => (await db.insert(benchmarks).values({ name, slug, origin: "cwc" }).returning())[0],
    seedEntityOutsideDedupVocab: async (db, slug) =>
      (await db.insert(benchmarks).values({ name: slug, slug, origin: "cwc", status: "merged" }).returning())[0],
    seedLink: async (db, paperId, entityId, quotes) => {
      await db.insert(paperBenchmarks).values({ paperId, benchmarkId: entityId, source: "note_auto", quotes });
    },
    readLink: async (db, paperId, entityId) =>
      (await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.benchmarkId, entityId))))[0],
  },
];

describe.each(INGEST_FIXTURES)("ingestSuggestions 공통 채널 루프 — $key", (fx) => {
  it("기존 어휘 언급(isNew=false)은 자동 링크(note_auto·quotes 동승), 발명(isNew=true)은 인박스 원장 1행", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const e = await fx.seedEntity(db, "existing-entry", "Existing Entry");
    const res = await ingestSuggestions(db, paper.id, fx.raw([
      { slug: "existing-entry", reason: "r", quotes: ["근거 인용"], isNew: false },
      { slug: "brand-new-entry", reason: "신규", quotes: ["q"], isNew: true },
    ]));
    expect(res.autoApplied).toBe(1); // 기존 어휘 즉시 링크
    expect(res.deposited).toBe(1); // 발명만 인박스
    const link = await fx.readLink(db, paper.id, e.id);
    expect(link!.source).toBe("note_auto");
    expect(link!.quotes).toEqual(["근거 인용"]);
    const rows = await db.select().from(classifyInbox);
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe(fx.kind);
    expect((rows[0].payload as { slug: string; isNew: boolean }).slug).toBe("brand-new-entry");
    expect((rows[0].payload as { slug: string; isNew: boolean }).isNew).toBe(true);
    // 채널 차이(개념 층 §2.1): 개념만 자동 승인 — 원장은 approved, 개념 행이 그 자리에서 생긴다.
    // {brand,new,entry} ∩ {existing,entry} = 1/4 < 0.6이라 fold가 아니라 생성이다.
    expect(rows[0].status).toBe(fx.newProposalLands === "auto_approved" ? "approved" : "pending");
    if (fx.newProposalLands === "auto_approved") {
      const [made] = await db.select().from(methods).where(eq(methods.slug, "brand-new-entry"));
      expect(made.origin).toBe("auto");
    }
  });

  it("재실행이 quotes 없는 기존 링크만 채우고(coalesce) 있으면 안 덮으며, 재제안·재카운트 없음", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const eFill = await fx.seedEntity(db, "fill-entry", "Fill");
    const eKeep = await fx.seedEntity(db, "keep-entry", "Keep");
    await fx.seedLink(db, paper.id, eFill.id); // quotes null(구 링크)
    await fx.seedLink(db, paper.id, eKeep.id, ["원본"]);
    const res = await ingestSuggestions(db, paper.id, fx.raw([
      { slug: "fill-entry", reason: "r", quotes: ["채워질 인용"], isNew: false },
      { slug: "keep-entry", reason: "r", quotes: ["다른 인용"], isNew: false },
    ]));
    expect(res.autoApplied).toBe(0); // 기존 링크 보강은 즉시 링크 건수가 아니다(카운터 의미 보존)
    expect(res.deposited).toBe(0); // 재제안 방지(A-2)도 유지 — 인박스에 안 쌓인다
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
    const lFill = await fx.readLink(db, paper.id, eFill.id);
    expect(lFill!.quotes).toEqual(["채워질 인용"]); // null → 채움(재실행 복구)
    expect(lFill!.source).toBe("note_auto"); // quotes 외 컬럼 불변
    const lKeep = await fx.readLink(db, paper.id, eKeep.id);
    expect(lKeep!.quotes).toEqual(["원본"]); // 기존 quotes는 안 덮는다
  });

  it("거절/pending 카드가 있는 (paperId,kind,slug)는 자동 적용·재충전 모두 건너뛴다(§5d 거절 기억)", async () => {
    // §5d 가드는 "자동 적용 차단"만이 아니라 "기존 링크 재충전 차단"까지 뜻한다 — 거절/pending 기억이
    // 있으면 quotes null인 기존 링크도 보수적으로 안 채운다(A-2 필터 이동으로 넓어진 의미의 핀).
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const eRej = await fx.seedEntity(db, "rejected-entry", "Rej");
    const ePend = await fx.seedEntity(db, "pending-entry", "Pend");
    await fx.seedLink(db, paper.id, eRej.id); // quotes null — 재충전 후보
    await db.insert(classifyInbox).values([
      { kind: fx.kind, status: "rejected", payload: { paperId: paper.id, slug: "rejected-entry" } },
      { kind: fx.kind, status: "pending", payload: { paperId: paper.id, slug: "pending-entry" } },
    ]);
    const res = await ingestSuggestions(db, paper.id, fx.raw([
      { slug: "rejected-entry", reason: "r", quotes: ["채우려는 인용"], isNew: false },
      { slug: "pending-entry", reason: "r", quotes: ["q"], isNew: false },
    ]));
    expect(res.skippedRejected).toBe(2);
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(0);
    const lRej = await fx.readLink(db, paper.id, eRej.id);
    expect(lRej!.quotes).toBeNull(); // 거절 기억이 있는 링크는 재충전하지 않는다
    expect(await fx.readLink(db, paper.id, ePend.id)).toBeUndefined(); // 거절된 링크가 부활하면 안 된다
  });

  it("isNew=false인데 slug 미존재면 드롭(skippedUnknown — 인박스 적립 안 함·승인 불가 제안 차단)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const res = await ingestSuggestions(db, paper.id, fx.raw([{ slug: "ghost-entry", reason: "r", quotes: ["q"], isNew: false }]));
    expect(res.deposited).toBe(0);
    expect(res.autoApplied).toBe(0);
    expect(res.skippedUnknown).toBe(1);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });

  it("isNew=true라도 이미 연결된 slug는 인박스에 적립하지 않는다(적립 보호 — A-2·§1)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const e = await fx.seedEntityOutsideDedupVocab(db, "already-linked");
    await fx.seedLink(db, paper.id, e.id);
    const res = await ingestSuggestions(db, paper.id, fx.raw([{ slug: "already-linked", reason: "r", quotes: ["q"], isNew: true }]));
    expect(res.deposited).toBe(0);
    expect(res.autoApplied).toBe(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });
});

// ── 채널별 차이 계약 — 기술자 필드가 갈리는 지점만(스펙 §3 "차이는 기술자 필드로 표면화"의 테스트판) ──

describe("ingestSuggestions 채널 차이 계약", () => {
  /**
   * 2026-09-20 사용자 결정 — 주 태스크 자동 결정. 구 §5f #5("자동 적용은 primary를 절대 세우지
   * 않는다")를 **primary가 0일 때만** 푼다: CWC가 아무 태스크도 못 붙인 논문은 그 규칙 아래 영영
   * primary가 없어 지도 Area가 비었고, 그 빈자리를 사람에게 묻던 것이 폐지된 분류 카드다.
   * 선행 primary가 있으면 여전히 불변이다(사람·CWC가 정한 배치를 노트가 흔들지 않는다).
   */
  it("task: 선행 primary가 있으면 자동 링크는 isPrimary=false로 남는다(기존 배치 불간섭)", async () => {
    const [p1] = await db.insert(papers).values({ title: "P1", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [prim] = await db.insert(tasks).values({ cwcId: "c0", name: "Prim", slug: "prim" }).returning();
    await db.insert(paperTasks).values({ paperId: p1.id, taskId: prim.id, isPrimary: true, source: "cwc" });
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }], conceptLinks: [] });
    await ingestSuggestions(db, p1.id, raw);
    const [l1] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p1.id), eq(paperTasks.taskId, t.id)));
    expect(l1.source).toBe("note_auto");
    expect(l1.isPrimary).toBe(false);
    const [keep] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, p1.id), eq(paperTasks.taskId, prim.id)));
    expect(keep.isPrimary).toBe(true);
  });

  it("task: primary가 하나도 없으면 **첫** 자동 링크가 주 태스크가 된다(자동 결정)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [first] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [second] = await db.insert(tasks).values({ cwcId: "c2", name: "Summarization", slug: "summarization" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "retrieval", reason: "r", quotes: ["q"], isNew: false },
        { slug: "summarization", reason: "r", quotes: ["q"], isNew: false },
      ],
      conceptLinks: [],
    });
    await ingestSuggestions(db, p.id, raw);
    const links = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    expect(links).toHaveLength(2);
    // 첫 태스크 하나만 primary — 둘째는 이미 primary가 있으므로 올라가지 않는다.
    expect(links.filter((l) => l.isPrimary).map((l) => l.taskId)).toEqual([first.id]);
    expect(links.find((l) => l.taskId === second.id)?.isPrimary).toBe(false);
    // 재실행해도 배치가 흔들리지 않는다(NOT EXISTS 가드 = 멱등).
    await ingestSuggestions(db, p.id, raw);
    const again = await db.select().from(paperTasks).where(eq(paperTasks.paperId, p.id));
    expect(again.filter((l) => l.isPrimary).map((l) => l.taskId)).toEqual([first.id]);
  });

  // E-Task 2 신규 핀: task 채널엔 dedup 게이트가 없다(기술자 dedup: null — 스펙 §3 문언과 달리 실코드
  // 실측·순수 리팩터라 게이트를 켜지 않았다). 개념이라면 prefix 접기로 자동 링크로 강등됐을 입력이
  // task에서는 발명 카드로 적립된다 — 게이트가 조용히 생기면 여기가 빨개진다.
  it("task: dedup 게이트 없음 — 기존 태스크의 prefix 확장 slug도 접지 않고 발명 카드로 적립한다", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "Language Modelling", slug: "language-modelling" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null, taskLinks: [{ slug: "language-modelling-lm", reason: "r", quotes: ["q"], isNew: true }], conceptLinks: [],
    });
    const res = await ingestSuggestions(db, paper.id, raw);
    expect(res.autoApplied).toBe(0); // 접혔다면 기존 태스크로 자동 링크됐을 것
    expect(res.deposited).toBe(1);
    expect(await db.select().from(paperTasks).where(eq(paperTasks.taskId, t.id))).toHaveLength(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect((pend[0].payload as { slug: string }).slug).toBe("language-modelling-lm");
  });

  // E-Task 2 신규 핀: 개념 dedup의 인입 배선(기술자 dedup 필드 — resolveNewConcepts·prefix 접기 켬).
  // 구 스위트는 개념 쪽 인입 강등을 직접 핀하지 않았다(벤치마크 alias 강등만 있었다) — 기술자화로
  // 채널별 dedup이 필드 하나가 된 지금, 배선이 빠지면 빨개질 대표 1건을 채널마다 둔다.
  it("concept: isNew=true라도 prefix 확장 관계면 기존 active로 강등해 자동 링크(resolveNewConcepts 배선)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Multi-latent Attention (MLA)", slug: "multi-latent-attention-mla" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null, taskLinks: [], conceptLinks: [{ slug: "multi-latent-attention", reason: "r", quotes: ["q"], isNew: true }],
    });
    const res = await ingestSuggestions(db, paper.id, raw);
    expect(res.autoApplied).toBe(1); // 발명이 아니라 기존 개념의 prefix 확장 — 강등 후 자동 링크
    expect(res.deposited).toBe(0);
    const [link] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(link.source).toBe("note_auto");
  });

  it("benchmark: isNew=true라도 표기 변형이 기존 active와 접히면 강등해 자동 링크(alias 히트 — resolveNewBenchmarks 배선)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc", aliases: ["aime24"] }).returning();
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [], benchmarkLinks: [{ slug: "aime24", reason: "r", quotes: ["q"], isNew: true }] });
    const res = await ingestSuggestions(db, paper.id, raw);
    expect(res.autoApplied).toBe(1); // 발명이 아니라 기존 어휘의 표기 변형 — alias 히트로 강등
    expect(res.deposited).toBe(0);
    const [link] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, b.id)));
    expect(link.source).toBe("note_auto");
  });

  it("benchmark: 패밀리 접미(-hard 등)는 기존 벤치마크로 접지 않는다 — 카드로 적립(prefix 접기 없음·리뷰 실측 5쌍)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "BIG-bench", slug: "big-bench", origin: "cwc" }).returning();
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [], benchmarkLinks: [{ slug: "big-bench-hard", reason: "r", quotes: ["q"], isNew: true }] });
    const res = await ingestSuggestions(db, paper.id, raw);
    // BBH는 BIG-bench의 표기 변형이 아니라 별개 벤치마크 — 접히면 카드조차 없이 잘못된 자동 링크가 된다.
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(1);
    expect(await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, b.id))).toHaveLength(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect((pend[0].payload as { slug: string }).slug).toBe("big-bench-hard");
  });

  it("benchmark: isNew=false인데 merged slug면 드롭(skippedUnknown — statusCol 채널은 active만 자동 링크 대상)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(benchmarks).values({ name: "Dead", slug: "dead-bench", origin: "cwc", status: "merged" });
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [], benchmarkLinks: [{ slug: "dead-bench", reason: "r", quotes: ["q"], isNew: false }] });
    const res = await ingestSuggestions(db, paper.id, raw);
    expect(res.skippedUnknown).toBe(1);
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(0);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });
});

// ── 새 개념 자동 승인(개념 층 §2.1 · K2) — 인입 배선 ────────────────────────────────────────
// 갈래 자체의 계약은 tests/notes/auto-approve.test.ts가 고정한다. 여기서 고정하는 것은 **배선**이다:
// 어느 채널이 이 경로를 타는가(개념만) · 재상정 가드가 자동 승인보다 앞서는가 · 같은 배치에서
// 방금 만든 개념이 뒤 제안의 fold 대상이 되는가.
describe("ingestSuggestions 새 개념 자동 승인(개념 층 §2.1)", () => {
  const conceptRaw = (proposals: unknown[]) =>
    JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: proposals, benchmarkLinks: [] });

  it("3갈래: 논문 이름은 rejected·규칙 fold는 기존 개념 링크·나머지는 origin auto 생성", async () => {
    const [p] = await db.insert(papers)
      .values({ title: "Titans: Learning to Memorize at Test Time", status: "ready" }).returning();
    const [moe] = await db.insert(methods)
      .values({ cwcId: "m1", name: "Sparse Mixture of Experts", slug: "sparse-mixture-of-experts" }).returning();
    const res = await ingestSuggestions(db, p.id, conceptRaw([
      { slug: "titans", reason: "논문 이름", quotes: ["Titans"], isNew: true },
      { slug: "mixture-of-experts-routing", reason: "표기 변형", quotes: ["MoE routing"], isNew: true },
      { slug: "test-time-memorization", reason: "핵심 개념", quotes: ["memorize at test time"], isNew: true },
    ]));
    expect(res.deposited).toBe(3); // 세 갈래 모두 인박스 **원장** 행을 남긴다(계보 보존)
    const rows = await db.select().from(classifyInbox);
    const statusOf = (slug: string) => rows.find((r) => (r.payload as { slug: string }).slug === slug)!.status;
    expect(statusOf("titans")).toBe("rejected");
    expect(statusOf("mixture-of-experts-routing")).toBe("approved");
    expect(statusOf("test-time-memorization")).toBe("approved");
    // 논문 이름은 카탈로그에 안 들어가고, fold는 기존 개념에 붙고, 나머지만 새로 생긴다.
    expect((await db.select().from(methods).orderBy(methods.slug)).map((m) => m.slug))
      .toEqual(["sparse-mixture-of-experts", "test-time-memorization"]);
    const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
    expect(links).toHaveLength(2);
    expect(links.some((l) => l.methodId === moe.id)).toBe(true);
    expect(links.every((l) => l.source === "note_auto")).toBe(true);
  });

  it("재상정 가드(§5d)가 자동 승인보다 앞선다 — 거절 기억이 있는 새 개념은 되살리지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox)
      .values({ kind: "note_concept_link", status: "rejected", payload: { paperId: p.id, slug: "titans" } });
    const res = await ingestSuggestions(db, p.id, conceptRaw([
      { slug: "titans", reason: "재상정 시도", quotes: ["x"], isNew: true },
    ]));
    expect(res.deposited).toBe(0);
    expect(res.skippedRejected).toBe(1);
    expect(await db.select().from(methods)).toHaveLength(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(1); // 원장은 그 거절 행 하나뿐
  });

  // 수정 라운드 1 (m1) — deposited는 "이 논문이 인박스에 남긴 흔적 수"다(IngestSuggestionsResult 도크).
  // R14 멱등 재현은 기존 원장의 결과를 되읽을 뿐 행을 안 쓰므로 그 회차의 deposited에 들어가면 안 된다.
  it("재실행된 fold는 원장 행을 안 쓰므로 deposited에도 안 센다(R14 — folded.ledgered)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // dedup 게이트(prefix 접기)가 먼저 잡지 않는 쌍이어야 fold 갈래에 닿는다 — RAG류 접미 변형은
    // 게이트가 isNew=false로 강등해 자동 링크로 끝난다(3단 방어의 층위).
    await db.insert(methods)
      .values({ cwcId: "m1", name: "Sparse Mixture of Experts", slug: "sparse-mixture-of-experts" });
    const raw = conceptRaw([
      { slug: "mixture-of-experts-routing", reason: "표기 변형", quotes: ["MoE routing"], isNew: true },
    ]);
    expect((await ingestSuggestions(db, p.id, raw)).deposited).toBe(1); // 1회차 — 원장 1행
    // 2회차(SUGGEST_PROMPT_VERSION 재실행 시뮬레이션): fold 대상 링크는 **접힌 대상 slug**로 가 있어
    // linked 대조에 안 걸리고 재상정 가드도 approved 원장은 안 본다 — 자동 승인까지 다시 내려온다.
    expect((await ingestSuggestions(db, p.id, raw)).deposited).toBe(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(1); // 원장 행도 그대로 1
  });

  // 최종 리뷰 M3 — 되살릴 수 없는 slug 점유(discarded)는 pending이 아니라 **rejected** 원장으로
  // 적립한다. 그 차이가 여기서 보인다: 재인입이 재상정 가드(seen)에 걸려 같은 제안을 다시 태우지
  // 않고, 그러면서 "기다리는 사람"을 가장하는 카드도 남기지 않는다.
  it("discarded가 점유한 slug는 rejected 원장 1행 — 재인입은 재상정 가드가 막는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(methods).values({ name: "Gone", slug: "gone-concept", origin: "auto", status: "discarded" });
    const raw = conceptRaw([{ slug: "gone-concept", reason: "새 개념", quotes: ["q"], isNew: true }]);

    const first = await ingestSuggestions(db, p.id, raw);
    expect(first.deposited).toBe(1); // 거절 원장 1행(흔적은 남는다)
    expect(await db.select().from(paperMethods)).toHaveLength(0);
    const [row] = await db.select().from(classifyInbox);
    expect(row.status).toBe("rejected");

    const second = await ingestSuggestions(db, p.id, raw);
    expect(second.deposited).toBe(0);
    expect(second.skippedRejected).toBe(1); // seen(rejected 기억)이 자동 승인 앞에서 막는다
    expect(await db.select().from(classifyInbox)).toHaveLength(1);
  });

  it("같은 배치의 뒤 제안은 방금 만든 개념으로 접힌다(어휘 즉시 편입)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const res = await ingestSuggestions(db, p.id, conceptRaw([
      { slug: "sparse-mixture-of-experts", reason: "먼저 생긴다", quotes: ["q1"], isNew: true },
      { slug: "mixture-of-experts-routing", reason: "뒤 제안", quotes: ["q2"], isNew: true },
    ]));
    expect(res.deposited).toBe(2);
    // 뒤 제안이 새 개념이 되면 같은 배치가 파편 2행을 만든다 — 어휘 편입이 그걸 막는다.
    expect((await db.select().from(methods)).map((m) => m.slug)).toEqual(["sparse-mixture-of-experts"]);
    const links = await db.select().from(paperMethods).where(eq(paperMethods.paperId, p.id));
    expect(links).toHaveLength(1); // 같은 개념에 두 번 — coalesce upsert라 행은 하나
    expect(links[0].quotes).toEqual(["q1"]); // 먼저 실린 인용은 안 덮는다(coalesce)
  });
});
