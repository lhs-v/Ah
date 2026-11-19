/** venue 정본 관리(§9, 07-18) — 모든 채널(S2 publicationVenue·ai-conferences·시드·LLM 확인·user)이 여기로 수렴.
 * 우선순위 게이트(applyVenue)가 papers.venue* 쓰기 지점: user > conferences > llm > s2 > seed.
 * 명시 예외 둘: conferences 철회 스테일 해제(bulk 라벨 회수 — conferences.ts, 소식 방출 동반) · 사람의 지정 해제
 * (unassignVenueByUser — user·llm 소스만, 인박스 출처 흐름의 되돌리기 · LLM 지정 되돌리기 — 지정 전 상태로).
 * venues.slug = 약칭 소문자 정규화 — 채널 간 같은 학회가 같은 행으로 만나는 키.
 * 실린 해(venue_year — 2026-11-19): S2 채널은 DBLP 키에서 해를 읽는다(dblpVenueYear — 규칙 한 벌, applyS2Venue만 부른다) ·
 * 기계 원천이 같은 출처를 해 모름으로 다시 쓰면 적힌 해를 지킨다 · 해만 채운 쓰기는 소식을 내지 않는다(applyVenue). */
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import { paperEvents, papers, venues } from "@/db/schema";
import { expireByKeys } from "@/spotlight/store";
import { paperEventCardKey } from "@/spotlight/kinds";
import type { Db } from "@/db/client";
import type { PaperMeta, S2PublicationVenue } from "./semantic-scholar";
import { emitPaperEvent, paperOlderThan, NEWS_MIN_PAPER_AGE_DAYS } from "@/events/paper-events";
import { NONE_SLUG } from "@/insights/venue-constants";
import { arxivMonthDate } from "./arxiv-date";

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

/** 출처 행 찾기(읽기만) — s2VenueId 우선 → slug. upsertVenue와 실린 해 백필의 셈(findVenueForS2)이 같은 순서를 쓴다. */
async function findVenueRow(db: Db, v: { s2VenueId?: string | null; slug: string }) {
  if (v.s2VenueId) {
    const [byS2] = await db.select().from(venues).where(eq(venues.s2VenueId, v.s2VenueId));
    if (byS2) return { row: byS2, by: "s2" as const };
  }
  const [bySlug] = await db.select().from(venues).where(eq(venues.slug, v.slug));
  return bySlug ? { row: bySlug, by: "slug" as const } : null;
}

/** venue 행 확보(멱등) — s2VenueId 우선 조회 → slug 폴백 → 생성. slug 적중 시 빈 필드 보강
 * (conferences가 먼저 만든 행(fullName=약칭 자리표시)을 S2가 정식명·s2VenueId로 채우는 경로).
 * opts.patchExisting = false면 slug 적중 행을 **고치지 않는다** — LLM 출처 확인(src/verify/venue/apply.ts)이 기존 출처로 접힐 때:
 * 그 지정을 사람이 취소해도 출처 행의 정식 이름·종류 변경은 되돌려지지 않으므로 LLM 경로는 기존 행을 건드리지 않는다. */
export async function upsertVenue(db: Db, v: VenueInput, opts: { patchExisting?: boolean } = {}): Promise<string> {
  const hit = await findVenueRow(db, v);
  if (hit?.by === "s2") return hit.row.id;
  const bySlug = hit?.row;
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

/** S2 한 편의 출처 재료(수확 응답 PaperMeta에서) — publicationVenue · DBLP 키 · 실린 해 판단의 기준 날짜(arXiv id의 연월, 없으면 발표일). */
export type S2VenueFacts = Pick<PaperMeta, "publicationVenue" | "dblpKey" | "arxivId" | "publicationDate">;

/** S2 publicationVenue 적용의 단일 관문(§9) — 배선 지점(업로드 metadata·s2 잡 재수확·실린 해 백필)이 공유. 실린 해는 DBLP 키에서만
 *  (dblpVenueYear — 같은 출처·그럴듯한 해일 때만, 아니면 해 모름 = 적힌 해는 applyVenue가 지킨다). S2의 year는 쓰지 않는다 — arXiv 해다
 *  (Adam 1412.6980: S2 2014 · ICLR 2015). */
export async function applyS2Venue(db: Db, paperId: string, s2: S2VenueFacts): Promise<boolean> {
  if (!s2.publicationVenue) return false;
  const venueId = await upsertVenueFromS2(db, s2.publicationVenue);
  if (!venueId) return false; // arXiv.org류 — 미게재 유지
  const [v] = await db.select({ slug: venues.slug }).from(venues).where(eq(venues.id, venueId));
  const { year } = dblpVenueYear(s2.dblpKey, { slug: v?.slug ?? "" }, s2);
  return applyVenue(db, paperId, { venueId, source: "s2", year });
}

/** S2 publicationVenue → 약칭·slug(순수 — 만들지 않는다). arXiv.org류·빈 slug·미게재 예약 키는 null(upsertVenueFromS2 머리 주석). */
function s2VenueKey(pv: S2PublicationVenue): { shortName: string; slug: string } | null {
  const shortName = pickShortName(pv.name, pv.alternateNames);
  const slug = venueSlug(shortName);
  // 빈 slug(비영숫자뿐인 약칭) 차단(07-18 리뷰) — 서로 다른 학회가 '' 한 행으로 오병합되는 오염 경로.
  // NONE_SLUG 차단(07-19 리뷰) — "None"류 약칭이 미게재 예약 키와 충돌하면 렌즈·필터가 오병합된다.
  if (!slug || slug === NONE_SLUG || slug.startsWith("arxiv")) return null;
  return { shortName, slug };
}

/** arXiv.org류 프리프린트 저장소는 게재처가 아니다(실측 07-18: 28편 오염) — 가드를 부품에 내장해
 * upsertVenueFromS2+applyVenue 조합의 우회 재유입 통로를 봉쇄(07-18 리뷰). null = 만들지 않음. */
export async function upsertVenueFromS2(db: Db, pv: S2PublicationVenue): Promise<string | null> {
  const key = s2VenueKey(pv);
  if (!key) return null;
  return upsertVenue(db, {
    slug: key.slug,
    shortName: key.shortName,
    fullName: pv.name,
    kind: normalizeKind(pv.type),
    s2VenueId: pv.id,
    url: pv.url,
  });
}

/** upsertVenueFromS2가 고를 출처 행(읽기만 — 같은 찾기 순서 findVenueRow). 행이 아직 없으면 id null + 만들 slug. arXiv.org류는 null.
 *  실린 해 백필의 셈(src/ingest/venue-year-fill.ts — 쓰지 않는 셈)이 applyS2Venue와 같은 출처로 DBLP 키를 견주게 한다. */
export async function findVenueForS2(db: Db, pv: S2PublicationVenue): Promise<{ id: string | null; slug: string } | null> {
  const key = s2VenueKey(pv);
  if (!key) return null;
  const hit = await findVenueRow(db, { s2VenueId: pv.id, slug: key.slug });
  return hit ? { id: hit.row.id, slug: hit.row.slug } : { id: null, slug: key.slug };
}

// ── 실린 해 — S2가 주는 DBLP 키(2026-11-19) ────────────────────────────────────────────────────────────────
/**
 * DBLP 키의 학회·저널 마디(`conf/<마디>/…` · `journals/<마디>/…`)가 서재 출처 slug와 **다른 것만** 적는다(같으면 적지 않는다 — `conf/iclr` ↔
 * `iclr`). S2 출처 id(venues.s2_venue_id)처럼 원천 키로만 출처를 잇는 규칙(§6.5 ② — 출처 이름이 비슷하다고 다른 학회의 해를 쓰지 않는다)이라
 * 출처 정체의 앎은 여기 한 곳에 둔다. 2026-11-19 서재에 실제로 있는 출처(`select distinct v.slug, v.short_name from papers p join venues v
 * on v.id = p.venue_id` — 67곳) 중 DBLP가 다른 마디를 쓰는 곳을 골랐다. 출처가 새로 생겨 마디가 다르면 한 줄을 보탠다 — 없으면 그 키는
 * "출처가 다름"으로 해를 주지 않고 LLM 확인으로 간다(안전한 쪽).
 */
export const DBLP_STREAM_SLUG: Readonly<Record<string, string>> = {
  nips: "neurips",
  jmlr: "journalofmachinelearningresearch",
  tog: "acmtransactionsongraphics",
  tvcg: "ieeetransactionsonvisualizationandcomputergraphics",
  imwut: "proceedingsoftheacmoninteractivemobilewearableandubiquitoustechnologies",
  semweb: "internationalworkshoponthesemanticweb", // ISWC
  vissym: "eurographicsconferenceonvisualization", // EuroVis(옛 VisSym)
  mhci: "internationalconferenceonhumancomputerinteractionwithmobiledevicesandservices", // MobileHCI
  natmi: "naturemachineintelligence",
  fat: "facct", // FAT* → FAccT
  odyssey: "thespeakerandlanguagerecognitionworkshop",
  speech: "speechcommunication",
  spl: "ieeesignalprocessingletters",
  bspc: "biomedicalsignalprocessingandcontrol",
  taslp: "ieeetransactionsonaudiospeechandlanguageprocessing",
  tim: "ieeetransactionsoninstrumentationandmeasurement",
  comsur: "ieeecommunicationssurveysandtutorials",
  kbse: "ase", // ASE
  huc: "ubicompcompanion", // UbiComp(·Companion)
};

/** 실린 해가 기준 달(arXiv에 처음 올라온 달 — 없으면 발표일의 달)보다 이를 수 있는 한도: 그 해의 마지막 달이 기준 달 − 이 달수보다 이르면 아니다.
 *  학회가 끝난 뒤 카메라 레디를 arXiv에 올리는 일은 흔하지만(반년 안), 그보다 이른 해는 같은 키 꼬리의 다른 판·다른 글일 수 있다 — 사람 확인
 *  없이 쓰는 해라 LLM 쪽 문턱(VENUE_YEAR_EARLY_GAP — 2년 이르면 다른 논문으로 본다)보다 좁게 둔다. */
export const DBLP_YEAR_EARLY_MONTHS = 6;
/** 실린 해가 기준 달보다 늦을 수 있는 한도: 그 해의 첫 달이 기준 달 + 이 달수보다 늦으면 아니다. 학회 심사 한 번과 다시 내기, 저널 심사가
 *  대개 두 해 안이다(2026-11-19 표본 — 학회 키가 해를 준 19편: arXiv 다음 해 13 · 같은 해 6). 더 늦은 해는 확장판·다른 판일 수 있어 LLM 확인으로 넘긴다. */
export const DBLP_YEAR_LATE_MONTHS = 24;

/** DBLP 키가 해를 주지 않은 까닭 — none 키 없음 · corr arXiv 전용 표기(journals/corr — 학회에 실렸어도 그 키가 남는다: Adam
 *  journals/corr/KingmaB14 = ICLR 2015) · other conf/·journals/ 밖(책·시리즈)이거나 꼬리에 해가 없음 · mismatch 키의 마디가 이어진 출처가 아님 ·
 *  implausible 해가 기준 달에서 그럴듯한 범위 밖이거나 기준 날짜가 없음. */
export type DblpNoYear = "none" | "corr" | "other" | "mismatch" | "implausible";
export type DblpVenueYear = { year: number; why: null } | { year: null; why: DblpNoYear };

/** 기준 달 = arXiv id의 연월(신형 id) → 없으면 발표일(YYYY-MM, 해만이면 그해 6월 — query2 monthValue와 같은 연중) → 없으면 null. 달 번호 = 해×12 + (월−1). */
function referenceMonth(ref: { arxivId: string | null; publicationDate: string | null }): number | null {
  const d = arxivMonthDate(ref.arxivId) ?? ref.publicationDate ?? "";
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(d);
  if (!m) return null;
  const month = m[2] ? Number(m[2]) : 6;
  return Number(m[1]) * 12 + (Math.min(12, Math.max(1, month)) - 1);
}

/**
 * DBLP 키 → 실린 해(규칙 한 벌 — applyS2Venue만 쓰기에 쓴다 · 백필 셈이 같은 함수로 센다). 해를 주는 것은 셋이 다 맞을 때뿐:
 *   ① 키가 `conf/<마디>/<꼬리>` 또는 `journals/<마디>/<꼬리>`이고 `journals/corr`가 아니다(CoRR 키는 그 논문이 어디 실렸는지 말하지 않는다).
 *   ② 마디가 이어진 출처를 가리킨다 — 마디 = 출처 slug, 또는 DBLP_STREAM_SLUG[마디] = slug(`conf/nips` → NeurIPS). `journals/pami/…`는 CVPR이 아니다.
 *   ③ 꼬리 끝 두 자리(뒤에 붙는 글자 하나는 같은 저자·해의 구별 — `…22a`)가 해다(DBLP 키 = 첫 저자 + 공저자 머리글자 + 두 자리 해: `HuSWALWWC22` =
 *      LoRA ICLR 2022 · `YaoZYDSN023` = ReAct ICLR 2023). 세기는 기준 달에 가까운 쪽. 그 해가 기준 달 − DBLP_YEAR_EARLY_MONTHS ~
 *      + DBLP_YEAR_LATE_MONTHS 범위에 든다(해의 마지막 달 ≥ 기준 − 6 · 해의 첫 달 ≤ 기준 + 24).
 *   그 밖은 해 모름(why — 백필 셈이 까닭별로 센다). 해 모름은 applyVenue에서 "적힌 해를 지킨다"이지 "해를 지운다"가 아니다.
 */
export function dblpVenueYear(
  key: string | null | undefined,
  venue: { slug: string },
  ref: { arxivId: string | null; publicationDate: string | null },
): DblpVenueYear {
  const k = (key ?? "").trim();
  if (k === "") return { year: null, why: "none" };
  const m = /^(conf|journals)\/([^/]+)\/([^/]+)$/.exec(k);
  if (!m) return { year: null, why: "other" };
  const [, kind, stream, tail] = m;
  if (kind === "journals" && stream === "corr") return { year: null, why: "corr" };
  if (stream !== venue.slug && DBLP_STREAM_SLUG[stream] !== venue.slug) return { year: null, why: "mismatch" };
  const yy = /(\d{2})[a-z]?$/.exec(tail);
  if (!yy) return { year: null, why: "other" };
  const refMonth = referenceMonth(ref);
  if (refMonth == null) return { year: null, why: "implausible" };
  const refYear = Math.floor(refMonth / 12);
  const year = [1900, 2000].map((c) => c + Number(yy[1])).reduce((a, b) => (Math.abs(b - refYear) < Math.abs(a - refYear) ? b : a));
  if (year * 12 + 11 < refMonth - DBLP_YEAR_EARLY_MONTHS || year * 12 > refMonth + DBLP_YEAR_LATE_MONTHS) return { year: null, why: "implausible" };
  return { year, why: null };
}

// (venueLabel(표시 라벨)은 S-Task C3에서 src/app/display-helpers.ts로 이동 — 소비자가 전부
//  화면(library·home·papers/[id])이고 ingest 자체 사용 0이라 계층 위반(화면→ingest import)의
//  원천이었다. 이 파일은 venue **쓰기**(정본 수렴·우선순위 게이트) 전용으로 남는다.)

/** 해만 채운 쓰기인가 — 같은 출처 · 같은 비고 · 해가 비어 있다가 생겼다. 이 쓰기는 venue_change 소식을 내지 않는다(그 논문은 이미 그 출처에
 *  실린 것으로 지도·서재에 서 있었다 — "게재 확인"이 아니다. 백필·S2 재수확이 소식판을 덮지 않게). 해가 바뀐 것(2022 → 2023)·출처가 바뀐 것은
 *  실제 변화라 소식을 낸다. LLM 확인 인입(venue_check.yearOnly — 인박스 "실린 해를 채움")이 같은 판정을 쓴다. 순수. */
export function isYearOnlyFill(
  before: { venueId: string | null; venueYear: number | null; venueNote: string | null },
  after: { venueId: string; venueYear: number | null; venueNote: string | null },
): boolean {
  return before.venueId === after.venueId && before.venueYear == null && after.venueYear != null
    && (before.venueNote ?? null) === (after.venueNote ?? null);
}

/** 우선순위 게이트(§9) — papers.venue* 의 유일한 쓰기 지점.
 * 강한 소스가 이미 썼으면 약한 소스는 무시(false), 같은/더 강한 소스는 갱신(true).
 * CAS형 단일 UPDATE(07-18 리뷰): read-then-write는 S2 재수확·conferences 스캔 병주 시
 * 약한 소스가 늦게 써 이기는 창이 있었다 — 우선순위 비교를 WHERE로 내려 DB가 판정한다.
 * 실린 해(2026-11-19): 사람(user)은 준 그대로 쓴다(빈칸 = 해 없이). 기계 원천(seed·s2·llm·conferences)의 해 모름(null)은 "모름"이지 "없음"이
 * 아니다 — **같은 출처**를 다시 쓰면 적힌 해를 지키고(S2 재수확이 DBLP 키 없이 와도 DBLP·LLM이 채운 해가 남는다), 다른 출처로 바뀌면 비운다
 * (그 출처의 해가 아니다). 판정은 같은 UPDATE 안의 CASE라 CAS가 깨지지 않는다. 해만 채운 쓰기는 소식을 내지 않는다(isYearOnlyFill). */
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
  const keepYear = input.source !== "user" && input.year == null;
  const rows = await db
    .update(papers)
    .set({
      venueId: input.venueId,
      venueYear: keepYear ? sql`case when ${papers.venueId} = ${input.venueId} then ${papers.venueYear} else null end` : (input.year ?? null),
      venueNote: input.note ?? null,
      venueSource: input.source,
    })
    .where(
      and(
        eq(papers.id, paperId),
        sql`${PRIORITY_CASE} <= ${PRIORITY[input.source]}`,
      ),
    )
    .returning({ id: papers.id, venueYear: papers.venueYear, venueNote: papers.venueNote });
  if (rows.length === 0) return false;
  const after = { venueId: input.venueId, venueYear: rows[0].venueYear ?? null, venueNote: rows[0].venueNote ?? null };
  // venue_change 소식(§9 소비자): 실제 변화 + 논문 나이 7일+(백필 소음 게이트)만. seed는 부트스트랩 제외. 해만 채운 쓰기도 제외(isYearOnlyFill).
  if (before && input.source !== "seed" && paperOlderThan(before.createdAt, NEWS_MIN_PAPER_AGE_DAYS)) {
    const changed =
      before.venueId !== after.venueId ||
      (before.venueYear ?? null) !== after.venueYear ||
      (before.venueNote ?? null) !== after.venueNote;
    if (changed && !isYearOnlyFill(before, after)) {
      const [v] = await db.select({ shortName: venues.shortName }).from(venues).where(eq(venues.id, input.venueId));
      // 대체 라벨은 화면에 보이는 소식 제목이라 용어 "출처" 한 낱말(감사 B5 A98).
      const label = [v?.shortName ?? "출처", after.venueYear, after.venueNote].filter(Boolean).join(" ");
      await emitPaperEvent(db, {
        paperId,
        kind: "venue_change",
        title: `${before.title ?? "논문"} — ${label} 게재 확인`,
        detail: { fromVenueId: before.venueId, toVenueId: input.venueId, year: after.venueYear, note: after.venueNote, source: input.source },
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

/** 지정 전 상태(실린 해 물음 — 2026-11-19): 출처는 이미 있었고(기계 원천) 실린 해만 비어 있던 논문에 사람·LLM이 지정했다면, 해제는 출처를
 *  지우지 않고 그 상태로 되돌린다(출처 = venueId · 해 없음 · 비고 · 원천). 원천은 LLM이 덮을 수 있던 것(seed·s2·llm)만 — 실린 해 물음의 대상이
 *  그것뿐이다(src/ops/venue-awaiting.ts isYearlessVenueTarget). */
export type VenueRestore = { venueId: string; source: "seed" | "s2" | "llm"; note: string | null };
export const RESTORABLE_SOURCES: readonly VenueRestore["source"][] = ["seed", "s2", "llm"];

/** LLM 실린 해 물음의 답이 남긴 지정 전 상태(venue_check.yearFor + prior) — 없거나 원천이 되돌릴 수 없는 것이면 null. */
function llmRestoreOf(check: { yearFor?: string; prior?: { source: string | null; note: string | null } } | null): VenueRestore | null {
  const src = check?.prior?.source;
  if (!check?.yearFor || !src || !(RESTORABLE_SOURCES as readonly string[]).includes(src)) return null;
  return { venueId: check.yearFor, source: src as VenueRestore["source"], note: check.prior?.note ?? null };
}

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
 *  지정 전 상태로(VenueRestore — 실린 해 물음, 2026-11-19): 출처는 있었고 실린 해만 비었던 논문의 지정이면 null이 아니라 그 상태로 되돌린다 —
 *    llm 지정은 인입이 venue_check.yearFor·prior에 남긴 것을, user 지정은 opts.restore(인박스 카드가 그 논문의 지정 전 출처·원천·비고를 싣는다)를
 *    쓴다. 그 출처 행이 사라졌으면 null로 푼다(종전과 같다). 해만 채운 지정은 소식을 내지 않았으므로(isYearOnlyFill) 지울 소식이 없다.
 *  논문 UPDATE · 소식 DELETE · 카드 닫기 · 출처 DELETE는 한 트랜잭션이다(중간 실패로 반쯤 되돌린 상태를 남기지 않는다). */
export async function unassignVenueByUser(
  db: Db, paperId: string, opts: { createdVenueId?: string | null; restore?: VenueRestore | null; now?: Date } = {},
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
    let restore = byLlm ? llmRestoreOf(paper.venueCheck) : opts.restore ?? null;
    if (restore) {
      const [alive] = await tx.select({ id: venues.id }).from(venues).where(eq(venues.id, restore.venueId));
      if (!alive) restore = null; // 지정 전 출처가 사라졌다 — 종전처럼 null로 푼다
    }
    const rows = await tx
      .update(papers)
      .set({
        ...(restore
          ? { venueId: restore.venueId, venueYear: null, venueNote: restore.note, venueSource: restore.source }
          : { venueId: null, venueYear: null, venueNote: null, venueSource: null }),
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
