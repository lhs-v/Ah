/**
 * 실린 해 백필(2026-11-19 — 한 번, 코디네이터가 돌린다 · CLI scripts/fill-venue-years.ts) — 출처는 있는데 실린 해(venue_year)가 없는 논문에
 * s2 잡과 같은 S2 조회(deps.paper = s2ById — 같은 관문·재시도, src/jobs/runners/harvest.ts s2HarvestDeps와 같은 원천 · deps.batch가 있으면
 * 먼저 묶음 조회 s2PaperMetaBatch — 같은 칸·같은 해석으로 한 번에 받고, 못 받은 논문만 한 편씩)를 한 번씩 하고,
 * 쓰기는 **applyS2Venue 한 관문**(DBLP 키 → 실린 해: src/ingest/venues.ts dblpVenueYear — 같은 출처·그럴듯한 해만)으로 한다. 이 모듈은 대상
 * 고르기·셈·출력 재료만 쥔다 — 규칙을 다시 쓰지 않는다.
 *
 * 셈(apply = false, 기본)은 쓰기 0: S2 응답의 publicationVenue가 고를 출처(findVenueForS2 — upsertVenueFromS2와 같은 찾기 순서, 만들지 않는다)를
 * 지금 이어진 출처와 견주고, 같으면 dblpVenueYear로 까닭을 센다. 갈래(FillClass):
 *   fill 실린 해를 채운다 · corr CoRR 키뿐(arXiv 전용 표기 — 해를 말하지 않는다) · none DBLP 키 없음 · other 학회·저널 키가 아님(책·시리즈·꼬리에
 *   해 없음) · mismatch 키의 학회·저널이 이어진 출처와 다름 · implausible 해가 arXiv 달에서 그럴듯한 범위 밖 · moved S2가 지금 다른 출처를 준다 ·
 *   noVenue S2가 지금 출처를 주지 않는다(arXiv.org류 포함) · missing S2가 이 논문을 모른다(404) · noS2 S2 id·arXiv id가 없다 ·
 *   held 더 강한 원천(llm·conferences·user)이 쥐고 있다 — s2가 쓰지 못하니 S2를 부르지도 않는다(쿼터를 아낀다) · failed 조회 실패(429·5xx·네트워크).
 * 적용(apply = true)은 fill 갈래만 applyS2Venue를 부른다 — 이름 그대로 "실린 해 채우기"다. 출처가 바뀌는 논문(moved)은 s2 잡이 제 주기(10일)에
 * 같은 관문으로 받는다(백필이 출처를 바꾸지 않는다). 해만 채운 쓰기는 소식을 내지 않는다(applyVenue isYearOnlyFill).
 * 대상 = venue_id 있음 ∧ venue_year 없음(지도 멤버십과 무관 — 실린 해는 사실이다), 수집 순 → id. limit = 앞에서 몇 편(held도 센다 — 부르지 않을 뿐).
 * shouldStop(429 회로·Ctrl-C)이 서면 남은 논문은 셈에 넣지 않고 stopped = true.
 */
import { and, asc, isNotNull, isNull, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, venues } from "@/db/schema";
import { S2_BATCH_MAX, type PaperMeta } from "./semantic-scholar";
import { applyS2Venue, dblpVenueYear, findVenueForS2, VENUE_SOURCE_PRIORITY, type DblpNoYear, type VenueSource } from "./venues";

export type FillClass = "fill" | DblpNoYear | "moved" | "noVenue" | "missing" | "noS2" | "held" | "failed";
export const FILL_CLASSES: readonly FillClass[] = [
  "fill", "corr", "none", "other", "mismatch", "implausible", "moved", "noVenue", "missing", "noS2", "held", "failed",
];
/** 출력 이름(CLI) — 갈래마다 한 줄. */
export const FILL_CLASS_LABEL: Record<FillClass, string> = {
  fill: "실린 해를 채움(DBLP 학회·저널 키)",
  corr: "CoRR 키뿐(arXiv 전용 표기 — 해를 말하지 않음)",
  none: "DBLP 키 없음",
  other: "학회·저널 키가 아님(책·시리즈·꼬리에 해 없음)",
  mismatch: "키의 학회·저널이 이어진 출처와 다름",
  implausible: "해가 arXiv 달의 반년 전 ~ 두 해 뒤 밖",
  moved: "S2가 지금 다른 출처를 줌(s2 잡이 제 주기에 받는다)",
  noVenue: "S2가 지금 출처를 주지 않음",
  missing: "S2가 모르는 논문(404)",
  noS2: "S2 id·arXiv id 없음",
  held: "더 강한 원천이 쥠(LLM·학회 목록·사람 — S2 조회 안 함)",
  failed: "조회 실패(429·5xx·네트워크)",
};

export type FillDeps = {
  /** /paper/{s2Id}?fields=FIELDS — s2 잡과 같은 원천(s2ById). */
  paper: (s2Id: string) => Promise<PaperMeta | null>;
  /** /paper/arXiv:{id} — S2 id가 없는 논문(s2ByArxivId). */
  byArxivId: (arxivId: string) => Promise<PaperMeta | null>;
  /** 묶음 조회(s2PaperMetaBatch — 같은 칸·같은 해석) — 있으면 고른 논문을 S2_BATCH_MAX씩 먼저 한 번에 받고, 받은 논문은 한 편씩 부르지
   *  않는다(2026-11-19 첫 적용: 한 편씩은 S2 429 회로가 12편째에 멈췄고, 다시 돌리면 수집 순 앞쪽 CoRR 논문부터 또 물었다). 키 = S2 id,
   *  없으면 "arXiv:" + arXiv id. 묶음이 던지면(429 상한·이상한 응답) 그 묶음의 논문은 한 편씩(paper·byArxivId)으로 돌아간다. */
  batch?: (keys: string[]) => Promise<Map<string, PaperMeta | null>>;
  /** 남은 논문을 멈출까(S2 429 회로·종료 신호) — 논문 사이마다 묻는다. */
  shouldStop?: () => boolean;
  /** S2를 부른 논문 사이 쉬는 시간 — 운영은 s2 잡과 같은 S2_PACE_MS(1100) · 테스트 0. */
  paceMs?: number;
};

export type FillExample = { paperId: string; title: string; arxivId: string | null; venue: string; dblpKey: string | null; year: number | null; note?: string };
export type VenueYearFillReport = {
  apply: boolean;
  /** 출처는 있는데 실린 해가 없는 논문 전부(이번 limit과 무관). */
  targets: number;
  /** 이번에 본 논문 수. */
  seen: number;
  counts: Record<FillClass, number>;
  /** 갈래마다 앞 EXAMPLES_PER_CLASS편. */
  examples: Record<FillClass, FillExample[]>;
  /** apply일 때 실제로 실린 해가 들어간 수(쓰기 뒤 다시 읽어 센다). */
  filled: number;
  stopped: boolean;
};

export const EXAMPLES_PER_CLASS = 5;

const emptyBy = <T>(f: () => T): Record<FillClass, T> =>
  Object.fromEntries(FILL_CLASSES.map((c) => [c, f()])) as Record<FillClass, T>;

export async function fillVenueYears(
  db: Db, deps: FillDeps, opts: { apply?: boolean; limit?: number | null } = {},
): Promise<VenueYearFillReport> {
  const apply = opts.apply === true;
  const rows = await db
    .select({
      id: papers.id, title: papers.title, s2Id: papers.s2Id, arxivId: papers.arxivId, publicationDate: papers.publicationDate,
      venueId: papers.venueId, venueSource: papers.venueSource, slug: venues.slug,
    })
    .from(papers)
    .innerJoin(venues, eq(venues.id, papers.venueId))
    .where(and(isNotNull(papers.venueId), isNull(papers.venueYear)))
    .orderBy(asc(papers.createdAt), asc(papers.id));
  const report: VenueYearFillReport = {
    apply, targets: rows.length, seen: 0, counts: emptyBy(() => 0), examples: emptyBy((): FillExample[] => []), filled: 0, stopped: false,
  };
  const picked = opts.limit != null ? rows.slice(0, Math.max(0, opts.limit)) : rows;
  const note = (c: FillClass, ex: FillExample) => {
    report.counts[c] += 1;
    if (report.examples[c].length < EXAMPLES_PER_CLASS) report.examples[c].push(ex);
  };
  // s2가 쓰지 못하는 논문(더 강한 원천)은 부르지 않는다 — applyVenue 게이트와 같은 비교.
  const held = (r: { venueSource: string | null }) => (VENUE_SOURCE_PRIORITY[r.venueSource as VenueSource] ?? 0) > VENUE_SOURCE_PRIORITY.s2;
  const keyOf = (r: { s2Id: string | null; arxivId: string | null }) => r.s2Id ?? (r.arxivId ? `arXiv:${r.arxivId}` : null);
  const prefetched = new Map<string, PaperMeta | null>();
  if (deps.batch) {
    const keys = picked.filter((r) => !held(r)).map(keyOf).filter((k): k is string => k != null);
    for (let i = 0; i < keys.length && !deps.shouldStop?.(); i += S2_BATCH_MAX) {
      try {
        for (const [k, m] of await deps.batch(keys.slice(i, i + S2_BATCH_MAX))) prefetched.set(k, m);
      } catch {
        // 이 묶음의 논문은 아래에서 한 편씩 부른다(같은 칸·같은 해석).
      }
    }
  }
  for (const r of picked) {
    if (deps.shouldStop?.()) { report.stopped = true; break; }
    report.seen += 1;
    const base = { paperId: r.id, title: (r.title ?? "(제목 없음)").slice(0, 60), arxivId: r.arxivId, venue: r.slug, dblpKey: null, year: null };
    if (held(r)) { note("held", { ...base, note: r.venueSource ?? undefined }); continue; }
    if (!r.s2Id && !r.arxivId) { note("noS2", base); continue; }
    const key = keyOf(r)!;
    const fromBatch = prefetched.has(key);
    let meta: PaperMeta | null;
    try {
      meta = fromBatch ? (prefetched.get(key) ?? null) : r.s2Id ? await deps.paper(r.s2Id) : await deps.byArxivId(r.arxivId!);
    } catch (e) {
      note("failed", { ...base, note: String(e).slice(0, 120) });
      if (deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
      continue;
    }
    if (deps.paceMs && !fromBatch) await new Promise((r) => setTimeout(r, deps.paceMs));
    if (!meta) { note("missing", base); continue; }
    const facts = { publicationVenue: meta.publicationVenue, dblpKey: meta.dblpKey, arxivId: meta.arxivId ?? r.arxivId, publicationDate: meta.publicationDate ?? r.publicationDate };
    const ex = { ...base, dblpKey: meta.dblpKey ?? null };
    const found = facts.publicationVenue ? await findVenueForS2(db, facts.publicationVenue) : null;
    if (!found) { note("noVenue", ex); continue; }
    if (found.id !== r.venueId) { note("moved", { ...ex, note: `S2 출처 ${found.slug}` }); continue; }
    const y = dblpVenueYear(facts.dblpKey, { slug: found.slug }, facts);
    if (y.year == null) { note(y.why, ex); continue; }
    note("fill", { ...ex, year: y.year });
    if (apply) {
      await applyS2Venue(db, r.id, facts);
      const [after] = await db.select({ venueYear: papers.venueYear }).from(papers).where(eq(papers.id, r.id));
      if (after?.venueYear != null) report.filled += 1;
    }
  }
  return report;
}
