// 저자 검증 프롬프트(스펙 §4.3) — 호출 직전 DB 재독·네트워크 0. 재료 표·규율 문장·출력 스키마·잠긴 절 문법.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authorIdentityRevisions, authors, entityRevisions, entitySections, papers, paperAuthors } from "@/db/schema";
import { AFFILIATION_RULE_LINES, AFFILIATION_SCHEMA, buildAffiliationPrompt, buildAuthorPrompt, AUTHOR_PROFILE_VERSION } from "@/verify/author/prompt";
import { selectAuthorTargets } from "@/verify/author/select";
import { observeAuthorAffiliation } from "@/institutions/relations";
import { seedAuthor, snapshotHitting, snapshotOf, snapPaper } from "./author-fixture";
import { SCREEN_AVOID, SCREEN_WORDS_RULE, outsideRules, rulesOf } from "./screen-words";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
async function targetOf(slug: string) {
  const f = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === slug);
  if (!f) throw new Error(`선별에 대상 없음: ${slug}`);
  return f;
}

describe("buildAuthorPrompt", () => {
  it("initial: 서재 표(제목·연도·venue·position·affiliation·공저자 상위 5)·authors 행·스냅샷 표 2·겹침 k/N·이상 신호·절 1종(소개)·규율·스키마", async () => {
    const a = await seedAuthor(db, "i-sutskever", { name: "I. Sutskever", papers: 3, over: {
      hIndex: 2, paperCount: 1, s2Affiliations: ["OpenAI"], s2Homepage: "https://example.org/ilya", aliases: ["Sutskever, I."], currentAffiliation: "SSI",
      profileSnapshot: snapshotHitting("i-sutskever", 0, { topCited: [snapPaper({ s2Id: "s2-top", title: "Top Cited One", citationCount: 999 })] }),
    } });
    // 서재 공저자 1명
    const [co] = await db.insert(authors).values({ name: "Co Author", slug: "co-author" }).returning({ id: authors.id });
    await db.insert(paperAuthors).values({ paperId: a.paperIds[0], authorId: co.id, position: 5 });
    // 잠긴 소개 1 + 저장된 '내 서재에서' 1(묻지 않는 절 — 프롬프트에 오르지 않는다)
    await db.insert(entitySections).values([
      { entityKind: "author", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 프로필", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "author", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);

    const p = await buildAuthorPrompt(db, await targetOf("i-sutskever"));
    for (const s of ["i-sutskever-p0", "NeurIPS", "Uni X", "Co Author", "I. Sutskever", "Sutskever, I.", "OpenAI", "https://example.org/ilya", "Top Cited One", "Outside Paper"]) expect(p).toContain(s);
    // 소속 세 출처(기관 스펙 §15.1) — 논문 첫 쪽(그 논문 당시) · S2 프로필(날짜 없음 — 근거가 아님) · LLM 확인 현 소속. 옛 층 번호는 없다.
    expect(p).toContain("· 논문에 적힌 소속: Uni X");
    expect(p).toContain("- S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 논문 당시·현재 소속의 근거가 아님): OpenAI · S2 홈페이지: https://example.org/ilya");
    // 현 소속 줄 = 지금 값 + 출처(관찰 근거) — 출처 없는 값은 "다시 확인할 값"으로(저자 스펙 §16).
    expect(p).toContain("- 현 소속: SSI — **출처 없음**");
    for (const old of ["2층", "1층", "논문 표기 소속", "현 소속(LLM 확인)", "논문 첫 쪽 소속"]) expect(p).not.toContain(old);
    expect(p).toContain("겹침 0/3");
    expect(p).toContain("**오해소 의심**");
    expect(p).toContain("이니셜형 표시명");
    expect(p).toContain("h-index 2 < 3");
    expect(p).toContain("S2 paperCount 1 < 서재 3편");
    // 잠긴 절: 맥락만·출력 제외(prompts.ts 잠금 문법 재사용).
    expect(p).toContain("[잠김]");
    expect(p).toContain("사용자가 쓴 프로필");
    expect(p).toContain("잠긴 절(definition)은 출력에 넣지 마라");
    expect(p).toContain('"sections": {}'); // 묻는 절이 소개 하나뿐이고 잠겼으니 쓸 칸이 없다
    expect(p).not.toContain('"definition": {"text"');
    // 2026-12-06 멈춤 — '내 서재에서'(usage)는 묻지 않는다: 출력 칸 · 현재 절 표 · 글 규율 줄이 없고, 저장된 글도 재료로 싣지 않는다.
    for (const gone of ['"usage"', "## usage", "3~5문장", "옛 궤적"]) expect(p, gone).not.toContain(gone);
    // 절 질문 표 = ENRICH_SECTION_LABELS.author 단일 원천.
    expect(p).toContain("누구인가(소속·직위·연구 분야·경력");
    // 규율·스키마.
    for (const s of ["공개 학술 프로필 범위", "연락처·가족·건강·주소·나이·사생활", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).toContain('"identity": {"verdict": "confirmed|mismatch|ambiguous"');
    expect(p).toContain('"kind": "homepage|scholar|github|affiliation"');
    expect(p).not.toContain('"changes"');
    // 현 소속 = { name, url, quote, asOf } | null + 규칙(출처 페이지 · S2·기억 아님 · 글자 그대로 · 날짜) — 저자 스펙 §16
    expect(p).toContain('"currentAffiliation": {"name": "기관 이름(그 페이지 표기 그대로)", "url": "https://… 그 소속을 직접 적은 페이지", "quote": "그 페이지의 문장·구절 글자 그대로(그 사람이 그 기관에 있다는 말 — 기관 이름만은 안 됨)", "asOf": "YYYY-MM-DD|YYYY-MM|YYYY 또는 null"} 또는 null');
    for (const s of ["그 소속을 직접 적은 페이지", "S2 프로필·기억·추측은 출처가 아니다", "글자 그대로", "quote가 실제로 있는지 확인", "YYYY-MM-DD·YYYY-MM·YYYY", "PDF는 확인할 수 없다"]) expect(p).toContain(s);
  });

  it("현 소속 줄 — 출처 있는 관찰이면 주소·문장·날짜, 사람 값이면 그렇다고, 없으면 (없음)", async () => {
    const a = await seedAuthor(db, "src", { over: { profileSnapshot: snapshotOf() } });
    await observeAuthorAffiliation(db, {
      authorId: a.id, raw: "Google DeepMind", validFrom: "2024-08-01", source: "author_verify",
      evidence: { url: "https://example.org/me", quote: "I am a research scientist at Google DeepMind", asOf: "2024-08", fetchedAt: "2026-11-16T00:00:00.000Z" },
    });
    expect(await buildAuthorPrompt(db, await targetOf("src")))
      .toContain("- 현 소속: Google DeepMind — 출처 https://example.org/me 「I am a research scientist at Google DeepMind」 (2024-08 기준)");
    const b = await seedAuthor(db, "usr", { over: { profileSnapshot: snapshotOf() } });
    await observeAuthorAffiliation(db, { authorId: b.id, raw: "Lab U", validFrom: "2026-11-01", source: "user", evidence: { revertOf: "x" } });
    expect(await buildAuthorPrompt(db, await targetOf("usr"))).toContain("- 현 소속: Lab U — 사람이 정한 값");
    await seedAuthor(db, "nob", { over: { profileSnapshot: snapshotOf() } });
    expect(await buildAuthorPrompt(db, await targetOf("nob"))).toContain("- 현 소속: (없음)");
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
    expect(p).toContain('"definition": {"text": string, "reason": string} | "no_change"'); // 글이 있는 소개는 본문 | no_change
    expect(p).not.toContain('"identity"');
    expect(p).toContain('"currentAffiliation": {"name"'); // refresh도 같은 꼴
    expect(p).toContain("null은 \"출처 있는 지금 소속을 찾지 못했다\"로 읽힌다");
    // ap2(2026-11-16): 현 소속 꼴이 { name, url, quote, asOf }로 바뀐 버전 · ap3(2026-12-02): 글 규율·재료 머리 화면 말·빈 칸 not_found —
    // passDVersion에 실린다(상향은 프로필을 다시 묻지 않는다). 2026-12-06 멈춤 — 호출 종류 설계 §4: 프로필이 '내 서재에서'를 묻지 않아
    // 글 규율 줄은 걷었다(src 주석과 같다) — 값은 "ap3" 그대로다.
    expect(AUTHOR_PROFILE_VERSION).toBe("ap3");
  });
});

// ── 소개 글의 화면 말(기관 스펙 §17.1 규칙 3 — 아홉 말·규율 줄은 ./screen-words.ts에 글자 그대로) ───────────────────────────────
// 2026-12-06 멈춤이 '내 서재에서' 글 규율 줄을 지우며 잃은 "화면에 쓰지 않는 말" 줄을 되살린 것과, 프롬프트 스스로 재료의 머리·이름표에 그 말을 쓰지 않는 것을 핀한다.
describe("buildAuthorPrompt — 소개 글의 화면 말(기관 스펙 §17.1 규칙 3)", () => {
  async function bothModes() {
    await seedAuthor(db, "fresh", { papers: 3, over: { profileSnapshot: snapshotHitting("fresh", 1) } }); // 소개가 비어 있다 — 열린 칸
    const refreshSnap = snapshotOf({ citationCount: 1412, topCited: [snapPaper({ s2Id: "new-1", title: "Brand New Paper" })] });
    await seedAuthor(db, "again", { papers: 3, over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z"),
      profileSnapshot: refreshSnap, profileSnapshotAtRefresh: snapshotOf({ citationCount: 1000 }),
    } });
    const initial = await buildAuthorPrompt(db, await targetOf("fresh"));
    const refresh = await buildAuthorPrompt(db, await targetOf("again"));
    expect(initial).toContain('"identity"'); // 두 모드가 정말 갈렸는지
    expect(refresh).toContain('"changes"');
    return { initial, refresh };
  }

  it("initial · refresh 모두 규율에 '화면에 쓰지 않는 말' 줄이 선다 — 아홉 말 그대로", async () => {
    const { initial, refresh } = await bothModes();
    for (const p of [initial, refresh]) expect(rulesOf(p)).toContain(SCREEN_WORDS_RULE);
  });

  it("규율 밖(머리 · 재료 이름표 · 재료 줄 · 현재 절)에는 아홉 말이 하나도 없다 — 모델이 재료 표의 머리 이름을 글에 옮겼다(2026-11-27 실측)", async () => {
    const { initial, refresh } = await bothModes();
    for (const p of [initial, refresh]) {
      for (const w of SCREEN_AVOID) expect(outsideRules(p), w).not.toContain(w);
      expect(p).toContain("· 논문에 적힌 소속: Uni X"); // 첫 논문의 소속 줄이 정말 실렸다(위 검사가 빈손으로 지나지 않게) — 이 줄의 이름표가 옛 "논문 첫 쪽 소속"이었다
    }
  });
});

describe("buildAffiliationPrompt — 지금 소속만 묻는 짧은 프롬프트(저자 스펙 §16.6)", () => {
  it("🔴 같은 규율 줄·같은 칸 · 알려진 것(이름·표기·S2 소속은 출처 아님·확인된 링크·현 소속 줄) · 서재 논문의 최근 첫 쪽 소속 · 지난 확인(까닭·그때 제안) · 신원·절·links는 묻지 않는다", async () => {
    const a = await seedAuthor(db, "ilya", { name: "Ilya Sutskever", papers: 3, over: {
      identityCheckedAt: t("2026-09-01T00:00:00Z"), identityVerdict: "confirmed", profileSnapshot: snapshotOf(),
      profileRefreshRequestedAt: t("2026-11-20T00:00:00Z"), aliases: ["I. Sutskever"], s2Affiliations: ["OpenAI"],
      links: [{ kind: "homepage", url: "https://ilya.example/", reason: "r" }],
    } });
    await db.insert(authorIdentityRevisions).values({
      authorId: a.id, action: "profile_set", actor: "llm", createdAt: t("2026-11-16T00:00:00Z"),
      evidence: { affiliationCheck: { state: "awaiting", reason: "검증기가 낸 문장에 기관 이름이 없음", previous: null, retracted: [], at: "2026-11-16T00:00:00.000Z",
        proposed: { name: "Safe Superintelligence Inc.", url: "https://ssi.inc/updates", quote: "I will be CEO of SSI", asOf: null } } },
    });
    const target = (await selectAuthorTargets(db, 50)).verify.find((x) => x.slug === "ilya")!;
    expect(target.mode).toBe("affiliation");
    const p = await buildAffiliationPrompt(db, target);
    expect(p).toContain("지금 소속 하나만");
    for (const line of AFFILIATION_RULE_LINES) expect(p).toContain(line);
    expect(p).toContain(`출력 형식(JSON): {${AFFILIATION_SCHEMA}}`);
    expect(p).toContain("표기 변형: I. Sutskever");
    expect(p).toContain("S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 출처가 아님): OpenAI");
    expect(p).toContain("개인 홈페이지: https://ilya.example/");
    expect(p).toContain("- 현 소속: (없음)");
    expect(p).toContain("2020 「ilya-p0」 — Uni X"); // 첫 쪽 소속이 있는 논문만(시드는 첫 논문에만 Uni X)
    expect(p).not.toContain("「ilya-p2」");
    expect(p).toContain("2026-11-16 확인하지 못한 까닭: 검증기가 낸 문장에 기관 이름이 없음");
    expect(p).toContain("그때 제안: Safe Superintelligence Inc. · https://ssi.inc/updates 「I will be CEO of SSI」");
    for (const absent of ['"identity"', '"sections"', '"links"', "canonicalName", "## S2 프로필 스냅샷"]) expect(p).not.toContain(absent);
  });
});

