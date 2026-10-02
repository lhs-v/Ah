/**
 * 수집기 — 서재가 바뀜 6종(스포트라이트 스펙 §3 library 6행) + 수집기 공용 헬퍼(ctx).
 * 종류마다 PGlite에 최소 행을 심어 본다: 후보가 나온다 · 사람이 한 변경은 actor "user"로 실려 filterDrafts가 뺀다 ·
 * 되돌려진 변경은 나오지 않는다 · 일괄 적재분(처음 채움)은 나오지 않는다 · 흡수·폐기된 대상은 subjectAlive=false.
 * 수집기는 판단하지 않고 싣는다 — 빼는 것은 filters의 몫이다(스펙 §2 "순위와 보여도 되는가는 별개").
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases, institutions,
  methodRevisions, methods, paperAuthors, paperInstitutions, paperMethods, papers, tasks,
} from "@/db/schema";
import { loadPaperAnchors } from "@/anchors/load";
import { DAY_MS, anchorKeyOf, buildCollectCtx, localDayKey, lookbackStart } from "@/spotlight/collectors/ctx";
import {
  LIBRARY_COLLECTORS, authorCorrectionVerify, authorOverlap, changedRatio, institutionVerify,
} from "@/spotlight/collectors/library";
import { filterDrafts } from "@/spotlight/filters";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY_MS - hours * 3_600_000);

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of LIBRARY_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

async function paper(db: TestDb, title: string, createdAt = ago(30)) {
  const [p] = await db.insert(papers).values({ title, createdAt }).returning();
  return p;
}
async function method(db: TestDb, slug: string, over: Partial<typeof methods.$inferInsert> = {}) {
  const [m] = await db.insert(methods).values({ name: slug.toUpperCase(), slug, ...over }).returning();
  return m;
}
async function author(db: TestDb, slug: string, paperIds: string[]) {
  const [a] = await db.insert(authors).values({ name: slug.toUpperCase(), slug }).returning();
  for (const [i, paperId] of paperIds.entries()) await db.insert(paperAuthors).values({ paperId, authorId: a.id, position: i });
  return a;
}

describe("ctx 헬퍼", () => {
  it("lookbackStart — 반감기 × log2(1/만료 문턱)일 전(신선도 < 0.02가 되는 지점), 발견 갈래는 null", () => {
    const days = (NOW.getTime() - lookbackStart("concept_merge", NOW)!.getTime()) / DAY_MS;
    expect(days).toBeCloseTo(5 * Math.log2(50), 6); // library 반감기 5일
    expect(lookbackStart("citation_surge", NOW)!.getTime()).toBeGreaterThan(lookbackStart("concept_merge", NOW)!.getTime()); // world 3일 — 창이 더 짧다
    expect(lookbackStart("gap", NOW)).toBeNull();
  });

  it("localDayKey — 로컬 달력 YYYY-MM-DD", () => {
    expect(localDayKey(new Date(2026, 9, 2, 23, 59))).toBe("2026-10-02");
    expect(localDayKey(new Date(2026, 0, 5, 0, 0))).toBe("2026-01-05");
  });

  it("anchorKeyOf — 잔여를 뺀 최빈 주 앵커 · 동률은 position 낮은 쪽 · 전부 잔여면 residual · 논문 0이면 null", async () => {
    const db = await createTestDb();
    const [A1, A2, B1, B2, R] = [await paper(db, "A1"), await paper(db, "A2"), await paper(db, "B1"), await paper(db, "B2"), await paper(db, "R")];
    for (const p of [A1, A2]) await seedPaperVector(db, p.id, axis(0, 2));
    for (const p of [B1, B2]) await seedPaperVector(db, p.id, axis(1, 2));
    const alpha = await seedTaskAnchor(db, { slug: "alpha", paperIds: [A1.id, A2.id] });
    const beta = await seedTaskAnchor(db, { slug: "beta", paperIds: [B1.id, B2.id] });
    const view = await loadPaperAnchors(db);
    expect(anchorKeyOf(view, [B1.id, B2.id, A1.id, R.id])).toBe(beta.anchorId); // 2:1 — 벡터 없는 R(잔여)은 세지 않는다
    expect(anchorKeyOf(view, [B1.id, A1.id])).toBe(alpha.anchorId);             // 1:1 — position 낮은 alpha
    expect(anchorKeyOf(view, [A1.id])).toBe(alpha.anchorId);                     // 논문 하나 = 그 논문의 주 앵커
    expect(anchorKeyOf(view, [R.id])).toBe("residual");
    expect(anchorKeyOf(view, [])).toBeNull();
  });
});

describe("changedRatio — 1 − (공통 접두 + 공통 접미) / 긴 쪽 길이", () => {
  it("같으면 0 · 빈 것끼리 0 · 빈 것에서 생기면 1", () => {
    expect(changedRatio("abc", "abc")).toBe(0);
    expect(changedRatio("", "")).toBe(0);
    expect(changedRatio("", "abc")).toBe(1);
  });
  it("덧붙임은 덧붙인 비율 · 가운데 한 글자는 1/3 · 접두와 접미가 겹쳐 세지지 않는다", () => {
    expect(changedRatio("abc", "abcdef")).toBeCloseTo(0.5, 9);
    expect(changedRatio("aXc", "aYc")).toBeCloseTo(1 / 3, 9);
    expect(changedRatio("aa", "aaa")).toBeCloseTo(1 / 3, 9);
  });
});

describe("확인 가치 — 원장 evidence에 실제로 있는 것만 읽는다", () => {
  it("authorCorrectionVerify — 겹침 판정 불가·0편 겹침은 문턱 근처(1.2), 절반 미만 1.1, 그 밖 1.0", () => {
    expect(authorCorrectionVerify({ overlap: null })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 3, n: 4, undecidable: true } })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 0, n: 4, undecidable: false } })).toBe(1.2);
    expect(authorCorrectionVerify({ overlap: { k: 1, n: 4, undecidable: false } })).toBe(1.1);
    expect(authorCorrectionVerify({ overlap: { k: 2, n: 4, undecidable: false } })).toBe(1.0);
    expect(authorCorrectionVerify(null)).toBe(1.2);
  });
  it("authorOverlap — 근거 조각 재료 k/n · 판정 불가·형상 깨짐·n ≤ 0이면 null(지어내지 않는다)", () => {
    expect(authorOverlap({ overlap: { k: 2, n: 4, undecidable: false } })).toEqual({ k: 2, n: 4 });
    expect(authorOverlap({ overlap: { k: 0, n: 3 } })).toEqual({ k: 0, n: 3 });
    expect(authorOverlap({ overlap: { k: 3, n: 4, undecidable: true } })).toBeNull();
    expect(authorOverlap({ overlap: { k: "2", n: 4 } })).toBeNull();
    expect(authorOverlap({ overlap: { k: 0, n: 0 } })).toBeNull();
    expect(authorOverlap({})).toBeNull();
    expect(authorOverlap(null)).toBeNull();
  });
  it("institutionVerify — 강등·흡수 해소 사유가 실린 승격은 1.1, 아니면 1.0", () => {
    expect(institutionVerify({ batchId: "b", demoted: ["parent 강등"] })).toBe(1.1);
    expect(institutionVerify({ batchId: "b", demoted: [] })).toBe(1.0);
    expect(institutionVerify(null)).toBe(1.0);
  });
});

describe("concept_merge · concept_rename — method_revisions(applied ∧ 되돌려지지 않음)", () => {
  async function mergeFixture(db: TestDb, over: Partial<typeof methodRevisions.$inferInsert> = {}, toStatus: "active" | "discarded" = "active") {
    const p1 = await paper(db, "P1");
    const p2 = await paper(db, "P2");
    const from = await method(db, "from-x", { status: "merged" });
    const to = await method(db, "to-y", { status: toStatus });
    await db.insert(paperMethods).values([{ paperId: p1.id, methodId: to.id }, { paperId: p2.id, methodId: to.id }]);
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From X", fromSlug: "from-x", toName: "To Y" }, after: { to: to.id, toName: "To Y" },
      evidence: { paperIds: [p1.id], sectionKeys: [], aliasesAdded: ["from-x"] }, createdAt: ago(1),
      ...over,
    }).returning();
    return { p1, p2, from, to, rev };
  }

  it("LLM 병합 = 대상은 살아남은 쪽(to) · 크기 = 이관된 논문 수 · 키 = 종류:대상:이력행", async () => {
    const db = await createTestDb();
    const { p1, p2, to, rev } = await mergeFixture(db);
    const [d] = only(await collect(db), "concept_merge");
    expect(d).toMatchObject({
      key: `concept_merge:${to.id}:${rev.id}`, subjectKind: "method", subjectId: to.id, href: "/concepts/to-y",
      payload: { fromName: "From X", toName: "To Y", papers: 1 }, magnitudeRaw: 1, verify: 1,
      actor: "llm", subjectAlive: true, anchorKey: "residual", occurredAt: rev.createdAt,
    });
    expect(d.paperIds).toEqual([p1.id, p2.id].sort());
  });

  it("사람이 적용한 병합(actor=user)은 실리되 filterDrafts가 뺀다", async () => {
    const db = await createTestDb();
    await mergeFixture(db, { actor: "user" });
    const ds = only(await collect(db), "concept_merge");
    expect(ds).toHaveLength(1);
    expect(ds[0].actor).toBe("user");
    expect(filterDrafts(ds).kept).toEqual([]);
  });

  it("되돌려진 병합·제안·무시·창 밖(28일+)은 나오지 않는다", async () => {
    const db = await createTestDb();
    const { from } = await mergeFixture(db, { status: "proposed" });
    const [revert] = await db.insert(methodRevisions).values({ methodId: from.id, action: "revert", status: "applied", actor: "user" }).returning();
    await db.insert(methodRevisions).values([
      { methodId: from.id, action: "merge", status: "reverted", actor: "llm", after: { to: from.id }, revertedBy: revert.id },
      { methodId: from.id, action: "merge", status: "dismissed", actor: "llm", after: { to: from.id } },
      { methodId: from.id, action: "rename", status: "applied", actor: "llm", before: { name: "A" }, after: { name: "B" }, createdAt: ago(40) },
    ]);
    expect(only(await collect(db), "concept_merge")).toEqual([]);
    expect(only(await collect(db), "concept_rename")).toEqual([]);
  });

  it("병합 도착지가 그 뒤 폐기됐으면 subjectAlive=false(filterDrafts가 뺀다)", async () => {
    const db = await createTestDb();
    await mergeFixture(db, {}, "discarded");
    const [d] = only(await collect(db), "concept_merge");
    expect(d.subjectAlive).toBe(false);
    expect(filterDrafts([d]).dropped).toEqual([{ key: d.key, why: "dead_subject" }]);
  });

  it("LLM 개명 = 옛 이름 → 새 이름 · 크기 = 연결 논문 수", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const m = await method(db, "flash-attn");
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: m.id });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Flash Attn", aliases: [] }, after: { name: "FlashAttention", aliases: ["Flash Attn"] }, evidence: {},
    }).returning();
    const [d] = only(await collect(db), "concept_rename");
    expect(d).toMatchObject({
      key: `concept_rename:${m.id}:${rev.id}`, subjectId: m.id, payload: { fromName: "Flash Attn", toName: "FlashAttention", papers: 1 },
      magnitudeRaw: 1, actor: "llm", subjectAlive: true,
    });
  });
});

describe("concept_new — created_by=auto ∧ 생성 시각 > 첫 논문 적재 + 24시간", () => {
  it("뒤늦게 생긴 자동 개념만 · 일괄 적재(24시간 안)·시드·첫 논문 모름은 빠진다 · 흡수된 개념은 subjectAlive=false", async () => {
    const db = await createTestDb();
    const first = await paper(db, "First Paper", ago(10));
    const late = await method(db, "late", { createdBy: "auto", firstPaperId: first.id, createdAt: ago(2) });
    await db.insert(paperMethods).values({ paperId: first.id, methodId: late.id });
    await method(db, "batch", { createdBy: "auto", firstPaperId: first.id, createdAt: new Date(first.createdAt.getTime() + 3_600_000) });
    await method(db, "seed", { createdBy: "cwc", firstPaperId: first.id, createdAt: ago(2) });
    await method(db, "unknown-origin", { createdBy: "auto", firstPaperId: null, createdAt: ago(2) });
    const gone = await method(db, "gone", { createdBy: "auto", firstPaperId: first.id, createdAt: ago(3), status: "merged" });

    const ds = only(await collect(db), "concept_new");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([late.id, gone.id].sort());
    expect(ds.find((d) => d.subjectId === late.id)).toMatchObject({
      key: `concept_new:${late.id}`, payload: { name: "LATE", papers: 1, firstPaperTitle: "First Paper" },
      magnitudeRaw: 1, actor: "llm", subjectAlive: true, href: "/concepts/late", occurredAt: late.createdAt,
    });
    expect(ds.find((d) => d.subjectId === gone.id)!.subjectAlive).toBe(false);
  });
});

describe("definition_change — update만 · 개념당 하루 1장 · 바뀐 비율 ≥ 0.3", () => {
  const sameDay = (h: number) => { const d = ago(1); d.setHours(h, 0, 0, 0); return d; };

  it("같은 날 갱신 둘은 한 장(그날 첫 before → 마지막 after) · 작은 수정·생성은 빠진다", async () => {
    const db = await createTestDb();
    const m = await method(db, "attention");
    const small = await method(db, "small");
    const created = await method(db, "created");
    const [p1, p2] = [await paper(db, "def p1"), await paper(db, "def p2")];
    await db.insert(paperMethods).values([{ paperId: p1.id, methodId: m.id }, { paperId: p2.id, methodId: m.id }]);
    const t1 = sameDay(10);
    const t2 = sameDay(11);
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Attention mixes tokens.", after: "Attention mixes tokens by weights.", createdAt: t1 },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Attention mixes tokens by weights.", after: "A learned soft lookup over all positions of a sequence.", createdAt: t2 },
      { entityKind: "method", entityId: m.id, sectionKey: "history", action: "update", actor: "llm", before: "x", after: "완전히 다른 역사", createdAt: t2 },
      { entityKind: "method", entityId: small.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Transformers use attention to mix tokens.", after: "Transformers use attention to mix tokens!", createdAt: t1 },
      { entityKind: "method", entityId: created.id, sectionKey: "definition", action: "create", actor: "llm", before: null, after: "새 정의", createdAt: t1 },
    ]);
    const ds = only(await collect(db), "definition_change");
    expect(ds).toHaveLength(1);
    const ratio = changedRatio("Attention mixes tokens.", "A learned soft lookup over all positions of a sequence.");
    expect(ds[0]).toMatchObject({
      key: `definition_change:${m.id}:${localDayKey(t1)}`, subjectKind: "method", subjectId: m.id, href: "/concepts/attention",
      payload: { name: "ATTENTION", ratio: Math.round(ratio * 100) / 100, papers: 2 }, actor: "llm", subjectAlive: true, occurredAt: t2,
    });
    expect(ds[0].magnitudeRaw).toBeCloseTo(ratio * 100, 9); // R5·R28 — 비율형 크기 원값은 퍼센트
  });

  it("사람이 그날 정의를 직접 고쳤으면(user_edit) actor=user로 실려 filterDrafts가 뺀다 · 태스크도 같은 규칙", async () => {
    const db = await createTestDb();
    const m = await method(db, "edited");
    const [t] = await db.insert(tasks).values({ name: "Image Classification", slug: "image-classification" }).returning();
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "user_edit", actor: "user",
        before: "old text here", after: "a completely new definition written by hand", createdAt: sameDay(9) },
      { entityKind: "task", entityId: t.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Classify images.", after: "Assign one label from a fixed set to a whole picture.", createdAt: sameDay(9) },
    ]);
    const ds = only(await collect(db), "definition_change");
    const byKind = new Map(ds.map((d) => [d.subjectKind, d]));
    expect(byKind.get("method")!.actor).toBe("user");
    expect(byKind.get("task")).toMatchObject({
      subjectId: t.id, href: "/tasks/image-classification", actor: "llm", payload: { name: "Image Classification", papers: 0 },
    });
    expect(filterDrafts(ds).kept.map((d) => d.subjectKind)).toEqual(["task"]);
  });
});

describe("author_corrected — author_identity_revisions action=correct ∧ 되돌려지지 않음", () => {
  it("LLM 교정 = 서재 편수 · 겹침으로 확인 가치 · 사람 교정은 user · 되돌려진 교정·판정 기록(verify)은 빠진다", async () => {
    const db = await createTestDb();
    const ps = [await paper(db, "a1"), await paper(db, "a2"), await paper(db, "a3")];
    const a = await author(db, "ada", ps.map((p) => p.id));
    const b = await author(db, "bob", [ps[0].id]);
    const [rev] = await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "correct", verdict: "corrected", actor: "llm", createdAt: ago(1),
      evidence: { candidate: "s2-9", overlap: { k: 0, n: 3, undecidable: false } },
    }).returning();
    const [revertRow] = await db.insert(authorIdentityRevisions).values({ authorId: b.id, action: "revert", actor: "user" }).returning();
    await db.insert(authorIdentityRevisions).values([
      { authorId: b.id, action: "correct", verdict: "corrected", actor: "llm", revertedById: revertRow.id },
      { authorId: b.id, action: "verify", verdict: "confirmed", actor: "llm" },
      { authorId: b.id, action: "correct", verdict: "corrected", actor: "user" },
    ]);
    const ds = only(await collect(db), "author_corrected");
    expect(ds).toHaveLength(2);
    expect(ds.find((d) => d.subjectId === a.id)).toMatchObject({
      key: `author_corrected:${a.id}:${rev.id}`, subjectKind: "author", href: "/authors/ada",
      payload: { name: "ADA", papers: 3, overlapK: 0, overlapN: 3 }, magnitudeRaw: 3, verify: 1.2, actor: "llm", subjectAlive: true,
    });
    // 겹침 재료가 없는 교정(사용자 setS2 등)은 k/n을 지어내지 않는다 — 근거 조각이 "외부 프로필과 다시 맞춤"으로 떨어진다
    expect(ds.find((d) => d.subjectId === b.id)).toMatchObject({ actor: "user", payload: { overlapK: null, overlapN: null } });
  });
});

describe("institution_change — LLM 승격(원문 표기가 들어온 지 하루 뒤) · 재지정", () => {
  async function alias(db: TestDb, raw: string, institutionId: string | null, createdAt: Date) {
    await db.insert(institutionAliases).values({ raw, institutionId, source: "llm", layer: "author_affiliation", createdAt });
  }

  it("뒤늦은 승격만 카드 · 표기가 들어온 날의 승격(처음 채움)은 빠진다 · 흡수된 기관은 subjectAlive=false · 사람 재지정은 user", async () => {
    const db = await createTestDb();
    const p = await paper(db, "inst paper");
    const [lab] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    const [beta] = await db.insert(institutions).values({ slug: "beta-univ", name: "Beta Univ" }).returning();
    const [gone] = await db.insert(institutions).values({ slug: "gone", name: "Gone Inc", mergedIntoId: lab.id }).returning();
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: lab.id, via: "author_affiliation" });
    await alias(db, "Alpha Lab, London", lab.id, ago(5));
    await alias(db, "Alpha Lab Paris", lab.id, ago(5));
    await alias(db, "Gone Inc.", gone.id, ago(6));
    await alias(db, "B. Univ", beta.id, ago(6));
    const [late] = await db.insert(institutionAliasRevisions).values({
      raw: "Alpha Lab, London", action: "promote", beforeId: null, afterId: lab.id, actor: "llm", createdAt: ago(2),
      evidence: { batchId: "b1", demoted: [] },
    }).returning();
    await db.insert(institutionAliasRevisions).values([
      { raw: "Alpha Lab Paris", action: "promote", afterId: lab.id, actor: "llm", createdAt: new Date(ago(5).getTime() + 3_600_000) }, // 처음 채움
      { raw: "Gone Inc.", action: "promote", afterId: gone.id, actor: "llm", createdAt: ago(3), evidence: { demoted: ["흡수처로 해소"] } },
      { raw: "B. Univ", action: "reassign", beforeId: lab.id, afterId: beta.id, actor: "user", createdAt: ago(1) },
      { raw: "B. Univ", action: "skip", beforeId: null, afterId: null, actor: "llm", createdAt: ago(1) },
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([lab.id, gone.id, beta.id].sort());
    expect(ds.find((d) => d.subjectId === lab.id)).toMatchObject({
      key: `institution_change:${lab.id}:${late.id}`, subjectKind: "institution", href: "/institutions/alpha-lab",
      payload: { name: "Alpha Lab", detail: "승격", papers: 1 }, magnitudeRaw: 1, verify: 1.0, actor: "llm", subjectAlive: true,
    });
    expect(ds.find((d) => d.subjectId === gone.id)).toMatchObject({ subjectAlive: false, verify: 1.1 });
    expect(ds.find((d) => d.subjectId === beta.id)).toMatchObject({ actor: "user", payload: { detail: "재지정: Alpha Lab → Beta Univ" } });
  });

  it("되돌려진 승격은 나오지 않는다", async () => {
    const db = await createTestDb();
    const [lab] = await db.insert(institutions).values({ slug: "alpha-lab", name: "Alpha Lab" }).returning();
    await alias(db, "Alpha", lab.id, ago(5));
    const [revertRow] = await db.insert(institutionAliasRevisions).values({ raw: "Alpha", action: "revert", actor: "user", createdAt: ago(1) }).returning();
    await db.insert(institutionAliasRevisions).values({
      raw: "Alpha", action: "promote", afterId: lab.id, actor: "llm", createdAt: ago(2), revertedById: revertRow.id,
    });
    expect(only(await collect(db), "institution_change")).toEqual([]);
  });
});

describe("결정론", () => {
  it("같은 DB를 두 번 모으면 같은 키 · 같은 재료", async () => {
    const db = await createTestDb();
    const m = await method(db, "m");
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm", before: { name: "A" }, after: { name: "B" }, evidence: {},
    });
    const a = await collect(db);
    const b = await collect(db);
    expect(b).toEqual(a);
  });
});
