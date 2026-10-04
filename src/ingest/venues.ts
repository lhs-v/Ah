/** venue 정본 관리(§9, 07-18) — 모든 채널(S2 publicationVenue·ai-conferences·시드·LLM 확인·user)이 여기로 수렴.
 * 우선순위 게이트(applyVenue)가 papers.venue* 쓰기 지점: user > conferences > llm > s2 > seed.
 * 명시 예외 둘: conferences 철회 스테일 해제(bulk 라벨 회수 — conferences.ts, 소식 방출 동반) · 사람의 지정 해제
 * (unassignVenueByUser — user·llm 소스만, 인박스 출처 흐름의 되돌리기 · LLM 지정 되돌리기).
 * venues.slug = 약칭 소문자 정규화 — 채널 간 같은 학회가 같은 행으로 만나는 키. */
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { paperEvents, papers, venues } from "@/db/schema";
import { expireByKeys } from "@/spotlight/store";
import { paperEventCardKey } from "@/spotlight/kinds";
import type { Db } from "@/db/client";
import type { S2PublicationVenue } from "./semantic-scholar";
import { emitPaperEvent, paperOlderThan, NEWS_MIN_PAPER_AGE_DAYS } from "@/events/paper-events";
import { NONE_SLUG } from "@/insights/venue-constants";

export type VenueKind = "conference" | "journal" | "workshop" | "other";
export type VenueSource = "seed" | "s2" | "llm" | "conferences" | "user";

/** 우선순위(§9): 사람 판단(user — §6.5 ③, 07-18) > 정형·확정(conferences) > LLM 출처 확인(llm — 근거 URL 실측 동반, 2026-10-04
 *  인박스 스펙 §7 verify.venue) > 광범·지연(s2) > 시드. 아래 SQL case가 같은 숫자를 쓴다(PRIORITY_CASE — 한 벌). */
export const VENUE_SOURCE_PRIORITY: Record<VenueSource, number> = { seed: 1, s2: 2, llm: 3, conferences: 4, user: 5 };
const PRIORITY = VENUE_SOURCE_PRIORITY;

/** papers.venue_source → 우선순위 숫자(SQL — PRIORITY에서 만든다: 숫자를 두 군데 적지 않는다). 모르는 값·null = 0.
 *  리터럴로 싣는다(sql.raw — 값은 이 파일의 고정 상수뿐): 바인드 파라미터로 실으면 THEN 절의 타입이 text로 추론돼 coalesce(…, 0)이 깨진다. */
const PRIORITY_CASE = sql`coalesce(case ${papers.venueSource} ${sql.raw(
  (Object.entries(PRIORITY) as [VenueSource, number][]).map(([s, n]) => `when '${s}' then ${n}`).join(" "),
)} end, 0)`;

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
 * (conferences가 먼저 만든 행(fullName=약칭 자리표시)을 S2가 정식명·s2VenueId로 채우는 경로).
 * opts.patchExisting = false면 slug 적중 행을 **고치지 않는다** — LLM 출처 확인(src/verify/venue/apply.ts)이 기존 출처로 접힐 때:
 * 그 지정을 사람이 취소해도 출처 행의 정식 이름·종류 변경은 되돌려지지 않으므로 LLM 경로는 기존 행을 건드리지 않는다. */
export async function upsertVenue(db: Db, v: VenueInput, opts: { patchExisting?: boolean } = {}): Promise<string> {
  if (v.s2VenueId) {
    const [byS2] = await db.select({ id: venues.id }).from(venues).where(eq(venues.s2VenueId, v.s2VenueId));
    if (byS2) return byS2.id;
  }
  const [bySlug] = await db.select().from(venues).where(eq(venues.slug, v.slug));
  if (bySlug) {
    if (opts.patchExisting === false) return bySlug.id;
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

/** S2 publicationVenue 적용의 단일 관문(§9) — 배선 지점(업로드 metadata·s2 잡 재수확)이 공유. */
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

// (venueLabel(표시 라벨)은 S-Task C3에서 src/app/display-helpers.ts로 이동 — 소비자가 전부
//  화면(library·home·papers/[id])이고 ingest 자체 사용 0이라 계층 위반(화면→ingest import)의
//  원천이었다. 이 파일은 venue **쓰기**(정본 수렴·우선순위 게이트) 전용으로 남는다.)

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
        sql`${PRIORITY_CASE} <= ${PRIORITY[input.source]}`,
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
      // 대체 라벨은 화면에 보이는 소식 제목이라 용어 "출처" 한 낱말(감사 B5 A98).
      const label = [v?.shortName ?? "출처", input.year ?? null, input.note ?? null].filter(Boolean).join(" ");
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
 * user(5)는 최상 우선순위 — 어떤 자동 채널(LLM 확인 포함)도 못 덮는다(§6.5 ③). */
export async function assignVenueByUser(db: Db, input: UserVenueInput): Promise<boolean> {
  return (await assignVenueByUserResult(db, input)) != null;
}

/** assignVenueByUser + 무엇을 했는지 — 적용한 출처 id와 **이번 지정이 출처 행을 새로 만들었는지**(createdVenue). 인박스 되돌리기
 *  (unassign { createdVenueId })가 해제 뒤 빈 출처 행을 지울지 가르는 재료다. 실패(재료 없음·빈 slug·적용 거부)는 null. */
export async function assignVenueByUserResult(
  db: Db, input: UserVenueInput,
): Promise<{ venueId: string; createdVenue: boolean } | null> {
  let venueId = input.venueId ?? null;
  let createdVenue = false;
  if (!venueId && input.create?.shortName?.trim()) {
    const shortName = input.create.shortName.trim();
    const slug = venueSlug(shortName);
    if (!slug || slug === NONE_SLUG) return null; // 빈 slug·미게재 예약 키 오병합 차단(07-18·19 리뷰)
    const [existing] = await db.select({ id: venues.id }).from(venues).where(eq(venues.slug, slug));
    venueId = await upsertVenue(db, {
      slug,
      shortName,
      fullName: input.create.fullName?.trim() || shortName,
      kind: input.create.kind ?? "conference",
    });
    createdVenue = existing == null;
  }
  if (!venueId) return null;
  const ok = await applyVenue(db, input.paperId, { venueId, source: "user", year: input.year ?? null, note: input.note ?? null });
  return ok ? { venueId, createdVenue } : null;
}

/** 해제가 지운 빈 출처 행(되돌리기를 무를 때 같은 출처를 새로 만들 재료 — 지운 id를 다시 보내면 FK 오류다). */
export type RemovedVenue = { shortName: string; fullName: string; kind: VenueKind };

export type UnassignVenueResult =
  | { ok: true; removedEvent: boolean; removedVenue: RemovedVenue | null }
  | { ok: false; status: 404 | 409; error: string; message?: string };

export const VENUE_NOT_USER_ERROR = "사람이나 LLM이 지정한 출처가 아닙니다 — 되돌릴 것이 없습니다";

/** 사람이 풀 수 있는 지정의 원천 — 사람 자신의 지정(user)과 LLM 출처 확인의 지정(llm — 인박스 스펙 §7). */
const UNASSIGNABLE: readonly VenueSource[] = ["user", "llm"];

/** 지정 해제(2026-10-04 인박스 스펙 §2 venue 행 "되돌림(미연결로)" · §7 "사람이 뒤집기") — assignVenueByUser와 LLM 지정의 되돌리기.
 *  user·llm 소스로 쓴 지정만 푼다: venue_id·venue_year·venue_note·venue_source를 null로(인박스 출처 흐름의 카드는 전부 미연결에서
 *  왔다 — 그 원상). 자동 채널(s2·conferences·seed)이 쓴 출처는 409 — 사람이 되돌릴 대상이 아니다(우선순위 게이트 밖 쓰기 금지).
 *  쓰기는 가드 UPDATE(`venue_source = 읽은 원천 ∧ venue_id = 읽은 값`)로 — 읽고-쓰기 사이에 다시 지정됐으면 0행 → 409.
 *  llm 지정을 풀면 venue_check.overruled = true를 함께 쓴다 — LLM이 그 논문을 다시 판정하지 않고 사람 대기로 간다
 *  (src/ops/venue-awaiting.ts). 이름은 그대로 둔다(호출처·API 계약 불변 — "사람이 하는 해제"라는 뜻은 그대로다).
 *  그 지정이 남긴 venue_change 소식(applyVenue — 논문 나이 7일+일 때만 방출)도 지우고, 그 소식에서 나온 스포트라이트 카드
 *  (venue_rank — 키는 paperEventCardKey 한 벌)를 expired로 닫는다(다음 잡 회차까지 거짓 "게재 확인"이 홈에 남지 않게).
 *    지울 소식 = 이 논문 · source=그 원천 · 같은 출처로 간 **가장 최근** 한 건. 한계: 지정 시각을 따로 남기지 않으므로, 같은 출처로
 *    여러 번 지정한 이력이 있으면(지정 → 해제 없이 다른 데로 → 다시 같은 데로) 가장 최근 것만 지우고 앞의 것은 남는다 — 그 앞의
 *    것은 당시엔 사실이었던 소식이다.
 *  opts.createdVenueId — 이번 지정이 출처 행을 **새로 만들었다**고 지정 응답(assignVenueByUserResult.createdVenue)이 알려 준 id.
 *    llm 지정은 인입이 venue_check.createdVenue에 같은 사실을 남겨 두므로 그것을 쓴다(호출자가 모른다).
 *    해제하는 출처가 그것이고 해제 뒤 그 출처를 쓰는 논문이 0편이며 S2 연결(s2_venue_id)이 없으면 출처 행도 지운다(빈 출처가
 *    목록·select에 남지 않게). 논문이 남아 있으면 지우지 않는다 — 다른 지정이 그 사이 같은 출처를 쓰기 시작했을 수 있다.
 *    지웠으면 결과 removedVenue에 그 행의 약칭·정식 이름·종류를 싣는다(카드가 해제를 무를 때 같은 출처를 새로 만든다 — 지운 id는 없다).
 *  논문 UPDATE · 소식 DELETE · 카드 닫기 · 출처 DELETE는 한 트랜잭션이다(중간 실패로 반쯤 되돌린 상태를 남기지 않는다). */
export async function unassignVenueByUser(
  db: Db, paperId: string, opts: { createdVenueId?: string | null; now?: Date } = {},
): Promise<UnassignVenueResult> {
  const now = opts.now ?? new Date();
  return db.transaction(async (tx): Promise<UnassignVenueResult> => {
    const [paper] = await tx
      .select({ venueId: papers.venueId, venueSource: papers.venueSource, venueCheck: papers.venueCheck })
      .from(papers)
      .where(eq(papers.id, paperId));
    if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };
    const source = paper.venueSource as VenueSource | null;
    if (source == null || !UNASSIGNABLE.includes(source) || paper.venueId == null) {
      return { ok: false, status: 409, error: VENUE_NOT_USER_ERROR };
    }
    const venueId = paper.venueId;
    const byLlm = source === "llm";
    const rows = await tx
      .update(papers)
      .set({
        venueId: null, venueYear: null, venueNote: null, venueSource: null,
        // 사람이 LLM을 뒤집었다 — 답(verdict·reason·url)은 이력으로 남기고 표지만 더한다.
        ...(byLlm ? { venueCheck: sql`coalesce(${papers.venueCheck}, '{}'::jsonb) || '{"overruled": true}'::jsonb` } : {}),
      })
      .where(and(eq(papers.id, paperId), eq(papers.venueSource, source), eq(papers.venueId, venueId)))
      .returning({ id: papers.id });
    if (rows.length === 0) return { ok: false, status: 409, error: VENUE_NOT_USER_ERROR };
    const [ev] = await tx
      .select({ id: paperEvents.id })
      .from(paperEvents)
      .where(and(
        eq(paperEvents.paperId, paperId),
        eq(paperEvents.kind, "venue_change"),
        sql`${paperEvents.detail}->>'source' = ${source}`,
        sql`${paperEvents.detail}->>'toVenueId' = ${venueId}`,
      ))
      .orderBy(desc(paperEvents.createdAt))
      .limit(1);
    if (ev) {
      await tx.delete(paperEvents).where(eq(paperEvents.id, ev.id));
      await expireByKeys(tx as Db, [paperEventCardKey("venue_rank", paperId, ev.id)], now);
    }
    const createdVenueId = byLlm ? (paper.venueCheck?.createdVenue === true ? venueId : null) : opts.createdVenueId;
    let removedVenue: RemovedVenue | null = null;
    if (createdVenueId != null && createdVenueId === venueId) {
      const [{ n }] = await tx.select({ n: count() }).from(papers).where(eq(papers.venueId, venueId));
      if (Number(n) === 0) {
        const [gone] = await tx.delete(venues).where(and(eq(venues.id, venueId), isNull(venues.s2VenueId)))
          .returning({ shortName: venues.shortName, fullName: venues.fullName, kind: venues.kind });
        removedVenue = gone ?? null;
      }
    }
    return { ok: true, removedEvent: ev != null, removedVenue };
  });
}
