/** venue 정본(§9) — 약칭 선정·멱등 upsert·우선순위 게이트. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { pickShortName, venueSlug, normalizeKind, upsertVenue, upsertVenueFromS2, applyVenue, applyS2Venue, assignVenueByUser, VENUE_SOURCE_PRIORITY } from "@/ingest/venues";
import { papers, venues, paperEvents } from "@/db/schema";
import { eq } from "drizzle-orm";

const A = "11111111-1111-1111-1111-111111111111";

describe("pickShortName — 약칭 선정", () => {
  it("NeurIPS 실측 사례: 후보 중 가장 긴 약칭(NIPS가 아니라 NeurIPS)", () => {
    expect(pickShortName("Neural Information Processing Systems", ["Neural Inf Process Syst", "NeurIPS", "NIPS"])).toBe("NeurIPS");
  });
  it("후보 없으면 정식명 그대로(Nature류)", () => {
    expect(pickShortName("Nature", [])).toBe("Nature");
    expect(pickShortName("Journal of machine learning research", ["J Mach Learn Res"])).toBe("Journal of machine learning research");
  });
  it("복합 약칭(NAACL-HLT)은 후보 제외 — conferences 채널과 slug 수렴(07-18 리뷰)", () => {
    expect(pickShortName("North American Chapter of the ACL", ["NAACL", "NAACL-HLT"])).toBe("NAACL");
  });
  it("slug 정규화·kind 정규화", () => {
    expect(venueSlug("NeurIPS")).toBe("neurips");
    expect(venueSlug("Trans. Mach. Learn. Res.")).toBe("transmachlearnres");
    expect(normalizeKind("conference")).toBe("conference");
    expect(normalizeKind(null)).toBe("other");
    expect(normalizeKind("weird")).toBe("other");
  });
});

describe("upsertVenue — 멱등·보강", () => {
  it("같은 slug는 같은 행, conferences 자리표시를 S2가 보강한다", async () => {
    const db = await createTestDb();
    // conferences가 먼저: fullName=약칭 자리표시
    const id1 = await upsertVenue(db, { slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" });
    // S2가 나중에: 같은 slug → 같은 행 + 정식명·s2VenueId 보강
    const id2 = await upsertVenueFromS2(db, {
      id: "s2-venue-1", name: "Neural Information Processing Systems", type: "conference",
      alternateNames: ["Neural Inf Process Syst", "NeurIPS", "NIPS"], url: "http://neurips.cc/",
    });
    expect(id2).toBe(id1);
    const [row] = await db.select().from(venues).where(eq(venues.id, id1));
    expect(row.fullName).toBe("Neural Information Processing Systems");
    expect(row.s2VenueId).toBe("s2-venue-1");
    // s2VenueId 재조회 경로
    const id3 = await upsertVenueFromS2(db, { id: "s2-venue-1", name: "NeurIPS", type: "conference", alternateNames: [], url: null });
    expect(id3).toBe(id1);
  });
});

describe("applyS2Venue — arXiv.org 가드(§9: 미게재 = venueId null)", () => {
  it("arXiv.org publicationVenue는 무시 — venue 행도 안 만든다(실측 28편 오염 회귀 방벽)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "Preprint only", status: "ready" });
    const ok = await applyS2Venue(db, A, { publicationVenue: { id: "s2-arxiv", name: "arXiv.org", type: null, alternateNames: ["ArXiv"], url: null }, dblpKey: null, arxivId: null, publicationDate: null });
    expect(ok).toBe(false);
    expect(await db.select().from(venues)).toHaveLength(0);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).toBeNull();
    // 가드는 부품에 내장(우회 표면 봉쇄) — upsertVenueFromS2 직접 호출도 null
    expect(await upsertVenueFromS2(db, { id: "s2-arxiv", name: "arXiv.org", type: null, alternateNames: [], url: null })).toBeNull();
  });
  it("정상 학회는 적용", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    const ok = await applyS2Venue(db, A, { publicationVenue: { id: "s2-v", name: "Nature", type: "journal", alternateNames: [], url: null }, dblpKey: null, arxivId: null, publicationDate: null });
    expect(ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).not.toBeNull();
    expect(p.venueSource).toBe("s2");
  });
});

describe("applyVenue — 우선순위 게이트(conferences > s2 > seed)", () => {
  it("빈자리 쓰기 → 강한 소스 우위 → 약한 소스 무시 → 동일 소스 갱신", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    const v1 = await upsertVenue(db, { slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" });
    const v2 = await upsertVenue(db, { slug: "iclr", shortName: "ICLR", fullName: "ICLR", kind: "conference" });

    expect(await applyVenue(db, A, { venueId: v1, source: "s2" })).toBe(true); // 빈자리
    expect(await applyVenue(db, A, { venueId: v2, source: "conferences", year: 2025, note: "oral" })).toBe(true); // 강한 소스 우위
    expect(await applyVenue(db, A, { venueId: v1, source: "s2" })).toBe(false); // 약한 소스 무시
    let [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).toBe(v2);
    expect(p.venueYear).toBe(2025);
    expect(p.venueNote).toBe("oral");
    expect(p.venueSource).toBe("conferences");

    expect(await applyVenue(db, A, { venueId: v2, source: "conferences", year: 2025, note: "spotlight" })).toBe(true); // 동일 소스 갱신
    [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueNote).toBe("spotlight");
  });

  it("llm(3 — 인박스 스펙 §7 LLM 출처 확인)은 s2·seed를 이기고 conferences·user에 진다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    const v1 = await upsertVenue(db, { slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" });
    const v2 = await upsertVenue(db, { slug: "iclr", shortName: "ICLR", fullName: "ICLR", kind: "conference" });
    expect(VENUE_SOURCE_PRIORITY).toEqual({ seed: 1, s2: 2, llm: 3, conferences: 4, user: 5 });
    await applyVenue(db, A, { venueId: v1, source: "s2" });
    expect(await applyVenue(db, A, { venueId: v2, source: "llm", year: 2024, note: "oral" })).toBe(true); // s2 위에 쓴다
    expect(await applyVenue(db, A, { venueId: v1, source: "s2" })).toBe(false); // s2·seed는 llm을 못 덮는다
    expect(await applyVenue(db, A, { venueId: v1, source: "seed" })).toBe(false);
    let [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect([p.venueId, p.venueYear, p.venueNote, p.venueSource]).toEqual([v2, 2024, "oral", "llm"]);
    expect(await applyVenue(db, A, { venueId: v1, source: "conferences", year: 2024 })).toBe(true); // 학회 수확이 이긴다
    expect(await applyVenue(db, A, { venueId: v2, source: "llm" })).toBe(false);
    [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueSource).toBe("conferences");
    const B = "22222222-2222-2222-2222-222222222222";
    await db.insert(papers).values({ id: B, title: "Q", status: "ready" });
    await applyVenue(db, B, { venueId: v1, source: "user" });
    expect(await applyVenue(db, B, { venueId: v2, source: "llm" })).toBe(false); // 사람이 이긴다
  });

  it("user(5)는 최상 — conferences 위에 쓰고, 자동 채널이 못 덮는다(§6.5 ③)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    const v1 = await upsertVenue(db, { slug: "neurips", shortName: "NeurIPS", fullName: "NeurIPS", kind: "conference" });
    const v2 = await upsertVenue(db, { slug: "tmlr", shortName: "TMLR", fullName: "TMLR", kind: "journal" });
    await applyVenue(db, A, { venueId: v1, source: "conferences", year: 2025 });
    expect(await applyVenue(db, A, { venueId: v2, source: "user" })).toBe(true); // 사람 판단 우위
    expect(await applyVenue(db, A, { venueId: v1, source: "conferences", year: 2026 })).toBe(false); // 자동이 못 덮음
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).toBe(v2);
    expect(p.venueSource).toBe("user");
  });
});

describe("assignVenueByUser — 수동 확정(§9, 07-18)", () => {
  it("신규 생성 경로 — shortName만으로 정본 생성 후 user 적용", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "Chinchilla", status: "ready" });
    const ok = await assignVenueByUser(db, { paperId: A, create: { shortName: "NeurIPS", kind: "conference" }, year: 2022 });
    expect(ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueSource).toBe("user");
    expect(p.venueYear).toBe(2022);
    const [v] = await db.select().from(venues).where(eq(venues.id, p.venueId!));
    expect(v.shortName).toBe("NeurIPS");
  });
  it("venueId도 create도 없으면 false", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    expect(await assignVenueByUser(db, { paperId: A })).toBe(false);
  });
  it("비영숫자뿐인 약칭은 빈 slug 오병합 차단 — false·행 미생성(07-18 리뷰)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "P", status: "ready" });
    expect(await assignVenueByUser(db, { paperId: A, create: { shortName: "한국정보과학회" } })).toBe(false);
    expect(await db.select().from(venues)).toHaveLength(0);
  });
});

describe("venue_change 소식 — 나이 게이트(§9 소비자)", () => {
  it("7일+ 논문의 라벨 변화만 방출, 신규 논문·seed는 침묵", async () => {
    const db = await createTestDb();
    const old = new Date(Date.now() - 8 * 86_400_000);
    await db.insert(papers).values([
      { id: A, title: "Old paper", status: "ready", createdAt: old },
    ]);
    const v1 = await upsertVenue(db, { slug: "nature", shortName: "Nature", fullName: "Nature", kind: "journal" });
    expect(await applyVenue(db, A, { venueId: v1, source: "s2" })).toBe(true);
    let events = await db.select().from(paperEvents);
    expect(events).toHaveLength(1); // 오래된 논문의 게재 전환 = 뉴스
    expect(events[0].title).toContain("Nature");
    // 같은 값 재적용 — 변화 없음 → 비방출
    await applyVenue(db, A, { venueId: v1, source: "s2" });
    events = await db.select().from(paperEvents);
    expect(events).toHaveLength(1);
    // 신규 논문(방금 생성)은 첫 라벨이어도 침묵(백필 소음 게이트)
    const B = "22222222-2222-2222-2222-222222222222";
    await db.insert(papers).values({ id: B, title: "Fresh", status: "ready" });
    await applyVenue(db, B, { venueId: v1, source: "s2" });
    expect(await db.select().from(paperEvents)).toHaveLength(1);
  });
});
