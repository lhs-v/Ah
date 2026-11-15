/**
 * 기관 엔티티 테이블 4(기관 사이클 §3.1~3.4) — 0047이 PGlite에 그대로 적용된다(createTestDb가 drizzle/*.sql
 * 전량을 돌린다)는 실증 + 컬럼 계약(자기참조 2·별칭 pk raw·원장 cascade·링크 복합 pk·상수 어휘)의 런타임 핀.
 * 깊이 ≤ 2·순환 금지는 DB 제약이 아니라 apply·API 가드(T4·T5)다 — 여기서 검사하지 않는다(§3.1).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import {
  institutions, institutionAliases, institutionAliasRevisions, paperInstitutions, papers,
  INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH, INSTITUTION_MAX_DEPTH, INSTITUTION_VERIFY_MAX_ATTEMPTS,
  INSTITUTION_LINK_KINDS,
  INSTITUTION_ALIAS_SOURCES, INSTITUTION_ALIAS_LAYERS, INSTITUTION_ALIAS_ACTIONS, PAPER_INSTITUTION_VIA,
} from "@/db/schema";

const NIL = "00000000-0000-4000-8000-000000000000";

describe("기관 스키마(0047) — 상수 어휘", () => {
  it("계약 표 그대로(값·순서)", () => {
    expect(INSTITUTION_ENTITY_MIN_PAPERS).toBe(3);
    expect(INSTITUTION_PROMOTE_BATCH).toBe(20);
    expect(INSTITUTION_MAX_DEPTH).toBe(2);
    // D21 — 재시도 상한은 schema 상수 묶음 한 곳(T4 select·T6 lens-queries가 import. 리터럴 3 두 벌 금지).
    expect(INSTITUTION_VERIFY_MAX_ATTEMPTS).toBe(3);
    expect([...INSTITUTION_LINK_KINDS]).toEqual(["homepage", "research", "github"]);
    expect([...INSTITUTION_ALIAS_SOURCES]).toEqual(["pending", "rule", "llm", "manual"]);
    // 넷째 층·셋째 경로 = 첫 쪽 바이라인(기관 스펙 §15.2 — 저자 표시 없이 적힌 논문 당시 기관). 어휘는 뒤에 붙인다(옛 행의 값 그대로).
    expect([...INSTITUTION_ALIAS_LAYERS]).toEqual(["author_affiliation", "paper_org", "current_affiliation", "paper_byline"]);
    expect([...INSTITUTION_ALIAS_ACTIONS]).toEqual(["promote", "reassign", "revert", "skip"]);
    expect([...PAPER_INSTITUTION_VIA]).toEqual(["author_affiliation", "paper_org", "paper_byline"]);
  });
});

describe("기관 스키마(0047) — 테이블 4", () => {
  it("institutions — 기본값(attempts 0·마커·links·snapshot null)·slug unique·자기참조 parent/merged_into·미지 FK 거절", async () => {
    const db = await createTestDb();
    const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    expect(google.verifyAttempts).toBe(0);
    expect(google.profileCheckedAt).toBeNull();
    expect(google.profileRefreshRequestedAt).toBeNull();
    expect(google.links).toBeNull();
    expect(google.profileSnapshot).toBeNull();
    expect(google.profileSnapshotAtRefresh).toBeNull();
    expect(google.parentId).toBeNull();
    expect(google.mergedIntoId).toBeNull();
    const [dm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: google.id }).returning();
    const [brain] = await db.insert(institutions).values({
      slug: "google-brain", name: "Google Brain", parentId: google.id, mergedIntoId: dm.id,
    }).returning();
    expect(dm.parentId).toBe(google.id);
    expect(brain.mergedIntoId).toBe(dm.id);
    await expect(db.insert(institutions).values({ slug: "google", name: "Google (dup)" })).rejects.toThrow();
    await expect(db.insert(institutions).values({ slug: "x", name: "X", parentId: NIL })).rejects.toThrow();
    await expect(db.insert(institutions).values({ slug: "y", name: "Y", mergedIntoId: NIL })).rejects.toThrow();
  });

  it("institution_aliases — raw pk(중복 거절)·institution_id null 허용(pending)·기본값·미지 FK 거절", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    const [rule] = await db.insert(institutionAliases).values({
      raw: "Google Research", institutionId: g.id, source: "rule", layer: "author_affiliation", decidedAt: new Date(),
    }).returning();
    const [pending] = await db.insert(institutionAliases).values({
      raw: "Independent Researcher", source: "pending", layer: "current_affiliation",
    }).returning();
    expect(rule.institutionId).toBe(g.id);
    expect(pending.institutionId).toBeNull();
    expect(pending.verifyAttempts).toBe(0);
    expect(pending.decidedAt).toBeNull();
    await expect(db.insert(institutionAliases).values({ raw: "Google Research", source: "pending", layer: "paper_org" })).rejects.toThrow();
    await expect(db.insert(institutionAliases).values({ raw: "Nowhere", institutionId: NIL, source: "manual", layer: "paper_org" })).rejects.toThrow();
  });

  it("institution_alias_revisions — raw FK cascade·자기참조 reverted_by_id·before/after는 FK 없음(null = 기관 아님)", async () => {
    const db = await createTestDb();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    await db.insert(institutionAliases).values({ raw: "Google Brain", institutionId: g.id, source: "llm", layer: "author_affiliation" });
    const [promote] = await db.insert(institutionAliasRevisions).values({
      raw: "Google Brain", action: "promote", beforeId: null, afterId: g.id, reason: "LLM 판정", evidence: { batchId: "b1" }, actor: "llm",
    }).returning();
    const [revert] = await db.insert(institutionAliasRevisions).values({
      raw: "Google Brain", action: "revert", beforeId: g.id, afterId: null, actor: "user",
    }).returning();
    expect(promote.revertedById).toBeNull();
    await db.update(institutionAliasRevisions).set({ revertedById: revert.id }).where(eq(institutionAliasRevisions.id, promote.id));
    const rows = await db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, "Google Brain"));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === promote.id)?.revertedById).toBe(revert.id);
    // 존재하지 않는 raw로는 원장 행을 못 만든다(FK) — 원장은 별칭 행에 매달린다.
    await expect(db.insert(institutionAliasRevisions).values({ raw: "없는 표기", action: "skip", actor: "llm" })).rejects.toThrow();
    // 별칭 행은 지우지 않는 게 계약(§3.2)이지만 DDL의 cascade 실물은 여기서 핀한다(author_identity_revisions 동형).
    await db.delete(institutionAliases).where(eq(institutionAliases.raw, "Google Brain"));
    expect(await db.select().from(institutionAliasRevisions)).toHaveLength(0);
  });

  it("paper_institutions — (paper_id, institution_id) 복합 pk·author_count 기본 0·논문 삭제 cascade", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ title: "P" }).returning();
    const [g] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    const [link] = await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: g.id, via: "paper_org" }).returning();
    expect(link.authorCount).toBe(0);
    expect(link.via).toBe("paper_org");
    await expect(db.insert(paperInstitutions).values({
      paperId: p.id, institutionId: g.id, via: "author_affiliation", authorCount: 2,
    })).rejects.toThrow();
    await db.delete(papers).where(eq(papers.id, p.id));
    expect(await db.select().from(paperInstitutions)).toHaveLength(0);
  });
});
