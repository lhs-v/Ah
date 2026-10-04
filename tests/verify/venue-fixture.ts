// 출처 검증기 테스트 공용 시드(2026-10-04 인박스 스펙 §7 verify.venue) — PGlite 실DB. 지도 위(active) 논문 한 편 + 출처 행.
import { papers, venues, type VenueCheck } from "@/db/schema";
import type { TestDb } from "../helpers/db";

let seq = 0;

/** 지도 위 논문 한 편. venue = 원문 출처 문자열(없으면 출처가 없는 논문). createdAt을 주면 선별 순서를 고정한다. */
export async function seedVenuePaper(
  db: TestDb,
  opts: {
    title?: string; venue?: string | null; createdAt?: Date; arxivId?: string | null;
    checkedAt?: Date | null; check?: VenueCheck | null; attempts?: number; mapStatus?: "active" | "pending_entry";
    publicationDate?: string | null;
  } = {},
): Promise<string> {
  seq++;
  const [p] = await db.insert(papers).values({
    title: opts.title ?? `paper-${seq}`, venue: opts.venue === undefined ? "Proc. ICML" : opts.venue,
    status: "ready", mapStatus: opts.mapStatus ?? "active", publicationDate: opts.publicationDate === undefined ? "2023-02-01" : opts.publicationDate, arxivId: opts.arxivId ?? null,
    venueCheckedAt: opts.checkedAt ?? null, venueCheck: opts.check ?? null, venueVerifyAttempts: opts.attempts ?? 0,
    ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
  }).returning({ id: papers.id });
  return p.id;
}

export async function seedVenueRow(db: TestDb, shortName: string, kind: "conference" | "journal" | "workshop" | "other" = "conference"): Promise<string> {
  const [v] = await db.insert(venues).values({
    slug: shortName.toLowerCase().replace(/[^a-z0-9]/g, ""), shortName, fullName: `${shortName} full`, kind,
  }).returning({ id: venues.id });
  return v.id;
}
