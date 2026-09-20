/**
 * 개념 페이지 "변경 이력"의 단일 원천(스펙 §3.3 끝 — 절 이력과 큐레이터 원장을 한 타임라인으로).
 *
 * 여기서 못박는 세 가지: ① 두 원천이 **시간 내림차순 한 줄**로 섞인다 ② 원장 라벨이 status·action의
 * 조합마다 다르다(applied 병합/개명 ↔ proposed ↔ dismissed ↔ reverted) ③ revertable은 **`method_id`별
 * 최신 applied merge|rename 한 행뿐**이다(§3.3 + R16 — T6 `revertMethodRevision`이 "더 최신 applied"를
 * `eq(methodRevisions.methodId, row.methodId)`로 재는 것과 **같은 그룹 키**). ③을 단언하지 않으면
 * 화면이 옛 행에도 [되돌리기]를 달아 T6가 409로 거절하는 죽은 버튼이 되거나, 반대로 개념 둘을 흡수한
 * 페이지에서 T6가 200을 줄 행에 버튼이 안 선다.
 *
 * 원장 jsonb 픽스처는 전부 R8 정본 형상이다(merge `before={fromName,fromSlug,toName}`·`after={to,toName}`,
 * rename `before={name,aliases}`·`after={name,aliases}`) — 금지 키 `after.mergedIntoId`는 여기에도,
 * 구현에도 없다(R19).
 *
 * 흡수된 개념(status=merged)의 행까지 읽는 이유: 병합 원장의 method_id는 **from**인데 from의 페이지는
 * merged_into_id로 리다이렉트되므로(§3.3), 그 행을 to의 타임라인에 싣지 않으면 "무슨 일이 있었는지"를
 * 아무 페이지에서도 볼 수 없다.
 */
import { describe, it, expect } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { loadConceptLineage, loadConceptTimeline } from "@/curate/history";
import { classifyInbox, entityRevisions, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import { SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

const T = (iso: string) => new Date(iso);

/** 개념 2종(attention ← 흡수될 self-attention) + 논문 1편. 시각은 전부 명시(동률 규칙까지 핀). */
async function seed(db: TestDb) {
  const [paper] = await db.insert(papers).values({ title: "Transformer" }).returning();
  const [attn] = await db.insert(methods).values({
    cwcId: "m-attn", name: "Attention", slug: "attention", origin: "cwc", createdBy: "cwc",
  }).returning();
  const [self] = await db.insert(methods).values({
    name: "Self Attention", slug: "self-attention", origin: "auto", createdBy: "auto",
  }).returning();
  return { paper, attn, self };
}

describe("loadConceptTimeline — 절 이력 + 원장 병합", () => {
  it("두 원천이 시간 내림차순 한 줄로 섞이고, 절 행 라벨은 '<절 라벨> <action 라벨>'이다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(entityRevisions).values([
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "create",
        actor: "llm", after: "정의 본문", reason: null, sourcePaperId: s.paper.id,
        createdAt: T("2026-09-01T00:00:00Z"),
      },
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "usage", action: "user_edit",
        actor: "user", after: "내가 쓴 쓰임", reason: null, createdAt: T("2026-09-03T00:00:00Z"),
      },
      // no_change는 읽기 계층(loadEntityHistory)이 이미 거른다 — 타임라인에도 오면 안 된다.
      {
        entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "no_change",
        actor: "llm", createdAt: T("2026-09-04T00:00:00Z"),
      },
    ]);
    await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Attn", aliases: [] }, after: { name: "Attention", aliases: [] }, reason: "표기 통일",
      createdAt: T("2026-09-02T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.map((r) => r.kind)).toEqual(["section", "curate", "section"]); // 09-03 → 09-02 → 09-01
    expect(rows[0].label).toBe(`${SECTION_LABEL_BY_KIND.method.usage} 직접 수정`);
    expect(rows[0].actor).toBe("user");
    expect(rows[0].revisionId).toBeNull();
    expect(rows[1].label).toBe("개명됨: Attn → Attention");
    expect(rows[1].reason).toBe("표기 통일");
    expect(rows[2].label).toBe(`${SECTION_LABEL_BY_KIND.method.definition} 생성`);
    expect(rows.some((r) => r.label.includes("변화 없음"))).toBe(false);
  });

  it("시각이 같으면 원장이 절보다 먼저다(동률 규칙 — 사건이 절 갱신을 촉발하는 방향)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const SAME = T("2026-09-02T00:00:00Z");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "update",
      actor: "llm", after: "고친 정의", createdAt: SAME,
    });
    await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Attn", aliases: [] }, after: { name: "Attention", aliases: [] },
      createdAt: SAME,
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.map((r) => r.kind)).toEqual(["curate", "section"]);
  });

  it("흡수된 개념의 병합 행이 흡수한 쪽 타임라인에 실리고 라벨이 'A → B'다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      // R8 정본 형상 — from 이름은 before가 싣지만 라벨은 method_id 실물로 읽는다(D-T9-5 ①).
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" },
      reason: "동의어",
      evidence: { paperIds: [s.paper.id], sectionKeys: [], aliasesAdded: ["self-attention"] },
      createdAt: T("2026-09-05T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe("병합됨: Self Attention → Attention");
    expect(rows[0].kind).toBe("curate");
    // 흡수된 쪽 자신의 페이지는 리다이렉트되지만, 로더는 자기 행도 그대로 돌려준다(대칭).
    expect((await loadConceptTimeline(db, s.self.id))[0].label).toBe("병합됨: Self Attention → Attention");
  });

  // 최종 리뷰 m4 — 흡수 수집이 한 겹(merged_into_id = 이 개념)이면 A→B 뒤의 B→C에서 A의 병합 행이
  // 어느 화면에도 안 남는다: A의 포인터는 여전히 B를 가리키는데 B의 페이지는 C로 리다이렉트된다.
  it("병합의 병합(A→B→C)에서 C의 타임라인이 A의 병합 행까지 싣는다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [mid] = await db.insert(methods)
      .values({ name: "Scaled Dot Product", slug: "scaled-dot-product", origin: "auto", createdBy: "auto" })
      .returning();
    // A(self) → B(mid) → C(attn)
    await db.update(methods).set({ status: "merged", mergedIntoId: mid.id }).where(eq(methods.id, s.self.id));
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id }).where(eq(methods.id, mid.id));
    await db.insert(methodRevisions).values([
      {
        methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
        before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Scaled Dot Product" },
        after: { to: mid.id, toName: "Scaled Dot Product" }, reason: "1차 병합",
        createdAt: T("2026-09-05T00:00:00Z"),
      },
      {
        methodId: mid.id, action: "merge", status: "applied", actor: "llm",
        before: { fromName: "Scaled Dot Product", fromSlug: "scaled-dot-product", toName: "Attention" },
        after: { to: s.attn.id, toName: "Attention" }, reason: "2차 병합",
        createdAt: T("2026-09-06T00:00:00Z"),
      },
    ]);

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.map((r) => r.label)).toEqual([
      "병합됨: Scaled Dot Product → Attention",
      "병합됨: Self Attention → Scaled Dot Product", // 한 겹만 보던 구 코드에서는 이 줄이 없었다
    ]);
    // 되돌리기 버튼은 여전히 method_id 그룹별 최신 applied 하나씩(R16) — 체인이 길어져도 규칙은 그대로다.
    expect(rows.every((r) => r.revertable)).toBe(true);
  });

  it("after.toName이 없으면 after.to로 methods를 조회해 대상 이름을 푼다(D-T9-5 ②)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention" },
      after: { to: s.attn.id }, // toName 누락 — 옛 행·손수 심은 행의 정상 형상
      createdAt: T("2026-09-05T00:00:00Z"),
    });
    expect((await loadConceptTimeline(db, s.attn.id))[0].label).toBe("병합됨: Self Attention → Attention");
  });

  it("status별 라벨: proposed는 '제안', dismissed는 '무시된 제안', reverted는 '(되돌려짐)'", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(methodRevisions).values([
      { methodId: s.attn.id, action: "split", status: "proposed", actor: "llm", reason: "두 뜻",
        createdAt: T("2026-09-06T00:00:00Z") },
      { methodId: s.attn.id, action: "discard", status: "dismissed", actor: "user", reason: "쓸모 있음",
        createdAt: T("2026-09-05T00:00:00Z") },
      { methodId: s.attn.id, action: "rename", status: "reverted", actor: "llm",
        before: { name: "Attn", aliases: [] }, after: { name: "Attention", aliases: [] },
        createdAt: T("2026-09-04T00:00:00Z") },
      { methodId: s.attn.id, action: "revert", status: "applied", actor: "user", reason: "오개명",
        createdAt: T("2026-09-07T00:00:00Z") },
    ]);
    const labels = (await loadConceptTimeline(db, s.attn.id)).map((r) => r.label);
    expect(labels).toEqual([
      "되돌림",
      "제안: 분리",
      "무시된 제안: 폐기",
      "개명됨: Attn → Attention (되돌려짐)",
    ]);
  });
});

describe("loadConceptTimeline — revertable 규칙(§3.3 · R16 그룹 키)", () => {
  it("최신 applied merge|rename 한 행만 true — 옛 행·proposed·revert·절 행은 false", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [older] = await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "A", aliases: [] }, after: { name: "B", aliases: [] },
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [newer] = await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "B", aliases: [] }, after: { name: "Attention", aliases: [] },
      createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();
    await db.insert(methodRevisions).values({
      methodId: s.attn.id, action: "split", status: "proposed", actor: "llm",
      createdAt: T("2026-09-03T00:00:00Z"),
    });
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: s.attn.id, sectionKey: "definition", action: "create",
      actor: "llm", after: "본문", createdAt: T("2026-09-04T00:00:00Z"),
    });

    const rows = await loadConceptTimeline(db, s.attn.id);
    const revertable = rows.filter((r) => r.revertable);
    expect(revertable).toHaveLength(1);
    expect(revertable[0].revisionId).toBe(newer.id);
    expect(rows.find((r) => r.revisionId === older.id)!.revertable).toBe(false);
    expect(rows.every((r) => r.kind === "section" ? r.revertable === false : true)).toBe(true);
  });

  it("최신 applied가 revert면 그 개념 그룹엔 되돌릴 행이 없다(revert의 revert 금지 — §3.3 409의 화면 쪽 대칭)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.insert(methodRevisions).values([
      { methodId: s.attn.id, action: "rename", status: "reverted", actor: "llm",
        before: { name: "A", aliases: [] }, after: { name: "B", aliases: [] },
        createdAt: T("2026-09-01T00:00:00Z") },
      { methodId: s.attn.id, action: "revert", status: "applied", actor: "user",
        createdAt: T("2026-09-02T00:00:00Z") },
    ]);
    expect((await loadConceptTimeline(db, s.attn.id)).some((r) => r.revertable)).toBe(false);
  });

  it("흡수된 개념 둘의 병합 행은 **각각** revertable이다(그룹 키가 method_id라서 — R16)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [other] = await db.insert(methods).values({
      name: "Scaled Attention", slug: "scaled-attention", origin: "auto", createdBy: "auto",
    }).returning();
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(inArray(methods.id, [s.self.id, other.id]));
    const [first] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [second] = await db.insert(methodRevisions).values({
      methodId: other.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Scaled Attention", fromSlug: "scaled-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();

    const rows = await loadConceptTimeline(db, s.attn.id);
    const revertableIds = rows.filter((r) => r.revertable).map((r) => r.revisionId).sort();
    // 타임라인 전체에서 "최신 한 행"을 고르면 first가 가려진다 — T6은 두 행 모두에 200을 준다.
    expect(revertableIds).toEqual([first.id, second.id].sort());
  });

  it("한 그룹 안에서는 여전히 최신 1행뿐이다(같은 from의 옛 병합은 false)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ status: "merged", mergedIntoId: s.attn.id })
      .where(eq(methods.id, s.self.id));
    const [earlier] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "SA", aliases: [] }, after: { name: "Self Attention", aliases: [] },
      createdAt: T("2026-09-01T00:00:00Z"),
    }).returning();
    const [recent] = await db.insert(methodRevisions).values({
      methodId: s.self.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention", fromSlug: "self-attention", toName: "Attention" },
      after: { to: s.attn.id, toName: "Attention" }, createdAt: T("2026-09-02T00:00:00Z"),
    }).returning();

    const rows = await loadConceptTimeline(db, s.attn.id);
    expect(rows.find((r) => r.revisionId === recent.id)!.revertable).toBe(true);
    expect(rows.find((r) => r.revisionId === earlier.id)!.revertable).toBe(false);
  });
});

describe("loadConceptLineage — 인박스 원장 최초 1건 + methods 컬럼(§2.2)", () => {
  it("승인된 note_concept_link 최초 행의 논문·인용을 쓴다(뒤 행·다른 slug·pending은 무시)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [later] = await db.insert(papers).values({ title: "BERT" }).returning();
    // 계보가 인박스 행을 쓰려면 그 논문의 링크가 **지금도** 살아 있어야 한다(코디네이터 판정 (b)).
    await db.insert(paperMethods).values({ paperId: s.paper.id, methodId: s.attn.id, source: "note_auto" });
    await db.update(methods)
      .set({ createdBy: "auto", createdReason: "노트 제안", firstPaperId: s.paper.id, createdAt: T("2026-09-10T00:00:00Z") })
      .where(eq(methods.id, s.attn.id));
    await db.insert(classifyInbox).values([
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-10T00:00:00Z"),
        payload: { paperId: s.paper.id, slug: "attention", reason: "핵심 기여", quotes: ["q1", "q2", "q3"], isNew: true } },
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-11T00:00:00Z"),
        payload: { paperId: later.id, slug: "attention", reason: "재등장", quotes: ["q9"], isNew: false } },
      { kind: "note_concept_link", status: "pending", createdAt: T("2026-09-09T00:00:00Z"),
        payload: { paperId: later.id, slug: "attention", quotes: ["안 쓰임"] } },
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-08T00:00:00Z"),
        payload: { paperId: later.id, slug: "self-attention", quotes: ["남의 개념"] } },
    ]);

    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: s.paper.id, title: "Transformer" });
    expect(lineage.quotes).toEqual(["q1", "q2", "q3"]); // 2개로 자르는 것은 화면의 몫
    expect(lineage.createdBy).toBe("auto");
    expect(lineage.createdReason).toBe("노트 제안");
    expect(lineage.createdAt.toISOString()).toBe("2026-09-10T00:00:00.000Z");
  });

  // 최종 리뷰 m5 — 승인 경로는 사람이 slug를 고쳐 승인할 수 있고(approvedAs), 그때 payload.slug는
  // LLM이 낸 옛 제안 이름으로 남는다. 원 slug만 대조하던 구 코드에서는 그 개념의 계보(논문·근거
  // 인용)가 통째로 안 보였다. 반대로 fold 행의 approvedAs는 접힌 대상을 가리키지만 그것은 남의
  // 제안이 접혀 온 기록이라 계보가 아니다 — 그래서 명시적으로 뺀다.
  it("approvedAs로 교정 승인된 행도 계보로 읽고, fold 행은 계보가 아니다", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [other] = await db.insert(papers).values({ title: "Fold Source" }).returning();
    await db.insert(paperMethods).values([
      { paperId: s.paper.id, methodId: s.attn.id, source: "note" },
      { paperId: other.id, methodId: s.attn.id, source: "note_auto" },
    ]);
    await db.insert(classifyInbox).values([
      // 남의 제안이 이 개념으로 접힌 행 — 더 이르지만 계보가 아니다.
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-01T00:00:00Z"),
        payload: { paperId: other.id, slug: "attn-variant", quotes: ["남의 인용"],
          foldedInto: { slug: "attention", name: "Attention", score: 0.8 },
          approvedAs: { slug: "attention", name: "Attention" } } },
      // 사람이 slug를 고쳐 승인한 행 — payload.slug는 옛 제안 이름이다.
      { kind: "note_concept_link", status: "approved", createdAt: T("2026-09-02T00:00:00Z"),
        payload: { paperId: s.paper.id, slug: "attn", reason: "승인하며 교정", quotes: ["교정 승인 인용"],
          approvedAs: { slug: "attention", name: "Attention" } } },
    ]);

    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: s.paper.id, title: "Transformer" });
    expect(lineage.quotes).toEqual(["교정 승인 인용"]);
  });

  it("인박스 행이 없으면 methods.firstPaperId만(인용 없음) — CWC 시드 개념의 정상 상태", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    await db.update(methods).set({ firstPaperId: s.paper.id }).where(eq(methods.id, s.attn.id));
    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: s.paper.id, title: "Transformer" });
    expect(lineage.quotes).toEqual([]);
    expect(lineage.createdBy).toBe("cwc");
  });

  it("firstPaperId도 인박스 행도 없으면 firstPaper는 null(계보 블록이 스스로 줄인다)", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toBeNull();
    expect(lineage.quotes).toEqual([]);
  });

  it("인박스 행의 논문이 [자동 링크 빼기]로 풀렸으면 그 행을 쓰지 않는다(거짓 계보 방지 — 판정 (b))", async () => {
    const db = await createTestDb();
    const s = await seed(db);
    const [kept] = await db.insert(papers).values({ title: "BERT" }).returning();
    // 인박스 행이 가리키는 논문(paper)의 링크는 없고, 다른 논문(kept)만 지금 걸려 있다.
    await db.insert(paperMethods).values({ paperId: kept.id, methodId: s.attn.id, source: "cwc" });
    await db.update(methods).set({ firstPaperId: kept.id }).where(eq(methods.id, s.attn.id));
    await db.insert(classifyInbox).values({
      kind: "note_concept_link", status: "approved", createdAt: T("2026-09-10T00:00:00Z"),
      payload: { paperId: s.paper.id, slug: "attention", reason: "핵심 기여", quotes: ["끊긴 인용"] },
    });

    const lineage = await loadConceptLineage(db, s.attn.id);
    expect(lineage.firstPaper).toEqual({ id: kept.id, title: "BERT" }); // firstPaperId 컬럼만
    expect(lineage.quotes).toEqual([]); // 풀린 링크의 인용은 계보가 아니다
  });
});
