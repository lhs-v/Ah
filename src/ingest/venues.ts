/** venue 정본 관리(§9, 07-18) — 모든 채널(S2 publicationVenue·ai-conferences·시드)이 여기로 수렴.
 * 우선순위 게이트(applyVenue)가 유일한 papers.venue* 쓰기 지점: conferences > s2 > seed.
 * venues.slug = 약칭 소문자 정규화 — 채널 간 같은 학회가 같은 행으로 만나는 키. */
import { eq } from "drizzle-orm";
import { papers, venues } from "@/db/schema";
import type { Db } from "@/db/client";
import type { S2PublicationVenue } from "./semantic-scholar";

export type VenueKind = "conference" | "journal" | "workshop" | "other";
export type VenueSource = "seed" | "s2" | "conferences";

/** 우선순위(§9): 정형·확정(conferences) > 광범·지연(s2) > 부트스트랩 수기(seed). */
const PRIORITY: Record<VenueSource, number> = { seed: 1, s2: 2, conferences: 3 };

const upperRatio = (s: string) => (s.length ? [...s].filter((c) => c >= "A" && c <= "Z").length / s.length : 0);

/** 약칭 선정 — alternate_names 중 "약칭답게 생긴 것"(12자 이하·무공백·대문자 비중 0.5+)에서
 * 가장 긴 것(NIPS보다 NeurIPS — 긴 약칭이 현대적·구체적). 후보 없으면 정식명 그대로(Nature류). */
export function pickShortName(name: string, alternates: string[]): string {
  const cands = alternates.filter((a) => a.length <= 12 && !a.includes(" ") && upperRatio(a) >= 0.5);
  if (cands.length) return cands.reduce((a, b) => (b.length > a.length ? b : a));
  return name;
}

export const venueSlug = (shortName: string) => shortName.toLowerCase().replace(/[^a-z0-9]/g, "");

const KINDS = new Set<VenueKind>(["conference", "journal", "workshop"]);
export function normalizeKind(t: string | null): VenueKind {
  return t && KINDS.has(t as VenueKind) ? (t as VenueKind) : "other";
}

export type VenueInput = {
  slug: string;
  shortName: string;
  fullName: string;
  kind: VenueKind;
  s2VenueId?: string | null;
  url?: string | null;
};

/** venue 행 확보(멱등) — s2VenueId 우선 조회 → slug 폴백 → 생성. slug 적중 시 빈 필드 보강
 * (conferences가 먼저 만든 행(fullName=약칭 자리표시)을 S2가 정식명·s2VenueId로 채우는 경로). */
export async function upsertVenue(db: Db, v: VenueInput): Promise<string> {
  if (v.s2VenueId) {
    const [byS2] = await db.select({ id: venues.id }).from(venues).where(eq(venues.s2VenueId, v.s2VenueId));
    if (byS2) return byS2.id;
  }
  const [bySlug] = await db.select().from(venues).where(eq(venues.slug, v.slug));
  if (bySlug) {
    const patch: Partial<{ s2VenueId: string; fullName: string; url: string; kind: VenueKind }> = {};
    if (!bySlug.s2VenueId && v.s2VenueId) patch.s2VenueId = v.s2VenueId;
    if (bySlug.fullName === bySlug.shortName && v.fullName !== v.shortName) patch.fullName = v.fullName;
    if (!bySlug.url && v.url) patch.url = v.url;
    if (bySlug.kind === "other" && v.kind !== "other") patch.kind = v.kind;
    if (Object.keys(patch).length) await db.update(venues).set(patch).where(eq(venues.id, bySlug.id));
    return bySlug.id;
  }
  const [row] = await db
    .insert(venues)
    .values({ slug: v.slug, shortName: v.shortName, fullName: v.fullName, kind: v.kind, s2VenueId: v.s2VenueId ?? null, url: v.url ?? null })
    .returning({ id: venues.id });
  return row.id;
}

/** S2 publicationVenue 적용의 단일 관문(§9) — 배선 지점(업로드 metadata·주간 재수확)이 공유.
 * arXiv.org류 프리프린트 저장소는 게재처가 아니다(실측 07-18: 28편 오염) — venueId null 유지. */
export async function applyS2Venue(db: Db, paperId: string, pv: S2PublicationVenue | null): Promise<boolean> {
  if (!pv) return false;
  if (venueSlug(pickShortName(pv.name, pv.alternateNames)).startsWith("arxiv")) return false;
  const venueId = await upsertVenueFromS2(db, pv);
  return applyVenue(db, paperId, { venueId, source: "s2" });
}

export async function upsertVenueFromS2(db: Db, pv: S2PublicationVenue): Promise<string> {
  const shortName = pickShortName(pv.name, pv.alternateNames);
  return upsertVenue(db, {
    slug: venueSlug(shortName),
    shortName,
    fullName: pv.name,
    kind: normalizeKind(pv.type),
    s2VenueId: pv.id,
    url: pv.url,
  });
}

/** 표시 라벨(§9) — 정본 우선("NeurIPS 2017 · oral"), 정본 없으면 원문 venue 문자열 폴백(시드 강등).
 * venueYear 없으면 publicationDate 연도 폴백(§9 설계 3 — S2 채널은 인스턴스 연도 미제공). */
export function venueLabel(v: {
  shortName?: string | null;
  venueYear?: number | null;
  venueNote?: string | null;
  fallbackVenue?: string | null;
  fallbackYear?: string | null;
}): string | null {
  if (v.shortName) {
    const year = v.venueYear ?? (v.fallbackYear && /^\d{4}/.test(v.fallbackYear) ? parseInt(v.fallbackYear.slice(0, 4), 10) : null);
    let s = v.shortName + (year ? ` ${year}` : "");
    if (v.venueNote) s += ` · ${v.venueNote}`;
    return s;
  }
  return v.fallbackVenue ?? null;
}

/** 우선순위 게이트(§9) — papers.venue* 의 유일한 쓰기 지점.
 * 강한 소스가 이미 썼으면 약한 소스는 무시(false), 같은/더 강한 소스는 갱신(true). */
export async function applyVenue(
  db: Db,
  paperId: string,
  input: { venueId: string; source: VenueSource; year?: number | null; note?: string | null },
): Promise<boolean> {
  const [p] = await db.select({ venueSource: papers.venueSource }).from(papers).where(eq(papers.id, paperId));
  if (!p) return false;
  const cur = p.venueSource as VenueSource | null;
  if (cur && PRIORITY[cur] > PRIORITY[input.source]) return false;
  await db
    .update(papers)
    .set({ venueId: input.venueId, venueYear: input.year ?? null, venueNote: input.note ?? null, venueSource: input.source })
    .where(eq(papers.id, paperId));
  return true;
}
