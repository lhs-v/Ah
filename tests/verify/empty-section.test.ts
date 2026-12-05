/**
 * 처음 쓰는 칸(2026-12-02 — 사용자 "바꿀 것 없음이야 찾을 수 없음이야. 처음 쓰는 건데 바꿀 것 없음이 이상한데?" → "해당 부분은 진행해줘").
 * 저자·기관 프로필 회차의 빈 칸(아직 글이 없는 열린 칸)에는 "no_change"를 받지 않는다 — 본문을 쓰거나, 쓸 자료를 정말 찾지 못했으면
 * {"not_found": "무엇을 찾아봤는지"}로 답한다. 빈 칸을 비워 둔 답(no_change · 칸 없음 · 이유 없는 본문 · 한국어가 아닌 글)은 못 읽은 답이다
 * (파서 null → 러너가 큰 모델로 다시 · 시도 +1) — "검토 끝"으로 기록하지 않는다. not_found는 이력에 no_change와 다른 말로 남는다.
 * 실측(2026-12-02): 2026-11-12~16 기관 첫 프로필 73곳 중 14곳(gpt-6-astra)이 소개를 비운 채 검토 끝 — 이력엔 "no_change" 한 줄뿐이라
 * 모델이 바꿀 것 없다고 답했는지·칸을 빠뜨렸는지·이유 없이 본문만 줘 버려졌는지 가를 수 없었다(원문 답은 남지 않는다).
 */
import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { entityRevisions, entitySections, institutions, paperInstitutions } from "@/db/schema";
import { toEnrichSection } from "@/notes/types";
import { applySectionProposals } from "@/classify/section-write";
import { EMPTY_SECTION_NOTE } from "@/notes/prompts";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { createInstitutionVerifier } from "@/verify/institution/factory";
import { parseAuthorVerdict } from "@/verify/author/parse";
import { countEntityRevisions, latestLlmReview, loadEntityHistory, recentEntityRevisions } from "@/classify/entity-history";
import { entityRefreshState } from "@/app/entity-refresh-state";
import { seedInstitution, seedPaper } from "../institutions/fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });

async function seedLab(slug = "lab") {
  const id = await seedInstitution(db, slug, { name: "Lab" });
  for (let i = 0; i < 3; i++) {
    const pid = await seedPaper(db, { title: `${slug}-p${i}`, date: `${2021 + i}-01-01` });
    await db.insert(paperInstitutions).values({ paperId: pid, institutionId: id, via: "author_affiliation", authorCount: 1 });
  }
  return id;
}
const answer = (sections: Record<string, unknown>) => JSON.stringify({ sections, links: [] });

describe("답 꼴 — not_found", () => {
  it("{not_found: 이유} → notFound · 이유가 비면 판정 없음(null) · 본문 꼴·no_change는 그대로", () => {
    expect(toEnrichSection({ not_found: " 공식 홈페이지·위키를 찾았으나 소개할 공개 자료가 없다 " })).toEqual({ notFound: "공식 홈페이지·위키를 찾았으나 소개할 공개 자료가 없다" });
    expect(toEnrichSection({ not_found: "  " })).toBeNull();
    expect(toEnrichSection("no_change")).toBe("no_change");
    expect(toEnrichSection({ text: "글", reason: "이유" })).toEqual({ text: "글", reason: "이유" });
  });
});

describe("저장 — not_found는 글을 쓰지 않고 이력에 not_found(이유와 함께)", () => {
  it("절은 그대로 비고 · 이력 action not_found · reason = 찾아본 것 · 집계 notFound", async () => {
    const id = await seedLab();
    const tally = await applySectionProposals(db, { kind: "institution", id }, { definition: { notFound: "공식 홈페이지를 찾지 못했다" } },
      { reviewedPaperIds: [], version: "ip1", sourcePaperId: null });
    expect(tally).toMatchObject({ created: 0, notFound: 1, noChange: 0, unparsed: 0 });
    expect(await db.select().from(entitySections).where(eq(entitySections.entityId, id))).toEqual([]); // 글을 쓰지 않았다
    const [rev] = await db.select().from(entityRevisions).where(and(eq(entityRevisions.entityId, id), eq(entityRevisions.sectionKey, "definition")));
    expect(rev).toMatchObject({ action: "not_found", reason: "공식 홈페이지를 찾지 못했다", after: null });
  });
});

describe("기관 프로필 회차 — 빈 칸에 no_change를 받지 않는다", () => {
  async function verifierFor(slug: string) {
    const v = createInstitutionVerifier({} as never);
    const target = (await selectInstitutionTargets(db, 10)).verify.find((t) => t.mode !== "promote" && t.slug === slug)!;
    return { v, target, prompt: await v.buildPrompt(db, target) };
  }

  it("빈 칸 안내 = 처음 쓰는 칸(no_change 금지 · not_found 허락) · 출력 꼴도 칸마다 — 묻는 칸은 소개 하나(저장된 '내 서재에서' 글은 묻지도 싣지도 않는다)", async () => {
    const id = await seedLab();
    await db.insert(entitySections).values({ entityKind: "institution", entityId: id, sectionKey: "usage", text: "옛 서재 글(서재 논문).", actor: "llm" });
    const { prompt } = await verifierFor("lab");
    expect(prompt).toContain(`## definition — `);
    expect(prompt).toContain(EMPTY_SECTION_NOTE);
    expect(prompt).not.toContain("재료가 없으면 만들지 않아도 된다");
    expect(prompt).toContain('"definition": {"text": string, "reason": string} | {"not_found": string}');
    for (const gone of ['"usage"', "## usage", "옛 서재 글"]) expect(prompt, gone).not.toContain(gone); // 2026-12-06 멈춤
  });

  it("빈 소개에 no_change · 칸 없음 · 이유 없는 본문 · 한국어가 아닌 글 → 못 읽은 답(null) · not_found·본문은 받는다", async () => {
    await seedLab();
    const { v } = await verifierFor("lab");
    expect(v.parse(answer({ definition: "no_change" }))).toBeNull();
    expect(v.parse(answer({}))).toBeNull(); // 칸 없음
    expect(v.parse(answer({ definition: { text: "Lab은 연구소다(홈페이지)." } }))).toBeNull();
    expect(v.parse(answer({ definition: { text: "Labは研究所です(ホームページ)。", reason: "r" } }))).toBeNull();
    expect(v.parse(answer({ definition: { not_found: "홈페이지·위키 검색 — 공개 자료 없음" } }))).toMatchObject({
      mode: "initial", sections: { definition: { notFound: "홈페이지·위키 검색 — 공개 자료 없음" } },
    });
    expect(v.parse(answer({ definition: { text: "Lab은 서울의 연구소다(홈페이지).", reason: "홈페이지" } }))).toMatchObject({ mode: "initial" });
  });

  it("소개가 이미 있으면 no_change를 받는다(갱신 회차)", async () => {
    const id = await seedLab();
    await db.update(institutions).set({ profileCheckedAt: new Date("2026-11-01T00:00:00Z"), profileRefreshRequestedAt: new Date("2026-12-01T00:00:00Z") }).where(eq(institutions.id, id));
    await db.insert(entitySections).values({ entityKind: "institution", entityId: id, sectionKey: "definition", text: "Lab은 연구소다(홈페이지).", actor: "llm" });
    const { v, target, prompt } = await verifierFor("lab");
    expect(target.mode).toBe("refresh");
    expect(prompt).not.toContain(EMPTY_SECTION_NOTE);
    expect(prompt).toContain('"definition": {"text": string, "reason": string} | "no_change"'); // 글이 있는 칸은 본문 | no_change 그대로
    expect(v.parse(JSON.stringify({ sections: { definition: "no_change" }, changes: [], links: [] }))).toMatchObject({ mode: "refresh" });
  });
});

describe("저자 프로필 회차 — 같은 규칙(신원이 같은 사람일 때만 소개를 쓴다)", () => {
  const identity = (verdict: string) => ({ verdict, s2AuthorId: null, reason: "근거", evidence: [] });
  const ctx = { currentS2AuthorId: "s2-x", emptyKeys: ["definition" as const] };
  it("첫 회차: 같은 사람인데 빈 소개에 no_change면 못 읽은 답 · 애매(ambiguous)면 소개를 쓰지 않는 갈래라 받는다", () => {
    const raw = (v: string) => JSON.stringify({ identity: identity(v), sections: { definition: "no_change" }, links: [] });
    expect(parseAuthorVerdict(raw("confirmed"), { mode: "initial", ...ctx })).toBeNull();
    expect(parseAuthorVerdict(raw("ambiguous"), { mode: "initial", ...ctx })).toMatchObject({ mode: "initial" });
    expect(parseAuthorVerdict(JSON.stringify({ identity: identity("confirmed"), sections: { definition: { not_found: "S2·홈페이지 — 공개 프로필 없음" } }, links: [] }), { mode: "initial", ...ctx }))
      .toMatchObject({ mode: "initial", sections: { definition: { notFound: "S2·홈페이지 — 공개 프로필 없음" } } });
  });
  it("갱신 회차: 빈 소개에 no_change면 못 읽은 답 · 빈 칸이 없으면 받는다", () => {
    const raw = JSON.stringify({ sections: { definition: "no_change" }, changes: [], currentAffiliation: null, links: [] });
    expect(parseAuthorVerdict(raw, { mode: "refresh", ...ctx })).toBeNull();
    expect(parseAuthorVerdict(raw, { mode: "refresh", currentS2AuthorId: "s2-x", emptyKeys: [] })).toMatchObject({ mode: "refresh" });
  });
});

describe("화면·기록 — not_found는 변경이 아니고, 바꿀 것 없음과 다른 말", () => {
  it("이력·내부 피드에서 빠진다 · 최신 검토는 실제 변경 행 우선 · 관리 칸 상태는 '쓸 자료를 찾지 못함'", async () => {
    const id = await seedLab();
    const at = new Date("2026-12-02T01:00:00Z");
    await db.insert(entityRevisions).values({ entityKind: "institution", entityId: id, sectionKey: "definition", action: "not_found", actor: "llm", reason: "공개 자료 없음", reviewedPaperIds: [], passDVersion: "ip1", createdAt: at });
    expect((await loadEntityHistory(db, "institution", id)).history).toEqual([]);
    expect(await recentEntityRevisions(db, 10)).toEqual([]);
    expect(await countEntityRevisions(db)).toBe(0);
    const r = await latestLlmReview(db, "institution", id);
    expect(r?.action).toBe("not_found");
    const s = entityRefreshState({ kind: "institution", checkedAt: at, profileRefreshRequestedAt: null, verifyAttempts: 0, runnerActiveSinceRequest: false, latestReview: r, providerPaused: false }, () => "12월 2일");
    expect(s).toMatchObject({ state: "done", text: "쓸 자료를 찾지 못함 · 12월 2일", canRequest: true });
    // 같은 회차에 실제 변경이 있으면 그 행이 앞선다(no_change와 같은 대우)
    await db.insert(entityRevisions).values({ entityKind: "institution", entityId: id, sectionKey: "usage", action: "create", actor: "llm", after: "글", reviewedPaperIds: [], passDVersion: "ip1", createdAt: at });
    expect((await latestLlmReview(db, "institution", id))?.action).toBe("create");
  });
});

describe("회차 로그 줄 — 칸마다 찾지 못함·버림을 칸 이름과 함께", () => {
  // 사례마다 자기 서재에서 따로 돈다 — 실패하면 어느 사례인지 제목이 말한다.
  it.each([
    // 소개 not_found → 결과 sections.definition = not_found · 로그 "소개 찾지 못함"
    { name: "소개 not_found → 로그 '소개 찾지 못함'", slug: "lab",
      definition: { not_found: "홈페이지·위키 — 공개 자료 없음" }, sections: { definition: "not_found" }, log: ["initial", "소개 찾지 못함"] },
    // 평소 갈래(씀)는 로그를 늘리지 않는다
    { name: "소개를 쓰면 로그가 늘지 않는다", slug: "lab-b",
      definition: { text: "Lab B는 서울의 연구소다(홈페이지).", reason: "홈페이지" }, sections: { definition: "created" }, log: ["initial"] },
  ])("기관 첫 프로필: $name", async ({ slug, definition, sections, log }) => {
    const { applyInstitutionVerdict } = await import("@/verify/institution/apply");
    await seedLab(slug);
    const v = createInstitutionVerifier({} as never);
    const target = (await selectInstitutionTargets(db, 10)).verify.find((t) => t.mode !== "promote" && t.slug === slug)!;
    await v.buildPrompt(db, target);
    const verdict = v.parse(answer({ definition }))!;
    const r = await applyInstitutionVerdict(db, target, verdict, { httpCheck: async () => ({ ok: true }) as never });
    expect(r.sections).toEqual(sections);
    expect(v.resultLogParts(r)).toEqual(log);
  });
});
