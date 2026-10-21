/**
 * 수집기 — 서재가 바뀜 7종(스포트라이트 스펙 §3 library 7행) + 수집기 공용 헬퍼(ctx).
 * 종류마다 PGlite에 최소 행을 심어 본다: 후보가 나온다 · 사람이 한 변경은 actor "user"로 실려 filterDrafts가 뺀다 ·
 * 되돌려진 변경은 나오지 않는다 · 일괄 적재분(처음 채움)은 나오지 않는다 · 흡수·폐기된 대상은 subjectAlive=false.
 * 수집기는 판단하지 않고 싣는다 — 빼는 것은 filters의 몫이다(스펙 §2 "순위와 보여도 되는가는 별개").
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import {
  authorIdentityRevisions, authors, citations, entityRevisions, institutionAliasRevisions, institutionAliases, institutions,
  methodRevisions, methods, paperAuthors, paperInstitutions, paperMethods, papers, tasks,
} from "@/db/schema";
import { cmpStr } from "@/lib/cmp";
import { loadPaperAnchors } from "@/anchors/load";
import { DAY_MS, anchorKeyOf, buildCollectCtx, localDayKey, lookbackStart } from "@/spotlight/collectors/ctx";
import {
  CITATION_VERIFIED_VERIFY, COSMETIC_MERGE_DEMOTE, LIBRARY_COLLECTORS, authorCorrectionVerify, authorOverlap, changedRatio, institutionVerify, isCosmeticRename,
} from "@/spotlight/collectors/library";
import { filterDrafts } from "@/spotlight/filters";
import { KIND_IDS, KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";

const NOW = new Date();
const ago = (days: number, hours = 0) => new Date(NOW.getTime() - days * DAY_MS - hours * 3_600_000);
/** 어제(로컬 달력)의 h시 — 같은 날 묶음을 시험할 때. 어제라 언제 돌려도 NOW보다 앞이고 창 안이다. */
const sameDay = (h: number, daysAgo = 1) => { const d = ago(daysAgo); d.setHours(h, 0, 0, 0); return d; };
/** 되돌아볼 창(library 반감기 5일 × log2 50 ≈ 28.2일) 밖. */
const OUTSIDE_WINDOW_DAYS = 40;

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
    expect(lookbackStart("weekly_pick", NOW)).toBeNull();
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
    // 같은 id를 두 번 넘겨도 한 편으로 센다 — 중복이 표를 더하면 [B1,B1,A1]이 beta 2:1로 뒤집힌다
    expect(anchorKeyOf(view, [B1.id, B1.id, A1.id])).toBe(anchorKeyOf(view, [B1.id, A1.id]));
    expect(anchorKeyOf(view, [B1.id, B1.id, A1.id])).toBe(alpha.anchorId);
  });
});

describe("changedRatio — 낱말 열 LCS: 1 − LCS / 긴 쪽 낱말 수", () => {
  it("같으면 0 · 빈 것끼리 0 · 빈 것에서 생기거나 비워지면 1 · 완전 교체는 1", () => {
    expect(changedRatio("Attention mixes tokens.", "Attention mixes tokens.")).toBe(0);
    expect(changedRatio("", "")).toBe(0);
    expect(changedRatio("", "Attention mixes tokens.")).toBe(1);
    expect(changedRatio("Attention mixes tokens.", "")).toBe(1);
    expect(changedRatio("Attention mixes tokens.", "A learned soft lookup over positions.")).toBe(1);
  });
  it("한글 문장도 낱말(어절) 단위로 잰다", () => {
    expect(changedRatio("어텐션은 학습된 가중치로 토큰을 섞는다.", "어텐션은 학습된 가중치로 토큰을 섞는다.")).toBe(0);
    // 어절 5 → 6, 공통은 "어텐션은" 하나
    expect(changedRatio("어텐션은 학습된 가중치로 토큰을 섞는다.", "어텐션은 질의와 키의 유사도로 값을 모은다.")).toBeCloseTo(5 / 6, 9);
  });
  it("앞뒤 끝을 함께 고친 작은 수정은 작게 잰다(공통 접두·접미 식은 1에 가깝게 쟀다)", () => {
    // 마크다운 강조를 앞에 붙이고 끝에 절을 덧붙임 — 실제로는 낱말 13개 중 3개를 더한 수정
    expect(changedRatio(
      "Attention mixes tokens by learned weights over the whole sequence.",
      "**Attention** mixes tokens by learned weights over the whole sequence, enabling long-range context.",
    )).toBeLessThan(0.3);
    expect(changedRatio(
      "Attention mixes tokens by learned weights.",
      "Self-attention mixes tokens by learned weights",
    )).toBeLessThan(0.3);
  });
  it("절반쯤 다시 쓴 정의는 문턱(0.3) 이상", () => {
    expect(changedRatio(
      "Attention mixes tokens by learned weights over the whole sequence.",
      "Attention mixes tokens using a sparse routing table chosen per layer.",
    )).toBeGreaterThanOrEqual(0.3);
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
  it("institutionVerify — 강등·흡수 해소 사유가 실린 승격은 1.1 · 묶음 재사용 메모만 있으면 1.0 · 재료 없음 1.0", () => {
    expect(institutionVerify({ batchId: "b", demoted: ["parent 강등"] })).toBe(1.1);
    expect(institutionVerify({ batchId: "b", demoted: ["old-lab는 new-lab에 흡수 — 흡수처로 해소"] })).toBe(1.1);
    // 같은 묶음의 신규 기관 재사용은 안전장치가 판정을 고친 흔적이 아니다(apply.ts — 같은 이름을 두 번 만들지 않는 정리)
    expect(institutionVerify({ batchId: "b", demoted: ["같은 묶음의 신규 기관 재사용"] })).toBe(1.0);
    expect(institutionVerify({ batchId: "b", demoted: ["같은 묶음의 신규 기관 재사용", "parent 강등"] })).toBe(1.1);
    expect(institutionVerify({ batchId: "b", demoted: [] })).toBe(1.0);
    expect(institutionVerify({ created: { slug: "x", name: "X" } })).toBe(1.0); // 사용자 재지정 evidence
    expect(institutionVerify(null)).toBe(1.0);
  });
});

describe("concept_merge · concept_rename — method_revisions(applied ∧ 되돌려지지 않음)", () => {
  async function mergeFixture(db: TestDb, over: Partial<typeof methodRevisions.$inferInsert> = {}, toStatus: "active" | "discarded" = "active") {
    const p1 = await paper(db, "P1");
    const p2 = await paper(db, "P2");
    const from = await method(db, "from-x", { status: "merged" });
    const to = await method(db, "to-y", { status: toStatus, name: "To Y" }); // 현재 이름 = 카드의 대상 이름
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

  it("옛 병합 행(after.to 없음)은 from 개념의 merged_into_id로 흡수처를 찾는다 · 둘 다 없으면 건너뛴다", async () => {
    const db = await createTestDb();
    const p1 = await paper(db, "P1");
    const to = await method(db, "to-old");
    const from = await method(db, "from-old", { status: "merged", mergedIntoId: to.id });
    const orphan = await method(db, "orphan-from", { status: "merged" }); // 포인터도 after.to도 없음
    await db.insert(paperMethods).values({ paperId: p1.id, methodId: to.id });
    const [rev] = await db.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "From Old" }, after: {}, evidence: { paperIds: [p1.id] }, createdAt: ago(1),
    }).returning();
    await db.insert(methodRevisions).values({
      methodId: orphan.id, action: "merge", status: "applied", actor: "llm", before: {}, after: null, evidence: {}, createdAt: ago(1),
    });
    const ds = only(await collect(db), "concept_merge");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `concept_merge:${to.id}:${rev.id}`, subjectId: to.id, href: "/concepts/to-old",
      payload: { fromName: "From Old", toName: "TO-OLD", papers: 1 }, subjectAlive: true, paperIds: [p1.id],
    });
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
    const m = await method(db, "flash-attn", { name: "FlashAttention" });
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

  it("병합 카드의 대상 이름은 현재 이름 — 병합 뒤 흡수처가 개명됐으면 이력의 옛 이름이 아니라 현재 이름", async () => {
    const db2 = await createTestDb();
    const p1 = await paper(db2, "P1");
    const from = await method(db2, "trpo", { status: "merged", name: "Trpo" });
    const to = await method(db2, "trpo-full", { name: "Trust Region Policy Optimization (TRPO)" }); // 병합 뒤 개명된 현재 이름
    await db2.insert(paperMethods).values({ paperId: p1.id, methodId: to.id });
    await db2.insert(methodRevisions).values({
      methodId: from.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Trpo" }, after: { to: to.id, toName: "Trust Region Policy Optimization Trpo" },
      evidence: { paperIds: [p1.id] }, createdAt: ago(1),
    });
    const [d] = only(await collect(db2), "concept_merge");
    expect(d.payload).toMatchObject({ fromName: "Trpo", toName: "Trust Region Policy Optimization (TRPO)" });
  });

  it("표기만 다른 병합은 거르지 않고 낮춘다(demote = COSMETIC_MERGE_DEMOTE) — 다른 개념이 합쳐진 병합에는 붙지 않는다", async () => {
    const db = await createTestDb();
    const { to, rev } = await mergeFixture(db); // From X → To Y — 이름이 다르다
    const cosmetic = await method(db, "self-attention", { name: "Self-Attention" });
    const gone = await method(db, "self-attn-dup", { status: "merged", name: "Self Attention" });
    const [crev] = await db.insert(methodRevisions).values({
      methodId: gone.id, action: "merge", status: "applied", actor: "llm",
      before: { fromName: "Self Attention" }, after: { to: cosmetic.id, toName: "Self-Attention" }, evidence: { paperIds: [] }, createdAt: ago(1),
    }).returning();
    const ds = only(await collect(db), "concept_merge");
    expect(ds.find((d) => d.key === `concept_merge:${cosmetic.id}:${crev.id}`)).toMatchObject({
      payload: { fromName: "Self Attention", toName: "Self-Attention" }, demote: COSMETIC_MERGE_DEMOTE,
    });
    expect(ds.find((d) => d.key === `concept_merge:${to.id}:${rev.id}`)).not.toHaveProperty("demote");
    expect(COSMETIC_MERGE_DEMOTE).toBe(0.6);
  });

  it("개명 카드의 대상 이름도 현재 이름 · 표기만 바뀐 개명(띄어쓰기·하이픈·대소문자·괄호)은 나오지 않는다", async () => {
    const db = await createTestDb();
    const cosmetic: Array<[string, string]> = [
      ["Self Attention", "Self-Attention"], ["Flash Attention", "FlashAttention"], ["ElMo", "ELMo"],
      ["Trust Region Policy Optimization Trpo", "Trust Region Policy Optimization (TRPO)"],
    ];
    for (const [i, [fromName, toName]] of cosmetic.entries()) {
      const m = await method(db, `cosmetic-${i}`, { name: toName });
      await db.insert(methodRevisions).values({
        methodId: m.id, action: "rename", status: "applied", actor: "llm", before: { name: fromName }, after: { name: toName }, evidence: {},
      });
    }
    // 실제 개명 — 글자가 다르다. 개명 뒤 한 번 더 개명돼 현재 이름이 이력의 after와 다르다
    const real = await method(db, "trpo", { name: "Trust Region Policy Optimization (TRPO)" });
    await db.insert(methodRevisions).values({
      methodId: real.id, action: "rename", status: "applied", actor: "llm",
      before: { name: "Trpo" }, after: { name: "Trust Region Policy Optimization Trpo" }, evidence: {},
    });
    const ds = only(await collect(db), "concept_rename");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({ subjectId: real.id, payload: { fromName: "Trpo", toName: "Trust Region Policy Optimization (TRPO)" } });
  });

  it("여러 번 개명돼 현재 이름이 첫 옛 이름과 표기만 다르면(옛 이름 → 중간 이름 → 옛 이름 표기 변형) 나오지 않는다", async () => {
    const db = await createTestDb();
    const m = await method(db, "self-attn", { name: "Self-Attention" }); // 지금은 첫 이름의 표기 변형
    await db.insert(methodRevisions).values({
      methodId: m.id, action: "rename", status: "applied", actor: "llm", before: { name: "Self Attention" }, after: { name: "Attention Layer" }, evidence: {},
    });
    expect(only(await collect(db), "concept_rename")).toEqual([]);
  });

  it("병합에는 표기 변경 판정을 쓰지 않는다 — 이름이 표기만 달라도 병합은 카드로 난다", async () => {
    const db = await createTestDb();
    await mergeFixture(db, { before: { fromName: "to y" } }); // from "to y" → to "To Y": 글자는 같지만 흡수된 사실이 소식이다
    expect(only(await collect(db), "concept_merge")).toHaveLength(1);
  });
});

describe("isCosmeticRename — 글자·숫자만 남겨 소문자로 접은 값이 같으면 표기 변경", () => {
  it("띄어쓰기·하이픈·대소문자·괄호만 다른 이름은 표기 변경", () => {
    expect(isCosmeticRename("Self Attention", "Self-Attention")).toBe(true);
    expect(isCosmeticRename("Flash Attention", "FlashAttention")).toBe(true);
    expect(isCosmeticRename("ElMo", "ELMo")).toBe(true);
    expect(isCosmeticRename("Trust Region Policy Optimization Trpo", "Trust Region Policy Optimization (TRPO)")).toBe(true);
  });
  it("글자가 다르면 실제 개명 · 숫자는 글자 취급", () => {
    expect(isCosmeticRename("Trpo", "Trust Region Policy Optimization Trpo")).toBe(false);
    expect(isCosmeticRename("Flash Attn", "FlashAttention")).toBe(false);
    expect(isCosmeticRename("BERT-2", "BERT 3")).toBe(false);
    expect(isCosmeticRename("GPT-4", "GPT 4")).toBe(true);
  });
  it("한글도 접는다(띄어쓰기만 다르면 표기 변경) · 빈 값·기호뿐인 이름은 근거가 없어 표기 변경이라 말하지 않는다", () => {
    expect(isCosmeticRename("딥 러닝", "딥러닝")).toBe(true);
    expect(isCosmeticRename("어텐션", "주의 집중")).toBe(false);
    expect(isCosmeticRename("", "")).toBe(false);
    expect(isCosmeticRename("", "Attention")).toBe(false);
    expect(isCosmeticRename("(-)", "…")).toBe(false);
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

  it("창 밖(28일+)에 생긴 개념은 나오지 않는다", async () => {
    const db = await createTestDb();
    const first = await paper(db, "Old Paper", ago(OUTSIDE_WINDOW_DAYS + 10));
    await method(db, "old-late", { createdBy: "auto", firstPaperId: first.id, createdAt: ago(OUTSIDE_WINDOW_DAYS) });
    expect(only(await collect(db), "concept_new")).toEqual([]);
  });
});

describe("definition_change — update만 · 개념당 하루 1장 · 바뀐 비율 ≥ 0.3", () => {
  it("창 밖(28일+)의 갱신은 나오지 않는다", async () => {
    const db = await createTestDb();
    const m = await method(db, "old-def");
    await db.insert(entityRevisions).values({
      entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
      before: "Attention mixes tokens.", after: "A learned soft lookup over all positions of a sequence.", createdAt: ago(OUTSIDE_WINDOW_DAYS),
    });
    expect(only(await collect(db), "definition_change")).toEqual([]);
  });

  it("사람이 고친 뒤 LLM이 다시 고쳤으면 그 뒤 행들만으로 잰다(before = 사람 편집의 after) · actor llm", async () => {
    const db = await createTestDb();
    const m = await method(db, "re-edited");
    const tweak = await method(db, "tweaked");
    const human = "Attention is a learned lookup that weighs every position of the input sequence.";
    const llm = "Attention routes information between tokens through query and key similarity scores.";
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Old text.", after: "LLM first draft of the definition.", createdAt: sameDay(8) },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "user_edit", actor: "user",
        before: "LLM first draft of the definition.", after: human, createdAt: sameDay(9) },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: human, after: llm, createdAt: sameDay(11) },
      // 사람 편집 뒤의 LLM 손질이 작으면(< 0.3) 카드가 아니다 — 사람 편집 이전의 큰 변화는 사람이 이미 봤다
      { entityKind: "method", entityId: tweak.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "x", after: "Something entirely different and new.", createdAt: sameDay(8) },
      { entityKind: "method", entityId: tweak.id, sectionKey: "definition", action: "user_edit", actor: "user",
        before: "Something entirely different and new.", after: human, createdAt: sameDay(9) },
      { entityKind: "method", entityId: tweak.id, sectionKey: "definition", action: "update", actor: "llm",
        before: human, after: `${human} It is used in transformers.`, createdAt: sameDay(11) },
    ]);
    const ds = only(await collect(db), "definition_change");
    expect(ds.map((d) => d.subjectId)).toEqual([m.id]);
    const ratio = changedRatio(human, llm);
    expect(ds[0]).toMatchObject({ actor: "llm", occurredAt: sameDay(11), payload: { ratio: Math.round(ratio * 100) / 100 } });
    expect(ds[0].magnitudeRaw).toBeCloseTo(ratio * 100, 9);
  });

  it("그날의 마지막이 사람 편집이면 actor user(앞선 LLM 갱신도 사람이 보고 고쳤다)", async () => {
    const db = await createTestDb();
    const m = await method(db, "last-human");
    await db.insert(entityRevisions).values([
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "update", actor: "llm",
        before: "Attention mixes tokens.", after: "A learned soft lookup over all positions of a sequence.", createdAt: sameDay(9) },
      { entityKind: "method", entityId: m.id, sectionKey: "definition", action: "user_edit", actor: "user",
        before: "A learned soft lookup over all positions of a sequence.", after: "A learned soft lookup over positions.", createdAt: sameDay(11) },
    ]);
    const ds = only(await collect(db), "definition_change");
    expect(ds).toHaveLength(1);
    expect(ds[0].actor).toBe("user");
    expect(filterDrafts(ds).kept).toEqual([]);
  });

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

  it("창 밖(28일+)의 교정은 나오지 않는다", async () => {
    const db = await createTestDb();
    const a = await author(db, "old", []);
    await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "correct", verdict: "corrected", actor: "llm", createdAt: ago(OUTSIDE_WINDOW_DAYS),
      evidence: { overlap: { k: 1, n: 1, undecidable: false } },
    });
    expect(only(await collect(db), "author_corrected")).toEqual([]);
  });
});

describe("institution_change — 결정이 바뀐 것만(R45: before_id 있음 ∧ ≠ after_id) · 이후 기관·하루로 한 장", () => {
  async function alias(db: TestDb, raw: string, institutionId: string | null) {
    await db.insert(institutionAliases).values({ raw, institutionId, source: "llm", layer: "author_affiliation", createdAt: ago(10) });
  }
  async function inst(db: TestDb, slug: string, name: string, over: Partial<typeof institutions.$inferInsert> = {}) {
    const [i] = await db.insert(institutions).values({ slug, name, ...over }).returning();
    return i;
  }
  type Rev = typeof institutionAliasRevisions.$inferInsert;
  const rev = (raw: string, beforeId: string | null, afterId: string | null, createdAt: Date, over: Partial<Rev> = {}): Rev =>
    ({ raw, action: "promote", beforeId, afterId, actor: "llm", createdAt, evidence: { batchId: "b", demoted: [] }, ...over });

  it("첫 결정(before null)·같은 기관 재선택은 나오지 않는다 · 다른 기관으로의 재지정만 카드", async () => {
    const db = await createTestDb();
    const p = await paper(db, "inst paper");
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const beta = await inst(db, "beta-univ", "Beta Univ");
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: beta.id, via: "author_affiliation" });
    for (const raw of ["first", "same", "moved", "skipped"]) await alias(db, raw, beta.id);
    const t = sameDay(10);
    await db.insert(institutionAliasRevisions).values([
      rev("first", null, lab.id, ago(2)),                  // 첫 결정 — 적재분의 밀린 승격(실측 47건 전부)
      rev("same", lab.id, lab.id, ago(2)),                 // 재승격이 같은 기관을 다시 골랐다
      rev("moved", lab.id, beta.id, t),                    // 결정이 바뀌었다
      rev("skipped", lab.id, null, t, { action: "skip" }), // 기관 아님 — 목적지 없음
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `institution_change:${beta.id}:${localDayKey(t)}`, subjectKind: "institution", subjectId: beta.id,
      href: "/institutions/beta-univ", payload: { name: "Beta Univ", fromName: "Alpha Lab", fromOthers: 0, papers: 1 },
      magnitudeRaw: 1, verify: 1.0, actor: "llm", subjectAlive: true, occurredAt: t, paperIds: [p.id],
    });
  });

  it("같은 날 같은 기관으로 간 raw 여럿은 한 장 — occurredAt = 마지막 행 · 이전 기관이 여럿이면 '외 N' · 확인 가치는 그 중 최대", async () => {
    const db = await createTestDb();
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const gamma = await inst(db, "gamma", "Gamma");
    const beta = await inst(db, "beta-univ", "Beta Univ");
    for (const raw of ["r1", "r2", "r3", "r4"]) await alias(db, raw, beta.id);
    await db.insert(institutionAliasRevisions).values([
      rev("r1", lab.id, beta.id, sameDay(9)),
      rev("r2", gamma.id, beta.id, sameDay(11), { evidence: { batchId: "b", demoted: ["old-lab는 beta-univ에 흡수 — 흡수처로 해소"] } }),
      rev("r3", lab.id, beta.id, sameDay(10)),
      rev("r4", lab.id, beta.id, sameDay(10, 2)), // 다른 날 — 따로 한 장
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds.map((d) => d.key).sort()).toEqual([
      `institution_change:${beta.id}:${localDayKey(sameDay(9))}`,
      `institution_change:${beta.id}:${localDayKey(sameDay(10, 2))}`,
    ].sort());
    expect(ds.find((d) => d.key.endsWith(localDayKey(sameDay(9))))).toMatchObject({
      occurredAt: sameDay(11), verify: 1.1, payload: { fromName: "Alpha Lab", fromOthers: 1 },
    });
    expect(ds.find((d) => d.key.endsWith(localDayKey(sameDay(10, 2))))).toMatchObject({
      verify: 1.0, payload: { fromName: "Alpha Lab", fromOthers: 0 },
    });
  });

  it("사람 재지정은 actor user(filterDrafts가 뺀다) · 사람이 손댄 뒤의 LLM 재지정은 그 뒤 행들만으로 llm", async () => {
    const db = await createTestDb();
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const gamma = await inst(db, "gamma", "Gamma");
    const beta = await inst(db, "beta-univ", "Beta Univ");
    const delta = await inst(db, "delta", "Delta");
    for (const raw of ["u1", "l1", "l2", "u2"]) await alias(db, raw, null);
    await db.insert(institutionAliasRevisions).values([
      // beta: 사람 재지정(9시) 뒤에 LLM 재승격(11시) — 사람이 본 뒤에 생긴 일
      rev("u1", lab.id, beta.id, sameDay(9), { action: "reassign", actor: "user", evidence: null }),
      rev("l1", gamma.id, beta.id, sameDay(11)),
      // delta: LLM(9시) 뒤에 사람(11시) — 그날의 마지막이 사람이다
      rev("l2", lab.id, delta.id, sameDay(9)),
      rev("u2", gamma.id, delta.id, sameDay(11), { action: "reassign", actor: "user", evidence: null }),
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds.find((d) => d.subjectId === beta.id)).toMatchObject({
      actor: "llm", occurredAt: sameDay(11), payload: { fromName: "Gamma", fromOthers: 0 },
    });
    expect(ds.find((d) => d.subjectId === delta.id)).toMatchObject({ actor: "user" });
    expect(filterDrafts(ds).kept.map((d) => d.subjectId)).toEqual([beta.id]);
  });

  it("rule 행위자는 system · 되돌려진 재지정은 나오지 않는다", async () => {
    const db = await createTestDb();
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const rule = await inst(db, "rule-inst", "Rule Inst");
    const undone = await inst(db, "undone", "Undone");
    for (const raw of ["r", "u"]) await alias(db, raw, lab.id);
    const [revertRow] = await db.insert(institutionAliasRevisions).values(
      rev("u", undone.id, lab.id, ago(1), { action: "revert", actor: "user", evidence: null }),
    ).returning();
    await db.insert(institutionAliasRevisions).values([
      rev("r", lab.id, rule.id, ago(2), { actor: "rule", evidence: null }),
      rev("u", lab.id, undone.id, ago(2), { revertedById: revertRow.id }),
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds.map((d) => d.subjectId)).toEqual([rule.id]);
    expect(ds[0]).toMatchObject({ actor: "system", subjectAlive: true });
  });

  it("흡수된 기관으로 간 재지정은 흡수처 카드(이름·slug·subjectId·키 — 연쇄 병합은 끝까지) · 같은 흡수처로 모이면 한 장", async () => {
    const db = await createTestDb();
    const p = await paper(db, "top paper");
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const gamma = await inst(db, "gamma", "Gamma");
    const top = await inst(db, "top-univ", "Top Univ");
    const mid = await inst(db, "mid", "Mid", { mergedIntoId: top.id });
    const gone = await inst(db, "gone", "Gone Inc", { mergedIntoId: mid.id }); // gone → mid → top
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: top.id, via: "author_affiliation" });
    for (const raw of ["g", "m"]) await alias(db, raw, top.id);
    await db.insert(institutionAliasRevisions).values([
      rev("g", lab.id, gone.id, sameDay(9)),
      rev("m", gamma.id, mid.id, sameDay(11)),
    ]);
    const ds = only(await collect(db), "institution_change");
    expect(ds).toHaveLength(1);
    expect(ds[0]).toMatchObject({
      key: `institution_change:${top.id}:${localDayKey(sameDay(9))}`, subjectKind: "institution", subjectId: top.id,
      href: "/institutions/top-univ", payload: { name: "Top Univ", fromName: "Alpha Lab", fromOthers: 1, papers: 1 },
      occurredAt: sameDay(11), subjectAlive: true, paperIds: [p.id],
    });
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("흡수처 자신에게서 떠난 재지정이 그 흡수처로 접히면(A → B, 뒤에 B가 A에 흡수) 변화가 아니다 — 카드 없음", async () => {
    const db = await createTestDb();
    const lab = await inst(db, "alpha-lab", "Alpha Lab");
    const gone = await inst(db, "gone", "Gone Inc", { mergedIntoId: lab.id });
    await alias(db, "g", lab.id);
    await db.insert(institutionAliasRevisions).values(rev("g", lab.id, gone.id, ago(2)));
    expect(only(await collect(db), "institution_change")).toEqual([]);
  });

  it("이전(A)·이후(B)가 둘 다 같은 흡수처(C)로 접히면 카드 없음 — 이전 쪽도 흡수처로 풀어 비교한다", async () => {
    const db = await createTestDb();
    const c = await inst(db, "c-univ", "C Univ");
    const a = await inst(db, "a-lab", "A Lab", { mergedIntoId: c.id });
    const b = await inst(db, "b-lab", "B Lab", { mergedIntoId: c.id });
    await alias(db, "ab", c.id);
    await db.insert(institutionAliasRevisions).values(rev("ab", a.id, b.id, ago(2)));
    expect(only(await collect(db), "institution_change")).toEqual([]);
  });
});

describe("citation_verified — LLM 인용 판정(CITATION_LLM_DECIDED) · 로컬 날짜 하루 = 한 장", () => {
  async function pair(db: TestDb, citingId: string, citedId: string, over: Partial<typeof citations.$inferInsert>) {
    await db.insert(citations).values({ citingId, citedId, origin: "local", status: "pending", ...over });
  }
  const llm = (status: "approved" | "rejected", decidedAt: Date) =>
    ({ status, decidedAt, signals: { decidedBy: "llm", identityLlm: { verdict: status === "approved" ? "same" : "different" } } });

  it("하루 한 장 — 확인·아님 수 · 시각 = 그날 마지막 판정 · 대표 제목 = 판정이 가장 많은 피인용 논문 · 목적지 = 선택 목록", async () => {
    const db = await createTestDb();
    const [a, b, c, x, y] = [await paper(db, "A"), await paper(db, "B"), await paper(db, "C"), await paper(db, "X"), await paper(db, "Y")];
    await pair(db, a.id, x.id, llm("approved", sameDay(9)));
    await pair(db, b.id, x.id, llm("rejected", sameDay(11)));
    await pair(db, c.id, y.id, llm("approved", sameDay(10)));
    await pair(db, a.id, y.id, llm("approved", sameDay(15, 2))); // 그제 — 다른 장
    const ds = only(await collect(db), "citation_verified");
    expect(ds.map((d) => d.key).sort()).toEqual([
      `citation_verified:${localDayKey(sameDay(9))}`, `citation_verified:${localDayKey(sameDay(15, 2))}`,
    ].sort());
    const day = ds.find((d) => d.key === `citation_verified:${localDayKey(sameDay(9))}`)!;
    expect(day).toMatchObject({
      kind: "citation_verified", subjectKind: "external", subjectId: null,
      payload: { confirmed: 2, rejected: 1, sampleTitle: "X", citedPapers: 2 },
      href: "/inbox?stream=citation&scope=llm", occurredAt: sameDay(11), magnitudeRaw: 3,
      verify: CITATION_VERIFIED_VERIFY, actor: "llm", subjectAlive: true,
    });
    expect(day.paperIds).toEqual([x.id, y.id].sort(cmpStr));
    expect(day.anchorKey).toBe("residual"); // 벡터 없는 논문들 — 피인용 논문으로 anchorKeyOf
    expect(filterDrafts(ds).kept).toHaveLength(2); // external·null 대상이어도 목적지 없음으로 빠지지 않는다
  });

  it("사람 판정·되돌린 판정(pending)·규칙 확정·창 밖은 빠진다 — LLM 판정이 없으면 카드 없음", async () => {
    const db = await createTestDb();
    const [a, b, c, d, x] = [await paper(db, "A"), await paper(db, "B"), await paper(db, "C"), await paper(db, "D"), await paper(db, "X")];
    await pair(db, a.id, x.id, { status: "approved", decidedAt: ago(1), signals: {} }); // 사람 판정
    // 되돌린 LLM 판정 — undo가 pending으로 돌리고 decidedBy를 지운다(decided_at null). 지워지지 않은 행이 있어도 status가 가른다.
    await pair(db, b.id, x.id, { status: "pending", decidedAt: null, signals: { identityLlm: { verdict: "same", overruled: true } } });
    await pair(db, c.id, x.id, { status: "pending", decidedAt: ago(1), signals: { decidedBy: "llm" } });
    await pair(db, d.id, x.id, { status: "auto", signals: {} });
    expect(only(await collect(db), "citation_verified")).toEqual([]);
    await pair(db, d.id, a.id, llm("rejected", ago(OUTSIDE_WINDOW_DAYS))); // 창(≈28.2일) 밖
    expect(only(await collect(db), "citation_verified")).toEqual([]);
  });

  it("대표 제목 — 동률은 제목 순 · 제목 없는 논문은 건너뛴다(전부 없으면 null)", async () => {
    const db = await createTestDb();
    const [a, b] = [await paper(db, "A"), await paper(db, "B")];
    const [untitled] = await db.insert(papers).values({ title: null, createdAt: ago(30) }).returning();
    const [beta, alpha] = [await paper(db, "Beta"), await paper(db, "Alpha")];
    await pair(db, a.id, beta.id, llm("approved", sameDay(9)));
    await pair(db, a.id, alpha.id, llm("approved", sameDay(10)));
    await pair(db, a.id, untitled.id, llm("approved", sameDay(11)));
    await pair(db, b.id, untitled.id, llm("rejected", sameDay(12)));
    const [only1] = only(await collect(db), "citation_verified");
    // 판정이 가장 많은 것은 제목 없는 논문(2) — 동률 후보가 그것뿐이라 대표 제목이 없다(다음 순위로 내려가지 않는다)
    expect(only1.payload).toEqual({ confirmed: 3, rejected: 1, sampleTitle: null, citedPapers: 3 });
    await pair(db, b.id, beta.id, llm("approved", sameDay(13)));
    await pair(db, b.id, alpha.id, llm("approved", sameDay(14)));
    const [again] = only(await collect(db), "citation_verified");
    expect(again.payload).toMatchObject({ sampleTitle: "Alpha" }); // 셋이 2:2:2 — 제목 없는 것을 빼고 제목 순
  });
});

describe("결정론 · 구성", () => {
  it("같은 시각의 행이 여럿이어도 같은 DB를 두 번 모으면 같은 키 · 같은 재료 · 같은 순서", async () => {
    const db = await createTestDb();
    const at = ago(1);
    const ms = [await method(db, "m1"), await method(db, "m2"), await method(db, "m3")];
    await db.insert(methodRevisions).values(ms.map((m, i) => ({
      methodId: m.id, action: "rename" as const, status: "applied" as const, actor: "llm" as const,
      before: { name: `A${i}` }, after: { name: `B${i}` }, evidence: {}, createdAt: at,
    })));
    // 같은 시각 갱신 셋 — 그날 그룹의 처음·마지막이 시각만으로는 갈리지 않는다(2차 키 id)
    await db.insert(entityRevisions).values(["Old one.", "Middle draft text here.", "Entirely new wording for it."].map((after, i) => ({
      entityKind: "method" as const, entityId: ms[0].id, sectionKey: "definition" as const, action: "update" as const, actor: "llm" as const,
      before: i === 0 ? "Start." : "x", after, createdAt: at,
    })));
    const [lab] = await db.insert(institutions).values({ slug: "lab", name: "Lab" }).returning();
    const [beta] = await db.insert(institutions).values({ slug: "beta", name: "Beta" }).returning();
    const [gamma] = await db.insert(institutions).values({ slug: "gamma", name: "Gamma" }).returning();
    for (const raw of ["x1", "x2", "x3"]) {
      await db.insert(institutionAliases).values({ raw, institutionId: beta.id, source: "llm", layer: "author_affiliation" });
    }
    await db.insert(institutionAliasRevisions).values(["x1", "x2", "x3"].map((raw, i) => ({
      raw, action: "promote" as const, beforeId: i === 1 ? gamma.id : lab.id, afterId: beta.id, actor: "llm" as const, createdAt: at,
    })));
    const a = await collect(db);
    const b = await collect(db);
    expect(a.length).toBeGreaterThanOrEqual(5); // 개명 3 + 정의 1 + 기관 1
    expect(b).toEqual(a);
  });

  it("LIBRARY_COLLECTORS의 kinds가 서재 갈래 7종을 정확히 한 번씩 덮는다(대화 포착은 2026-10-19 내 기록으로 옮겼다 — mine.ts)", () => {
    const covered = LIBRARY_COLLECTORS.flatMap((c) => c.kinds).sort();
    const library = KIND_IDS.filter((k) => KIND_META[k].family === "library").sort();
    expect(library).toHaveLength(7);
    expect(covered).toEqual(library);
  });
});
