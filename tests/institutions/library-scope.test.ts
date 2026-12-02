/**
 * 기관의 서재 논문 한 벌(2026-12-02 — 사용자 "파편화는 어떻게 할 건데 4번도 파편화 관련 아니야?" · "해당 부분은 진행해줘").
 * 산하를 둔 기관(계열 맨 위)은 산하 기관 논문까지 합친 distinct 묶음, 그 밖(잎·산하 기관)은 자기 링크 — 페이지 머리 기본 범위(계열)와 같은 묶음이다.
 * 전엔 검증기 선별·첫 프로필 문턱·"내 서재에서" 글 재료·다시 쓰기 판단·"언제 기준" 줄·관리 칸 달라진 것·홈 소식 카드가 직접 링크만 셌다
 * (실측 2026-12-02: 글이 있는 91곳 중 11곳이 갈렸다 — Google 글 재료 16편 / 페이지 53편).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, institutions, paperInstitutions } from "@/db/schema";
import { eq } from "drizzle-orm";
import { libraryReviewOf, loadLibraryPaperIds } from "@/classify/review-baseline";
import { countInstitutionVerifyTargets, selectInstitutionTargets } from "@/verify/institution/select";
import { buildInstitutionPrompt } from "@/verify/institution/prompt";
import { computeInstitutionSnapshot } from "@/institutions/snapshot";
import { institutionTrajectory } from "@/institutions/trajectory";
import { institutionDetail } from "@/classify/lens-queries";
import { linkedPaperIds } from "@/spotlight/collectors/ctx";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

let db: TestDb;
let google: string, deepmind: string, lab: string;
let p1: string, p2: string, p3: string;

async function link(paperId: string, institutionId: string) {
  await db.insert(paperInstitutions).values({ paperId, institutionId, via: "author_affiliation", authorCount: 1 });
}

beforeEach(async () => {
  db = await createTestDb();
  google = await seedInstitution(db, "google", { name: "Google" });
  deepmind = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: google });
  lab = await seedInstitution(db, "lab", { name: "Lab" });
  p1 = await seedPaper(db, { title: "Direct Google Paper", date: "2021-01-01" });
  p2 = await seedPaper(db, { title: "DeepMind Paper Two", date: "2022-01-01" });
  p3 = await seedPaper(db, { title: "DeepMind Paper Three", date: "2023-01-01" });
  await link(p1, google);
  await link(p2, deepmind);
  await link(p3, deepmind);
  // 소속 표기 → 기관(재구축이 읽는 원장) · DeepMind 저자 한 명이 두 편에 — 계열 스냅샷의 상위 저자다.
  await seedAlias(db, "Google", google);
  await seedAlias(db, "DeepMind", deepmind);
  const amy = await seedAuthorRow(db, "amy", { name: "Amy" });
  await linkAuthor(db, p2, amy, 0, "DeepMind");
  await linkAuthor(db, p3, amy, 0, "DeepMind");
});

const sorted = (...ids: string[]) => [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe("서재 논문 한 벌 — 산하를 둔 기관은 계열, 그 밖은 자기", () => {
  it("loadLibraryPaperIds: Google = 직접 1 + DeepMind 2 · DeepMind(산하 기관) = 자기 2 · 잎 = 자기", async () => {
    const m = await loadLibraryPaperIds(db, "institution", [google, deepmind, lab]);
    expect(m.get(google)).toEqual(sorted(p1, p2, p3));
    expect(m.get(deepmind)).toEqual(sorted(p2, p3));
    expect(m.get(lab) ?? []).toEqual([]);
  });

  it("검증기 선별: 직접 1편이어도 계열 3편이면 첫 프로필 대상(편수도 계열) · /status 프로필 대기 수도 같은 셈", async () => {
    const sel = await selectInstitutionTargets(db, 10);
    const g = sel.verify.find((t) => t.mode !== "promote" && t.slug === "google");
    expect(g).toMatchObject({ mode: "initial", libraryPaperCount: 3 });
    expect((await countInstitutionVerifyTargets(db)).profile).toBe(1);
  });

  it("다시 쓰기 판단 · 언제 기준 줄: 산하 기관에만 붙은 새 논문도 센다", async () => {
    await db.update(institutions).set({ profileCheckedAt: new Date("2026-11-01T00:00:00Z") }).where(eq(institutions.id, google));
    await db.insert(entityRevisions).values({
      entityKind: "institution", entityId: google, sectionKey: "usage", action: "update", actor: "llm",
      reviewedPaperIds: sorted(p1, p2), passDVersion: "ip1", createdAt: new Date("2026-11-20T00:00:00Z"),
    });
    expect(await libraryReviewOf(db, "institution", google)).toEqual({ reviewedAt: new Date("2026-11-20T00:00:00Z"), fresh: 1 });
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.verify.find((t) => t.mode !== "promote" && t.slug === "google")).toMatchObject({ mode: "library", libraryPaperCount: 3 });
  });

  it("스냅샷(관리 칸 '달라진 것'·프롬프트) · 해마다 영역: 계열 3편 · 산하 기관 저자도 상위 저자", async () => {
    const s = await computeInstitutionSnapshot(db, google);
    expect(s.paperCount).toBe(3);
    expect(s.authorCount).toBe(1);
    expect(s.topAuthors.map((a) => [a.name, a.papers])).toEqual([["Amy", 2]]);
    expect(s.latestYear).toBe("2023");
    expect((await institutionTrajectory(db, google)).reduce((n, c) => n + c.count, 0)).toBe(3);
    // 산하 기관 페이지는 자기 것만
    expect((await computeInstitutionSnapshot(db, deepmind)).paperCount).toBe(2);
  });

  it("글 재료: 산하 기관 논문 제목이 실린다", async () => {
    const sel = await selectInstitutionTargets(db, 10);
    const g = sel.verify.find((t) => t.mode !== "promote" && t.slug === "google")!;
    const p = await buildInstitutionPrompt(db, g);
    for (const t of ["Direct Google Paper", "DeepMind Paper Two", "DeepMind Paper Three"]) expect(p).toContain(t);
  });

  it("페이지: 소개 없음 문구는 계열 편수로(첫 프로필 문턱과 같은 수) · 홈 소식 카드의 기관 논문도 계열", async () => {
    const d = await institutionDetail(db, "google");
    expect(d?.libraryPaperCount).toBe(3);
    expect(d?.paperCount).toBe(1); // 직접 편수는 산하 기관 블록의 "직접 M편" 이름표 자리에만 남는다
    const page = readFileSync("src/app/institutions/[slug]/page.tsx", "utf8");
    expect(page).toContain("introNoneText(detail.libraryPaperCount, INSTITUTION_ENTITY_MIN_PAPERS)");
    expect((await linkedPaperIds(db, "institution", [google])).get(google)?.length).toBe(3);
  });
});

describe("잠긴 절 배너도 같은 묶음", () => {
  it("사람이 고쳐 잠근 내 서재에서 — 그 뒤 새 서재 논문 후보에 산하 기관 논문이 든다(노트 조건 없음 — 다시 쓰기 게이트와 같은 셈)", async () => {
    const { entitySections } = await import("@/db/schema");
    const { loadEntityHistory } = await import("@/classify/entity-history");
    await db.insert(entitySections).values({ entityKind: "institution", entityId: google, sectionKey: "usage", text: "사람 글", actor: "user", lockedAt: new Date("2026-11-21T00:00:00Z") });
    await db.insert(entityRevisions).values({
      entityKind: "institution", entityId: google, sectionKey: "usage", action: "update", actor: "llm",
      reviewedPaperIds: [p1], passDVersion: "ip1", createdAt: new Date("2026-11-20T00:00:00Z"),
    });
    const v = await loadEntityHistory(db, "institution", google);
    expect(v.updateCandidates.usage?.map((c) => c.title).sort()).toEqual(["DeepMind Paper Three", "DeepMind Paper Two"]);
  });
});
