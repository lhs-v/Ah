/** ai-conferences 조인(§9) — 목록 파싱·행 매핑·sha 변경 감지·스캔 상한·업로드 단건. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { parseConferenceList, toConfRows, harvestConferences, resolveVenueForPaper, type ConfDeps } from "@/ingest/conferences";
import { papers, venues, conferenceSyncs } from "@/db/schema";
import { eq } from "drizzle-orm";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

describe("순수 매핑", () => {
  it("parseConferenceList — CWC 실측 형태(hf_url → 데이터셋 id)", () => {
    const raw = { results: [
      { slug: "iclr-2025", short_name: "ICLR", year: 2025, paper_count: 2520, hf_url: "https://huggingface.co/datasets/ai-conferences/ICLR2025" },
      { slug: "broken", short_name: "X", year: 2025, hf_url: null }, // hf 없음 — 제외
    ] };
    const list = parseConferenceList(raw);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025 });
  });
  it("toConfRows — datasets-server rows 형태·type 소문자·arxiv 없는 행 제외", () => {
    const rows = toConfRows({ rows: [
      { row: { arxiv_id: "2501.12948", type: "Oral" } },
      { row: { arxiv_id: "", type: "poster" } },
      { row: { arxiv_id: "2402.00001" } },
    ] });
    expect(rows).toEqual([
      { arxivId: "2501.12948", type: "oral" },
      { arxivId: "2402.00001", type: null },
    ]);
  });
});

function mkDeps(over?: Partial<ConfDeps>): ConfDeps & { shaCalls: string[]; rowsCalls: string[] } {
  const shaCalls: string[] = [];
  const rowsCalls: string[] = [];
  return {
    shaCalls, rowsCalls,
    list: async () => [
      { slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025, paperCount: 2 },
      { slug: "cvpr-2025", hfDataset: "ai-conferences/CVPR2025", shortName: "CVPR", year: 2025, paperCount: 1 },
    ],
    sha: async (ds) => { shaCalls.push(ds); return `sha-${ds}`; },
    rowsPage: async (ds) => {
      rowsCalls.push(ds);
      return ds.includes("ICLR")
        ? { rows: [{ arxivId: "2501.11111", type: "oral" }, { arxivId: "9999.99999", type: "poster" }], total: 2 }
        : { rows: [{ arxivId: "2502.22222", type: null }], total: 1 };
    },
    ...over,
  };
}

describe("harvestConferences", () => {
  it("첫 실행(백필): 전 학회 스캔 → 서재 조인 → 라벨·venue·sha 기록", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "In ICLR", status: "ready", arxivId: "2501.11111" },
      { id: B, title: "In CVPR", status: "ready", arxivId: "2502.22222" },
    ]);
    const deps = mkDeps();
    const r = await harvestConferences(db, deps);
    expect(r.scanned).toEqual(["iclr-2025", "cvpr-2025"]);
    expect(r.matched).toBe(2);
    expect(r.labeled).toBe(2);
    const [pa] = await db.select().from(papers).where(eq(papers.id, A));
    expect(pa.venueYear).toBe(2025);
    expect(pa.venueNote).toBe("oral");
    expect(pa.venueSource).toBe("conferences");
    const [v] = await db.select().from(venues).where(eq(venues.slug, "iclr"));
    expect(v.shortName).toBe("ICLR");
    const syncs = await db.select().from(conferenceSyncs);
    expect(syncs.every((s) => s.sha?.startsWith("sha-"))).toBe(true);
  });

  it("2회차: sha 동일 → 스캔 0(변경 감지만)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "In ICLR", status: "ready", arxivId: "2501.11111" });
    const deps = mkDeps();
    await harvestConferences(db, deps);
    const deps2 = mkDeps();
    const r2 = await harvestConferences(db, deps2);
    expect(r2.scanned).toEqual([]);
    expect(deps2.rowsCalls).toEqual([]); // rows 요청 자체가 없다 — 주간 11요청 설계의 근거
  });

  it("maxScans 상한 초과분은 이월(deferred) — sha 미기록이라 다음 주기 재시도", async () => {
    const db = await createTestDb();
    const deps = mkDeps();
    const r = await harvestConferences(db, deps, { maxScans: 1 });
    expect(r.scanned).toHaveLength(1);
    expect(r.deferred).toBe(1);
    const [cvpr] = await db.select().from(conferenceSyncs).where(eq(conferenceSyncs.slug, "cvpr-2025"));
    expect(cvpr.sha).toBeNull(); // 미스캔 — 재시도 보장
  });
});

describe("resolveVenueForPaper — 업로드 단건", () => {
  it("동기화된 학회들에 /filter — 적중 시 라벨", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "New", status: "ready", arxivId: "2501.11111" });
    await db.insert(conferenceSyncs).values({ slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025 });
    const ok = await resolveVenueForPaper(db, async (_ds, id) => (id === "2501.11111" ? { arxivId: id, type: "spotlight" } : null), A);
    expect(ok).toBe(true);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueNote).toBe("spotlight");
    expect(p.venueYear).toBe(2025);
  });
  it("arxivId 없으면 false", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: B, title: "No arxiv", status: "ready" });
    expect(await resolveVenueForPaper(db, async () => null, B)).toBe(false);
  });
});
