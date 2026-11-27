/**
 * 내 서재에서 다시 쓰기(2026-11-27 — 사용자 "추천대로 1번으로 해줘"): 마지막 LLM 검토 뒤 서재 논문이 붙은 저자의 usage 절만 짧은 회차로 다시 쓴다.
 * 규칙은 review-baseline(개념 절 보강과 같은 차집합). 저자 결정 5(LLM 프로필 갱신은 버튼만)를 **이 절에 한해** 바꾼 것 — 신원·소개·링크·소속은 건드리지 않는다.
 * 2026-11-18에 서재 산문을 읽는 흐름에서 뺀 이유("구조 블록과 겹치고 수가 다르다")가 이 절이 새 논문에도 다시 쓰이지 않던 것이었다 — 실측 430명 중 48명.
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRevisions, entitySections, papers } from "@/db/schema";
import { selectAuthorTargets } from "@/verify/author/select";
import { AUTHOR_PROFILE_VERSION, buildLibraryPrompt } from "@/verify/author/prompt";
import { parseAuthorVerdict } from "@/verify/author/parse";
import { applyAuthorVerdict, type AuthorApplyDeps } from "@/verify/author/apply";
import { createAuthorVerifier } from "@/verify/author/factory";
import { LIBRARY_PROSE_RULE_LINES } from "@/notes/prompts";
import { seedAuthor } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const checked = { identityCheckedAt: t("2026-10-01T00:00:00Z"), identityVerdict: "confirmed" as const };

async function review(authorId: string, paperIds: string[], at = t("2026-11-01T00:00:00Z")) {
  await db.insert(entityRevisions).values({
    entityKind: "author", entityId: authorId, sectionKey: "usage", action: "update", actor: "llm",
    reviewedPaperIds: paperIds, passDVersion: AUTHOR_PROFILE_VERSION, createdAt: at,
  });
}
async function section(authorId: string, key: "definition" | "usage", text: string, locked = false) {
  await db.insert(entitySections).values({
    entityKind: "author", entityId: authorId, sectionKey: key, text, actor: locked ? "user" : "llm",
    lockedAt: locked ? t("2026-11-02T00:00:00Z") : null,
  });
}
async function libraryTarget(slug: string) {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f || f.mode !== "library") throw new Error(`library 대상 아님: ${slug} (${f?.mode})`);
  return f;
}
const deps: AuthorApplyDeps = {
  httpCheck: async () => { throw new Error("library 회차는 링크를 재지 않는다"); },
  s2AuthorExists: async () => { throw new Error("library 회차는 S2를 묻지 않는다"); },
  fetchPage: async () => { throw new Error("library 회차는 페이지를 받지 않는다"); },
};

describe("선별 — 버킷 5(내 서재에서 다시 쓰기)", () => {
  it("검토 뒤 새 서재 논문 → library(새 논문이 많은 순 → slug) · 새 논문 없음·검토 없음·usage 잠김·시도 3회·합쳐진 행은 아니다 · 신원이 모호해도 쓴다", async () => {
    const grow = await seedAuthor(db, "grow", { papers: 4, over: checked });
    const grow2 = await seedAuthor(db, "grow2", { papers: 5, over: { ...checked, identityVerdict: "ambiguous" } });
    const same = await seedAuthor(db, "same", { papers: 3, over: checked });
    await seedAuthor(db, "never", { papers: 4, over: checked });
    const locked = await seedAuthor(db, "locked", { papers: 4, over: checked });
    const tired = await seedAuthor(db, "tired", { papers: 4, over: { ...checked, verifyAttempts: 3 } });
    const canon = await seedAuthor(db, "canon", { papers: 3, over: checked });
    const merged = await seedAuthor(db, "merged", { papers: 4, over: { ...checked, mergedIntoId: canon.id } });
    await review(grow.id, grow.paperIds.slice(0, 3));
    await review(grow2.id, grow2.paperIds.slice(0, 2));
    await review(same.id, same.paperIds);
    await review(locked.id, locked.paperIds.slice(0, 1));
    await section(locked.id, "usage", "사람이 고친 글", true);
    await review(tired.id, tired.paperIds.slice(0, 1));
    await review(canon.id, canon.paperIds);
    await review(merged.id, merged.paperIds.slice(0, 1));
    const sel = await selectAuthorTargets(db, 10);
    expect(sel.verify.map((x) => [x.slug, x.mode])).toEqual([["grow2", "library"], ["grow", "library"]]);
    expect(sel.verify[0].libraryPaperIds).toEqual(grow2.paperIds);
  });

  it("앞 버킷이 먼저 — 갱신 요청이 선 저자는 refresh 한 번(전체 갱신이 usage도 지금 서재로 다시 쓴다)", async () => {
    const a = await seedAuthor(db, "asked", { papers: 4, over: { ...checked, profileRefreshRequestedAt: t("2026-11-20T00:00:00Z") } });
    await review(a.id, a.paperIds.slice(0, 2));
    expect((await selectAuthorTargets(db, 10)).verify.map((x) => [x.slug, x.mode])).toEqual([["asked", "refresh"]]);
  });
});

describe("프롬프트 — 짧은 회차", () => {
  it("서재 표 · 마지막 검토 뒤 새 논문 · 지금 usage · 출력은 sections.usage 하나 · 신원·links·소속·소개는 묻지 않는다 · 웹 검색을 쓰지 않는다", async () => {
    const a = await seedAuthor(db, "kyle", { papers: 4, name: "Kyle Lo", over: checked });
    await review(a.id, a.paperIds.slice(0, 3));
    await section(a.id, "definition", "Kyle Lo는 사전학습을 연구한다(홈페이지).");
    await section(a.id, "usage", "2020년에는 kyle-p0에 첫 저자로 참여했다(서재 논문).");
    const p = await buildLibraryPrompt(db, await libraryTarget("kyle"));
    // 새로 붙은 논문 = 검토가 보지 못한 한 편(fixture의 paperIds는 uuid 순이라 제목은 DB에서 읽는다)
    const [fresh] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[3]));
    expect(p).toContain(fresh.title!);
    expect(p).toMatch(new RegExp(`마지막 검토 뒤 서재에 들어온 논문: ${fresh.title}\\n`));
    expect(p).toContain("2020년에는 kyle-p0에 첫 저자로 참여했다(서재 논문).");
    expect(p).toContain('"sections": {"usage"');
    expect(p).toContain("웹 검색을 쓰지 마라");
    for (const gone of ['"identity"', '"links"', '"currentAffiliation"', '"definition"', "사전학습을 연구한다"]) expect(p).not.toContain(gone);
    for (const l of LIBRARY_PROSE_RULE_LINES) expect(p).toContain(l); // 내 서재에서 글 규율 한 자리(2026-11-27)
  });
});

describe("답 읽기", () => {
  const ctx = { mode: "library" as const, currentS2AuthorId: null };
  it("sections.usage → library 판정 · no_change · usage 밖 절은 버린다 · sections.usage가 없으면 못 읽은 답(null) · PII는 그 절만 빈손", () => {
    expect(parseAuthorVerdict('{"sections": {"usage": {"text": "새 글(서재 논문).", "reason": "새 논문 1편"}, "definition": {"text": "X", "reason": "r"}}}', ctx))
      .toEqual({ mode: "library", sections: { usage: { text: "새 글(서재 논문).", reason: "새 논문 1편" } } });
    expect(parseAuthorVerdict('{"sections": {"usage": "no_change"}}', ctx)).toEqual({ mode: "library", sections: { usage: "no_change" } });
    expect(parseAuthorVerdict('{"sections": {}}', ctx)).toBeNull();
    expect(parseAuthorVerdict('{"usage": "no_change"}', ctx)).toBeNull();
    expect(parseAuthorVerdict('{"sections": {"usage": {"text": "연락 a@b.com", "reason": "r"}}}', ctx)).toEqual({ mode: "library", sections: { usage: null } });
  });
});

describe("저장", () => {
  it("usage만 쓴다(소개·신원·링크·소속 그대로) · 이력 reviewedPaperIds = 지금 서재 · 시도 0 · 다음 선별에서 빠진다", async () => {
    const a = await seedAuthor(db, "grow", { papers: 4, over: { ...checked, verifyAttempts: 2, currentAffiliation: "Ai2", links: [{ kind: "homepage", url: "https://x.org", reason: "r" }] } });
    await review(a.id, a.paperIds.slice(0, 3));
    await section(a.id, "definition", "옛 소개");
    await section(a.id, "usage", "옛 서재 글");
    const target = await libraryTarget("grow");
    const r = await applyAuthorVerdict(db, target, { mode: "library", sections: { usage: { text: "새 서재 글(서재 논문).", reason: "새 논문 1편" } } }, deps);
    expect(r).toMatchObject({ outcome: "profiled", mode: "library" });
    const secs = await db.select({ key: entitySections.sectionKey, text: entitySections.text }).from(entitySections).where(eq(entitySections.entityId, a.id));
    expect(Object.fromEntries(secs.map((s) => [s.key, s.text]))).toEqual({ definition: "옛 소개", usage: "새 서재 글(서재 논문)." });
    const [rev] = await db.select().from(entityRevisions)
      .where(and(eq(entityRevisions.entityId, a.id), eq(entityRevisions.sectionKey, "usage"))).orderBy(desc(entityRevisions.createdAt)).limit(1);
    expect(rev).toMatchObject({ action: "update", actor: "llm", reviewedPaperIds: a.paperIds, passDVersion: AUTHOR_PROFILE_VERSION });
    const [row] = await db.select().from(authors).where(eq(authors.id, a.id));
    expect(row).toMatchObject({ verifyAttempts: 0, currentAffiliation: "Ai2", identityVerdict: "confirmed" });
    expect(row.links).toEqual([{ kind: "homepage", url: "https://x.org", reason: "r" }]);
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });

  it("no_change여도 검토를 남겨(이력 no_change 1행 · reviewedPaperIds = 지금 서재) 다음 선별에서 빠진다", async () => {
    const a = await seedAuthor(db, "calm", { papers: 4, over: checked });
    await review(a.id, a.paperIds.slice(0, 3));
    await section(a.id, "usage", "그대로인 글");
    await applyAuthorVerdict(db, await libraryTarget("calm"), { mode: "library", sections: { usage: "no_change" } }, deps);
    const [rev] = await db.select().from(entityRevisions)
      .where(and(eq(entityRevisions.entityId, a.id), eq(entityRevisions.sectionKey, "usage"))).orderBy(desc(entityRevisions.createdAt)).limit(1);
    expect(rev).toMatchObject({ action: "no_change", reviewedPaperIds: a.paperIds });
    expect((await selectAuthorTargets(db, 10)).verify).toEqual([]);
  });

  it("선별 뒤 합쳐진 행이 되면 0행 → failed 무쓰기", async () => {
    const a = await seedAuthor(db, "gone", { papers: 4, over: checked });
    const canon = await seedAuthor(db, "canon", { papers: 3 });
    await review(a.id, a.paperIds.slice(0, 3));
    const target = await libraryTarget("gone");
    await db.update(authors).set({ mergedIntoId: canon.id }).where(eq(authors.id, a.id));
    const r = await applyAuthorVerdict(db, target, { mode: "library", sections: { usage: { text: "x(서재 논문).", reason: "r" } } }, deps);
    expect(r.outcome).toBe("failed");
    expect(await db.select().from(entitySections).where(eq(entitySections.entityId, a.id))).toEqual([]);
  });
});

describe("조립", () => {
  it("library 대상은 짧은 프롬프트 · 답은 library로 읽힌다 · 큰 모델로 다시 묻지 않는다", async () => {
    const a = await seedAuthor(db, "kyle", { papers: 4, over: checked });
    await review(a.id, a.paperIds.slice(0, 3));
    const v = createAuthorVerifier({} as never);
    const target = await libraryTarget("kyle");
    expect(await v.buildPrompt(db, target)).toContain("웹 검색을 쓰지 마라");
    const verdict = v.parse('{"sections": {"usage": "no_change"}}');
    expect(verdict).toEqual({ mode: "library", sections: { usage: "no_change" } });
    expect(v.escalate(verdict!)).toBe(false);
    expect(v.targetNote(target)).toContain("library");
  });
});
