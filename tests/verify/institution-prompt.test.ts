// 기관 검증 프롬프트(기관 스펙 §5.3) — 호출 직전 DB 재독·네트워크 0. promote: raw 목록(층·편수)+기존 기관 목록(≤200). profile: 로컬 증거 표.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { INSTITUTION_ALIAS_LAYERS, authors, entityRevisions, entitySections, institutionAliases, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { buildInstitutionPrompt, INSTITUTION_LIST_CAP, INSTITUTION_PROFILE_VERSION } from "@/verify/institution/prompt";
import { aliasOccurrences } from "@/institutions/occurrences";
import { selectInstitutionTargets } from "@/verify/institution/select";
import { linkAuthor, seedAffiliatedPaper, seedAuthorRow, seedInstitution, seedLibraryInstitution, seedPaper, seedPendingRaw } from "./institution-fixture";
import { printed, seedPrintedFailed, seedPrintedRead } from "../institutions/printed-fixture";
import { axis, seedPaperVector, seedTaskAnchor } from "../helpers/anchors";
import { SCREEN_AVOID, SCREEN_WORDS_RULE, outsideRules, rulesOf } from "./screen-words";

let db: TestDb;
beforeEach(async () => { db = await createTestDb(); });
const t = (iso: string) => new Date(iso);
/** 등장 한 벌(occurrences.ts — 옛 rawOccurrences를 합쳤다)을 프롬프트 줄의 두 수로. */
async function occurrences(raws: string[]): Promise<Map<string, { papers: number; authors: number }>> {
  const occ = await aliasOccurrences(db, raws);
  return new Map([...occ].map(([raw, o]) => [raw, { papers: o.paperIds.size, authors: o.authors }] as const));
}
async function targetOf(pick: (x: Awaited<ReturnType<typeof selectInstitutionTargets>>["verify"][number]) => boolean) {
  const f = (await selectInstitutionTargets(db, 50)).verify.find(pick);
  if (!f) throw new Error("선별에 대상 없음");
  return f;
}

describe("buildInstitutionPrompt — promote", () => {
  it("raw 목록(층·논문 편수·저자 수) · 기존 기관 목록(slug·name·상위·흡수) · 규율·JSON 스키마", async () => {
    await seedPendingRaw(db, "Google Brain", { layer: "author_affiliation", occurs: false }); // 등장은 아래에서 직접(수를 단언한다)
    await seedPendingRaw(db, "Meta", { layer: "paper_org", occurs: false });
    await seedAffiliatedPaper(db, "p1", "Google Brain"); await seedAffiliatedPaper(db, "p2", "Google Brain", { org: "Meta" });
    await db.insert(authors).values({ name: "Cur", slug: "cur", currentAffiliation: "Meta" });
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    await seedLibraryInstitution(db, "google-deepmind", { name: "Google DeepMind", papers: 0, over: { parentId: g.id } });
    await seedLibraryInstitution(db, "google-brain-old", { name: "Google Brain (old)", papers: 0, over: { mergedIntoId: g.id } });
    const occ = await occurrences(["Google Brain", "Meta"]);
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
  it("층 범례(§15.1·§15.2) — 원장 층 전부의 뜻을 raw 목록 앞에 싣는다(줄의 '층 paper_byline'이 설명 없이 서지 않게)", async () => {
    await seedPendingRaw(db, "Qwen Team", { layer: "paper_byline" });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain("층 = 그 표기가 처음 발견된 곳 · 논문 = 그 표기가 나온 서재 논문 수 · 저자 = 현 소속이 그 표기인 저자 수");
    for (const layer of INSTITUTION_ALIAS_LAYERS) expect(p, layer).toMatch(new RegExp(`^- ${layer}: \\S`, "m")); // 층이 늘면 범례도 는다(Record)
    expect(p).toContain("- author_affiliation: 논문 첫 쪽에 그 저자의 소속으로 적힌 이름");
    expect(p).toContain("- paper_byline: 첫 쪽에 저자 표시 없이 적힌 팀·조직 바이라인, 또는 서재 저자 목록 밖 사람의 소속");
    expect(p).toContain("- paper_org: 서재가 논문 단위로 적어 둔 기관 값");
    expect(p).toContain("- current_affiliation: 저자 검증(LLM)이 확인한 그 저자의 현 소속");
    expect(p.indexOf("- paper_byline: ")).toBeLessThan(p.indexOf('[1] "Qwen Team" · 층 paper_byline')); // 범례가 목록보다 먼저
  });
  it("팀 바이라인 규칙(§15.4) — 팀 기관 + 모기업 parent(qwen-team 상위 alibaba) · 회사 이름은 그 회사 · skip 아님", async () => {
    await seedPendingRaw(db, "Kimi Team", { layer: "paper_byline" });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    for (const s of [
      "팀 바이라인(\"X Team\"·\"Qwen\"·\"Kimi\"·\"Llama Core Team\"", "회사 안의 팀이다", "그 팀 이름의 기관이 기존 목록에 있으면 existing",
      "name은 **적힌 팀 이름 그대로**", "parent는 그 회사의 기존 slug(회사가 목록에 없으면 null)", "qwen-team(Qwen Team, 상위 alibaba)",
      "회사 이름 자체가 적힌 바이라인(\"DeepSeek-AI\")은 그 회사다", "팀 바이라인은 skip이 아니다",
    ]) expect(p).toContain(s);
    expect(p).toContain('"name": "new일 때 기관의 공식 영문 표기(팀 바이라인은 적힌 팀 이름)"'); // 스키마 설명도 같은 말
    expect(p).toContain('"parent": "new일 때 상위 조직의 기존 slug 또는 null"'); // 팀의 모기업은 parent 칸(parse.ts — 미지 slug는 apply가 null 강등)
  });
  it("등장(occurrences.ts) — affiliations 배열 항목 전부(겸직 둘째 소속 raw도 편수에 든다 · 같은 논문은 1편 · trim 키)", async () => {
    const { paperId } = await seedAffiliatedPaper(db, "p1", "Google Brain");
    const other = await db.insert(authors).values({ name: "Dual", slug: "dual" }).returning();
    await db.insert(paperAuthors).values({ paperId, authorId: other[0].id, position: 1, affiliation: "MIT", affiliations: ["MIT", " Google Brain "] });
    const occ = await occurrences(["Google Brain", "MIT"]);
    expect(occ.get("Google Brain")).toEqual({ papers: 1, authors: 0 }); // 같은 논문 두 저자 → 1편
    const dual = await seedAffiliatedPaper(db, "p2", "Stanford");
    await db.update(paperAuthors).set({ affiliations: ["Stanford", "MIT"] }).where(eq(paperAuthors.paperId, dual.paperId));
    expect((await occurrences(["MIT"])).get("MIT")).toEqual({ papers: 2, authors: 0 }); // 둘째 소속 raw
  });
  it("등장(occurrences.ts) — 첫 쪽 바이라인(§15.2)도 편수에 든다(논문당 1회 · trim 키) · now_at·위치 있는 이름·실패 기록은 세지 않는다", async () => {
    await seedPendingRaw(db, "Qwen Team", { layer: "paper_byline", occurs: false });
    const team = await seedPaper(db, { title: "team report", date: "2024-01-01" });
    await seedPrintedRead(db, team, [printed(" Qwen Team ", [], "team"), printed("Qwen Team")]); // 같은 논문 두 줄 → 1편
    const other = await seedPaper(db, { title: "other report", date: "2024-02-01" });
    await seedPrintedRead(db, other, [printed("Qwen Team", [], "team")]);
    const skipped = await seedPaper(db, { title: "skipped", date: "2024-03-01" });
    await seedPrintedRead(db, skipped, [printed("Qwen Team", [], "now_at"), printed("Qwen Team", [0])]);
    await seedPrintedFailed(db, await seedPaper(db, { title: "unread", date: "2024-04-01" }));
    await seedAffiliatedPaper(db, "p-aff", "Qwen Team"); // 저자 층 +1(다른 논문 — 층을 가로질러 distinct)
    expect((await occurrences(["Qwen Team"])).get("Qwen Team")).toEqual({ papers: 3, authors: 0 });
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    expect(p).toContain('"Qwen Team" · 층 paper_byline · 논문 3편 · 저자 0명');
  });

  // 2026-11-16: 옛 목록은 slug 순 앞 200곳에서 잘려, 목록 밖 기관과 같은 이름의 새 기관이 실DB에 33번 생겼다(same-name.ts 머리주석).
  it("표기마다 이름이 닮은 기존 기관 — 약어(UCLA)·낱말(UT-Austin)·앞부분(Penn)·원장 표기(흡수된 쌍둥이의 표기도 정본 이름) · 없으면 (없음) · 같은 이름 new 금지 규율", async () => {
    const ucla = await seedInstitution(db, "university-of-california-los-angeles", { name: "University of California, Los Angeles" });
    const twin = await seedInstitution(db, "university-of-california-los-angeles-2", { name: "University of California, Los Angeles", mergedIntoId: ucla });
    await db.insert(institutionAliases).values({ raw: "Samueli School, UCLA", institutionId: twin, source: "llm", layer: "author_affiliation" });
    await seedInstitution(db, "university-of-pennsylvania", { name: "University of Pennsylvania" });
    await seedInstitution(db, "the-university-of-texas-at-austin", { name: "The University of Texas at Austin" });
    await seedInstitution(db, "stanford-university", { name: "Stanford University" });
    for (const raw of ["UCLA", "UT-Austin", "Penn", "Samueli School of Engineering", "Independent Researcher"]) await seedPendingRaw(db, raw);
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    const line = (raw: string, cands: string) => `"${raw}" · 층 author_affiliation · 논문 0편 · 저자 1명\n    이름이 닮은 기존 기관: ${cands}`;
    expect(p).toContain(line("UCLA", "university-of-california-los-angeles — University of California, Los Angeles"));
    expect(p).toContain(line("UT-Austin", "the-university-of-texas-at-austin — The University of Texas at Austin"));
    expect(p).toContain(line("Penn", "university-of-pennsylvania — University of Pennsylvania"));
    expect(p).toContain(line("Samueli School of Engineering", "university-of-california-los-angeles — University of California, Los Angeles")); // 흡수된 쌍둥이의 원장 표기
    expect(p).toContain(line("Independent Researcher", "(없음)"));
    expect(p).toContain("기존 기관과 **같은 이름으로 new를 만들지 마라**");
    expect(p).toContain("이름이 닮은 기존 기관 = 이름 낱말·약어가 그 표기와 겹치는 기존 기관(같은 기관이라는 뜻은 아니다 — 판정은 너의 몫)");
    expect(p).toContain("# 기존 기관 5곳(slug — 정본 이름)"); // 상한 이하 — 전부(흡수된 행도 흡수 표시와 함께)
    expect(p).toContain("- university-of-california-los-angeles-2 — University of California, Los Angeles (흡수됨 → university-of-california-los-angeles)");
  });
  it("기존 기관이 INSTITUTION_LIST_CAP을 넘으면 표기들의 닮은 기관 + 상위 기관만 — slug 순으로 맨 뒤여도 그 표기의 기관은 선다 · 나머지는 '…외 N곳'", async () => {
    expect(INSTITUTION_LIST_CAP).toBeGreaterThanOrEqual(499); // 11-16 실DB 499곳은 전부 싣는다
    await seedPendingRaw(db, "Zeta University, Dept. of CS");
    await db.insert(institutions).values(Array.from({ length: INSTITUTION_LIST_CAP + 5 }, (_, i) => ({ slug: `i-${String(i).padStart(3, "0")}`, name: `Filler Institute ${i}` })));
    const acme = await seedInstitution(db, "acme", { name: "Acme" });
    await seedInstitution(db, "acme-lab", { name: "Acme Lab", parentId: acme });
    await seedInstitution(db, "zz-zeta-university", { name: "Zeta University" }); // slug 순 맨 뒤 — 옛 목록이면 잘린 자리
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "promote"));
    const total = INSTITUTION_LIST_CAP + 8;
    expect(p).toContain(`# 기존 기관 ${total}곳 중 2곳(slug — 정본 이름 · 표기와 이름이 닮은 기관 + 상위 기관)`);
    expect(p).toContain("- acme — Acme"); // 상위가 될 기관(산하를 둔 기관) — new의 parent 재료
    expect(p).toContain("- zz-zeta-university — Zeta University");
    expect(p).toContain("이름이 닮은 기존 기관: zz-zeta-university — Zeta University");
    expect(p).not.toContain("- i-000 — Filler Institute 0");
    expect(p).toContain(`…외 ${total - 2}곳 — 이 묶음의 표기와 이름이 닮지 않아 뺐다`);
  });
});

describe("buildInstitutionPrompt — initial/refresh", () => {
  it("initial: 헤더(이름·상위·별칭)·서재 논문 연도별·궤적 표·상위 저자·유입/유출·절 1종(소개 — 잠금 문법)·규율·스키마(changes 없음)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 0 });
    const a = await seedLibraryInstitution(db, "deepmind", { name: "Google DeepMind", papers: 3, over: { parentId: g.id } });
    await db.insert(institutionAliases).values([
      { raw: "DeepMind", institutionId: a.id, source: "rule", layer: "author_affiliation" },
      { raw: "Google DeepMind", institutionId: a.id, source: "manual", layer: "paper_org" },
      { raw: "DeepMind Technologies (S2)", institutionId: a.id, source: "llm", layer: "author_affiliation" }, // 지금 어디에도 없는 옛 표기
    ]);
    // 별칭 목록은 지금 쓰이는 표기만(§15.6) — 두 표기가 논문 소속·현재 소속으로 나온다.
    await seedAffiliatedPaper(db, "dm-aff", "DeepMind");
    await db.insert(authors).values({ name: "Cur", slug: "cur-gdm", currentAffiliation: "Google DeepMind" });
    // 잠긴 소개 1 + 저장된 '내 서재에서' 1(묻지 않는 절 — 프롬프트에 오르지 않는다)
    await db.insert(entitySections).values([
      { entityKind: "institution", entityId: a.id, sectionKey: "definition", text: "사용자가 쓴 소개", actor: "user", lockedAt: t("2026-09-01T00:00:00Z") },
      { entityKind: "institution", entityId: a.id, sectionKey: "usage", text: "옛 궤적", actor: "llm" },
    ]);
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    for (const s of ["Google DeepMind", "상위: Google", "DeepMind, Google DeepMind (지금 쓰이지 않는 옛 표기 1개 제외)", "deepmind-p0", "NeurIPS", "## 해마다 영역", "## 상위 저자", "## 오간 사람 — 다른 기관에서 옮겨 온 사람", "## 오간 사람 — 다른 기관으로 옮겨 간 사람", "[잠김]", "사용자가 쓴 소개", "잠긴 절(definition)은 출력에 넣지 마라"]) expect(p).toContain(s);
    expect(p).not.toContain("DeepMind Technologies (S2)");
    expect(p).toContain("어떤 곳인가"); // ENRICH_SECTION_LABELS.institution = INSTITUTION_SECTION_LABEL(T1) 단일 원천
    expect(p).toContain('"sections": {}'); // 묻는 절이 소개 하나뿐이고 잠겼으니 쓸 칸이 없다
    expect(p).not.toContain('"definition": {"text"');
    expect(p).toContain('"kind": "homepage|research|github"');
    for (const s of ["공개 정보 범위", "추측 URL 금지", "출처 유형", "한국어", "영어 고유명사"]) expect(p).toContain(s);
    expect(p).not.toContain('"changes"');
    // 2026-12-06 멈춤 — '내 서재에서'(usage)는 묻지 않는다: 출력 칸 · 현재 절 표 · 글 규율 줄이 없고, 저장된 글도 재료로 싣지 않는다
    // (서재 논문·해마다 영역·상위 저자·오간 사람 표는 소개의 맥락으로 남는다 — 위).
    for (const gone of ['"usage"', "## usage", "3~5문장", "usage의 재료는", "옛 궤적"]) expect(p, gone).not.toContain(gone);
    // 옛 규율 줄 "로컬 증거(서재 논문·궤적·저자·이동)"(2026-11-27에 걷었다)는 모델이 그 말을 글에 옮기게 했다.
    expect(p).not.toContain("로컬 증거(서재 논문·궤적·저자·이동)");
  });
  // 11-16 행위 변경 둘: ① 사람 수 = 상대 기관별 서로 다른 저자(전엔 이동 건수 — 같은 사람이 같은 쌍을 두 번 옮기면 2명)
  // ② 산하를 둔 기관은 기관 페이지 ⑧과 같은 계열 단위 행(movement.ts flowsOf — 같은 계열 안의 이동은 유입·유출이 아니다).
  it("유입·유출 요약 — 상대 기관별 서로 다른 저자 · 산하를 둔 기관은 계열 단위(산하로 온 사람도 유입, 계열 안 이동은 빠진다)", async () => {
    const g = await seedLibraryInstitution(db, "google", { name: "Google", papers: 3 });
    const gdm = await seedInstitution(db, "google-deepmind", { name: "Google DeepMind", parentId: g.id });
    const gr = await seedInstitution(db, "google-research", { name: "Google Research", parentId: g.id });
    const openai = await seedInstitution(db, "openai", { name: "OpenAI" });
    for (const [raw, id] of [["Google", g.id], ["Google DeepMind", gdm], ["Google Research", gr], ["OpenAI", openai]] as const) {
      await db.insert(institutionAliases).values({ raw, institutionId: id, source: "rule", layer: "author_affiliation" });
    }
    const column = async (slug: string, cells: [string, string][], currentAffiliation?: string) => {
      const authorId = await seedAuthorRow(db, slug, { name: slug, currentAffiliation: currentAffiliation ?? null });
      for (const [date, aff] of cells) await linkAuthor(db, await seedPaper(db, { title: `${slug}-${date}`, date }), authorId, 0, aff);
    };
    // kim: OpenAI → DeepMind → OpenAI → DeepMind — 유입 OpenAI는 두 번이지만 한 사람
    await column("kim", [["2019-01-01", "OpenAI"], ["2020-01-01", "Google DeepMind"], ["2021-01-01", "OpenAI"], ["2022-01-01", "Google DeepMind"]]);
    // lee: Research → Google(계열 안 — 유입 아님) → 현재 OpenAI(꼬리 — 유출)
    await column("lee", [["2019-01-01", "Google Research"], ["2020-01-01", "Google"]], "OpenAI");
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial" && x.slug === "google"));
    // 머리 이름은 화면 말(2026-12-02 — "유입·유출"이 글로 샜다).
    expect(p).toContain("## 오간 사람 — 다른 기관에서 옮겨 온 사람\n- OpenAI: 1명(kim)\n\n");
    expect(p).toContain("## 오간 사람 — 다른 기관으로 옮겨 간 사람\n- OpenAI: 2명(kim, lee)\n\n");
    expect(p).not.toContain("- Google Research: "); // 옛 규칙은 lee의 Research → Google을 Google의 유입으로 셌다
  });
  it("서재 논문 줄 — via paper_byline·paper_org 링크는 저자 수(0명) 대신 원천을 적는다(§15.2 — 저자 표시 없이 적힌 기관 · 논문 단위 기관)", async () => {
    const a = await seedLibraryInstitution(db, "qwen-team", { name: "Qwen Team", papers: 3 });
    await db.update(paperInstitutions).set({ via: "paper_byline", authorCount: 0 }).where(eq(paperInstitutions.paperId, a.paperIds[0]));
    await db.update(paperInstitutions).set({ via: "paper_org", authorCount: 0 }).where(eq(paperInstitutions.paperId, a.paperIds[1]));
    const [byline] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[0]));
    const [org] = await db.select({ title: papers.title }).from(papers).where(eq(papers.id, a.paperIds[1]));
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    expect(p).toMatch(new RegExp(`${byline.title}[^\\n]* · 논문에 저자 표시 없이 적힌 기관`)); // 화면 말(기관 스펙 §17.1 — 옛 "첫 쪽 바이라인(저자 표시 없음)"은 내부 말)
    expect(p).toMatch(new RegExp(`${org.title}[^\\n]* · 논문 단위 기관\\(서재 기록\\)`));
    expect(p).not.toContain("소속 저자 0명");
    expect(p).toContain("소속 저자 1명"); // 나머지 한 편(author_affiliation)은 그대로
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
    expect(p).toContain("## 마지막 프로필 갱신 뒤 달라진 것");
    expect(p).toContain(formatInstitutionDiff(diffInstitutionSnapshots(base, now)) || "지표 변화 없음");
    expect(p).toContain(`서재 신규 논문: ${third.title}`);
    expect(p).toContain("이전 소개 본문"); expect(p).toContain("2026-08-01");
    expect(p).toContain('"changes": [string]');
    expect(p).toContain('"definition": {"text": string, "reason": string} | "no_change"'); // 글이 있는 소개는 본문 | no_change
    // ip2(2026-12-02): 글 규율·재료 머리 화면 말·서재 논문 한 벌 — 상향은 프로필을 다시 묻지 않는다. 2026-12-06 멈춤 — 호출 종류 설계 §4: 프로필이
    // '내 서재에서'를 묻지 않아 글 규율 줄은 걷었다(src 주석과 같다) — 값은 "ip2" 그대로다.
    expect(INSTITUTION_PROFILE_VERSION).toBe("ip2");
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
  it("궤적 줄의 앵커 밖 논문은 '그 밖의 영역'으로 싣는다 — 내부 말 '잔여'가 글로 샜다(2026-12-02 화면 말)", async () => {
    await seedLibraryInstitution(db, "lab", { papers: 3 }); // 앵커가 없다 — 논문마다 앵커 밖
    const p = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial"));
    expect(p).toContain("- 2020: 그 밖의 영역 1");
  });
});

// ── 소개 글의 화면 말(기관 스펙 §17.1 규칙 3 — 아홉 말·규율 줄은 ./screen-words.ts에 글자 그대로 · 저자 프롬프트의 같은 핀은 author-prompt.test.ts) ───
// 2026-12-06 멈춤이 '내 서재에서' 글 규율 줄을 지우며 잃은 "화면에 쓰지 않는 말" 줄을 되살린 것과, 프롬프트 스스로 재료의 머리·이름표에 그 말을 쓰지 않는 것을 핀한다.
describe("buildInstitutionPrompt — 소개 글의 화면 말(기관 스펙 §17.1 규칙 3)", () => {
  async function bothModes() {
    // 서재 논문 줄 셋 — 저자 소속 · 저자 표시 없이 적힌 기관(paper_byline) · 논문 단위 기관(paper_org): 줄마다 근거 말이 붙는다.
    const a = await seedLibraryInstitution(db, "qwen-team", { name: "Qwen Team", papers: 3 });
    await db.update(paperInstitutions).set({ via: "paper_byline", authorCount: 0 }).where(eq(paperInstitutions.paperId, a.paperIds[0]));
    await db.update(paperInstitutions).set({ via: "paper_org", authorCount: 0 }).where(eq(paperInstitutions.paperId, a.paperIds[1]));
    const b = await seedLibraryInstitution(db, "meta", { name: "Meta AI", papers: 3, over: { profileCheckedAt: t("2026-09-01T00:00:00Z"), profileRefreshRequestedAt: t("2026-09-05T00:00:00Z") } });
    const initial = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "initial" && x.slug === "qwen-team"));
    const refresh = await buildInstitutionPrompt(db, await targetOf((x) => x.mode === "refresh" && x.slug === b.slug));
    expect(initial).not.toContain('"changes"'); // 두 모드가 정말 갈렸는지
    expect(refresh).toContain('"changes"');
    return { initial, refresh };
  }

  it("initial · refresh 모두 규율에 '화면에 쓰지 않는 말' 줄이 선다 — 아홉 말 그대로", async () => {
    const { initial, refresh } = await bothModes();
    for (const p of [initial, refresh]) expect(rulesOf(p)).toContain(SCREEN_WORDS_RULE);
  });

  it("규율 밖(머리 · 재료 이름표 · 재료 줄 · 현재 절)에는 아홉 말이 하나도 없다 — 저자 표시 없이 적힌 기관의 줄 근거도(옛 '첫 쪽 바이라인')", async () => {
    const { initial, refresh } = await bothModes();
    for (const p of [initial, refresh]) {
      for (const w of SCREEN_AVOID) expect(outsideRules(p), w).not.toContain(w);
    }
    expect(initial).toContain("· 논문에 저자 표시 없이 적힌 기관"); // 그 줄이 정말 실렸다(위 검사가 빈손으로 지나지 않게)
  });
});
