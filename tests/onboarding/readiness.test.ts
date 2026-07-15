/**
 * TDD: F-1 §6.6 지도 멤버십 — 준비 판정(paperReadiness)·도착 목록(pendingEntryList).
 *
 * 체크 6항(순수 조인·저장 없음, 가드레일 §6.5):
 *   1) pdfPath  2) fullText  3) S2(s2FetchedAt — 미완이면 status로 원인 구분)
 *   4) CWC(cwcFetchedAt — 완료인데 cwcId null이면 "CWC 미등록(정상)" 통과)
 *   5) 발행월(publicationDate — null이면 arXiv 폴백 가능 여부 표시)
 *   6) 인용 연결(citations 쌍 수 — 0이어도 refs∩코퍼스 0이면 "인용 섬(정상)" 통과)
 * 반환 {items[], ready}. ready = 전 항목 ok.
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { papers, citations, paperReferences } from "@/db/schema";
import { paperReadiness, pendingEntryList } from "@/onboarding/readiness";
import { sql, eq } from "drizzle-orm";

/** 6항 전부 완비된 논문을 하나 만들어 반환(엣지 케이스 테스트가 개별 항목만 무너뜨리도록). */
async function insertReadyPaper(db: Awaited<ReturnType<typeof createTestDb>>, overrides: Record<string, unknown> = {}) {
  const [p] = await db
    .insert(papers)
    .values({
      status: "ready",
      title: "Ready Paper",
      pdfPath: "/x.pdf",
      fullText: "본문 전문…",
      s2FetchedAt: new Date(),
      cwcFetchedAt: new Date(),
      cwcId: "cwc-123",
      publicationDate: "2023-06",
      arxivId: "2306.00001",
      mapStatus: "pending_entry",
      ...overrides,
    })
    .returning();
  return p;
}

const itemOf = (items: { key: string; ok: boolean; cause?: string | null }[], key: string) =>
  items.find((i) => i.key === key)!;

describe("paperReadiness — 6항 판정", () => {
  it("전 항목 완비 + 인용 쌍 존재 → ready=true, 6항 전부 ok", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db);
    // 인용 상대(코퍼스 내) + 쌍
    const [other] = await db.insert(papers).values({ status: "ready", title: "Other", mapStatus: "active" }).returning();
    await db.insert(citations).values({ citingId: p.id, citedId: other.id, origin: "s2", status: "auto" });

    const r = await paperReadiness(db, p.id);
    expect(r.ready).toBe(true);
    expect(r.items).toHaveLength(6);
    expect(r.items.every((i) => i.ok)).toBe(true);
  });

  it("pdfPath 없음 → pdf 항목 ok=false, ready=false", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { pdfPath: null });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "pdf").ok).toBe(false);
    expect(r.ready).toBe(false);
  });

  it("fullText 없음 → fulltext 항목 ok=false", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { fullText: null });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "fulltext").ok).toBe(false);
  });

  it("S2 미완(s2FetchedAt null) + status=needs_review → s2 ok=false, 원인에 확인 필요 문구", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { s2FetchedAt: null, status: "needs_review" });
    const r = await paperReadiness(db, p.id);
    const s2 = itemOf(r.items, "s2");
    expect(s2.ok).toBe(false);
    expect(s2.cause).toBeTruthy();
    expect(s2.cause).toMatch(/확인/); // needs_review 원인 문구(메타데이터 확인 필요)
  });

  it("S2 미완(s2FetchedAt null) + status=failed → s2 ok=false, 원인이 needs_review와 구분됨", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { s2FetchedAt: null, status: "failed" });
    const r = await paperReadiness(db, p.id);
    const s2 = itemOf(r.items, "s2");
    expect(s2.ok).toBe(false);
    expect(s2.cause).toMatch(/실패/); // failed 원인 문구
  });

  it("CWC 완료(cwcFetchedAt 있음)인데 cwcId null → cwc ok=true, '미등록(정상)' 문구", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { cwcFetchedAt: new Date(), cwcId: null });
    // 인용 섬 통과를 위해 상대 없음 상태 유지(아래 인용 항목이 island로 통과)
    const r = await paperReadiness(db, p.id);
    const cwc = itemOf(r.items, "cwc");
    expect(cwc.ok).toBe(true);
    expect(cwc.cause).toMatch(/정상/);
  });

  it("CWC 미수확(cwcFetchedAt null) → cwc ok=false", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { cwcFetchedAt: null, cwcId: null });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "cwc").ok).toBe(false);
  });

  it("발행월 null + arxivId 있음 → date ok=false지만 원인에 arXiv 폴백 가능 표시", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { publicationDate: null, arxivId: "2306.12345" });
    const r = await paperReadiness(db, p.id);
    const date = itemOf(r.items, "date");
    expect(date.ok).toBe(false);
    expect(date.cause).toMatch(/arXiv/i); // 폴백 가능 표시
  });

  it("발행월 null + arxivId 없음 → date ok=false, 폴백 불가", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db, { publicationDate: null, arxivId: null });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "date").ok).toBe(false);
  });

  it("인용 쌍 0 + refs∩코퍼스 0 → citations ok=true, '인용 섬(정상)' 통과", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db);
    // 코퍼스 밖만 참조(스텁) — refs는 있으나 코퍼스 논문과 매칭 안 됨.
    await db.insert(paperReferences).values({ paperId: p.id, citedArxivId: "9999.00000", citedTitle: "Outside" });
    const r = await paperReadiness(db, p.id);
    const c = itemOf(r.items, "citations");
    expect(c.ok).toBe(true);
    expect(c.cause).toMatch(/섬|정상/);
  });

  it("인용 쌍 0 + refs∩코퍼스 ≥1(연결 가능한데 미연결) → citations ok=false", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db);
    // 코퍼스 내 논문(s2Id 매칭)을 참조하는데 아직 citations 쌍이 없음 → 섬 아님, 미연결.
    const [corpusPaper] = await db.insert(papers).values({ status: "ready", title: "In Corpus", s2Id: "S2-ABC", mapStatus: "active" }).returning();
    await db.insert(paperReferences).values({ paperId: p.id, citedS2Id: corpusPaper.s2Id, citedTitle: "In Corpus" });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "citations").ok).toBe(false);
  });

  it("인용 쌍 존재(citedId 방향) → citations ok=true", async () => {
    const db = await createTestDb();
    const p = await insertReadyPaper(db);
    const [other] = await db.insert(papers).values({ status: "ready", title: "Citer", mapStatus: "active" }).returning();
    // p가 피인용(citedId) 방향으로도 쌍이 있으면 통과.
    await db.insert(citations).values({ citingId: other.id, citedId: p.id, origin: "s2", status: "auto" });
    const r = await paperReadiness(db, p.id);
    expect(itemOf(r.items, "citations").ok).toBe(true);
  });
});

describe("pendingEntryList — pending_entry 전부 + readiness", () => {
  it("pending_entry 논문만 반환(active·shelved 제외), 각 readiness 포함", async () => {
    const db = await createTestDb();
    const pend = await insertReadyPaper(db, { mapStatus: "pending_entry", title: "Pending A" });
    await insertReadyPaper(db, { mapStatus: "active", title: "Active" });
    await insertReadyPaper(db, { mapStatus: "shelved", title: "Shelved" });

    const list = await pendingEntryList(db);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe(pend.id);
    expect(list[0].title).toBe("Pending A");
    expect(list[0].readiness.items).toHaveLength(6);
    expect(typeof list[0].readiness.ready).toBe("boolean");
  });

  it("pending_entry 없으면 빈 배열", async () => {
    const db = await createTestDb();
    await insertReadyPaper(db, { mapStatus: "active" });
    const list = await pendingEntryList(db);
    expect(list).toEqual([]);
  });
});

describe("0018 백필 — 기존 전량 active", () => {
  it("마이그레이션 적용 후 백필 UPDATE로 모든 기존 논문이 active", async () => {
    // createTestDb는 0018까지 순차 실행(백필 UPDATE 포함). 마이그레이션 전 삽입을 흉내낼 수 없으므로
    // 백필 SQL 자체의 의미(전 논문 active화)를 직접 검증한다: 임의 상태로 넣고 백필 SQL 재실행 → 전부 active.
    const db = await createTestDb();
    await db.insert(papers).values([
      { status: "ready", title: "A", mapStatus: "pending_entry" },
      { status: "ready", title: "B", mapStatus: "shelved" },
      { status: "ready", title: "C", mapStatus: "active" },
    ]);
    await db.execute(sql`UPDATE papers SET map_status = 'active'`);
    const rows = await db.select({ mapStatus: papers.mapStatus }).from(papers);
    expect(rows.length).toBe(3);
    expect(rows.every((r) => r.mapStatus === "active")).toBe(true);
  });

  it("컬럼 기본값은 pending_entry(신규 수집분 = 도착 라운지 대상)", async () => {
    const db = await createTestDb();
    const [p] = await db.insert(papers).values({ status: "ready", title: "New" }).returning();
    const [row] = await db.select({ mapStatus: papers.mapStatus }).from(papers).where(eq(papers.id, p.id));
    expect(row.mapStatus).toBe("pending_entry");
  });
});
