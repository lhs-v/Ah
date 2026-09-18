/**
 * 기관 렌즈 쿼리(lens-queries.ts 말미 — 기관 스펙 §8). institutionList = /institutions 카드 재료,
 * institutionDetail = 상세 9블록 재료. 저자 수는 **paper_authors.affiliation이 이 기관으로 접힌 distinct 저자**가
 * 계약이다(현재 소속 층은 축이 달라 세지 않는다 — 저자 표가 "→ 현재 X"로 따로 말한다).
 */
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { institutionList, institutionDetail, institutionAliasSummary, authorDetail } from "@/classify/lens-queries";
import {
  papers, authors, paperAuthors, institutions, institutionAliases, institutionAliasRevisions,
  paperInstitutions, entitySections, jobRuns, myAreas, tasks, paperTasks, taskAreaMap,
} from "@/db/schema";

// 시드: google(상위) ← google-deepmind(자식·서재 3편) · meta(서재 1편) · old-ai(google에 흡수 — 목록 제외)
async function seedInstitutions(db: TestDb) {
  const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
  const [gdm] = await db.insert(institutions).values({ slug: "google-deepmind", name: "Google DeepMind", parentId: google.id }).returning();
  const [meta] = await db.insert(institutions).values({ slug: "meta", name: "Meta" }).returning();
  const [old] = await db.insert(institutions).values({ slug: "old-ai", name: "Old AI", mergedIntoId: google.id }).returning();

  const [p17] = await db.insert(papers).values({ title: "Attention Is All You Need", publicationDate: "2017-06-12" }).returning();
  const [p21] = await db.insert(papers).values({ title: "Chinchilla", publicationDate: "2021-03-01" }).returning();
  const [p23] = await db.insert(papers).values({ title: "Gemini", publicationDate: "2023-12-01" }).returning();
  const [pm] = await db.insert(papers).values({ title: "Llama", publicationDate: "2023-02-01" }).returning();

  const [alice] = await db.insert(authors).values({ name: "Alice A", slug: "alice-a", currentAffiliation: "Meta AI" }).returning();
  const [bob] = await db.insert(authors).values({ name: "Bob B", slug: "bob-b" }).returning();

  await db.insert(paperAuthors).values([
    { paperId: p17.id, authorId: alice.id, position: 0, affiliation: "Google Brain" },
    { paperId: p21.id, authorId: alice.id, position: 1, affiliation: "DeepMind" },
    { paperId: p23.id, authorId: bob.id, position: 0, affiliation: "Google DeepMind" },
    { paperId: pm.id, authorId: alice.id, position: 0, affiliation: "Meta AI" },
  ]);
  await db.insert(institutionAliases).values([
    { raw: "Google Brain", institutionId: gdm.id, source: "rule", layer: "author_affiliation", decidedAt: new Date("2026-09-17T00:00:00Z") },
    { raw: "DeepMind", institutionId: gdm.id, source: "rule", layer: "author_affiliation" },
    { raw: "Google DeepMind", institutionId: gdm.id, source: "llm", layer: "author_affiliation", verifyAttempts: 3 },
    { raw: "Meta AI", institutionId: meta.id, source: "manual", layer: "current_affiliation" },
    { raw: "Independent Researcher", institutionId: null, source: "llm", layer: "author_affiliation" },
    // D21: 세 칸(대기·실패·기관 아님)이 전부 살아 있는 핀 — pending 1행(미시도) + pending 1행(3회 실패).
    { raw: "Fresh Lab", institutionId: null, source: "pending", layer: "author_affiliation" },
    { raw: "Some Lab, Inc.", institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 3 },
  ]);
  await db.insert(paperInstitutions).values([
    { paperId: p17.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p21.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: p23.id, institutionId: gdm.id, via: "author_affiliation", authorCount: 1 },
    { paperId: pm.id, institutionId: meta.id, via: "author_affiliation", authorCount: 1 },
  ]);
  return { google, gdm, meta, old, alice, bob, p17, p21, p23, pm };
}

describe("institutionList — 편수 내림 → 이름 오름, 흡수 기관 제외", () => {
  it("상위 이름·편수·저자 수·최근 연도·마커를 준다", async () => {
    const db = await createTestDb();
    const s = await seedInstitutions(db);
    const list = await institutionList(db);
    expect(list.map((r) => r.slug)).toEqual(["google-deepmind", "meta", "google"]); // 3편 · 1편 · 0편(이름 오름 동률)
    expect(list.map((r) => r.slug)).not.toContain("old-ai"); // merged_into는 목록에 없다
    const gdm = list[0];
    expect(gdm.paperCount).toBe(3);
    expect(gdm.authorCount).toBe(2); // alice(Google Brain·DeepMind) + bob(Google DeepMind) — 중복 제거
    expect(gdm.latestYear).toBe("2023");
    expect(gdm.parentSlug).toBe("google");
    expect(gdm.parentName).toBe("Google");
    expect(gdm.parentId).toBe(s.google.id);
    expect(gdm.profileCheckedAt).toBeNull();
  });
});

describe("institutionAliasSummary — 승격 회차 진행 표시(스펙 §11 운영)", () => {
  it("pending·3회 실패·기관 아님을 센다", async () => {
    const db = await createTestDb();
    await seedInstitutions(db);
    expect(await institutionAliasSummary(db)).toEqual({ pending: 1, failed: 1, notInstitution: 1 });
  });
});
