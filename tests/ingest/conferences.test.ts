/** ai-conferences 조인(§9) — 목록 파싱·행 매핑·sha 변경 감지·스캔 상한·업로드 단건. */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import {
  parseConferenceList, toConfRows, harvestConferences, resolveVenueForPaper, venueCandidateSyncs, VENUE_RESOLVE_BUDGET_MS, type ConfDeps,
} from "@/ingest/conferences";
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
        ? { rows: [{ arxivId: "2501.11111", type: "oral" }, { arxivId: "9999.99999", type: "poster" }], total: 2, rawCount: 2 }
        : { rows: [{ arxivId: "2502.22222", type: null }], total: 1, rawCount: 1 };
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

  it("기본은 상한 없음 — 바뀐 학회를 그 회차에 전부 읽는다(10-04: 상한 3이 12개를 8주 밀리게 했다)", async () => {
    const db = await createTestDb();
    const many = Array.from({ length: 7 }, (_, i) => ({
      slug: `conf-${i}`, hfDataset: `ai-conferences/C${i}`, shortName: `C${i}`, year: 2026, paperCount: 0,
    }));
    const deps = mkDeps({ list: async () => many, rowsPage: async () => ({ rows: [], total: 0, rawCount: 0 }) });
    const r = await harvestConferences(db, deps);
    expect(r.scanned).toHaveLength(7);
    expect(r.deferred).toBe(0);
    expect((await db.select().from(conferenceSyncs)).every((s) => s.sha != null)).toBe(true);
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

describe("07-18 리뷰 회귀 — 페이징·철회·재시도", () => {
  it("비-arXiv 100행 페이지(필터 후 0행)에서도 스캔이 계속된다 — rawCount 종료 판정", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "Late match", status: "ready", arxivId: "2501.11111" });
    const deps = mkDeps({
      list: async () => [{ slug: "cvpr-2025", hfDataset: "ai-conferences/CVPR2025", shortName: "CVPR", year: 2025, paperCount: 150 }],
      rowsPage: async (_ds, offset) =>
        offset === 0
          ? { rows: [], total: 150, rawCount: 100 } // 비-arXiv 게재작 100행 — 구현 v1은 여기서 조기 break
          : { rows: [{ arxivId: "2501.11111", type: null }], total: 150, rawCount: 50 },
    });
    const r = await harvestConferences(db, deps);
    expect(r.matched).toBe(1); // 두 번째 페이지의 매치를 놓치지 않는다
  });

  it("철회 스테일 해제 — 리스캔에서 빠진 논문의 라벨을 걷는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "Later retracted", status: "ready", arxivId: "2501.11111" });
    const first = mkDeps({
      list: async () => [{ slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025, paperCount: 1 }],
    });
    await harvestConferences(db, first);
    expect((await db.select().from(papers).where(eq(papers.id, A)))[0].venueSource).toBe("conferences");
    // 리비전 변경 + 목록에서 A 소멸
    const second = mkDeps({
      list: async () => [{ slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025, paperCount: 0 }],
      sha: async () => "sha-changed",
      rowsPage: async () => ({ rows: [], total: 0, rawCount: 0 }),
    });
    await harvestConferences(db, second);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).toBeNull(); // 라벨 해제 — 원문 폴백 상태로 복귀
    expect(p.venueSource).toBeNull();
  });

  it("스캔 밖에서는 아무것도 묻지 않는다 — 출처 없는 논문의 전 학회 재조회 단계가 없다(10-04: 회차가 한 시간을 넘긴 원인)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: B, title: "Missed at upload", status: "ready", arxivId: "2502.22222" });
    const deps = mkDeps();
    await harvestConferences(db, deps);        // 첫 회차 — 두 학회 스캔
    const again = mkDeps();
    const r = await harvestConferences(db, again); // sha 동일 — 요청은 sha 확인뿐
    expect(r.scanned).toEqual([]);
    expect(again.rowsCalls).toEqual([]);
    expect(Object.keys(again)).not.toContain("filter");
    expect(r).not.toHaveProperty("retried");
  });

  it("사람이 출처를 정한 논문은 대조 대상이 아니다 — 채택 목록에 있어도 세지 않고 건드리지 않는다", async () => {
    const db = await createTestDb();
    const [v] = await db.insert(venues).values({ slug: "tmlr", shortName: "TMLR", fullName: "TMLR", kind: "journal" }).returning();
    await db.insert(papers).values({ id: A, title: "User decided", status: "ready", arxivId: "2501.11111", venueId: v.id, venueSource: "user" });
    const r = await harvestConferences(db, mkDeps());
    expect(r.matched).toBe(0);
    const [p] = await db.select().from(papers).where(eq(papers.id, A));
    expect(p.venueId).toBe(v.id);
    expect(p.venueSource).toBe("user");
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
  it("후보 학회 = arXiv 연도와 다음 해만(2026-10-19 — 24개 전부 묻던 것이 인입 워커를 20분 붙잡았다) · 구형 ID는 전부", () => {
    const syncs = [{ year: 2024 }, { year: 2025 }, { year: 2026 }, { year: 2027 }];
    expect(venueCandidateSyncs("2501.11111", syncs).map((s) => s.year)).toEqual([2025, 2026]);
    expect(venueCandidateSyncs("2612.00001", syncs).map((s) => s.year)).toEqual([2026, 2027]);
    expect(venueCandidateSyncs("hep-th/9901001", syncs)).toHaveLength(4);
  });
  it("동기화된 학회 중 연도 밖은 /filter를 묻지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "New", status: "ready", arxivId: "2501.11111" });
    await db.insert(conferenceSyncs).values([
      { slug: "cvpr-2024", hfDataset: "ai-conferences/CVPR2024", shortName: "CVPR", year: 2024 },
      { slug: "iclr-2025", hfDataset: "ai-conferences/ICLR2025", shortName: "ICLR", year: 2025 },
      { slug: "icml-2026", hfDataset: "ai-conferences/ICML2026", shortName: "ICML", year: 2026 },
    ]);
    const asked: string[] = [];
    expect(await resolveVenueForPaper(db, async (ds) => { asked.push(ds); return null; }, A)).toBe(false);
    expect(asked).toEqual(["ai-conferences/ICLR2025", "ai-conferences/ICML2026"]);
  });
  it("시간 예산을 넘기면 남은 학회는 묻지 않는다(기본 예산 60초 — 워커가 직렬이라 뒤 논문이 기다린다)", async () => {
    expect(VENUE_RESOLVE_BUDGET_MS).toBe(60_000);
    const db = await createTestDb();
    await db.insert(papers).values({ id: A, title: "New", status: "ready", arxivId: "2501.11111" });
    await db.insert(conferenceSyncs).values([
      { slug: "iclr-2025", hfDataset: "ds-1", shortName: "ICLR", year: 2025 },
      { slug: "neurips-2025", hfDataset: "ds-2", shortName: "NeurIPS", year: 2025 },
      { slug: "icml-2026", hfDataset: "ds-3", shortName: "ICML", year: 2026 },
    ]);
    let clock = 0;
    const asked: string[] = [];
    const slowFilter = async (ds: string) => { asked.push(ds); clock += 700; return null; }; // 학회마다 700ms 걸린 셈
    expect(await resolveVenueForPaper(db, slowFilter, A, { budgetMs: 1000, now: () => clock })).toBe(false);
    expect(asked).toEqual(["ds-1", "ds-2"]); // 둘째 뒤 1400 > 1000 — 셋째는 묻지 않는다
  });
});
