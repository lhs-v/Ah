import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, paperNotes, classifyInbox, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import { and, eq } from "drizzle-orm";
import { ingestPassA, ingestPassB, sourceHashOf } from "@/notes/ingest-note";
import { PASS_B_VERSION } from "@/notes/prompts";

let db: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => { db = await createTestDb(); });

const RAW_A = JSON.stringify({
  summary: { md: "scaling law를 실증한 논문.", anchors: [{ quote: "scaling laws" }] },
  sections: { background: { md: "**scaling law** 연구.", anchors: [{ quote: "scaling laws" }], status: "ok" } },
  signals: { concepts: ["scaling law"], methods: [], problems: [] },
});

describe("ingest-note", () => {
  it("ingestPassA: 파스→앵커 검증→upsert, 재실행 시 교체(중복 행 없음)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: { areaSlugs: ["lm"] } });
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: { areaSlugs: ["lm"] } });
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

  it("ingestPassA: summary 없는 출력도 sections._summary 빈값으로 안전 저장(구 노트 하위호환)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    const rawNoSummary = JSON.stringify({ sections: { background: { md: "본문.", anchors: [], status: "ok" } }, signals: {} });
    await ingestPassA(db, p.id, rawNoSummary, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    const summary = (row.sections as Record<string, unknown>)._summary as { md: string; anchors: unknown[] };
    expect(summary).toEqual({ md: "", anchors: [] });
  });

  it("ingestPassB: 제안을 인박스에 적립하고, rejected 동일 제안은 재상정 가드로 스킵", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(classifyInbox).values({ kind: "note_area_suggest", status: "rejected", payload: { paperId: p.id, slug: "vision" } });
    const raw = JSON.stringify({
      areaSuggest: { slug: "vision", reason: "재상정 시도", quotes: ["x"] }, // 거절된 것 — 스킵돼야
      taskLinks: [{ slug: "language-modelling", reason: "LM task", quotes: ["language model"], isNew: true }],
      conceptLinks: [],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.deposited).toBe(1); // taskLink 1건만 적립
    expect(res.autoApplied).toBe(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_task_link");
    expect((pend[0].payload as { paperId: string }).paperId).toBe(p.id);
  });

  it("ingestPassB: 같은 출력 안에 동일 (kind,slug)가 반복돼도 1건만 적립한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "language-modelling", reason: "r1", quotes: ["q1"], isNew: true },
        { slug: "language-modelling", reason: "r2", quotes: ["q2"], isNew: true }, // 배치 내 중복 — LLM 출력 불신
      ],
      conceptLinks: [],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.deposited).toBe(1);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  it("ingestPassB: 이미 연결된 task/concept은 재제안하지 않고 신규만 적립한다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ name: "T Linked", slug: "t-linked" }).returning();
    const [m] = await db.insert(methods).values({ name: "C Linked", slug: "c-linked" }).returning();
    await db.insert(paperTasks).values({ paperId: p.id, taskId: t.id });
    await db.insert(paperMethods).values({ paperId: p.id, methodId: m.id });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [
        { slug: "t-linked", reason: "이미 링크된 task", quotes: ["x"], isNew: false },
        { slug: "t-new", reason: "새 task", quotes: ["y"], isNew: true },
      ],
      conceptLinks: [
        { slug: "c-linked", reason: "이미 링크된 concept", quotes: ["x"], isNew: false },
        { slug: "c-new", reason: "새 concept", quotes: ["y"], isNew: true },
      ],
    });
    const res = await ingestPassB(db, p.id, raw);
    expect(res.deposited).toBe(2); // t-new, c-new만
    expect(res.autoApplied).toBe(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(2);
    const bySlug = (slug: string) => pend.find((r) => (r.payload as { slug: string }).slug === slug);
    expect(bySlug("t-linked")).toBeUndefined();
    expect(bySlug("c-linked")).toBeUndefined();
    const tNew = bySlug("t-new");
    expect(tNew?.kind).toBe("note_task_link");
    const cNew = bySlug("c-new");
    expect(cNew?.kind).toBe("note_concept_link");
    expect((cNew?.payload as { isNew: boolean }).isNew).toBe(true); // 신규 개념은 생존
  });

  it("ingestPassB: 같은 pending 제안이 이미 있으면 중복 적립하지 않는다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ areaSuggest: { slug: "lm", reason: "r", quotes: ["q"] }, taskLinks: [], conceptLinks: [] });
    await ingestPassB(db, p.id, raw);
    await ingestPassB(db, p.id, raw);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
  });

  it("ingestPassB: isNew=false 기존 어휘 링크는 자동 적용(인박스 우회·note_auto·isPrimary 불변), isNew=true는 인박스", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // 시드: 기존 task 'retrieval', 기존 active method 'attention'. 논문은 이미 다른 task로 primary 보유.
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    const [pt] = await db.insert(tasks).values({ cwcId: "c0", name: "Prim", slug: "prim" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: pt.id, isPrimary: true, source: "cwc" });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }],
      conceptLinks: [
        { slug: "attention", reason: "r", quotes: ["q"], isNew: false },
        { slug: "brand-new-concept", reason: "r", quotes: ["q"], isNew: true },
      ],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.autoApplied).toBe(2); // 기존 task+concept 즉시 연결
    expect(res.deposited).toBe(1); // 발명만 인박스
    // 자동 링크: note_auto·isPrimary=false(기존 primary 불변)
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.source).toBe("note_auto");
    expect(tl.isPrimary).toBe(false);
    const [ml] = await db.select().from(paperMethods).where(eq(paperMethods.methodId, m.id));
    expect(ml.source).toBe("note_auto");
    // 인박스엔 발명 1건만(자동 적용분은 없음)
    const inbox = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(inbox).toHaveLength(1);
    expect((inbox[0].payload as { slug: string }).slug).toBe("brand-new-concept");
  });

  it("ingestPassB: primary 없는 논문에도 자동 task 링크는 isPrimary=false(Area 파생 불간섭·§5f #5)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "R", slug: "retrieval" }).returning();
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }], conceptLinks: [] });
    await ingestPassB(db, paper.id, raw);
    const [tl] = await db.select().from(paperTasks).where(eq(paperTasks.taskId, t.id));
    expect(tl.isPrimary).toBe(false);
  });

  it("ingestPassB: isNew=false인데 slug 미존재면 드롭(인박스 적립 안 함·승인 불가 제안 차단)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const raw = JSON.stringify({ areaSuggest: null, taskLinks: [{ slug: "ghost-task", reason: "r", quotes: ["q"], isNew: false }], conceptLinks: [] });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.deposited).toBe(0);
    expect(res.autoApplied).toBe(0);
    expect(res.skippedUnknown).toBe(1);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });

  it("ingestPassB: 거절된 (paperId,kind,slug)는 자동 적용하지 않는다(§5d 거절 기억)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_task_link", status: "rejected", payload: { paperId: paper.id, slug: "retrieval" },
    });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["q"], isNew: false }],
      conceptLinks: [],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.autoApplied).toBe(0);
    expect(res.skippedRejected).toBe(1);
    expect(res.deposited).toBe(0);
    const linked = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(linked).toHaveLength(0); // 거절된 링크가 부활하면 안 된다
  });

  it("ingestPassB: pending 제안이 있는 slug도 자동 적용하지 않는다(중복 방지)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "pending", payload: { paperId: paper.id, slug: "attention" },
    });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: ["q"], isNew: false }],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.autoApplied).toBe(0);
    expect(res.skippedRejected).toBe(1);
    const linked = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(linked).toHaveLength(0);
  });

  it("ingestPassA: 재생성 시 updatedAt이 createdAt 이후(이상)로 갱신된다", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [n1] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    await ingestPassA(db, p.id, RAW_A, { model: "opus2", effort: "cli-default", contextSnapshot: {} }); // 재생성
    const [n2] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(n2.updatedAt.getTime()).toBeGreaterThanOrEqual(n1.createdAt.getTime());
    expect(n2.updatedAt.getTime()).toBeGreaterThan(n1.updatedAt.getTime());
    expect(n2.model).toBe("opus2");
    // ⚠ createdAt은 재생성에도 **불변**이다(upsert set에 createdAt이 없다 — ingest-note.ts values
    // 주석). 기준선 오염 카운터(enrich-targets.ts candidatesOfKind)가 이 불변에 기댄다: 판정이
    // "노트 생성이 기준선 기록보다 늦은가"라, 재생성이 createdAt을 밀면 정상 재생성 전량이 오염
    // 오탐이 되고 유일 처방(PASS_D_VERSION 상향 = 전량 LLM 재검토)이 유령 신호로 집행된다.
    expect(n2.createdAt.getTime()).toBe(n1.createdAt.getTime());
  });

  // effort provenance — model과 정확히 대칭. "effort를 올렸더니 노트가 나아졌나"를 노트 단위로
  // 비교하려면 회차 단위 job_runs.summary가 아니라 노트 행에 남아야 한다.
  it("ingestPassA: meta.effort를 paper_notes.effort에 기록한다(model과 대칭)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "high", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.model).toBe("opus");
    expect(row.effort).toBe("high");
  });

  it("ingestPassA: 재생성 시 effort도 교체된다(model과 같은 upsert set)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "xhigh", contextSnapshot: {} });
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
  // 그 노트에 대한 B 결과도 무효 → passBVersion을 null로 리셋해 B 대상 판정이 자동으로 참이 된다.
  it("ingestPassA: passBVersion을 null로 리셋한다(노트가 바뀌면 B도 무효)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "we study scaling laws." }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    await ingestPassB(db, p.id, JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [] }));
    const [before] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(before.passBVersion).toBe(PASS_B_VERSION); // B가 처리한 상태

    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} }); // A 재실행
    const [after] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(after.passBVersion).toBeNull();
  });

  it("ingestPassA: 최초 삽입 시 passBVersion은 null(아직 B가 처리 안 함)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.passBVersion).toBeNull();
  });

  // ── 링크 quotes(링크 quotes Task 1) — Pass B 근거 인용을 링크 행에 저장 ──────────────
  // 발췌 수집(Pass D)이 이 인용을 좌표로 쓴다. 규칙: coalesce(기존, 새 값) — null일 때만 채움.

  it("ingestPassB: 자동 적용 링크에 제안 quotes가 실린다(task·method 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["retrieval 근거 문장"], isNew: false }],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: ["attention 근거 문장"], isNew: false }],
    });
    await ingestPassB(db, paper.id, raw);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toEqual(["retrieval 근거 문장"]);
    const [ml] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(ml.quotes).toEqual(["attention 근거 문장"]);
  });

  it("ingestPassB: 재실행이 quotes 없는 기존 링크를 채운다(재실행 복구 — task·method 동형, 재제안·재카운트 없음)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    // 구 링크(quotes 도입 전 note_auto) — quotes null
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: t.id, isPrimary: false, source: "note_auto" });
    await db.insert(paperMethods).values({ paperId: paper.id, methodId: m.id, source: "note_auto" });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["채워질 인용"], isNew: false }],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: ["채워질 인용 m"], isNew: false }],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.autoApplied).toBe(0); // 새 링크는 없다 — 기존 행 보강일 뿐(카운터 불변)
    expect(res.deposited).toBe(0); // 재제안 방지(A-2)도 유지 — 인박스에 안 쌓인다
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toEqual(["채워질 인용"]);
    expect(tl.source).toBe("note_auto"); // quotes 외 컬럼 불변
    const [ml] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(ml.quotes).toEqual(["채워질 인용 m"]);
  });

  it("ingestPassB: 이미 quotes가 있는 링크는 재실행이 덮지 않는다(coalesce 기존 우선)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: t.id, isPrimary: false, source: "note_auto", quotes: ["원본"] });
    await db.insert(paperMethods).values({ paperId: paper.id, methodId: m.id, source: "note_auto", quotes: ["원본 m"] });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["다른 인용"], isNew: false }],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: ["다른 인용 m"], isNew: false }],
    });
    await ingestPassB(db, paper.id, raw);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toEqual(["원본"]);
    const [ml] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(ml.quotes).toEqual(["원본 m"]);
  });

  it("ingestPassB: quotes 빈 제안은 []가 아니라 null로 착지(빈 배열이 이후 재충전을 막지 않게 — task·method 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    // reason만 있고 quotes는 빈 제안 — 파서는 살리지만(근거=reason) 저장은 null이어야 한다.
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: [], isNew: false }],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: [], isNew: false }],
    });
    await ingestPassB(db, paper.id, raw);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toBeNull();
    const [ml] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(ml.quotes).toBeNull();
  });

  it("ingestPassB: 이미 링크된 slug라도 rejected/pending 카드가 있으면 재충전(quotes 채움)도 건너뛴다(§5d 가드가 coalesce 복구보다 우선 — task·method 동형)", async () => {
    // A-2 필터 이동으로 이미 링크된 제안도 upsert 루프에 도달하게 됐다(재실행 복구 경로). 그 앞에 선
    // §5d 가드가 이제 "자동 적용 차단"만이 아니라 "기존 링크 재충전 차단"까지 뜻한다 — 그 넓어진
    // 의미를 여기서 못박는다: 거절/pending 기억이 있으면 quotes null인 기존 링크도 보수적으로 안 채운다.
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "Retrieval", slug: "retrieval" }).returning();
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "Attention", slug: "attention" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: t.id, source: "note_auto" }); // quotes null
    await db.insert(paperMethods).values({ paperId: paper.id, methodId: m.id, source: "note_auto" }); // quotes null
    await db.insert(classifyInbox).values([
      { kind: "note_task_link", status: "rejected", payload: { paperId: paper.id, slug: "retrieval" } },
      { kind: "note_concept_link", status: "pending", payload: { paperId: paper.id, slug: "attention" } },
    ]);
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "retrieval", reason: "r", quotes: ["채우려는 인용"], isNew: false }],
      conceptLinks: [{ slug: "attention", reason: "r", quotes: ["채우려는 인용 m"], isNew: false }],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.skippedRejected).toBe(2);
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(0);
    const [tl] = await db.select().from(paperTasks).where(and(eq(paperTasks.paperId, paper.id), eq(paperTasks.taskId, t.id)));
    expect(tl.quotes).toBeNull(); // 거절 기억이 있는 링크는 재충전하지 않는다
    const [ml] = await db.select().from(paperMethods).where(and(eq(paperMethods.paperId, paper.id), eq(paperMethods.methodId, m.id)));
    expect(ml.quotes).toBeNull();
  });

  it("ingestPassB: isNew=true라도 이미 연결된 slug는 인박스에 적립하지 않는다(task·method 동형 — 구 사전 필터의 적립 보호 유지)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [t] = await db.insert(tasks).values({ cwcId: "c1", name: "T Linked", slug: "t-linked" }).returning();
    // 개념 쪽은 non-active(pending)로 시드 — active면 dedup(resolveNewConcepts, active만 대조)이
    // slug 동일을 먼저 isNew=false로 강등해 이 적립 가드에 도달하지 못한다. linkedConcepts 대조는
    // status 무관이라, isNew=true인 채 "이미 링크됨"에 걸리는 실제 갈래는 non-active 링크다.
    const [m] = await db.insert(methods).values({ cwcId: "m1", name: "C Linked", slug: "c-linked", status: "pending" }).returning();
    await db.insert(paperTasks).values({ paperId: paper.id, taskId: t.id });
    await db.insert(paperMethods).values({ paperId: paper.id, methodId: m.id });
    const raw = JSON.stringify({
      areaSuggest: null,
      taskLinks: [{ slug: "t-linked", reason: "r", quotes: ["q"], isNew: true }],
      conceptLinks: [{ slug: "c-linked", reason: "r", quotes: ["q"], isNew: true }],
    });
    const res = await ingestPassB(db, paper.id, raw);
    expect(res.deposited).toBe(0);
    expect(res.autoApplied).toBe(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });

  // ── 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6) — 개념 채널과 완전 동형 ──────────────
  // raw에 benchmarkLinks만 싣는 헬퍼 — 개념·태스크 채널이 비어 있어도 벤치마크 루프는 독립 동작해야 한다.
  const rawBench = (benchmarkLinks: unknown[]) =>
    JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [], benchmarkLinks });

  it("ingestPassB: 기존 벤치마크 어휘 언급은 자동 링크(note_auto·quotes 동반), 발명은 note_benchmark_link 카드", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    const res = await ingestPassB(db, paper.id, rawBench([
      { slug: "aime-2024", reason: "수학 평가", quotes: ["evaluated on AIME 2024"], isNew: false },
      { slug: "brand-new-bench", reason: "신규", quotes: ["q"], isNew: true },
    ]));
    expect(res.autoApplied).toBe(1); // 기존 어휘 즉시 링크(개념 동형)
    expect(res.deposited).toBe(1); // 발명만 인박스
    const [link] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, b.id)));
    expect(link.source).toBe("note_auto");
    expect(link.quotes).toEqual(["evaluated on AIME 2024"]);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect(pend).toHaveLength(1);
    expect(pend[0].kind).toBe("note_benchmark_link");
    expect((pend[0].payload as { slug: string; isNew: boolean }).slug).toBe("brand-new-bench");
    expect((pend[0].payload as { slug: string; isNew: boolean }).isNew).toBe(true);
  });

  it("ingestPassB: 재실행이 quotes 없는 벤치마크 링크를 채우되 이미 있으면 덮지 않는다(coalesce — 개념 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [bFill] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    const [bKeep] = await db.insert(benchmarks).values({ name: "GSM8K", slug: "gsm8k", origin: "cwc" }).returning();
    await db.insert(paperBenchmarks).values({ paperId: paper.id, benchmarkId: bFill.id, source: "note_auto" }); // quotes null(구 링크)
    await db.insert(paperBenchmarks).values({ paperId: paper.id, benchmarkId: bKeep.id, source: "note_auto", quotes: ["원본 b"] });
    const res = await ingestPassB(db, paper.id, rawBench([
      { slug: "aime-2024", reason: "r", quotes: ["채워질 인용 b"], isNew: false },
      { slug: "gsm8k", reason: "r", quotes: ["다른 인용 b"], isNew: false },
    ]));
    expect(res.autoApplied).toBe(0); // 기존 링크 보강은 즉시 링크 건수가 아니다(카운터 의미 보존)
    expect(res.deposited).toBe(0); // 재제안도 없다(A-2 동형)
    const [lFill] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, bFill.id)));
    expect(lFill.quotes).toEqual(["채워질 인용 b"]); // null → 채움(재실행 복구)
    expect(lFill.source).toBe("note_auto"); // quotes 외 컬럼 불변
    const [lKeep] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, bKeep.id)));
    expect(lKeep.quotes).toEqual(["원본 b"]); // 기존 quotes는 안 덮는다
  });

  it("ingestPassB: 거절/pending 벤치마크 카드가 있으면 자동 적용·재충전 모두 건너뛴다(§5d 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc" }).returning();
    await db.insert(classifyInbox).values({
      kind: "note_benchmark_link", status: "rejected", payload: { paperId: paper.id, slug: "aime-2024" },
    });
    const res = await ingestPassB(db, paper.id, rawBench([{ slug: "aime-2024", reason: "r", quotes: ["q"], isNew: false }]));
    expect(res.skippedRejected).toBe(1);
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(0);
    const linked = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, b.id)));
    expect(linked).toHaveLength(0); // 거절된 링크가 부활하면 안 된다
  });

  it("ingestPassB: isNew=false인데 미존재·merged 벤치마크 slug는 드롭(skippedUnknown — active만 자동 링크 대상)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    await db.insert(benchmarks).values({ name: "Dead", slug: "dead-bench", origin: "cwc", status: "merged" });
    const res = await ingestPassB(db, paper.id, rawBench([
      { slug: "ghost-bench", reason: "r", quotes: ["q"], isNew: false },
      { slug: "dead-bench", reason: "r", quotes: ["q"], isNew: false },
    ]));
    expect(res.skippedUnknown).toBe(2);
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(0);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });

  it("ingestPassB: 벤치마크 패밀리 접미(-hard 등)는 기존 벤치마크로 접지 않는다 — 카드로 적립(리뷰 반영: prefix 접기 없음)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "BIG-bench", slug: "big-bench", origin: "cwc" }).returning();
    const res = await ingestPassB(db, paper.id, rawBench([{ slug: "big-bench-hard", reason: "r", quotes: ["q"], isNew: true }]));
    // BBH는 BIG-bench의 표기 변형이 아니라 별개 벤치마크 — 접히면 카드조차 없이 잘못된 자동 링크가 된다.
    expect(res.autoApplied).toBe(0);
    expect(res.deposited).toBe(1);
    expect(await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, b.id))).toHaveLength(0);
    const pend = await db.select().from(classifyInbox).where(eq(classifyInbox.status, "pending"));
    expect((pend[0].payload as { slug: string }).slug).toBe("big-bench-hard");
  });

  it("ingestPassB: isNew=true라도 표기 변형이 기존 active 벤치마크와 접히면 강등해 자동 링크(dedup 게이트 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [b] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc", aliases: ["aime24"] }).returning();
    const res = await ingestPassB(db, paper.id, rawBench([{ slug: "aime24", reason: "r", quotes: ["q"], isNew: true }]));
    expect(res.autoApplied).toBe(1); // 발명이 아니라 기존 어휘의 표기 변형 — alias 히트로 강등
    expect(res.deposited).toBe(0);
    const [link] = await db.select().from(paperBenchmarks).where(and(eq(paperBenchmarks.paperId, paper.id), eq(paperBenchmarks.benchmarkId, b.id)));
    expect(link.source).toBe("note_auto");
  });

  it("ingestPassB: isNew=true라도 이미 링크된 벤치마크 slug는 인박스에 적립하지 않는다(적립 보호 동형)", async () => {
    const [paper] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    // merged로 시드 — active면 dedup(active 대조)이 먼저 isNew=false로 강등해 이 가드에 도달하지 못한다
    // (개념 쪽 non-active 시드와 같은 이유 — linked 대조는 status 무관이라 실제 갈래는 non-active 링크).
    const [b] = await db.insert(benchmarks).values({ name: "Dead", slug: "dead-bench", origin: "cwc", status: "merged" }).returning();
    await db.insert(paperBenchmarks).values({ paperId: paper.id, benchmarkId: b.id, source: "cwc" });
    const res = await ingestPassB(db, paper.id, rawBench([{ slug: "dead-bench", reason: "r", quotes: ["q"], isNew: true }]));
    expect(res.deposited).toBe(0);
    expect(res.autoApplied).toBe(0);
    expect(await db.select().from(classifyInbox)).toHaveLength(0);
  });

  it("ingestPassB: 제안이 0건이어도 passBVersion을 기록한다(빈 출력도 정상 처리 — 재실행 방지)", async () => {
    const [p] = await db.insert(papers).values({ title: "P", status: "ready", fullText: "x" }).returning();
    await ingestPassA(db, p.id, RAW_A, { model: "opus", effort: "cli-default", contextSnapshot: {} });
    const res = await ingestPassB(db, p.id, JSON.stringify({ areaSuggest: null, taskLinks: [], conceptLinks: [] }));
    expect(res.deposited).toBe(0);
    const [row] = await db.select().from(paperNotes).where(eq(paperNotes.paperId, p.id));
    expect(row.passBVersion).toBe(PASS_B_VERSION);
  });
});
