// 기관 검증기 인입(기관 스펙 §5.5·§5.6) — 한 트랜잭션·첫 문장 가드 UPDATE·existing/new/skip·강등·원장 행·재구축·프로필 마커 전이.
import { describe, it, expect, beforeEach } from "vitest";
import { asc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, institutionAliasRevisions, institutionAliases, institutions, paperInstitutions } from "@/db/schema";
import { selectInstitutionTargets, type PromoteTarget, type ProfileTarget } from "@/verify/institution/select";
import type { InstitutionDecision, InstitutionVerdict } from "@/verify/institution/parse";
import { applyInstitutionVerdict, noteInstitutionAttempt } from "@/verify/institution/apply";
import { INSTITUTION_PROFILE_VERSION } from "@/verify/institution/prompt";
import { loadInstitutionRelations } from "@/institutions/relations";
import { cmpStr } from "@/lib/cmp";
import { seedAffiliatedPaper, seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const httpOk = async () => true;
async function promoteTarget(): Promise<PromoteTarget> {
  const f = (await selectInstitutionTargets(db, 50)).verify.find((x): x is PromoteTarget => x.mode === "promote");
  if (!f) throw new Error("승격 묶음 없음");
  return f;
}
async function profileTarget(slug: string): Promise<ProfileTarget> {
  const f = (await selectInstitutionTargets(db, 50)).verify.find((x): x is ProfileTarget => x.mode !== "promote" && x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}
const dec = (raw: string, action: InstitutionDecision["action"], over: Partial<InstitutionDecision> = {}): InstitutionDecision =>
  ({ raw, action, slug: null, name: null, parent: null, mergedInto: null, reason: `r:${raw}`, ...over });
const promote = (decisions: InstitutionDecision[], dropped = 0): InstitutionVerdict => ({ mode: "promote", decisions, dropped });
const profile = (mode: "initial" | "refresh", over: Partial<Extract<InstitutionVerdict, { mode: "initial" | "refresh" }>> = {}): InstitutionVerdict => ({
  mode, sections: { definition: { text: "어떤 곳 본문", reason: "첫 프로필" }, usage: { text: "궤적 본문", reason: "첫 궤적" } },
  links: [{ kind: "homepage", url: "https://alive.org", reason: "공식" }, { kind: "github", url: "https://dead.org", reason: "죽음" }], changes: [], ...over,
});
const alias = async (raw: string) => (await db.select().from(institutionAliases).where(eq(institutionAliases.raw, raw)))[0];
const inst = async (slug: string) => (await db.select().from(institutions).where(eq(institutions.slug, slug)))[0];
const ledger = async (raw: string) => db.select().from(institutionAliasRevisions).where(eq(institutionAliasRevisions.raw, raw)).orderBy(asc(institutionAliasRevisions.createdAt));
const links = async () => db.select().from(paperInstitutions);

describe("promote — 가드·판정별 인입·재구축(§5.5)", () => {
  it("🔴 가드 0행: 선별 뒤 사람이 전부 재지정(manual)하면 failed · institutions·원장·링크 무쓰기", async () => {
    await seedPendingRaw(db, "Google Brain");
    const target = await promoteTarget();
    await db.update(institutionAliases).set({ source: "manual" }).where(eq(institutionAliases.raw, "Google Brain"));
    const r = await applyInstitutionVerdict(db, target, promote([dec("Google Brain", "new", { name: "Google Brain" })]), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed"); expect(r.failReason).toContain("사람 우선"); expect(r.cards).toBe(0);
    expect(await db.select().from(institutions)).toEqual([]);
    expect(await ledger("Google Brain")).toEqual([]);
  });
  it("existing/new/skip: alias 전이(llm·decided_at·institution_id) · new INSTERT(parent 기존 slug) · 원장 행(promote|skip, actor llm, evidence.batchId) · 재구축 반영 · outcome promoted·집계", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "Google Brain"); await seedPendingRaw(db, "DeepMind Ltd", { layer: "paper_org" }); await seedPendingRaw(db, "Independent Researcher");
    const { paperId } = await seedAffiliatedPaper(db, "p1", "Google Brain");
    const target = await promoteTarget();
    const r = await applyInstitutionVerdict(db, target, promote([
      dec("Google Brain", "existing", { slug: "google" }),
      dec("DeepMind Ltd", "new", { name: "Google DeepMind", parent: "google" }),
      dec("Independent Researcher", "skip"),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", slug: target.batchId, cards: 3, mode: "promote", existing: 1, created: 1, skipped: 1, demoted: 0, requeued: 0, omitted: 0 });
    const gb = await alias("Google Brain");
    expect(gb.source).toBe("llm"); expect(gb.institutionId).toBe(g.id); expect(gb.decidedAt).not.toBeNull();
    const dm = await inst("google-deepmind");
    expect(dm.name).toBe("Google DeepMind"); expect(dm.parentId).toBe(g.id); expect(dm.mergedIntoId).toBeNull(); expect(dm.profileCheckedAt).toBeNull();
    expect((await alias("DeepMind Ltd")).institutionId).toBe(dm.id);
    const ir = await alias("Independent Researcher");
    expect(ir.source).toBe("llm"); expect(ir.institutionId).toBeNull();
    const L = await ledger("Google Brain");
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "promote", beforeId: null, afterId: g.id, actor: "llm", reason: "r:Google Brain" });
    expect((L[0].evidence as { batchId: string }).batchId).toBe(target.batchId);
    expect((await ledger("Independent Researcher"))[0]).toMatchObject({ action: "skip", afterId: null, actor: "llm" });
    expect(await links()).toEqual([expect.objectContaining({ paperId, institutionId: g.id, via: "author_affiliation", authorCount: 1 })]); // rebuildPaperInstitutions 호출됨
    expect((await selectInstitutionTargets(db, 50)).verify.filter((x) => x.mode === "promote")).toEqual([]); // 수렴 — pending이 빠졌다
  });
  it("new: slug 충돌 -N · 같은 묶음 안 같은 이름 둘째는 첫 행 재사용(existing으로 셈)", async () => {
    await seedLibraryInstitution(db, "meta-ai", { name: "Meta AI (old)", papers: 0 });
    await seedPendingRaw(db, "Meta AI Research"); await seedPendingRaw(db, "FAIR");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([dec("FAIR", "new", { name: "Meta AI" }), dec("Meta AI Research", "new", { name: "Meta AI" })]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", created: 1, existing: 1 });
    const created = await inst("meta-ai-2");
    expect(created.name).toBe("Meta AI");
    expect((await alias("FAIR")).institutionId).toBe(created.id); expect((await alias("Meta AI Research")).institutionId).toBe(created.id);
    expect((await ledger("Meta AI Research"))[0].reason).toContain("같은 묶음의 신규 기관 재사용");
  });
  it("🔴 강등: 미지 parent·미지 mergedInto → null + reason 기록 · 상위가 2단(깊이 초과)·흡수된 흡수처(체인) → null · demoted 집계", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const dm = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedLibraryInstitution(db, "brain", { name: "Google Brain", papers: 0, over: { mergedIntoId: dm.id } });
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B"); await seedPendingRaw(db, "C");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([
      dec("A", "new", { name: "Alpha Lab", parent: "nope", mergedInto: "nada" }),
      dec("B", "new", { name: "Beta Lab", parent: "deepmind" }),
      dec("C", "new", { name: "Gamma Lab", mergedInto: "brain" }),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", created: 3, demoted: 3 });
    expect(await inst("alpha-lab")).toMatchObject({ parentId: null, mergedIntoId: null });
    expect(await inst("beta-lab")).toMatchObject({ parentId: null });
    expect(await inst("gamma-lab")).toMatchObject({ mergedIntoId: null });
    expect((await ledger("A"))[0].reason).toContain("parent 미지 slug 강등: nope");
    expect((await ledger("A"))[0].reason).toContain("mergedInto 미지 slug 강등: nada");
    expect((await ledger("B"))[0].reason).toContain("parent 깊이 초과");
    expect((await ledger("C"))[0].reason).toContain("mergedInto 체인");
  });
  it("existing인데 미지 slug → 그 raw만 pending 복귀 + attempts+1 + decided_at null + 원장 행 없음(requeued) · 나머지는 정상", async () => {
    await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "X"); await seedPendingRaw(db, "Y");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([dec("X", "existing", { slug: "ghost" }), dec("Y", "existing", { slug: "google" })]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 1, requeued: 1, cards: 1 });
    const x = await alias("X");
    expect(x.source).toBe("pending"); expect(x.verifyAttempts).toBe(1); expect(x.decidedAt).toBeNull(); expect(x.institutionId).toBeNull();
    expect(await ledger("X")).toEqual([]);
    expect((await alias("Y")).source).toBe("llm");
  });
  it("existing이 흡수된 기관을 가리키면 흡수처로 해소(mergedResolved) — aliases·원장 after_id가 흡수처 · reason에 사유 한 줄", async () => {
    const b = await seedLibraryInstitution(db, "new-lab", { name: "New Lab", papers: 0 });
    const a = await seedLibraryInstitution(db, "old-lab", { name: "Old Lab", papers: 0, over: { mergedIntoId: b.id } });
    await seedPendingRaw(db, "Old Lab, Seoul");
    await seedAffiliatedPaper(db, "p1", "Old Lab, Seoul");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([dec("Old Lab, Seoul", "existing", { slug: "old-lab" })]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 1, mergedResolved: 1, requeued: 0 });
    // 별칭·원장 둘 다 죽은 행(a)이 아니라 흡수처(b)를 가리킨다 — 재구축의 접기와 한 방향.
    expect((await alias("Old Lab, Seoul")).institutionId).toBe(b.id);
    const L = await ledger("Old Lab, Seoul");
    expect(L).toHaveLength(1);
    expect(L[0]).toMatchObject({ action: "promote", afterId: b.id, actor: "llm" });
    expect(L[0].reason).toContain("old-lab는 new-lab에 흡수 — 흡수처로 해소");
    expect((L[0].evidence as { demoted: string[] }).demoted).toHaveLength(1);
    expect((await links()).map((l) => l.institutionId)).toEqual([b.id]);
    expect(a.id).not.toBe(b.id);
  });
  // 같은 이름 가드(§5.5 — 2026-11-16): 승격 목록이 잘려(옛 상한 200) LLM이 목록 밖 기존 기관과 같은 이름을 new로 낸 일이 실DB에 33번 있었다.
  it("🔴 같은 이름 가드: new의 이름이 기존 기관과 비교 키가 같으면(대소문자·구두점·발음 기호·The·Inc.) 만들지 않고 그 기관 — existing·sameName 집계 · 원장 reason·evidence에 한 줄", async () => {
    const ucla = await seedLibraryInstitution(db, "university-of-california-los-angeles", { name: "University of California, Los Angeles", papers: 0 });
    const udem = await seedLibraryInstitution(db, "universit-de-montr-al", { name: "Université de Montréal", papers: 0 });
    const ut = await seedLibraryInstitution(db, "the-university-of-texas-at-austin", { name: "The University of Texas at Austin", papers: 0 });
    const ntt = await seedLibraryInstitution(db, "ntt-inc", { name: "NTT, Inc.", papers: 0 });
    for (const raw of ["UCLA", "Universite de Montreal", "UT-Austin", "NTT"]) await seedPendingRaw(db, raw);
    const { paperId } = await seedAffiliatedPaper(db, "p-ucla", "UCLA");
    const before = (await db.select().from(institutions)).length;
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([
      dec("UCLA", "new", { name: "University of California Los Angeles", parent: "ghost" }),
      dec("Universite de Montreal", "new", { name: "Universite de Montreal" }),
      dec("UT-Austin", "new", { name: "University of Texas at Austin" }),
      dec("NTT", "new", { name: "NTT Inc" }),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 4, created: 0, sameName: 4, demoted: 0 });
    expect((await db.select().from(institutions)).length).toBe(before); // 새 행 0
    expect((await alias("UCLA")).institutionId).toBe(ucla.id);
    expect((await alias("Universite de Montreal")).institutionId).toBe(udem.id);
    expect((await alias("UT-Austin")).institutionId).toBe(ut.id);
    expect((await alias("NTT")).institutionId).toBe(ntt.id);
    const [row] = await ledger("UCLA");
    expect(row).toMatchObject({ action: "promote", afterId: ucla.id, actor: "llm" });
    expect(row.reason).toContain('새 기관 제안 "University of California Los Angeles" — 같은 이름의 기존 기관 university-of-california-los-angeles로 접음');
    expect(row.evidence).toMatchObject({ sameName: { slug: "university-of-california-los-angeles", name: "University of California, Los Angeles" } });
    expect((row.evidence as { demoted: string[] }).demoted).toHaveLength(1);
    expect(await links()).toEqual([expect.objectContaining({ paperId, institutionId: ucla.id })]);
  });
  it("같은 이름 가드 — 흡수되지 않은 쌍둥이가 여럿이면 먼저 생긴 행(충돌 접미 작은 쪽) · 흡수된 같은 이름 행만 있으면 그 흡수처(via 한 줄) · 괄호 속이 다르면 다른 이름", async () => {
    const p2 = await seedLibraryInstitution(db, "princeton-university-2", { name: "Princeton University", papers: 0 });
    const p1 = await seedLibraryInstitution(db, "princeton-university", { name: "Princeton University", papers: 0 });
    const gdm = await seedLibraryInstitution(db, "google-deepmind", { name: "Google DeepMind", papers: 0 });
    await seedLibraryInstitution(db, "google-brain", { name: "Google Brain", papers: 0, over: { mergedIntoId: gdm.id } });
    await seedLibraryInstitution(db, "hkust", { name: "The Hong Kong University of Science and Technology", papers: 0 });
    for (const raw of ["Princeton", "Brain Team", "HKUST(GZ)"]) await seedPendingRaw(db, raw);
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([
      dec("Princeton", "new", { name: "Princeton University" }),
      dec("Brain Team", "new", { name: "Google Brain" }),
      dec("HKUST(GZ)", "new", { name: "The Hong Kong University of Science and Technology (Guangzhou)" }),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 2, created: 1, sameName: 2 });
    expect((await alias("Princeton")).institutionId).toBe(p1.id);
    expect(p2.id).not.toBe(p1.id);
    expect((await alias("Brain Team")).institutionId).toBe(gdm.id);
    expect((await ledger("Brain Team"))[0].reason).toContain("같은 이름 google-brain는 google-deepmind에 흡수");
    const gz = await inst("the-hong-kong-university-of-science-and-technology-guangzhou");
    expect((await alias("HKUST(GZ)")).institutionId).toBe(gz.id);
  });
  it("같은 묶음 안 — 앞 항목이 만든 기관과 비교 키가 같은 둘째 new는 그 행 재사용(\"같은 묶음의 신규 기관 재사용\" · sameName으로 세지 않는다)", async () => {
    await seedPendingRaw(db, "UChicago"); await seedPendingRaw(db, "Univ. of Chicago");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), promote([
      dec("UChicago", "new", { name: "The University of Chicago" }),
      dec("Univ. of Chicago", "new", { name: "University of Chicago" }),
    ]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", created: 1, existing: 1, sameName: 0 });
    const made = await inst("the-university-of-chicago");
    expect((await alias("Univ. of Chicago")).institutionId).toBe(made.id);
    expect((await ledger("Univ. of Chicago"))[0].reason).toContain("같은 묶음의 신규 기관 재사용");
    expect(await inst("university-of-chicago")).toBeUndefined();
  });
  it("판정 누락 raw(LLM이 빠뜨림)는 pending 유지 + attempts+1(omitted) · 부분 가드: 사람이 먼저 손댄 raw는 판정을 무시", async () => {
    await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedPendingRaw(db, "kept"); await seedPendingRaw(db, "omitted"); await seedPendingRaw(db, "raced");
    const target = await promoteTarget();
    await db.update(institutionAliases).set({ source: "manual" }).where(eq(institutionAliases.raw, "raced"));
    const r = await applyInstitutionVerdict(db, target, promote([dec("kept", "existing", { slug: "google" }), dec("raced", "skip")]), { httpCheck: httpOk });
    expect(r).toMatchObject({ outcome: "promoted", existing: 1, skipped: 0, omitted: 1, cards: 1 });
    const o = await alias("omitted");
    expect(o.source).toBe("pending"); expect(o.verifyAttempts).toBe(1);
    expect((await alias("raced")).source).toBe("manual"); expect(await ledger("raced")).toEqual([]);
  });
  it("noteInstitutionAttempt(unparsed): promote는 묶음 raw 전부 +1 · profile은 기관 행 +1(§5.6)", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    await noteInstitutionAttempt(db, await promoteTarget(), "unparsed");
    expect((await alias("A")).verifyAttempts).toBe(1); expect((await alias("B")).verifyAttempts).toBe(1);
    expect((await inst("google")).verifyAttempts).toBe(0);
    await noteInstitutionAttempt(db, await profileTarget("google"), "unparsed");
    expect((await inst("google")).verifyAttempts).toBe(1);
    void i;
  });
  it("noteInstitutionAttempt(failed — 호출 실패): 묶음 raw도 기관 행도 시도 수 그대로", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    await seedLibraryInstitution(db, "google", { papers: 3 });
    await noteInstitutionAttempt(db, await promoteTarget(), "failed");
    await noteInstitutionAttempt(db, await profileTarget("google"), "failed");
    expect((await alias("A")).verifyAttempts).toBe(0); expect((await alias("B")).verifyAttempts).toBe(0);
    expect((await inst("google")).verifyAttempts).toBe(0);
  });
  it("noteInstitutionAttempt(promote): 호출 창에서 사람이 manual로 재지정한 raw는 세지 않는다 — pending 행만 +1(§3.2 attempts는 pending에만 의미)", async () => {
    await seedPendingRaw(db, "A"); await seedPendingRaw(db, "B");
    const target = await promoteTarget();
    await db.update(institutionAliases).set({ source: "manual", decidedAt: new Date() }).where(eq(institutionAliases.raw, "B")); // 선별 뒤 사람이 먼저
    await noteInstitutionAttempt(db, target, "unparsed");
    expect((await alias("A")).verifyAttempts).toBe(1);
    expect((await alias("B")).verifyAttempts).toBe(0); expect((await alias("B")).source).toBe("manual");
  });
  it("mode 불일치(promote 대상에 profile 판정)는 failed 무쓰기", async () => {
    await seedPendingRaw(db, "A");
    const r = await applyInstitutionVerdict(db, await promoteTarget(), profile("initial"), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed"); expect((await alias("A")).source).toBe("pending");
  });
});

describe("initial/refresh — 프로필 마커 전이·절·links(§5.5 저자 apply 동형)", () => {
  it("initial: 가드가 checked_at·attempts 0·snapshot 2열을 세우고 · 절 2 create(version ip1·reviewedPaperIds=서재) · links는 httpCheck 생존분만 · outcome profiled", async () => {
    const i = await seedLibraryInstitution(db, "google", { papers: 3 });
    const target = await profileTarget("google");
    const measured: string[] = [];
    const r = await applyInstitutionVerdict(db, target, profile("initial"), { httpCheck: async (u) => (measured.push(u), u === "https://alive.org") });
    expect(r).toMatchObject({ outcome: "profiled", slug: "google", cards: 3, mode: "initial", links: 1, droppedLinks: 1, skippedLocked: 0, changes: 0 });
    expect(measured).toEqual(["https://alive.org", "https://dead.org"]);
    const x = await inst("google");
    expect(x.profileCheckedAt).not.toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshot).toMatchObject({ paperCount: 3 }); expect(x.profileSnapshotAtRefresh).toEqual(x.profileSnapshot);
    expect(x.links).toEqual([{ kind: "homepage", url: "https://alive.org", reason: "공식" }]);
    const secs = await db.select().from(entitySections).where(eq(entitySections.entityId, i.id));
    expect(secs.map((s) => [s.sectionKey, s.text, s.passDVersion]).sort()).toEqual([["definition", "어떤 곳 본문", INSTITUTION_PROFILE_VERSION], ["usage", "궤적 본문", INSTITUTION_PROFILE_VERSION]]);
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id)).orderBy(asc(entityRevisions.sectionKey));
    expect(revs.map((v) => v.action)).toEqual(["create", "create"]);
    expect(revs[0].reviewedPaperIds).toEqual(i.paperIds); expect(revs[0].sourcePaperId).toBeNull();
    expect((await selectInstitutionTargets(db, 50)).verify).toEqual([]); // 수렴
  });
  it("🔴 initial 가드 0행: 선별 뒤 checked_at이 먼저 서거나 흡수되면 failed · 절·links 무쓰기 · 실측은 그 전에 끝난다", async () => {
    const g = await seedLibraryInstitution(db, "google", { papers: 0 });
    const i = await seedLibraryInstitution(db, "brain", { papers: 3 });
    const target = await profileTarget("brain");
    await db.update(institutions).set({ mergedIntoId: g.id }).where(eq(institutions.id, i.id)); // 사용자 흡수 설정과 경쟁
    const measured: string[] = [];
    const r = await applyInstitutionVerdict(db, target, profile("initial"), { httpCheck: async (u) => (measured.push(u), true) });
    expect(r.outcome).toBe("failed"); expect(r.failReason).toContain("사람 우선");
    expect(measured).toHaveLength(2);
    expect((await inst("brain")).profileCheckedAt).toBeNull(); expect((await inst("brain")).links).toBeNull();
    expect(await db.select().from(entitySections).where(eq(entitySections.entityId, i.id))).toEqual([]);
  });
  it("refresh: requested null·snapshot_at_refresh ← 현재 스냅샷·attempts 0 · 절 reason에 diff+changes 접두 · links 교체 · 생존 0건이면 기존 links 유지", async () => {
    const i = await seedLibraryInstitution(db, "meta", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"), verifyAttempts: 2, links: [{ kind: "homepage", url: "https://old.org", reason: "옛" }] } });
    const target = await profileTarget("meta");
    const r = await applyInstitutionVerdict(db, target, profile("refresh", { sections: { definition: { text: "새 소개", reason: "r" }, usage: "no_change" }, changes: ["연구소 개편"], links: [{ kind: "research", url: "https://dead.org", reason: "죽음" }] }), { httpCheck: async () => false });
    expect(r).toMatchObject({ outcome: "profiled", mode: "refresh", links: 0, droppedLinks: 1, changes: 1 });
    const x = await inst("meta");
    expect(x.profileRefreshRequestedAt).toBeNull(); expect(x.verifyAttempts).toBe(0);
    expect(x.profileSnapshotAtRefresh).toMatchObject({ paperCount: 3 });
    expect(x.links).toEqual([{ kind: "homepage", url: "https://old.org", reason: "옛" }]); // [] 저장 금지 — 기존값 유지
    const revs = await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id)).orderBy(asc(entityRevisions.sectionKey));
    expect(revs.map((v) => v.action)).toEqual(["create", "no_change"]);
    expect(revs[0].reason).toContain("연구소 개편 · r");
  });
  it("refresh 가드 0행: requested null(사용자 요청 취소)이면 failed 무쓰기", async () => {
    const i = await seedLibraryInstitution(db, "meta", { papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    const target = await profileTarget("meta");
    await db.update(institutions).set({ profileRefreshRequestedAt: null }).where(eq(institutions.id, i.id));
    const r = await applyInstitutionVerdict(db, target, profile("refresh", { sections: { definition: { text: "새", reason: "r" }, usage: "no_change" } }), { httpCheck: httpOk });
    expect(r.outcome).toBe("failed");
    expect(await db.select().from(entityRevisions).where(eq(entityRevisions.entityId, i.id))).toEqual([]);
    expect((await inst("meta")).profileSnapshotAtRefresh).toBeNull();
  });
});

describe("promote new — 상위·흡수는 날짜 있는 관계(기관 스펙 §16 — relations.ts createInstitution)", () => {
  it("새 기관의 상위·흡수가 entity_relations(source llm · 근거 = 묶음 id·표기·사유)로 서고 캐시 parent_id·merged_into_id가 따른다 · 시작일은 모른다(null)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const gdm = await seedLibraryInstitution(db, "google-deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedPendingRaw(db, "Google AR Team"); await seedPendingRaw(db, "Brain Team");
    const target = await promoteTarget();
    await applyInstitutionVerdict(db, target, promote([
      dec("Google AR Team", "new", { name: "Google AR", parent: "google" }),
      dec("Brain Team", "new", { name: "Google Brain", mergedInto: "google-deepmind" }),
    ]), { httpCheck: httpOk });
    const ar = await inst("google-ar");
    const brain = await inst("google-brain");
    expect([ar.parentId, ar.mergedIntoId]).toEqual([g.id, null]);
    expect([brain.parentId, brain.mergedIntoId]).toEqual([null, gdm.id]);
    const rels = await loadInstitutionRelations(db, { institutionIds: [ar.id, brain.id] });
    expect(rels.map((r) => [r.subjectId, r.kind, r.objectId, r.source, r.validFrom, r.current]).sort((x, y) => cmpStr(String(x[1]), String(y[1])))).toEqual([
      [brain.id, "merged_into", gdm.id, "llm", null, true],
      [ar.id, "part_of", g.id, "llm", null, true],
    ]);
    expect(rels.find((r) => r.subjectId === ar.id)!.evidence).toEqual({ batchId: target.batchId, raw: "Google AR Team", reason: "r:Google AR Team" });
  });
});
