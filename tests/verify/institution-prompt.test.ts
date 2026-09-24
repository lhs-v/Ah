// 기관 검증 프롬프트(기관 스펙 §5.3) — 호출 직전 DB 재독·네트워크 0. promote: raw 목록(층·편수)+기존 기관 목록(≤200). profile: 로컬 증거 표.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRevisions, entitySections, institutionAliases, institutions, paperAuthors, papers } from "@/db/schema";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { buildInstitutionPrompt, INSTITUTION_LIST_CAP, INSTITUTION_PROFILE_VERSION, rawOccurrences } from "@/verify/institution/prompt";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { seedAffiliatedPaper, seedLibraryInstitution, seedPendingRaw } from "./institution-fixture";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
async function targetOf(pick: (x: Awaited<ReturnType<typeof selectInstitutionTargets>>["verify"][number]) => boolean) {
  const f = (await selectInstitutionTargets(db, 50)).verify.find(pick);
  if (!f) throw new Error("선별에 대상 없음");
  return f;
}

describe("buildInstitutionPrompt — promote", () => {
  it("raw 목록(층·논문 편수·저자 수) · 기존 기관 목록(slug·name·상위·흡수) · 규율·JSON 스키마", async () => {
    await seedPendingRaw(db, "Google Brain", { layer: "author_affiliation" });
    await seedPendingRaw(db, "Meta", { layer: "paper_org" });
    await seedAffiliatedPaper(db, "p1", "Google Brain"); await seedAffiliatedPaper(db, "p2", "Google Brain", { org: "Meta" });
    await db.insert(authors).values({ name: "Cur", slug: "cur", currentAffiliation: "Meta" });
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedLibraryInstitution(db, "google-deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedLibraryInstitution(db, "google-brain-old", { name: "Google Brain (old)", papers: 0, over: { mergedIntoId: g.id } });
    const occ = await rawOccurrences(db, ["Google Brain", "Meta"]);
    expect(occ.get("Google Brain")).toEqual({ papers: 2, authors: 0 });
    expect(occ.get("Meta")).toEqual({ papers: 1, authors: 1 });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain('"Google Brain" · 층 author_affiliation · 논문 2편 · 저자 0명');
    expect(p).toContain('"Meta" · 층 paper_org · 논문 1편 · 저자 1명');
    expect(p).toContain("- google — Google");
    expect(p).toContain("- google-deepmind — Google DeepMind (상위 google)");
    expect(p).toContain("- google-brain-old — Google Brain (old) (흡수됨 → google)");
    for (const s of ["existing", "new", "skip", "공식 영문 표기", "실재·상위 관계 확인", '"decisions"', '"action": "existing|new|skip"', "기존 기관 3곳"]) expect(p).toContain(s);
    expect(p).not.toContain("…외");
  });
  it("rawOccurrences — affiliations 배열 항목 전부(겸직 둘째 소속 raw도 편수에 든다 · 같은 논문은 1편 · btrim)", async () => {
    const { paperId } = await seedAffiliatedPaper(db, "p1", "Google Brain");
    const other = await db.insert(authors).values({ name: "Dual", slug: "dual" }).returning();
    await db.insert(paperAuthors).values({ paperId, authorId: other[0].id, position: 1, affiliation: "MIT", affiliations: ["MIT", " Google Brain "] });
    const occ = await rawOccurrences(db, ["Google Brain", "MIT"]);
    expect(occ.get("Google Brain")).toEqual({ papers: 1, authors: 0 }); // 같은 논문 두 저자 → 1편
    const dual = await seedAffiliatedPaper(db, "p2", "Stanford");
    await db.update(paperAuthors).set({ affiliations: ["Stanford", "MIT"] }).where(eq(paperAuthors.paperId, dual.paperId));
    expect((await rawOccurrences(db, ["MIT"])).get("MIT")).toEqual({ papers: 2, authors: 0 }); // 둘째 소속 raw
  });

  it("기존 기관 목록은 INSTITUTION_LIST_CAP(200) 뒤 잘라 '…외 N'", async () => {
    await seedPendingRaw(db, "X");
    for (let i = 0; i < INSTITUTION_LIST_CAP + 5; i++) await db.insert(institutions).values({ slug: `i-${String(i).padStart(3, "0")}`, name: `I ${i}` });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain("…외 5");
    expect(p).toContain("- i-199 — I 199"); expect(p).not.toContain("- i-200 — I 200");
  });
});

describe("buildInstitutionPrompt — initial/refresh", () => {
  it("initial: 헤더(이름·상위·별칭)·서재 논문 연도별·궤적 표·상위 저자·유입/유출·절 2종(잠금 문법)·규율·스키마(changes 없음)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const a = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 3, over: { parentId: g.id } });
    await db.insert(institutionAliases).values([{ raw: "DeepMind", institutionId: a.id, source: "rule", layer: "author_affiliation" }, { raw: "Google DeepMind", institutionId: a.id, source: "manual", layer: "paper_org" }]);
    await db.insert(entitySections).values([
      { entityKind: "institution", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 소개", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "institution", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    for (const s of ["Google DeepMind", "상위: Google", "DeepMind, Google DeepMind", "deepmind-p0", "NeurIPS", "## 연도×영역 궤적", "## 상위 저자", "## 유입", "## 유출", "[잠김]", "사용자가 쓴 소개", "잠긴 절(definition)은 출력에 넣지 마라", "옛 궤적"]) expect(p).toContain(s);
    expect(p).toContain("어떤 곳인가"); // ENRICH_SECTION_LABELS.institution = INSTITUTION_SECTION_LABEL(T1) 단일 원천
    expect(p).toContain('"usage": {"text": string, "reason": string} | "no_change"');
    expect(p).not.toContain('"definition": {"text"');
    expect(p).toContain('"kind": "homepage|research|github"');
    for (const s of ["공개 정보 범위", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).not.toContain('"changes"');
  });
  it("refresh: '마지막 갱신 이후' 문단(formatInstitutionDiff 재사용) · 최신 llm 행 대비 서재 신규 논문 · 이전 절 본문·작성일 · changes 스키마", async () => {
    const a = await seedLibraryInstitution(db, "meta", { name: "Meta AI", papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    const now = await computeInstitutionSnapshot(db, a.id);
    const base = { ...now, paperCount: 1, takenAt: "2026-08-01T00:00:00.000Z" };
    await db.update(institutions).set({ profileSnapshotAtRefresh: base }).where(eq(institutions.id, a.id));
    await db.insert(entitySections).values({ entityKind: "institution", entityId: a.id, sectionKey: "definition", text: "이전 소개 본문", actor: "llm", updatedAt: t("2026-08-01T00:00:00Z") });
    await db.insert(entityRevisions).values({ entityKind: "institution", entityId: a.id, sectionKey: "definition", action: "create", after: "이전 소개 본문", reviewedPaperIds: a.paperIds.slice(0, 2), passDVersion: INSTITUTION_PROFILE_VERSION, actor: "llm" });
    const [third] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[2]));
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "refresh"));
    expect(p).toContain("## 마지막 프로필 갱신 이후 달라진 것(결정론)");
    expect(p).toContain(formatInstitutionDiff(diffInstitutionSnapshots(base, now)) || "지표 변화 없음");
    expect(p).toContain(`서재 신규 논문: ${third.title}`);
    expect(p).toContain("이전 소개 본문"); expect(p).toContain("2026-08-01");
    expect(p).toContain('"changes": [string]');
    expect(INSTITUTION_PROFILE_VERSION).toBe("ip1");
  });
  it("궤적 줄은 앵커 **이름**으로 싣는다 — anchorId(uuid)·'residual' 키는 프롬프트에 없다(앵커 묶음)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const a = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 3, over: { parentId: g.id } });
    const [other] = await db.insert(papers).values({ title: "other" }).returning();  // 평균 제거가 퇴화하지 않게 다른 축 1편
    for (const id of a.paperIds) await seedPaperVector(db, id, axis(0, 2));
    await seedPaperVector(db, other.id, axis(1, 2));
    const lm = await seedTaskAnchor(db, { slug: "language-modeling", name: "Language Modeling", paperIds: a.paperIds });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    expect(p).toContain("- 2020: Language Modeling 1");
    expect(p).not.toContain(lm.anchorId);
    expect(p).not.toContain("residual");
  });
});
