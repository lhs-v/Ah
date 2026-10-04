/**
 * 출처 확정 흐름 로더(src/inbox/load-venue.ts) — 스펙 §2 venue 행 · §0 H6.
 *   ① 기본(unlinked) = 대기 수(loadInboxCounts.venue)와 같은 집합, 제안(일치 종류) 첨부
 *   ② scope=arxiv = 출처가 없는 논문(선택 목록 — 제안 없음), arxivCount는 범위와 무관하게 그 수
 *   ③ 카드마다 정본 출처 전체 목록(사전순) ④ ?scope= 해석 · 선택 목록 문구 한 벌(venueOptionalLabel)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers, venues } from "@/db/schema";
import { VENUE_ARXIV_HREF, loadVenueDeck, parseVenueScope, venueOptionalLabel } from "@/inbox/load-venue";
import { loadVenueGap } from "@/ops/venue-confirm";

async function seed() {
  const db = await createTestDb();
  const [icml] = await db.insert(venues).values([
    { slug: "icml", shortName: "ICML", fullName: "International Conference on Machine Learning", kind: "conference" },
    { slug: "acl", shortName: "ACL", fullName: "ACL", kind: "conference" },
  ]).returning();
  await db.insert(papers).values([
    { title: "B 미연결", venue: "ICML 2023", publicationDate: "2023-07-01", mapStatus: "active" },
    { title: "A 미연결", venue: "Some Workshop", mapStatus: "active" },
    { title: "arXiv 전용", venue: "arXiv.org", mapStatus: "active" },
    { title: "문자열 없음", venue: null, mapStatus: "active" },
    { title: "지도 밖", venue: "ICML", mapStatus: "pending_entry" },
    { title: "연결됨", venue: "ICML", venueId: icml.id, mapStatus: "active" },
  ]);
  return { db, icml };
}

describe("loadVenueDeck", () => {
  it("기본 = 대기 목록(loadVenueGap unlinked와 같은 집합), 제목순, 제안 첨부, arXiv 수", async () => {
    const { db, icml } = await seed();
    const { items, arxivCount } = await loadVenueDeck(db, "unlinked");
    expect(items.map((i) => i.title)).toEqual(["A 미연결", "B 미연결"]);
    expect(items.length).toBe((await loadVenueGap(db)).unlinked.length);
    const b = items[1];
    expect(b).toMatchObject({ scope: "unlinked", venueText: "ICML 2023", pubYear: 2023 });
    expect(b.suggestions[0]).toMatchObject({ venueId: icml.id, shortName: "ICML" });
    expect(arxivCount).toBe(2);
  });

  it("scope=arxiv = 출처가 없는 논문(제안 없음), 카드마다 출처 전체 목록(사전순)", async () => {
    const { db } = await seed();
    const { items, arxivCount } = await loadVenueDeck(db, "arxiv");
    expect(items.map((i) => i.title)).toEqual(["arXiv 전용", "문자열 없음"]);
    expect(items.every((i) => i.scope === "arxiv" && i.suggestions.length === 0)).toBe(true);
    expect(items[0].allVenues.map((v) => v.shortName)).toEqual(["ACL", "ICML"]);
    expect(arxivCount).toBe(2);
  });

  it("?scope= 해석과 선택 목록 주소", () => {
    expect(parseVenueScope("arxiv")).toBe("arxiv");
    expect(parseVenueScope(null)).toBe("unlinked");
    expect(parseVenueScope("ARXIV")).toBe("unlinked");
    expect(VENUE_ARXIV_HREF).toBe("/inbox?stream=venue&scope=arxiv");
  });
  it("선택 목록 문구는 한 벌 — 대기 목록 아래 링크 줄과 scope=arxiv 머리 줄이 같은 함수를 쓴다", () => {
    expect(venueOptionalLabel(35)).toBe("출처가 없는 논문 35편 — 원하면 지정"); // 용어 "출처" 한 낱말(감사 B5 A98)
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page.match(/venueOptionalLabel\(deck\.arxivCount\)/g)).toHaveLength(2);
    expect(page).not.toContain("arXiv 논문 {deck.arxivCount}");
  });
});
