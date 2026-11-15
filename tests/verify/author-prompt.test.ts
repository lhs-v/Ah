// 저자 검증 프롬프트(스펙 §4.3) — 호출 직전 DB 재독·네트워크 0. 재료 표·규율 문장·출력 스키마·잠긴 절 문법.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, entityRevisions, entitySections, papers, paperAuthors } from "@/db/schema";
import { buildAuthorPrompt, AUTHOR_PROFILE_VERSION } from "@/verify/author/prompt";
import { selectAuthorTargets } from "@/verify/author/select";
import { seedAuthor, snapshotHitting, snapshotOf, snapPaper } from "./author-fixture";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
async function targetOf(slug: string) {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}

describe("buildAuthorPrompt", () => {
  it("initial: 서재 표(제목·연도·venue·position·affiliation·공저자 상위 5)·authors 행·스냅샷 표 2·겹침 k/N·이상 신호·절 2종·규율·스키마", async () => {
    const a = await seedAuthor(db, "i-sutskever", { name: "I. Sutskever", papers: 3, over: {
      hIndex: 2, paperCount: 1, s2Affiliations: ["OpenAI"], s2Homepage: "https://example.org/ilya", aliases: ["Sutskever, I."], currentAffiliation: "SSI",
      profileSnapshot: snapshotHitting("i-sutskever", 0, { topCited: [snapPaper({ s2Id: "s2-top", title: "Top Cited One", citationCount: 999 })] }),
    } });
    // 서재 공저자 1명
    const [co] = await db.insert(authors).values({ name: "Co Author", slug: "co-author" }).returning({ id: authors.id });
    await db.insert(paperAuthors).values({ paperId: a.paperIds[0], authorId: co.id, position: 5 });
    // 잠긴 절 1 + 열린 절 1
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 프로필", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "author", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);

    const p = await buildAuthorPrompt(db, await targetOf("i-sutskever"));
    for (const s of ["i-sutskever-p0", "NeurIPS", "Uni X", "Co Author", "I. Sutskever", "Sutskever, I.", "OpenAI", "https://example.org/ilya", "Top Cited One", "Outside Paper"]) expect(p).toContain(s);
    // 소속 세 출처(기관 스펙 §15.1) — 논문 첫 쪽(그 논문 당시) · S2 프로필(날짜 없음 — 근거가 아님) · LLM 확인 현 소속. 옛 층 번호는 없다.
    expect(p).toContain("· 논문 첫 쪽 소속: Uni X");
    expect(p).toContain("- S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 논문 당시·현재 소속의 근거가 아님): OpenAI · S2 홈페이지: https://example.org/ilya");
    expect(p).toContain("- 현 소속(LLM 확인): SSI");
    for (const old of ["2층", "1층", "논문 표기 소속"]) expect(p).not.toContain(old);
    expect(p).toContain("겹침 0/3");
    expect(p).toContain("**오해소 의심**");
    expect(p).toContain("이니셜형 표시명");
    expect(p).toContain("h-index 2 < 3");
    expect(p).toContain("S2 paperCount 1 < 서재 3편");
    // 잠긴 절: 맥락만·출력 제외(prompts.ts 잠금 문법 재사용).
    expect(p).toContain("[잠김]");
    expect(p).toContain("사용자가 쓴 프로필");
    expect(p).toContain("잠긴 절(definition)은 출력에 넣지 마라");
    expect(p).toContain('"usage": {"text": string, "reason": string} | "no_change"');
    expect(p).not.toContain('"definition": {"text"');
    // 절 질문 표 = ENRICH_SECTION_LABELS.author 단일 원천.
    expect(p).toContain("누구인가(소속·직위·연구 분야·경력");
    // 규율·스키마.
    for (const s of ["공개 학술 프로필 범위", "연락처·가족·건강·주소·나이·사생활", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).toContain('"identity": {"verdict": "confirmed|mismatch|ambiguous"');
    expect(p).toContain('"kind": "homepage|scholar|github|affiliation"');
    expect(p).not.toContain('"changes"');
  });

  it("refresh: identity 블록 없음 · diffAuthorSnapshots 문단(신규 편·인용 +) · 최신 llm 행 대비 서재 신규 논문 · 이전 절 본문·작성일", async () => {
    const base = snapshotOf({ citationCount: 1000, topCited: [snapPaper({ s2Id: "old" })] });
    const latest = snapshotOf({ citationCount: 1412, topCited: [snapPaper({ s2Id: "old" }), snapPaper({ s2Id: "new-1", title: "Brand New Paper" })] });
    const a = await seedAuthor(db, "ref", { papers: 3, over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
      profileSnapshot: latest, profileSnapshotAtRefresh: base,
    } });
    await db.insert(entitySections).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", text: "이전 프로필 본문", actor: "llm", updatedAt: t("2026-08-01T00:00:00Z") });
    // 최신 llm 검토는 2편만 봤다 → 셋째 논문이 "서재 신규".
    await db.insert(entityRevisions).values({ entityKind: "author", entityId: a.id, sectionKey: "definition", action: "create", after: "이전 프로필 본문", reviewedPaperIds: a.paperIds.slice(0, 2), passDVersion: AUTHOR_PROFILE_VERSION, actor: "llm" });
    const [third] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[2]));

    const p = await buildAuthorPrompt(db, await targetOf("ref"));
    expect(p).toContain("Brand New Paper");
    expect(p).toContain("인용 +412");
    expect(p).toContain(`서재 신규 논문: ${third.title}`);
    expect(p).toContain("이전 프로필 본문");
    expect(p).toContain("2026-08-01");
    expect(p).toContain('"changes": [string]');
    expect(p).not.toContain('"identity"');
    expect(AUTHOR_PROFILE_VERSION).toBe("ap1");
  });
});
