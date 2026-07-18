/** venue 정본(§9) — 약칭 선정·멱등 upsert·우선순위 게이트. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { pickShortName, venueSlug, normalizeKind, upsertVenue, upsertVenueFromS2, applyVenue, applyS2Venue } from "@/ingest/venues";
import { papers, venues } from "@/db/schema";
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
    const ok = await applyS2Venue(db, A, { id: "s2-arxiv", name: "arXiv.org", type: null, alternateNames: ["ArXiv"], url: null });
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
    const ok = await applyS2Venue(db, A, { id: "s2-v", name: "Nature", type: "journal", alternateNames: [], url: null });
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
});
