/** ai-conferences 조인(§9, 07-18) — 학회별 accepted 목록(HF ai-conferences 데이터셋)과 서재를
 * arxiv_id로 조인해 "ICLR 2025 · oral" 라벨을 만든다. 비용 재설계(§9): 주간은 목록 1 + sha ~10요청
 * (변경 감지만), 전량 스캔(학회당 rows 페이징 ~25요청)은 신규 학회·리비전 변경 시에만.
 * 실측 검증(07-18): CWC /conferences/ 10개(tier-a)·hub API sha·datasets-server /rows·/filter where. */
import { eq } from "drizzle-orm";
import { papers, conferenceSyncs } from "@/db/schema";
import type { Db } from "@/db/client";
import { upsertVenue, applyVenue, venueSlug } from "./venues";
import { makeRateGate, retryDelayMs } from "./semantic-scholar";

// ─── 타입 ───────────────────────────────────────────────────────────────────

export type ConferenceInfo = { slug: string; hfDataset: string; shortName: string; year: number; paperCount: number | null };
export type ConfRow = { arxivId: string; type: string | null }; // type: oral/spotlight/poster(ICLR·NeurIPS) — CVPR류는 null
export type ConfDeps = {
  list: () => Promise<ConferenceInfo[]>;
  sha: (hfDataset: string) => Promise<string | null>;
  rowsPage: (hfDataset: string, offset: number, length: number) => Promise<{ rows: ConfRow[]; total: number }>;
};
export type ConfReport = { conferences: number; scanned: string[]; deferred: number; matched: number; labeled: number; errors: string[] };

/** 주간 1회당 전량 스캔 상한 — datasets-server 예의(첫 백필은 수동 POST가 99로 호출해 1회 완주). */
export const DEFAULT_MAX_SCANS = 3;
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
 * sha는 스캔 "성공" 시에만 기록(중간 실패 시 다음 주기에 재시도되도록). */
export async function harvestConferences(db: Db, deps: ConfDeps, opts?: { maxScans?: number }): Promise<ConfReport> {
  const report: ConfReport = { conferences: 0, scanned: [], deferred: 0, matched: 0, labeled: 0, errors: [] };
  const maxScans = opts?.maxScans ?? DEFAULT_MAX_SCANS;
  const list = await deps.list();
  report.conferences = list.length;
  const syncs = await db.select().from(conferenceSyncs);
  const syncOf = new Map(syncs.map((s) => [s.slug, s]));
  const lib = await db.select({ id: papers.id, arxivId: papers.arxivId }).from(papers);
  const byArxiv = new Map(lib.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id]));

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
    if (sha && prev?.sha === sha) continue; // 변경 없음 — 스캔 생략(주간 상시 경로)
    if (report.scanned.length >= maxScans) {
      report.deferred++; // 상한 초과 — 다음 주기로 이월(스캔 안 했으니 sha 미기록 → 재시도 보장)
      continue;
    }
    report.scanned.push(conf.slug);
    try {
      let offset = 0;
      let venueId: string | null = null;
      for (;;) {
        const page = await deps.rowsPage(conf.hfDataset, offset, PAGE_LEN);
        for (const row of page.rows) {
          const pid = byArxiv.get(row.arxivId);
          if (!pid) continue;
          report.matched++;
          venueId ??= await upsertVenue(db, {
            slug: venueSlug(conf.shortName),
            shortName: conf.shortName,
            fullName: conf.shortName, // 자리표시 — S2 publicationVenue가 slug 적중 시 정식명으로 보강
            kind: "conference",
          });
          if (await applyVenue(db, pid, { venueId, source: "conferences", year: conf.year, note: row.type })) report.labeled++;
        }
        offset += PAGE_LEN;
        if (page.rows.length === 0 || offset >= page.total) break;
      }
      await db.update(conferenceSyncs).set({ sha, syncedAt: new Date() }).where(eq(conferenceSyncs.slug, conf.slug));
    } catch (e) {
      report.errors.push(`${conf.slug} scan: ${String(e).slice(0, 100)}`);
    }
  }
  return report;
}

/** 업로드 단건(§9) — 동기화된 학회들에 /filter 1건씩(~10요청). 첫 적중에서 종료. */
export async function resolveVenueForPaper(
  db: Db,
  filter: (hfDataset: string, arxivId: string) => Promise<ConfRow | null>,
  paperId: string,
): Promise<boolean> {
  const [p] = await db.select({ arxivId: papers.arxivId }).from(papers).where(eq(papers.id, paperId));
  if (!p?.arxivId) return false;
  const syncs = await db.select().from(conferenceSyncs);
  for (const s of syncs) {
    let row: ConfRow | null = null;
    try {
      row = await filter(s.hfDataset, p.arxivId);
    } catch {
      continue; // 개별 실패는 다음 학회로 — 주간 스캔이 안전망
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
// 리포 관례(cwcGet)대로 게이트+백오프. 백필 250요청 × 1.2s ≈ 5분(1회성), 주간 상시는 ~11요청.
const dsGate = makeRateGate(1200);
const DS_MAX_RETRIES = 5;

async function getJson(url: string): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    await dsGate();
    const res = await fetch(url, { headers: UA });
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt < DS_MAX_RETRIES) {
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

export async function hfRowsPage(hfDataset: string, offset: number, length: number): Promise<{ rows: ConfRow[]; total: number }> {
  const j = await getJson(
    `${DS_BASE}/rows?dataset=${encodeURIComponent(hfDataset)}&config=default&split=train&offset=${offset}&length=${length}`,
  );
  return { rows: toConfRows(j), total: typeof j?.num_rows_total === "number" ? j.num_rows_total : 0 };
}

export async function hfFilterArxiv(hfDataset: string, arxivId: string): Promise<ConfRow | null> {
  if (!/^[0-9]{4}\.[0-9]{4,5}(v[0-9]+)?$/.test(arxivId)) return null; // where 절 주입 방어 — arXiv ID 형식만
  const where = encodeURIComponent(`"arxiv_id"='${arxivId}'`);
  const j = await getJson(
    `${DS_BASE}/filter?dataset=${encodeURIComponent(hfDataset)}&config=default&split=train&where=${where}&limit=1`,
  );
  return toConfRows(j)[0] ?? null;
}
