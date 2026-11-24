/**
 * "이 두 저자는 같은 사람인가?" 카드 순서(2026-11-18 2단계 · 저자 스펙 §17.4) — 근거가 센 쌍 먼저.
 *   ① 엇갈림 없음 → ② 규칙 조각 수 → ③ 이름 꼴(같음 → 가운데 이름 → 머리글자 → 앞부분) → ④ 흔하지 않은 이름 → ⑤ 가까운 함께 쓴 사람 →
 *   ⑥ 같은 기관 → ⑦ 큰 보고서 겹침 → ⑧ 같은 조직 → 이름. 대기 술어는 그대로 — 카드 수 = 같은 술어로 센 수(counts.ts와 한 벌).
 */
import { describe, it, expect } from "vitest";
import { count } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { authorMergeCandidates, authors, paperAuthors, papers } from "@/db/schema";
import { PAIR_AWAITING_USER } from "@/authors/pair-awaiting";
import { comparePairStrength, loadAuthorDeck, type AuthorPairItem } from "@/inbox/load-author";
import type { DuplicateEvidence } from "@/authors/duplicates";

const side = (slug: string, name: string): AuthorPairItem["canonical"] =>
  ({ authorId: slug, slug, name, pageHref: `/authors/${slug}`, libraryCount: 1, paperTitles: [], morePapers: 0, years: null });
const item = (name: string, over: Partial<AuthorPairItem>): AuthorPairItem => ({
  kind: "pair", canonical: side(name.toLowerCase(), name), absorbed: side(`${name.toLowerCase()}-2`, name), match: "exact",
  closeCoauthors: 0, closeCoauthorNames: [], reportCoauthors: 0, sameInstitution: [], sameOrg: false, conflict: false, common: false, pieces: 0,
  ...over,
});

describe("comparePairStrength — 근거가 센 쌍 먼저", () => {
  it("엇갈림이 있으면 조각이 많아도 뒤 · 조각 수 · 이름 꼴 · 흔한 이름 · 함께 쓴 사람 · 같은 기관 순", () => {
    const list = [
      item("Conflict", { conflict: true, pieces: 2, closeCoauthors: 5 }),
      item("Prefix", { match: "prefix", pieces: 1, closeCoauthors: 6 }),
      item("Exact", { match: "exact", pieces: 1, closeCoauthors: 1 }),
      item("TwoPieces", { match: "prefix", pieces: 2, closeCoauthors: 3, sameInstitution: [{ name: "Ai2", years: [2024, 2025] }] }),
      item("Common", { match: "exact", pieces: 1, common: true, closeCoauthors: 9 }),
      item("NoPieceInst", { match: "initial", sameInstitution: [{ name: "Anthropic", years: [2022, 2023] }] }),
      item("NoPieceClose", { match: "initial", closeCoauthors: 1 }),
      item("Report", { match: "initial", reportCoauthors: 300, sameOrg: true }),
    ];
    expect([...list].sort(comparePairStrength).map((x) => x.canonical.name)).toEqual([
      "TwoPieces", // 조각 둘(앞부분 이름이어도)
      "Exact", "Common", "Prefix", // 조각 하나 — 같은 이름(흔하지 않음 → 흔함) → 앞부분
      "NoPieceClose", "NoPieceInst", "Report", // 조각 없음 · 머리글자 — 가까운 함께 쓴 사람 → 같은 기관 → 큰 보고서
      "Conflict", // 엇갈림은 끝
    ]);
  });
});

describe("loadAuthorDeck — 카드 순서는 근거 순 · 수는 같은 술어", () => {
  it("규칙 카드 표의 쌍 셋 — 센 쌍 먼저 · 카드 수 = PAIR_AWAITING_USER로 센 수", async () => {
    const db = await createTestDb();
    const people = await db.insert(authors).values([
      { name: "Hanna Hajishirzi", slug: "hanna-hajishirzi" }, { name: "Hannaneh Hajishirzi", slug: "hannaneh-hajishirzi" },
      { name: "Xian Shi", slug: "xian-shi" }, { name: "Xianzhong Shi", slug: "xianzhong-shi" },
      { name: "Z. Chen", slug: "z-chen" }, { name: "Zhi-Fei Chen", slug: "zhi-fei-chen" },
    ]).returning();
    const id = (slug: string) => people.find((p) => p.slug === slug)!.id;
    // 사람에게 물을 만한 쌍(src/authors/worth-asking.ts — 두 저자를 합쳐 팀 보고서를 뺀 서재 논문 3편 이상): 저자마다 혼자 쓴 논문 2편.
    for (const person of people) {
      for (let i = 0; i < 2; i++) {
        const [paper] = await db.insert(papers).values({ title: `${person.slug}-${i}` }).returning();
        await db.insert(paperAuthors).values({ paperId: paper.id, authorId: person.id, position: 0 });
      }
    }
    const ev = (over: Partial<DuplicateEvidence>): DuplicateEvidence => ({
      version: "am1", match: "prefix", names: { a: "", b: "" }, closeCoauthors: 0, closeCoauthorNames: [], reportCoauthors: 0, sameInstitution: [],
      sameOrg: false, conflict: false, common: { rows: 1, expected: 0, common: false }, ambiguous: false, undoneBefore: false, pieces: [], papers: { a: 1, b: 1 },
      ...over,
    });
    await db.insert(authorMergeCandidates).values([
      // 가까운 함께 쓴 사람이 가장 많지만 흔한 이름 · 조각 하나(옛 순서라면 맨 앞)
      { canonicalId: id("xianzhong-shi"), absorbedId: id("xian-shi"), evidence: ev({ closeCoauthors: 10, pieces: ["close2"], common: { rows: 3, expected: 0.6, common: true } }) },
      // 조각 둘(가까운 3 · 같은 기관 2)
      { canonicalId: id("hannaneh-hajishirzi"), absorbedId: id("hanna-hajishirzi"), evidence: ev({ closeCoauthors: 3, pieces: ["close2", "close1_inst"], sameInstitution: [{ name: "Ai2", years: [2024, 2025] }] }) },
      // 조각 없음 · 머리글자 · 가까운 1
      { canonicalId: id("zhi-fei-chen"), absorbedId: id("z-chen"), evidence: ev({ match: "initial", closeCoauthors: 1, common: { rows: 4, expected: 1, common: true } }) },
    ]);
    const pairs = (await loadAuthorDeck(db)).filter((d): d is AuthorPairItem => d.kind === "pair");
    expect(pairs.map((p) => p.canonical.slug)).toEqual(["hannaneh-hajishirzi", "xianzhong-shi", "zhi-fei-chen"]);
    expect(pairs.map((p) => p.pieces)).toEqual([2, 1, 0]);
    const [{ n }] = await db.select({ n: count() }).from(authorMergeCandidates).where(PAIR_AWAITING_USER);
    expect(Number(n)).toBe(pairs.length);
  });
});
