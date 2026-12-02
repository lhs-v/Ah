/**
 * 글 규율을 어긴 옛 "내 서재에서" 다시 쓰기(2026-12-02 — 사용자 "1번 다시 쓰는 건 진행하면 되는데" → "해당 부분은 진행해줘").
 * 새 서재 논문이 붙지 않으면 다시 쓰지 않던 곳(저자 81 · 기관 58편 — 2026-12-02 실측: 500자 초과 · 화면에 쓰지 않는 말)을, 규율이 생기기 전 프롬프트
 * 버전으로 쓴 글 중 규율 판정(libraryProseProblems — 결정론 한 자리)에 걸리는 것만 짧은 회차가 한 번 다시 쓴다. 다시 쓴 글은 새 버전이 붙어
 * 다시 뽑히지 않는다. 이번에는 "no_change"를 받지 않는다 — 어긴 곳을 프롬프트에 적어 준다. 재료 표의 머리 이름도 화면 말로(글로 새던 원천).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, desc, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, institutions, paperInstitutions } from "@/db/schema";
import { LIBRARY_PROSE_AVOID_WORDS, LIBRARY_PROSE_MAX_CHARS, libraryProseProblems } from "@/notes/prompts";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { applyInstitutionVerdict } from "@/verify/institution/apply";
import { INSTITUTION_PROFILE_VERSION, buildInstitutionPrompt } from "@/verify/institution/prompt";
import { selectAuthorTargets } from "@/verify/author/select";
import { createAuthorVerifier } from "@/verify/author/factory";
import { AUTHOR_PROFILE_VERSION, buildAuthorPrompt, buildLibraryPrompt } from "@/verify/author/prompt";
import { seedInstitution, seedPaper } from "../institutions/fixture";
import { seedAuthor } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
const LONG = `${"서재의 Lab 논문은 에이전트를 다룬다(서재 논문). ".repeat(20)}`.trim();
const LOCAL = "로컬 이동 기록에는 OpenAI에서 옮겨 온 1명의 유입이 있다(서재 논문).";
const CLEAN = "Lab의 서재 논문은 에이전트의 기억을 다룬다(서재 논문).";

describe("규율 판정 한 자리 — libraryProseProblems", () => {
  it("500자 초과 · 화면에 쓰지 않는 말을 어긴 곳으로 말한다 · 지킨 글은 []", () => {
    expect(LIBRARY_PROSE_MAX_CHARS).toBe(500);
    expect(libraryProseProblems(LONG)).toEqual([`${LONG.length.toLocaleString("en-US")}자 — ${LIBRARY_PROSE_MAX_CHARS}자를 넘는다`]);
    expect(libraryProseProblems(LOCAL)).toEqual(["화면에 쓰지 않는 말 — 로컬 · 유입"]);
    expect(libraryProseProblems(CLEAN)).toEqual([]);
  });
});

async function seedInst(slug: string, usage: string | null, version: string, over: { locked?: boolean; reviewVersion?: string } = {}) {
  const id = await seedInstitution(db, slug, { name: slug });
  await db.update(institutions).set({ profileCheckedAt: t("2026-11-01T00:00:00Z") }).where(eq(institutions.id, id));
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const pid = await seedPaper(db, { title: `${slug}-p${i}`, date: `${2021 + i}-01-01` });
    await db.insert(paperInstitutions).values({ paperId: pid, institutionId: id, via: "author_affiliation", authorCount: 1 });
    ids.push(pid);
  }
  // version = 그 글을 만든 버전(절 행) — 선별은 검토 행이 아니라 글의 버전을 본다.
  if (usage != null) await db.insert(entitySections).values({ entityKind: "institution", entityId: id, sectionKey: "usage", text: usage, actor: over.locked ? "user" : "llm", lockedAt: over.locked ? t("2026-11-02T00:00:00Z") : null, passDVersion: version });
  await db.insert(entityRevisions).values({ entityKind: "institution", entityId: id, sectionKey: "usage", action: "update", actor: "llm", reviewedPaperIds: ids.sort(), passDVersion: over.reviewVersion ?? version, createdAt: t("2026-11-16T00:00:00Z") });
  return id;
}

describe("기관 — 규율을 어긴 옛 글은 한 번 다시 쓴다", () => {
  it("옛 버전 ∧ 어김 → library(어긴 곳 실림) · 지금 버전이면 · 지킨 글이면 · 잠긴 글이면 아니다 · 새 논문이 붙은 곳이 먼저", async () => {
    expect(INSTITUTION_PROFILE_VERSION).not.toBe("ip1");
    await seedInst("old-long", LONG, "ip1");
    await seedInst("old-local", LOCAL, "ip1");
    await seedInst("new-long", LONG, INSTITUTION_PROFILE_VERSION);
    await seedInst("old-clean", CLEAN, "ip1");
    await seedInst("old-locked", LOCAL, "ip1", { locked: true });
    const grow = await seedInst("grow", CLEAN, INSTITUTION_PROFILE_VERSION);
    const pid = await seedPaper(db, { title: "grow-new", date: "2026-01-01" });
    await db.insert(paperInstitutions).values({ paperId: pid, institutionId: grow, via: "author_affiliation", authorCount: 1 });
    const lib = (await selectInstitutionTargets(db, 20)).verify.filter((x) => x.mode === "library");
    expect(lib.map((x) => [x.mode !== "promote" ? x.slug : "", x.mode !== "promote" ? x.ruleProblems : null])).toEqual([
      ["grow", []],
      ["old-local", ["화면에 쓰지 않는 말 — 로컬 · 유입"]],
      ["old-long", [`${LONG.length.toLocaleString("en-US")}자 — 500자를 넘는다`]],
    ]);
  });

  it("갱신 회차가 no_change로 넘긴 옛 글(검토는 지금 버전 · 글은 옛 버전)도 잡는다 — 글을 만든 버전으로 고른다", async () => {
    await seedInst("refreshed", LOCAL, "ip1", { reviewVersion: INSTITUTION_PROFILE_VERSION });
    const lib = (await selectInstitutionTargets(db, 10)).verify.filter((x) => x.mode === "library");
    expect(lib.map((x) => (x.mode !== "promote" ? [x.slug, x.ruleProblems] : null))).toEqual([["refreshed", ["화면에 쓰지 않는 말 — 로컬 · 유입"]]]);
  });

  it("짧은 회차: 어긴 곳을 적고 no_change를 받지 않는다 · 다시 쓰면 지금 버전이 붙어 다시 뽑히지 않는다", async () => {
    const id = await seedInst("old-local", LOCAL, "ip1");
    const v = createInstitutionVerifier({} as never);
    const target = (await selectInstitutionTargets(db, 10)).verify.find((x) => x.mode === "library")!;
    const p = await v.buildPrompt(db, target);
    expect(p).toContain("지금 글은 글 규율을 어긴다: 화면에 쓰지 않는 말 — 로컬 · 유입");
    expect(p).toContain('출력 형식(JSON): {"sections": {"usage": {"text": string, "reason": string}}}');
    expect(v.parse(JSON.stringify({ sections: { usage: "no_change" } }))).toBeNull();
    const verdict = v.parse(JSON.stringify({ sections: { usage: { text: CLEAN, reason: "규율" } } }))!;
    await applyInstitutionVerdict(db, target, verdict, { httpCheck: async () => { throw new Error("no"); } });
    const [rev] = await db.select().from(entityRevisions).where(and(eq(entityRevisions.entityId, id), eq(entityRevisions.sectionKey, "usage"))).orderBy(desc(entityRevisions.createdAt)).limit(1);
    expect(rev.passDVersion).toBe(INSTITUTION_PROFILE_VERSION);
    expect((await selectInstitutionTargets(db, 10)).verify).toEqual([]);
  });

  it("재료 표의 머리 이름은 화면 말 — 로컬·결정론·궤적·유입·유출·잔여가 머리에 없다 · 사람 수 줄 없음 · 앵커 밖 논문은 '그 밖의 영역'", async () => {
    await seedInst("old-local", LOCAL, "ip1");
    const lib = (await selectInstitutionTargets(db, 10)).verify.find((x) => x.mode === "library")!;
    const heads = (await buildInstitutionPrompt(db, lib)).split("\n").filter((l) => l.startsWith("#"));
    for (const h of heads) for (const w of LIBRARY_PROSE_AVOID_WORDS) expect(h).not.toContain(w);
    for (const h of ["## 해마다 영역", "## 오간 사람 — 다른 기관에서 옮겨 온 사람", "## 오간 사람 — 다른 기관으로 옮겨 간 사람"]) expect(heads).toContain(h);
    expect(heads.join("\n")).not.toContain("저자 ");
    expect(await buildInstitutionPrompt(db, lib)).toContain("그 밖의 영역 1");
  });
});

describe("저자 — 같은 규칙", () => {
  const checked = { identityCheckedAt: t("2026-10-01T00:00:00Z"), identityVerdict: "confirmed" as const };
  async function seedA(slug: string, usage: string, version: string) {
    const a = await seedAuthor(db, slug, { papers: 3, over: checked });
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "usage", text: usage, actor: "llm", passDVersion: version });
    await db.insert(entityRevisions).values({ entityKind: "author", entityId: a.id, sectionKey: "usage", action: "update", actor: "llm", reviewedPaperIds: a.paperIds, passDVersion: version, createdAt: t("2026-11-16T00:00:00Z") });
    return a;
  }
  it("옛 버전 ∧ 어김 → library(어긴 곳) · no_change는 못 읽은 답 · 지금 버전·지킨 글은 아니다 · 재료 머리에 내부 말 없음", async () => {
    expect(AUTHOR_PROFILE_VERSION).not.toBe("ap2");
    await seedA("old", LOCAL, "ap2");
    await seedA("fresh-version", LOCAL, AUTHOR_PROFILE_VERSION);
    await seedA("clean", CLEAN, "ap2");
    const targets = (await selectAuthorTargets(db, 20)).verify;
    expect(targets.map((x) => [x.slug, x.mode, x.ruleProblems])).toEqual([["old", "library", ["화면에 쓰지 않는 말 — 로컬 · 유입"]]]);
    const v = createAuthorVerifier({} as never);
    const p = await v.buildPrompt(db, targets[0]);
    expect(p).toContain("지금 글은 글 규율을 어긴다: 화면에 쓰지 않는 말 — 로컬 · 유입");
    expect(v.parse(JSON.stringify({ sections: { usage: "no_change" } }))).toBeNull();
    expect(v.parse(JSON.stringify({ sections: { usage: { text: CLEAN, reason: "규율" } } }))).toMatchObject({ mode: "library" });
    for (const prompt of [await buildLibraryPrompt(db, targets[0]), await buildAuthorPrompt(db, { ...targets[0], mode: "initial" })]) {
      for (const h of prompt.split("\n").filter((l) => l.startsWith("#"))) for (const w of LIBRARY_PROSE_AVOID_WORDS) expect(h).not.toContain(w);
    }
  });
});
