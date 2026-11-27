/**
 * 기관 "내 서재에서" 다시 쓰기(2026-11-27 — 사용자 "기관 관련해서도 동일하게 개선해줘"): 저자(author-library.test.ts)와 같은 규칙 —
 * 마지막 LLM 검토 뒤 이 기관 소속 서재 논문이 붙으면 usage 절만 짧은 회차로 다시 쓴다(review-baseline 한 자리). 소개·링크는 건드리지 않는다.
 * 실측 2026-11-27: 검토한 기관 90곳 중 34곳이 그 뒤 서재 논문이 더 붙어 있었다.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, institutions, paperInstitutions, papers } from "@/db/schema";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { buildInstitutionPrompt } from "@/verify/institution/prompt";
import { parseInstitutionVerdict } from "@/verify/institution/parse";
import { applyInstitutionVerdict } from "@/verify/institution/apply";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { LIBRARY_PROSE_RULE_LINES } from "@/notes/prompts";
import { seedInstitution, seedPaper } from "../institutions/fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);

async function seedInst(slug: string, n: number, over: Partial<typeof institutions.$inferInsert> = {}) {
  const id = await seedInstitution(db, slug);
  await db.update(institutions).set({ profileCheckedAt: t("2026-10-01T00:00:00Z"), ...over }).where(eq(institutions.id, id));
  const paperIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const pid = await seedPaper(db, { title: `${slug}-p${i}`, date: `${2020 + i}-01-01` });
    await db.insert(paperInstitutions).values({ paperId: pid, institutionId: id, via: "author_affiliation", authorCount: 1 });
    paperIds.push(pid);
  }
  return { id, paperIds: paperIds.sort() };
}
async function review(id: string, paperIds: string[]) {
  await db.insert(entityRevisions).values({
    entityKind: "institution", entityId: id, sectionKey: "usage", action: "update", actor: "llm",
    reviewedPaperIds: paperIds, passDVersion: "ip1", createdAt: t("2026-11-01T00:00:00Z"),
  });
}
async function section(id: string, key: "definition" | "usage", text: string, locked = false) {
  await db.insert(entitySections).values({
    entityKind: "institution", entityId: id, sectionKey: key, text, actor: locked ? "user" : "llm", lockedAt: locked ? t("2026-11-02T00:00:00Z") : null,
  });
}
async function libraryTarget(slug: string) {
  const f = (await selectInstitutionTargets(db, 50)).verify.find((x) => x.mode !== "promote" && x.slug === slug);
  if (!f || f.mode !== "library") throw new Error(`library 대상 아님: ${slug} (${f?.mode})`);
  return f;
}
const deps = { httpCheck: async () => { throw new Error("library 회차는 링크를 재지 않는다"); } };

describe("선별 — 내 서재에서 다시 쓰기", () => {
  it("검토 뒤 새 서재 논문 → library(새 논문이 많은 순 → slug) · 새 논문 없음·검토 없음·usage 잠김·시도 3회·합쳐진 기관은 아니다 · 갱신 요청이 먼저", async () => {
    const grow = await seedInst("grow", 4);
    const grow2 = await seedInst("grow2", 5);
    const same = await seedInst("same", 3);
    await seedInst("never", 4);
    const locked = await seedInst("locked", 4);
    const tired = await seedInst("tired", 4, { verifyAttempts: 3 });
    const canon = await seedInst("canon", 3);
    const merged = await seedInst("merged", 4, { mergedIntoId: canon.id });
    const asked = await seedInst("asked", 4, { profileRefreshRequestedAt: t("2026-11-20T00:00:00Z") });
    await review(grow.id, grow.paperIds.slice(0, 3));
    await review(grow2.id, grow2.paperIds.slice(0, 2));
    await review(same.id, same.paperIds);
    await review(locked.id, locked.paperIds.slice(0, 1));
    await section(locked.id, "usage", "사람이 고친 글", true);
    await review(tired.id, tired.paperIds.slice(0, 1));
    await review(canon.id, canon.paperIds);
    await review(merged.id, merged.paperIds.slice(0, 1));
    await review(asked.id, asked.paperIds.slice(0, 1));
    const sel = await selectInstitutionTargets(db, 10);
    expect(sel.verify.map((x) => [x.mode === "promote" ? x.batchId : x.slug, x.mode])).toEqual([["asked", "refresh"], ["grow2", "library"], ["grow", "library"]]);
  });
});

describe("프롬프트 — 짧은 회차", () => {
  it("서재 논문 표 · 마지막 검토 뒤 새 논문 · 지금 usage · 출력은 sections.usage 하나 · 소개·링크는 묻지 않는다 · 웹 검색을 쓰지 않는다", async () => {
    const a = await seedInst("lab", 4);
    await review(a.id, a.paperIds.slice(0, 3));
    await section(a.id, "definition", "Lab은 서울의 연구소다(홈페이지).");
    await section(a.id, "usage", "2020년부터 서재 논문이 있다(서재 논문).");
    const p = await buildInstitutionPrompt(db, await libraryTarget("lab"));
    const [fresh] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[3]));
    expect(p).toMatch(new RegExp(`마지막 검토 뒤 서재에 들어온 논문: ${fresh.title}\\n`));
    expect(p).toContain("2020년부터 서재 논문이 있다(서재 논문).");
    expect(p).toContain('"sections": {"usage"');
    expect(p).toContain("웹 검색을 쓰지 마라");
    for (const gone of ['"links"', '"definition"', '"changes"', "서울의 연구소다", "로컬 증거(서재 논문·궤적·저자·이동)"]) expect(p).not.toContain(gone);
    for (const l of LIBRARY_PROSE_RULE_LINES) expect(p).toContain(l);
  });
});

describe("답 읽기", () => {
  it("sections.usage → library 판정 · no_change · usage 밖 절은 버린다 · sections.usage가 없으면 못 읽은 답(null)", () => {
    const ctx = { mode: "library" as const };
    expect(parseInstitutionVerdict('{"sections": {"usage": {"text": "새 글(서재 논문).", "reason": "새 논문 1편"}, "definition": {"text": "X", "reason": "r"}}}', ctx))
      .toEqual({ mode: "library", sections: { usage: { text: "새 글(서재 논문).", reason: "새 논문 1편" } } });
    expect(parseInstitutionVerdict('{"sections": {"usage": "no_change"}}', ctx)).toEqual({ mode: "library", sections: { usage: "no_change" } });
    expect(parseInstitutionVerdict('{"sections": {}}', ctx)).toBeNull();
  });
});

describe("저장", () => {
  it("usage만 쓴다(소개·링크 그대로) · 이력 reviewedPaperIds = 지금 서재 · 시도 0 · 다음 선별에서 빠진다 · no_change도 검토를 남긴다", async () => {
    const a = await seedInst("lab", 4, { verifyAttempts: 2, links: [{ kind: "homepage", url: "https://lab.org", reason: "r" }] });
    await review(a.id, a.paperIds.slice(0, 3));
    await section(a.id, "definition", "옛 소개");
    await section(a.id, "usage", "옛 서재 글");
    const r = await applyInstitutionVerdict(db, await libraryTarget("lab"), { mode: "library", sections: { usage: { text: "새 서재 글(서재 논문).", reason: "새 논문 1편" } } }, deps);
    expect(r).toMatchObject({ outcome: "profiled", mode: "library" });
    const secs = await db.select({ key: entitySections.sectionKey, text: entitySections.text }).from(entitySections).where(eq(entitySections.entityId, a.id));
    expect(Object.fromEntries(secs.map((s) => [s.key, s.text]))).toEqual({ definition: "옛 소개", usage: "새 서재 글(서재 논문)." });
    const [rev] = await db.select().from(entityRevisions)
      .where(and(eq(entityRevisions.entityId, a.id), eq(entityRevisions.sectionKey, "usage"))).orderBy(desc(entityRevisions.createdAt)).limit(1);
    expect(rev).toMatchObject({ action: "update", actor: "llm", reviewedPaperIds: a.paperIds });
    const [row] = await db.select().from(institutions).where(eq(institutions.id, a.id));
    expect(row.verifyAttempts).toBe(0);
    expect(row.links).toEqual([{ kind: "homepage", url: "https://lab.org", reason: "r" }]);
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual([]);

    const b = await seedInst("calm", 4);
    await review(b.id, b.paperIds.slice(0, 3));
    await applyInstitutionVerdict(db, await libraryTarget("calm"), { mode: "library", sections: { usage: "no_change" } }, deps);
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual([]);
  });

  it("선별 뒤 합쳐진 기관이 되면 0행 → failed 무쓰기", async () => {
    const a = await seedInst("gone", 4);
    const canon = await seedInst("canon", 3);
    await review(a.id, a.paperIds.slice(0, 3));
    await review(canon.id, canon.paperIds);
    const target = await libraryTarget("gone");
    await db.update(institutions).set({ mergedIntoId: canon.id }).where(eq(institutions.id, a.id));
    const r = await applyInstitutionVerdict(db, target, { mode: "library", sections: { usage: { text: "x(서재 논문).", reason: "r" } } }, deps);
    expect(r.outcome).toBe("failed");
    expect(await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).toEqual([]);
  });
});

describe("조립", () => {
  it("library 대상은 짧은 프롬프트 · 답은 library로 읽힌다 · 로그 쪽지에 library", async () => {
    const a = await seedInst("lab", 4);
    await review(a.id, a.paperIds.slice(0, 3));
    const v = createInstitutionVerifier({} as never);
    const target = await libraryTarget("lab");
    expect(await v.buildPrompt(db, target)).toContain("웹 검색을 쓰지 마라");
    expect(v.parse('{"sections": {"usage": "no_change"}}')).toEqual({ mode: "library", sections: { usage: "no_change" } });
    expect(v.targetNote(target)).toContain("library");
  });
});
