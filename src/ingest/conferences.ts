/** ai-conferences 조인(§9, 07-18) — 학회별 accepted 목록(HF ai-conferences 데이터셋)과 서재를
 * arxiv_id로 조인해 "ICLR 2025 · oral" 라벨을 만든다. 비용 재설계(§9): 정기 회차(conferences 잡 14일)는 목록 1 + sha ~10요청
 * (변경 감지만), 전량 스캔(학회당 rows 페이징 ~25요청)은 신규 학회·리비전 변경 시에만.
 * 실측 검증(07-18): CWC /conferences/ 10개(tier-a)·hub API sha·datasets-server /rows·/filter where.
 *
 * 목적(2026-10-04 정리): arXiv에만 있던 서재 논문이 학회에 채택되면 잡아서 출처를 붙인다. 그 일이 생기는 때는 채택 목록이
 * 새로 생기거나 바뀐 때뿐이라, 회차는 **바뀐 학회 전부**를 그 자리에서 읽고(학회당 약 1분 — 상한 없음) 그 밖에는 아무것도 묻지 않는다.
 * 전에는 ① 회차당 스캔 3개 상한(12개가 8주 밀림) ② 스캔 뒤 "출처 없는 최근 5편 × 전 학회 /filter 재조회"(목록이 그대로인 학회에
 * 매 회차 같은 답을 다시 물어 회차가 한 시간을 넘겼고, 그동안 데몬의 다른 잡이 전부 섰다)가 있었다 — 둘 다 걷었다.
 * 업로드 단건 조회(resolveVenueForPaper)가 실패해 놓친 논문은 출처 검증 잡(verify.venue — 출처 없는 논문의 첫 확인은 전부 한 번,
 * 재확인은 90일마다 발표 3년 이내 논문만·"출처 없음" 2회 연속이면 중단: src/ops/venue-awaiting.ts)이 받는다. */
import { and, eq, notInArray } from "drizzle-orm";
import { papers, conferenceSyncs, venues } from "@/db/schema";
import type { Db } from "@/db/client";
import { upsertVenue, applyVenue, venueSlug } from "./venues";
import { makeRateGate, retryDelayMs } from "./semantic-scholar";
import { arxivMonthDate } from "./arxiv-date";
import { emitPaperEvent } from "@/events/paper-events";

// ─── 타입 ───────────────────────────────────────────────────────────────────

export type ConferenceInfo = { slug: string; hfDataset: string; shortName: string; year: number; paperCount: number | null };
export type ConfRow = { arxivId: string; type: string | null }; // type: oral/spotlight/poster(ICLR·NeurIPS) — CVPR류는 null
export type ConfDeps = {
  list: () => Promise<ConferenceInfo[]>;
  sha: (hfDataset: string) => Promise<string | null>;
  /** rawCount = 필터 전 원시 행 수(07-18 리뷰) — 종료 판정은 반드시 이것으로.
   * 필터 후(rows) 길이로 판정하면 비-arXiv 행 100개 연속 페이지에서 조기 종료 후 sha까지
   * 기록돼 잔여분이 리비전 변경 전까지 무음 결손된다. */
  rowsPage: (hfDataset: string, offset: number, length: number) => Promise<{ rows: ConfRow[]; total: number; rawCount: number }>;
};
export type ConfReport = {
  conferences: number; scanned: string[]; deferred: number;
  matched: number; labeled: number; errors: string[];
};
const PAGE_LEN = 100;

// ─── 순수 매핑 ───────────────────────────────────────────────────────────────

/** CWC /conferences/ 응답 → ConferenceInfo[] (hf_url 없는 항목은 조인 불가라 제외). */
export function parseConferenceList(raw: any): ConferenceInfo[] {
  const out: ConferenceInfo[] = [];
  for (const r of raw?.results ?? []) {
    const hf = typeof r?.hf_url === "string" ? r.hf_url.replace(/^https?:\/\/huggingface\.co\/datasets\//, "") : null;
    if (typeof r?.slug !== "string" || !hf || typeof r?.short_name !== "string" || typeof r?.year !== "number") continue;
    out.push({
      slug: r.slug,
      hfDataset: hf,
      shortName: r.short_name,
      year: r.year,
      paperCount: typeof r.paper_count === "number" ? r.paper_count : null,
    });
  }
  return out;
}

/** datasets-server /rows·/filter 응답의 행 배열 → ConfRow[] (arxiv_id 없는 행 제외, type 소문자). */
export function toConfRows(rowsJson: any): ConfRow[] {
  const out: ConfRow[] = [];
  for (const r of rowsJson?.rows ?? []) {
    const arxivId = r?.row?.arxiv_id;
    if (typeof arxivId !== "string" || !arxivId) continue;
    const t = r.row?.type;
    out.push({ arxivId, type: typeof t === "string" && t ? t.toLowerCase() : null });
  }
  return out;
}

// ─── 수확 ───────────────────────────────────────────────────────────────────

/** 학회 라벨 수확 — 목록 최신화 → sha 비교 → 신규/변경 학회만 전량 스캔 → 서재 조인.
 * sha는 스캔 "성공" 시에만 기록(중간 실패 시 다음 주기에 재시도되도록).
 * maxScans = 한 회차 스캔 수 상한(운영 노브 — 기본 없음: 바뀐 학회는 그 회차에 전부 읽는다). 넘친 학회는 deferred로 이월. */
export async function harvestConferences(db: Db, deps: ConfDeps, opts?: { maxScans?: number }): Promise<ConfReport> {
  const report: ConfReport = { conferences: 0, scanned: [], deferred: 0, matched: 0, labeled: 0, errors: [] };
  const maxScans = opts?.maxScans ?? Number.POSITIVE_INFINITY;
  const list = await deps.list();
  report.conferences = list.length;
  const syncs = await db.select().from(conferenceSyncs);
  const syncOf = new Map(syncs.map((s) => [s.slug, s]));
  // 대조 대상 = arXiv 번호가 있고 사람이 출처를 정하지 않은 논문. 사람이 정한 출처는 어떤 자동 원천도 덮지 못하므로(applyVenue
  // 우선순위) 볼 이유가 없다. 이미 학회 라벨인 논문은 남긴다 — 이번 스캔에서 빠졌는지(철회)를 matchedIds로 가린다.
  const lib = await db.select({ id: papers.id, arxivId: papers.arxivId, venueSource: papers.venueSource }).from(papers);
  const byArxiv = new Map(lib.filter((p) => p.arxivId && p.venueSource !== "user").map((p) => [p.arxivId!, p.id]));

  for (const conf of list) {
    // 목록 메타 최신화(sha는 여기서 건드리지 않는다)
    await db
      .insert(conferenceSyncs)
      .values({ slug: conf.slug, hfDataset: conf.hfDataset, shortName: conf.shortName, year: conf.year, paperCount: conf.paperCount })
      .onConflictDoUpdate({
        target: conferenceSyncs.slug,
        set: { hfDataset: conf.hfDataset, shortName: conf.shortName, year: conf.year, paperCount: conf.paperCount },
      });
    let sha: string | null = null;
    try {
      sha = await deps.sha(conf.hfDataset);
    } catch (e) {
      report.errors.push(`${conf.slug} sha: ${String(e).slice(0, 100)}`);
      continue;
    }
    const prev = syncOf.get(conf.slug);
    if (sha && prev?.sha === sha) continue; // 변경 없음 — 스캔 생략(정기 회차 상시 경로)
    if (report.scanned.length >= maxScans) {
      report.deferred++; // 상한 초과 — 다음 주기로 이월(스캔 안 했으니 sha 미기록 → 재시도 보장)
      continue;
    }
    report.scanned.push(conf.slug);
    try {
      let offset = 0;
      let venueId: string | null = null;
      const matchedIds: string[] = [];
      for (;;) {
        const page = await deps.rowsPage(conf.hfDataset, offset, PAGE_LEN);
        for (const row of page.rows) {
          const pid = byArxiv.get(row.arxivId);
          if (!pid) continue;
          report.matched++;
          matchedIds.push(pid);
          venueId ??= await upsertVenue(db, {
            slug: venueSlug(conf.shortName),
            shortName: conf.shortName,
            fullName: conf.shortName, // 자리표시 — S2 publicationVenue가 slug 적중 시 정식명으로 보강
            kind: "conference",
          });
          if (await applyVenue(db, pid, { venueId, source: "conferences", year: conf.year, note: row.type })) report.labeled++;
        }
        offset += PAGE_LEN;
        // 종료 판정은 원시 행 수(rawCount) — 필터 후 길이는 비-arXiv 연속 페이지에서 조기 종료(07-18 리뷰).
        if (page.rawCount === 0 || offset >= page.total) break;
      }
      // 철회 스테일 해제(07-18 리뷰): 이 학회·연도 라벨인데 이번 완주 스캔에서 미적중 = 목록에서
      // 빠진 것 — add-only면 영구 잔존한다. 라벨 해제(원문 폴백 상태로 복귀).
      // applyVenue 단일 지점의 명시 예외(bulk — venues.ts 헤더 주석 참조). 철회도 변화 = 소식 방출.
      const [vrow] = await db.select({ id: venues.id }).from(venues).where(eq(venues.slug, venueSlug(conf.shortName)));
      if (vrow) {
        const staleWhere = and(
          eq(papers.venueId, vrow.id),
          eq(papers.venueYear, conf.year),
          eq(papers.venueSource, "conferences"),
          ...(matchedIds.length ? [notInArray(papers.id, matchedIds)] : []),
        );
        const staleRows = await db.select({ id: papers.id, title: papers.title }).from(papers).where(staleWhere);
        if (staleRows.length) {
          await db.update(papers).set({ venueId: null, venueYear: null, venueNote: null, venueSource: null }).where(staleWhere);
          for (const s of staleRows) {
            await emitPaperEvent(db, {
              paperId: s.id,
              kind: "venue_change",
              title: `${s.title ?? "논문"} — ${conf.shortName} ${conf.year} 라벨 해제(수락 목록 제외)`,
              detail: { clearedVenue: conf.shortName, year: conf.year },
            });
          }
        }
      }
      await db.update(conferenceSyncs).set({ sha, syncedAt: new Date() }).where(eq(conferenceSyncs.slug, conf.slug));
    } catch (e) {
      report.errors.push(`${conf.slug} scan: ${String(e).slice(0, 100)}`);
    }
  }

  return report;
}

/** 업로드 단건 조회의 시간 예산(ms) — 인입 워커는 한 번에 한 잡이라(instrumentation.ts) 이 조회가 길면 뒤 논문 전부가 기다린다.
 *  2026-10-19 실사고: 대화 포착으로 9편이 한꺼번에 들어왔는데 첫 편의 cwc 단계가 학회 24개 × /filter(HF datasets-server 응답이
 *  0.4초~31초·500 섞임, 재시도 5회·백오프)로 20분 넘게 붙잡아 나머지 8편이 fetch_pdf에서 섰다. 예산을 넘기면 남은 학회는 묻지 않는다 —
 *  놓친 논문은 출처 검증 잡(verify.venue)과 학회 라벨 회차(채택 목록 변경 시 전량 조인)가 받는다. */
export const VENUE_RESOLVE_BUDGET_MS = 60_000;

/** 업로드 시점 학회 후보 — arXiv ID 연도(YYMM)와 같은 해·다음 해 학회만(논문은 발표 전해~당해에 arXiv에 오른다). 구형 ID면 전부. */
export function venueCandidateSyncs<T extends { year: number }>(arxivId: string, syncs: readonly T[]): T[] {
  const month = arxivMonthDate(arxivId);
  if (!month) return [...syncs];
  const y = Number(month.slice(0, 4));
  return syncs.filter((s) => s.year === y || s.year === y + 1);
}

/** 업로드 단건(§9) — 후보 학회(venueCandidateSyncs)에 /filter 1건씩, 첫 적중에서 종료, 전체 VENUE_RESOLVE_BUDGET_MS 안에서만.
 *  filter는 재시도 없는 단건 조회(hfFilterArxivOnce)를 넣는다 — 재시도·백오프는 정기 회차의 것이다. */
export async function resolveVenueForPaper(
  db: Db,
  filter: (hfDataset: string, arxivId: string) => Promise<ConfRow | null>,
  paperId: string,
  opts: { budgetMs?: number; now?: () => number } = {},
): Promise<boolean> {
  const budgetMs = opts.budgetMs ?? VENUE_RESOLVE_BUDGET_MS;
  const now = opts.now ?? Date.now;
  const [p] = await db.select({ arxivId: papers.arxivId, venueSource: papers.venueSource }).from(papers).where(eq(papers.id, paperId));
  if (!p?.arxivId) return false;
  if (p.venueSource === "conferences" || p.venueSource === "user") return false; // 이미 확정(학회 라벨·사람 지정) — 전 학회 재조회 낭비 방지
  const syncs = venueCandidateSyncs(p.arxivId, await db.select().from(conferenceSyncs));
  const t0 = now();
  for (const s of syncs) {
    if (now() - t0 > budgetMs) return false; // 예산 소진 — 남은 학회는 묻지 않는다(머리 주석)
    let row: ConfRow | null = null;
    try {
      row = await filter(s.hfDataset, p.arxivId);
    } catch {
      continue; // 개별 실패는 다음 학회로 — 다음 회차 스캔이 안전망
    }
    if (!row) continue;
    const venueId = await upsertVenue(db, { slug: venueSlug(s.shortName), shortName: s.shortName, fullName: s.shortName, kind: "conference" });
    return applyVenue(db, paperId, { venueId, source: "conferences", year: s.year, note: row.type });
  }
  return false;
}

// ─── 실 fetch 구현(주입용) ────────────────────────────────────────────────────

const CWC_BASE = "https://paperswithcode.co/api/v1";
const DS_BASE = "https://datasets-server.huggingface.co";
const UA = { "user-agent": "paper-wiki/1.0 (personal library)" };
// datasets-server 실측(07-18): 무페이싱 연속 /rows는 첫 학회(~19페이지) 후 일괄 429 —
// 리포 관례(cwcGet)대로 게이트+백오프. 백필 250요청 × 1.2s ≈ 5분(1회성), 정기 회차 상시는 ~11요청.
const dsGate = makeRateGate(1200);
const DS_MAX_RETRIES = 5;
/** 요청 한 건의 시간 상한 — 응답 없는 연결이 회차(= 데몬 전체)를 붙잡지 않게. 넘기면 재시도 대상(5xx와 같은 취급). */
const DS_TIMEOUT_MS = 30_000;

/** 업로드 단건 조회의 요청 상한(ms) — 정기 회차의 30초가 아니라 짧게. 느린 답은 틀린 답이 아니라 "이번엔 모름"이다(안전망이 받는다). */
const DS_ONCE_TIMEOUT_MS = 10_000;

async function getJson(url: string, o: { maxRetries?: number; timeoutMs?: number } = {}): Promise<any> {
  const maxRetries = o.maxRetries ?? DS_MAX_RETRIES;
  const timeoutMs = o.timeoutMs ?? DS_TIMEOUT_MS;
  for (let attempt = 0; ; attempt++) {
    await dsGate();
    let res: Response;
    try {
      res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      // 시간 초과·연결 실패 — 재시도 여유가 있으면 물러났다 다시, 없으면 그 사유로 던진다(스캔이 errors에 적고 sha를 남기지 않는다).
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, retryDelayMs(attempt)));
        continue;
      }
      throw new Error(`fetch 실패 ${url.slice(0, 80)}: ${String(e).slice(0, 80)}`);
    }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
      // Retry-After가 오면 존중, 없으면 지수 백오프(S2 곡선 재사용)
      const ra = parseInt(res.headers.get("retry-after") ?? "", 10);
      await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? ra * 1000 : retryDelayMs(attempt)));
      continue;
    }
    throw new Error(`HTTP ${res.status} ${url.slice(0, 80)}`);
  }
}

export async function cwcConferenceList(): Promise<ConferenceInfo[]> {
  return parseConferenceList(await getJson(`${CWC_BASE}/conferences/?page_size=50`));
}

export async function hfDatasetSha(hfDataset: string): Promise<string | null> {
  const j = await getJson(`https://huggingface.co/api/datasets/${hfDataset}`);
  return typeof j?.sha === "string" ? j.sha : null;
}

export async function hfRowsPage(hfDataset: string, offset: number, length: number): Promise<{ rows: ConfRow[]; total: number; rawCount: number }> {
  const j = await getJson(
    `${DS_BASE}/rows?dataset=${encodeURIComponent(hfDataset)}&config=default&split=train&offset=${offset}&length=${length}`,
  );
  return {
    rows: toConfRows(j),
    total: typeof j?.num_rows_total === "number" ? j.num_rows_total : 0,
    rawCount: Array.isArray(j?.rows) ? j.rows.length : 0,
  };
}

export async function hfFilterArxiv(hfDataset: string, rawArxivId: string, o: { maxRetries?: number; timeoutMs?: number } = {}): Promise<ConfRow | null> {
  const arxivId = rawArxivId.replace(/v\d+$/, ""); // 데이터셋은 무버전 id — vN 접미 무음 미스 방지(07-18 리뷰)
  if (!/^[0-9]{4}\.[0-9]{4,5}$/.test(arxivId)) return null; // where 절 주입 방어 — arXiv ID 형식만
  const where = encodeURIComponent(`"arxiv_id"='${arxivId}'`);
  const j = await getJson(
    `${DS_BASE}/filter?dataset=${encodeURIComponent(hfDataset)}&config=default&split=train&where=${where}&limit=1`,
    o,
  );
  return toConfRows(j)[0] ?? null;
}

/** 업로드 단건용 /filter — 재시도 없음·DS_ONCE_TIMEOUT_MS(resolveVenueForPaper가 쓴다; 느리면 그 학회는 이번에 모른다). */
export function hfFilterArxivOnce(hfDataset: string, rawArxivId: string): Promise<ConfRow | null> {
  return hfFilterArxiv(hfDataset, rawArxivId, { maxRetries: 0, timeoutMs: DS_ONCE_TIMEOUT_MS });
}
