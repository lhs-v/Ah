/** venue 정본 관리(§9, 07-18) — 모든 채널(S2 publicationVenue·ai-conferences·시드·user)이 여기로 수렴.
 * 우선순위 게이트(applyVenue)가 papers.venue* 쓰기 지점: user > conferences > s2 > seed.
 * 명시 예외 하나: conferences 철회 스테일 해제(bulk 라벨 회수 — conferences.ts, 소식 방출 동반).
 * venues.slug = 약칭 소문자 정규화 — 채널 간 같은 학회가 같은 행으로 만나는 키. */
import { and, eq, sql } from "drizzle-orm";
import { papers, venues } from "@/db/schema";
import type { Db } from "@/db/client";
import type { S2PublicationVenue } from "./semantic-scholar";
import { emitPaperEvent, paperOlderThan, NEWS_MIN_PAPER_AGE_DAYS } from "@/events/paper-events";
import { NONE_SLUG } from "@/insights/venue-constants";

export type VenueKind = "conference" | "journal" | "workshop" | "other";
export type VenueSource = "seed" | "s2" | "conferences" | "user";

/** 우선순위(§9): 사람 판단(user — §6.5 ③, 07-18) > 정형·확정(conferences) > 광범·지연(s2) > 시드. */
const PRIORITY: Record<VenueSource, number> = { seed: 1, s2: 2, conferences: 3, user: 4 };

const upperRatio = (s: string) => (s.length ? [...s].filter((c) => c >= "A" && c <= "Z").length / s.length : 0);

/** 약칭 선정 — alternate_names 중 "약칭답게 생긴 것"(12자 이하·영숫자만·대문자 비중 0.5+)에서
 * 가장 긴 것(NIPS보다 NeurIPS — 긴 약칭이 현대적·구체적). 후보 없으면 정식명 그대로(Nature류).
 * 영숫자 한정(07-18 리뷰): "NAACL-HLT"·"ACL-IJCNLP"류 복합 약칭이 최장 규칙을 이겨
 * conferences 채널("NAACL")과 slug가 갈라지는 정본 수렴 실패 방지. */
export function pickShortName(name: string, alternates: string[]): string {
  const cands = alternates.filter((a) => a.length <= 12 && /^[A-Za-z0-9]+$/.test(a) && upperRatio(a) >= 0.5);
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
  // 동시 삽입 경합(07-18 리뷰): unique 위반으로 회차가 죽지 않게 onConflictDoNothing → 재조회.
  const inserted = await db
    .insert(venues)
    .values({ slug: v.slug, shortName: v.shortName, fullName: v.fullName, kind: v.kind, s2VenueId: v.s2VenueId ?? null, url: v.url ?? null })
    .onConflictDoNothing({ target: venues.slug })
    .returning({ id: venues.id });
  if (inserted[0]) return inserted[0].id;
  const [again] = await db.select({ id: venues.id }).from(venues).where(eq(venues.slug, v.slug));
  return again!.id;
}

/** S2 publicationVenue 적용의 단일 관문(§9) — 배선 지점(업로드 metadata·주간 재수확)이 공유. */
export async function applyS2Venue(db: Db, paperId: string, pv: S2PublicationVenue | null): Promise<boolean> {
  if (!pv) return false;
  const venueId = await upsertVenueFromS2(db, pv);
  if (!venueId) return false; // arXiv.org류 — 미게재 유지
  return applyVenue(db, paperId, { venueId, source: "s2" });
}

/** arXiv.org류 프리프린트 저장소는 게재처가 아니다(실측 07-18: 28편 오염) — 가드를 부품에 내장해
 * upsertVenueFromS2+applyVenue 조합의 우회 재유입 통로를 봉쇄(07-18 리뷰). null = 만들지 않음. */
export async function upsertVenueFromS2(db: Db, pv: S2PublicationVenue): Promise<string | null> {
  const shortName = pickShortName(pv.name, pv.alternateNames);
  const slug = venueSlug(shortName);
  // 빈 slug(비영숫자뿐인 약칭) 차단(07-18 리뷰) — 서로 다른 학회가 '' 한 행으로 오병합되는 오염 경로.
  // NONE_SLUG 차단(07-19 리뷰) — "None"류 약칭이 미게재 예약 키와 충돌하면 렌즈·필터가 오병합된다.
  if (!slug || slug === NONE_SLUG || slug.startsWith("arxiv")) return null;
  return upsertVenue(db, {
    slug,
    shortName,
    fullName: pv.name,
    kind: normalizeKind(pv.type),
    s2VenueId: pv.id,
    url: pv.url,
  });
}

/** 표시 라벨(§9) — 정본 우선("NeurIPS 2025 · oral"), 정본 없으면 원문 venue 문자열 폴백(시드 강등).
 * 연도는 venueYear(게재 인스턴스 — conferences 채널만 확정)가 있을 때만 표기.
 * arXiv 연도 폴백은 07-18 리뷰로 제거 — ICLR 논문이 전년 가을 arXiv에 올라 "ICLR 2024"(실존하는
 * 다른 회차)로 오표기되던 경로. 틀릴 수 있는 연도보다 무연도가 안전(출판월은 메타 줄이 이미 표기). */
export function venueLabel(v: {
  shortName?: string | null;
  venueYear?: number | null;
  venueNote?: string | null;
  fallbackVenue?: string | null;
}): string | null {
  if (v.shortName) {
    let s = v.shortName + (v.venueYear ? ` ${v.venueYear}` : "");
    if (v.venueNote) s += ` · ${v.venueNote}`;
    return s;
  }
  return v.fallbackVenue ?? null;
}

/** 우선순위 게이트(§9) — papers.venue* 의 유일한 쓰기 지점.
 * 강한 소스가 이미 썼으면 약한 소스는 무시(false), 같은/더 강한 소스는 갱신(true).
 * CAS형 단일 UPDATE(07-18 리뷰): read-then-write는 S2 재수확·conferences 스캔 병주 시
 * 약한 소스가 늦게 써 이기는 창이 있었다 — 우선순위 비교를 WHERE로 내려 DB가 판정한다. */
export async function applyVenue(
  db: Db,
  paperId: string,
  input: { venueId: string; source: VenueSource; year?: number | null; note?: string | null },
): Promise<boolean> {
  // 소식 판단용 사전 읽기 — 게이트 자체는 아래 CAS가 담당(이 읽기는 best-effort 소식 전용).
  const [before] = await db
    .select({ venueId: papers.venueId, venueYear: papers.venueYear, venueNote: papers.venueNote, createdAt: papers.createdAt, title: papers.title })
    .from(papers)
    .where(eq(papers.id, paperId));
  const rows = await db
    .update(papers)
    .set({ venueId: input.venueId, venueYear: input.year ?? null, venueNote: input.note ?? null, venueSource: input.source })
    .where(
      and(
        eq(papers.id, paperId),
        sql`coalesce(case ${papers.venueSource} when 'user' then 4 when 'conferences' then 3 when 's2' then 2 when 'seed' then 1 end, 0) <= ${PRIORITY[input.source]}`,
      ),
    )
    .returning({ id: papers.id });
  if (rows.length === 0) return false;
  // venue_change 소식(§9 소비자): 실제 변화 + 논문 나이 7일+(백필 소음 게이트)만. seed는 부트스트랩 제외.
  if (before && input.source !== "seed" && paperOlderThan(before.createdAt, NEWS_MIN_PAPER_AGE_DAYS)) {
    const changed =
      before.venueId !== input.venueId ||
      (before.venueYear ?? null) !== (input.year ?? null) ||
      (before.venueNote ?? null) !== (input.note ?? null);
    if (changed) {
      const [v] = await db.select({ shortName: venues.shortName }).from(venues).where(eq(venues.id, input.venueId));
      const label = [v?.shortName ?? "게재처", input.year ?? null, input.note ?? null].filter(Boolean).join(" ");
      await emitPaperEvent(db, {
        paperId,
        kind: "venue_change",
        title: `${before.title ?? "논문"} — ${label} 게재 확인`,
        detail: { fromVenueId: before.venueId, toVenueId: input.venueId, year: input.year ?? null, note: input.note ?? null, source: input.source },
      });
    }
  }
  return true;
}

export type UserVenueInput = {
  paperId: string;
  venueId?: string | null;
  create?: { shortName: string; fullName?: string | null; kind?: VenueKind } | null;
  year?: number | null;
  note?: string | null;
};

/** venue 수동 확정(§9, 07-18 사용자 제안) — 기존 정본 선택 또는 신규 생성 후 user 소스로 적용.
 * user(4)는 최상 우선순위 — 어떤 자동 채널도 못 덮는다(§6.5 ③). */
export async function assignVenueByUser(db: Db, input: UserVenueInput): Promise<boolean> {
  let venueId = input.venueId ?? null;
  if (!venueId && input.create?.shortName?.trim()) {
    const shortName = input.create.shortName.trim();
    const slug = venueSlug(shortName);
    if (!slug || slug === NONE_SLUG) return false; // 빈 slug·미게재 예약 키 오병합 차단(07-18·19 리뷰)
    venueId = await upsertVenue(db, {
      slug,
      shortName,
      fullName: input.create.fullName?.trim() || shortName,
      kind: input.create.kind ?? "conference",
    });
  }
  if (!venueId) return false;
  return applyVenue(db, input.paperId, { venueId, source: "user", year: input.year ?? null, note: input.note ?? null });
}
