/**
 * 소속 표기 흐름 로더(src/inbox/load-alias.ts) — 스펙 §2 alias 행.
 *   ① 대상 = 자동 처리가 포기한 표기만(counts와 같은 술어 ALIAS_AWAITING_USER — 수와 카드 수가 같다)
 *   ② 붙은 서재 논문 = 재구축과 같은 원천·같은 키(paper_authors.affiliations 원소 · papers.org, trim) — 제목 최대 3 + 전체 수
 *   ③ 순서 = 붙은 논문 수 내림 → raw · 재지정 select 옵션(흡수되지 않은 기관 + 새 기관…)
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { authors, institutionAliases, institutions, paperAuthors, papers } from "@/db/schema";
import { loadAliasDeck } from "@/inbox/load-alias";
import { loadInboxCounts } from "@/inbox/counts";
import { printed, seedPrintedFailed, seedPrintedRead } from "../institutions/printed-fixture";

describe("loadAliasDeck", () => {
  it("대기 표기가 없으면 빈 배열", async () => {
    const db = await createTestDb();
    await db.insert(institutionAliases).values({ raw: "Trying Lab", institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 1 });
    expect(await loadAliasDeck(db)).toEqual([]);
  });

  it("포기한 표기만 · 붙은 서재 논문(재구축 규칙) · 순서 · 옵션", async () => {
    const db = await createTestDb();
    const [google] = await db.insert(institutions).values({ slug: "google", name: "Google" }).returning();
    const [alpha] = await db.insert(institutions).values({ slug: "alphabet", name: "Alphabet" }).returning();
    await db.insert(institutions).values({ slug: "old", name: "Old", mergedIntoId: alpha.id }); // 흡수된 기관 — 옵션 밖
    await db.insert(institutionAliases).values([
      { raw: "Lab X", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 },
      { raw: "Lab Y", institutionId: null, source: "pending", layer: "paper_org", verifyAttempts: 4 },
      { raw: "Lone", institutionId: null, source: "pending", layer: "current_affiliation", verifyAttempts: 3 },
      { raw: "Trying", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 2 }, // 기계 차례
      { raw: "Not Inst", institutionId: null, source: "llm", layer: "author_affiliation", verifyAttempts: 3 },  // 기관 아님 판정 — 끝난 일
      { raw: "Folded", institutionId: google.id, source: "rule", layer: "author_affiliation", verifyAttempts: 3 },
      { raw: "Ghost", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 }, // 어디에도 없는 옛 표기 — 카드 아님
    ]);
    const ps = await db.insert(papers).values([
      { title: "P2021", publicationDate: "2021-01", status: "ready" as const },
      { title: "P2019", publicationDate: "2019-01", status: "ready" as const },
      { title: "PNull", publicationDate: null, status: "ready" as const },
      { title: "P2020", publicationDate: "2020-01", status: "ready" as const },
      { title: "Org", publicationDate: "2018-01", status: "ready" as const, org: " Lab Y " },
    ]).returning();
    const [a, b] = await db.insert(authors).values([{ name: "A", slug: "a" }, { name: "B", slug: "b" }, { name: "L", slug: "l", currentAffiliation: "Lone" }]).returning();
    await db.insert(paperAuthors).values([
      { paperId: ps[0].id, authorId: a.id, position: 0, affiliations: ["Lab X", "Other"] },
      { paperId: ps[0].id, authorId: b.id, position: 1, affiliations: ["  Lab X"] }, // 같은 논문 두 저자 — 1편으로 센다
      { paperId: ps[1].id, authorId: a.id, position: 0, affiliations: ["Lab X"] },
      { paperId: ps[2].id, authorId: a.id, position: 0, affiliations: ["Lab X"] },
      { paperId: ps[3].id, authorId: a.id, position: 0, affiliations: ["Lab X", "Trying"] },
    ]);

    const deck = await loadAliasDeck(db);
    expect(deck).toHaveLength((await loadInboxCounts(db)).alias); // 수와 카드 수가 같은 술어
    expect(deck.map((d) => d.raw)).toEqual(["Lab X", "Lab Y", "Lone"]); // 4편 → 1편 → 0편
    const [x, y, lone] = deck;
    expect(x).toMatchObject({
      layer: "author_affiliation", verifyAttempts: 3, decidedAt: null, paperCount: 4,
      papers: [{ title: "P2019" }, { title: "P2020" }, { title: "P2021" }], // 연도 오름 nulls last, 최대 3
    });
    expect(y).toMatchObject({ layer: "paper_org", paperCount: 1, papers: [{ id: ps[4].id, title: "Org" }] }); // papers.org(trim)
    expect(lone).toMatchObject({ paperCount: 0, papers: [] }); // 현재 소속 층 — 논문에 붙은 표기가 아니다
    expect(x.options).toEqual([
      { value: alpha.id, label: "Alphabet" }, { value: google.id, label: "Google" }, { value: "__new__", label: "새 기관…" },
    ]);
  });

  it("첫 쪽 바이라인(기관 스펙 §15.2)도 붙은 논문으로 센다 — 같은 논문의 저자 층·바이라인은 1편 · now_at·위치 있는 이름·실패 기록은 세지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(institutionAliases).values([
      { raw: "Qwen Team", institutionId: null, source: "pending", layer: "paper_byline", verifyAttempts: 3 },
      { raw: "Lab Z", institutionId: null, source: "pending", layer: "author_affiliation", verifyAttempts: 3 },
    ]);
    const ps = await db.insert(papers).values([
      { title: "Q2023", publicationDate: "2023-01", status: "ready" as const },
      { title: "Q2024", publicationDate: "2024-01", status: "ready" as const },
      { title: "Z2022", publicationDate: "2022-01", status: "ready" as const },
      { title: "NowOnly", publicationDate: "2021-01", status: "ready" as const },
      { title: "Unread", publicationDate: "2020-01", status: "ready" as const },
    ]).returning();
    const [a] = await db.insert(authors).values([{ name: "A", slug: "a" }]).returning();
    await seedPrintedRead(db, ps[0].id, [printed("Qwen Team", [], "team")]);
    await seedPrintedRead(db, ps[1].id, [printed(" Qwen Team ", [], "team")]); // trim 키
    await db.insert(paperAuthors).values({ paperId: ps[2].id, authorId: a.id, position: 0, affiliations: ["Lab Z"] });
    await seedPrintedRead(db, ps[2].id, [printed("Lab Z", [0]), printed("Lab Z")]); // 저자 층과 바이라인이 같은 논문 — 1편
    await seedPrintedRead(db, ps[3].id, [printed("Qwen Team", [], "now_at"), printed("Lab Z", [5])]); // 논문 당시 아님 · 위치 있음
    await seedPrintedFailed(db, ps[4].id);

    const deck = await loadAliasDeck(db);
    expect(deck.map((d) => [d.raw, d.layer, d.paperCount])).toEqual([["Qwen Team", "paper_byline", 2], ["Lab Z", "author_affiliation", 1]]);
    expect(deck[0].papers.map((p) => p.title)).toEqual(["Q2023", "Q2024"]);
    expect(deck[1].papers.map((p) => p.title)).toEqual(["Z2022"]);
  });
});
