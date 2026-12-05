// 기관 검증기 선별(기관 스펙 §5.2) — 순수 읽기 3버킷: 승격 묶음(20) → 갱신 → 최초. auto 2버킷은 항상 [].
// 재시도 상한은 schema 상수 INSTITUTION_VERIFY_MAX_ATTEMPTS 한 원천(D21 — select·T6 배지가 같은 값).
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { INSTITUTION_PROMOTE_BATCH, INSTITUTION_VERIFY_MAX_ATTEMPTS, authors, entityRevisions, entitySections, institutionAliases, institutions, paperInstitutions, papers } from "@/db/schema";
import { countInstitutionVerifyTargets, promoteBatchId, selectInstitutionTargets, type PromoteTarget } from "@/verify/institution/select";
import { seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);

describe("selectInstitutionTargets — 승격 묶음", () => {
  it("pending ∧ attempts<3만 · raw 코드유닛 asc · 20개씩 · batchId = 내용 sha1 · 묶음이 프로필 버킷 앞 · 순수 읽기", async () => {
    expect(INSTITUTION_PROMOTE_BATCH).toBe(20); expect(INSTITUTION_VERIFY_MAX_ATTEMPTS).toBe(3);
    for (let i = 24; i >= 0; i--) await seedPendingRaw(db, `raw-${String(i).padStart(2, "0")}`); // 역순 삽입 — 정렬이 select 몫
    await seedPendingRaw(db, "tired", { attempts: INSTITUTION_VERIFY_MAX_ATTEMPTS });
    await db.insert(institutionAliases).values({ raw: "already", institutionId: null, source: "llm", layer: "paper_org" });
    await seedLibraryInstitution(db, "b-inst", { papers: 4 });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.autoApprove).toEqual([]); expect(sel.autoReject).toEqual([]);
    expect(sel.verify.map((x) => x.mode)).toEqual(["promote", "promote", "initial"]);
    const [b1, b2] = sel.verify as PromoteTarget[];
    expect(b1.raws).toHaveLength(20); expect(b1.raws[0]).toBe("raw-00"); expect(b1.raws[19]).toBe("raw-19");
    expect(b2.raws).toEqual(["raw-20", "raw-21", "raw-22", "raw-23", "raw-24"]);
    expect(b1.batchId).toBe(promoteBatchId(b1.raws)); expect(b1.batchId).toMatch(/^promote-[0-9a-f]{8}$/);
    expect(b1.batchId).not.toBe(b2.batchId);
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual(sel.verify); // 결정론(두 번 같다)
    const [row] = await db.select().from(institutionAliases).where(eq(institutionAliases.raw, "raw-00"));
    expect(row.source).toBe("pending"); expect(row.decidedAt).toBeNull(); // 순수 읽기
  });
});

// 기관 스펙 §15.6(11-16): 지금 어디에도 없는 표기(S2 프로필 시절에 들어와 남은 원장 행)는 물을 이유가 없다 — 승격 선별 밖.
// 행은 pending으로 남아, 등장이 다시 생기면(재수확·소속 읽기·현재 소속) 다음 select가 그대로 집는다. /status 수도 같은 select다.
describe("selectInstitutionTargets — 쓰이지 않는 옛 표기는 승격 밖", () => {
  it("등장 0인 pending은 묶음에 없다 · 현재 소속 하나라도 나오면 다시 든다 · count도 같은 술어", async () => {
    await seedPendingRaw(db, "Used Lab");
    await seedPendingRaw(db, "Old S2 Lab", { occurs: false });
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual([{ mode: "promote", batchId: promoteBatchId(["Used Lab"]), raws: ["Used Lab"] }]);
    expect(await countInstitutionVerifyTargets(db)).toEqual({ promote: 1, profile: 0 });
    await db.insert(authors).values({ name: "Back", slug: "back", currentAffiliation: "Old S2 Lab" });
    expect(((await selectInstitutionTargets(db, 10)).verify[0] as PromoteTarget).raws).toEqual(["Old S2 Lab", "Used Lab"]);
  });
});

describe("selectInstitutionTargets — 프로필 버킷", () => {
  it("갱신(requested asc→slug) → 최초(편수 desc→slug asc) · mode · libraryPaperCount", async () => {
    await seedLibraryInstitution(db, "b-first", { papers: 4 });
    await seedLibraryInstitution(db, "a-second", { papers: 3 });
    await seedLibraryInstitution(db, "c-third", { papers: 3 });
    await seedLibraryInstitution(db, "late", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-03T00:00:00Z") } });
    await seedLibraryInstitution(db, "early", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.verify.map((x) => x.mode === "promote" ? null : [x.slug, x.mode, x.libraryPaperCount])).toEqual([
      ["early", "refresh", 1], ["late", "refresh", 1], ["b-first", "initial", 4], ["a-second", "initial", 3], ["c-third", "initial", 3],
    ]);
  });
  it("자격: 편수<3·이미 checked·attempts≥3·흡수 기관은 최초 버킷 밖 · 갱신 버킷도 attempts≥3·흡수 제외 · 3편 도달은 매 select 카운트", async () => {
    const g = await seedLibraryInstitution(db, "google", { papers: 3 });
    await seedLibraryInstitution(db, "two", { papers: 2 });
    await seedLibraryInstitution(db, "done", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z") } });
    await seedLibraryInstitution(db, "tired", { papers: 3, over: { verifyAttempts: 3 } });
    await seedLibraryInstitution(db, "brain", { papers: 5, over: { mergedIntoId: g.id } });
    await seedLibraryInstitution(db, "r-tired", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), verifyAttempts: 3 } });
    await seedLibraryInstitution(db, "r-merged", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z"), mergedIntoId: g.id } });
    expect((await selectInstitutionTargets(db, 10)).verify.map((x) => x.mode === "promote" ? null : x.slug)).toEqual(["google"]);
    // 3편 도달 자동 편입 — two에 링크 1행이 더 붙으면 다음 select에 나타난다.
    const [two] = await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.slug, "two"));
    const [p] = await db.insert(papers).values({ title: "third", status: "ready" }).returning({ id: papers.id });
    await db.insert(paperInstitutions).values({ paperId: p.id, institutionId: two.id, via: "paper_org", authorCount: 0 });
    expect((await selectInstitutionTargets(db, 10)).verify.map((x) => x.mode === "promote" ? null : x.slug)).toEqual(["google", "two"]);
  });
  it("같은 기관이 갱신·최초 술어를 동시에 만족할 수 없다(checked 마커) — id dedup은 방어 · limit은 verify만(묶음 1 = 1) · count = {promote: 표기 수, profile: 기관 수}", async () => {
    for (let i = 0; i < 21; i++) await seedPendingRaw(db, `r${String(i).padStart(2, "0")}`);
    await seedLibraryInstitution(db, "r1", { papers: 1, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-02T00:00:00Z") } });
    await seedLibraryInstitution(db, "i1", { papers: 3 });
    expect((await selectInstitutionTargets(db, 2)).verify.map((x) => x.mode)).toEqual(["promote", "promote"]); // 묶음 2개가 예산 2를 다 먹는다
    expect((await selectInstitutionTargets(db, 3)).verify.map((x) => x.mode)).toEqual(["promote", "promote", "refresh"]);
    expect((await selectInstitutionTargets(db, 0)).verify).toEqual([]);
    expect(await countInstitutionVerifyTargets(db)).toEqual({ promote: 21, profile: 2 });
  });
});

describe("'내 서재에서' 짧은 회차는 없다 — 2026-12-06 멈춤(호출 종류 설계 §4)", () => {
  it("마지막 검토 뒤 서재 논문이 붙은 기관도 '내 서재에서' 대상으로 뽑지 않는다", async () => {
    // 고정값: 첫 프로필을 마친 기관 · 서재 3편 · 마지막 LLM 검토가 본 것은 2편(검토 뒤 새 논문 1편) · 갱신 요청 없음
    const g = await seedLibraryInstitution(db, "grown", { papers: 3, over: { profileCheckedAt: t("2026-10-01T00:00:00Z") } });
    await db.insert(entityRevisions).values({
      entityKind: "institution", entityId: g.id, sectionKey: "usage", action: "update", actor: "llm",
      reviewedPaperIds: g.paperIds.slice(0, 2), passDVersion: "ip2", createdAt: t("2026-11-01T00:00:00Z"),
    });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.verify.map((x) => (x.mode === "promote" ? x.batchId : x.slug))).not.toContain("grown");
    expect(sel.verify.every((x) => x.mode !== ("library" as string))).toBe(true);
  });
  it("옛 프롬프트 버전으로 쓴 글이 글 규율을 어겨도 뽑지 않는다", async () => {
    // 고정값: 첫 프로필을 마친 기관 · 서재 3편을 마지막 검토가 모두 봄(새 논문 없음) · usage 글은 옛 버전(ip1)이고 '로컬 · 유입'을 쓴다
    const o = await seedLibraryInstitution(db, "old-rules", { papers: 3, over: { profileCheckedAt: t("2026-10-01T00:00:00Z") } });
    await db.insert(entitySections).values({
      entityKind: "institution", entityId: o.id, sectionKey: "usage", text: "로컬 이동 기록에는 OpenAI에서 옮겨 온 1명의 유입이 있다(서재 논문).", actor: "llm", passDVersion: "ip1",
    });
    await db.insert(entityRevisions).values({
      entityKind: "institution", entityId: o.id, sectionKey: "usage", action: "update", actor: "llm",
      reviewedPaperIds: o.paperIds, passDVersion: "ip1", createdAt: t("2026-11-01T00:00:00Z"),
    });
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual([]);
  });
});
