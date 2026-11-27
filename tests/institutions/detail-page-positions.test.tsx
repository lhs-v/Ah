/**
 * 기관 상세 /institutions/[slug] — 자리 줄 화면(기관 스펙 §17.4 기관)을 페이지 **실물**로 그린다(detail-page-redirect.test.ts와 같은 기법:
 * `@/db/client`는 PGlite, next/navigation은 던지는 목). 잡는 계약:
 *   - 블록 순서: `← 기관 목록` · `지도에서 OpenAI 보기 →` → 머리 → 소개 → 해마다 막대 → 논문(고르기 둘) → 사람(고르기 넷 + 표) → `▸ 관리`.
 *   - 머리 수 = 아래 블록과 같은 셈(서재 논문 = 첫째 목록 · 논문에 적힌 사람 = 사람 표 기본 고르기).
 *   - 옛 블록·시안은 없다: 서재 저자 표 · 유입·유출 표 · 따로 선 '오기 전' 절과 점프 곁말(#later-papers) · 시안 막대(?later=·&refs=).
 *   - 머리 끝 두 칸(소개 · 내 서재에서 — 2026-11-27 · 기관 스펙 §17.9): 원문 그대로 · 내 서재에서 아래 때 줄 · 관리에서 본문을 되풀이하지 않는다.
 *   - 관리 접힘 안: 프로필 갱신(쉬운 말 — 러너·잡 없음) · 표기 · 소개 고치기 · 이력(옛 "자동으로 쓴 소개 전문").
 * 무대: Kingma — Adam(2014 · University of Amsterdam · v9에 OpenAI 함께) · Glow(2018 · OpenAI).
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { eq } from "drizzle-orm";
import { entityRevisions, entitySections, institutions, papers, type PrintedAffiliations } from "@/db/schema";
import { addAuthorObservations } from "@/institutions/relations";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "./fixture";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/institutions/openai",
  useSearchParams: () => new URLSearchParams(),
}));

import InstitutionDetailPage from "@/app/institutions/[slug]/page";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const v1 = (institutions: Read["institutions"], versionDate: string): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: true,
  unassigned: [], institutions, version: "v1", versionDate,
});

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
    const oai = await seedInstitution(db, "openai", { name: "OpenAI" });
    await seedAlias(db, "University of Amsterdam", uva);
    await seedAlias(db, "OpenAI", oai);
    const adam = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
    const glow = await seedPaper(db, { title: "Glow: Generative Flow with Invertible 1x1 Convolutions", date: "2018-07-09" });
    await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: v1([
      { name: "University of Amsterdam", unit: null, printed: "University of Amsterdam", kind: "affiliation", authorPositions: [0] },
    ], "2014-12-22") }).where(eq(papers.id, adam));
    await db.update(papers).set({ printedAffiliations: v1([
      { name: "OpenAI", unit: null, printed: "OpenAI", kind: "affiliation", authorPositions: [0] },
    ], "2018-07-09") }).where(eq(papers.id, glow));
    const k = await seedAuthorRow(db, "diederik-p-kingma", { name: "Diederik P. Kingma" });
    await linkAuthor(db, adam, k, 0, "University of Amsterdam");
    await linkAuthor(db, glow, k, 0, "OpenAI");
    await rebuildPaperInstitutions(db);
    await addAuthorObservations(db, [{
      authorId: k, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adam, paperVersion: "v9",
      evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] },
    }]);
  })();
  return seeded;
}

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
async function page(slug: string, searchParams: Record<string, string> = {}): Promise<string> {
  await seed();
  const el = await InstitutionDetailPage({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(searchParams) });
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el as ReactElement}</AppRouterContext.Provider>);
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("기관 상세 — 자리 줄 화면(§17.4 기관)", () => {
  it("블록 순서와 머리 수 — 머리 `서재 논문 1편 · 논문에 적힌 사람 1명 · 2018` = 첫째 목록 1편 = 사람 표 기본 고르기 1명", async () => {
    const html = await page("openai");
    const text = textOf(html);
    expect(text).toContain("← 기관 목록");
    expect(text).toContain("지도에서 OpenAI 보기 →");
    expect(text).toMatch(/서재 논문 1편\s*·\s*논문에 적힌 사람 1명\s*·\s*2018/);
    expect(text).toContain("해마다 OpenAI가 소속으로 적힌 논문");
    expect(text).toContain("OpenAI가 소속으로 적힌 논문 1편");
    expect(text).toContain("저자가 OpenAI로 오기 전에 쓴 논문 1편");
    expect(text).toContain("논문에 OpenAI 소속으로 적힌 사람 1명");
    const at = (m: string) => html.indexOf(m);
    const order = [at("<h1"), at("해마다 OpenAI가"), at('id="papers"'), at('id="people"'), at('id="manage"')];
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
  it("사람 표 한 벌 — Kingma 행(적힌 해 2017–2018 · 2편 · 앞뒤 —) · 열 머리 · 도움말 한 번", async () => {
    const html = await page("openai");
    const text = textOf(html);
    expect(text).toContain("OpenAI 소속으로 적힌 해 OpenAI에 오기 전 OpenAI를 떠난 뒤");
    expect(text).toMatch(/Diederik P\. Kingma\s*2017–2018 · 2편/);
    expect((text.match(/일한 기간이 아닙니다/g) ?? []).length).toBe(1);
  });
  it("옛 블록·시안이 없다 — 서재 저자 표 · 유입·유출 · 따로 선 절과 점프 곁말 · 시안 막대 · 내부 말", async () => {
    const html = await page("openai", { later: "inline", refs: "1" }); // 옛 주소 칸은 무시된다
    for (const id of ["later-papers", "later-arrivals", "시안 고르기"]) expect({ id, has: html.includes(id) }).toEqual({ id, has: false });
    const text = textOf(html); // 보이는 글(속성 — 편집 단추의 title 등 — 은 뺀다)
    for (const gone of ["서재 저자", "유입", "유출", "시안 근거", "연도별 궤적", "서재에서의 궤적", "첫 쪽", "계열 전체", "직접"]) {
      expect({ gone, has: text.includes(gone) }).toEqual({ gone, has: false });
    }
  });
  it("관리 접힘 — 프로필 갱신(쉬운 말)·표기·소개 고치기 · 이력 · 접힌 채 · 러너·잡 낱말 없음", async () => {
    const html = await page("openai");
    const manage = html.slice(html.indexOf('id="manage"'));
    expect(html).toMatch(/<details id="manage"(?![^>]*open)/);
    for (const m of ["프로필 갱신", "표기", "소개 고치기 · 이력"]) expect(manage).toContain(m);
    expect(manage).not.toContain("자동으로 쓴 소개 전문"); // 본문은 머리 끝 칸이 보인다(2026-11-27)
    expect(textOf(manage)).not.toMatch(/러너|잡 관리|LLM/);
  });
  it("잎 기관(Amsterdam) — 둘째 목록이 없으면 고르기 없이 첫째 목록 이름 · 떠난 사람과 흐름 요약", async () => {
    const text = textOf(await page("university-of-amsterdam"));
    expect(text).toContain("University of Amsterdam이 소속으로 적힌 논문 1편");
    expect(text).not.toContain("오기 전에 쓴 논문");
    expect(text).toContain("University of Amsterdam에서 다른 기관으로 간 사람 1명");
    expect(text).toContain("University of Amsterdam을 떠난 사람이 간 곳 — OpenAI");
    expect(text.indexOf("떠난 사람이 간 곳")).toBeLessThan(text.indexOf("University of Amsterdam 소속으로 적힌 해 University")); // 흐름 요약은 표 위
  });

  // 마지막에 둔다 — 아래에서 OpenAI에 절을 넣으므로 앞 시험들은 절 없는 무대를 본다(파일 안 시험은 차례로 돈다).
  it("머리 끝 두 칸 — 소개 · 내 서재에서(원문 링크) · 때 줄(그 뒤 서재 논문 1편 더) · 관리에서 본문을 되풀이하지 않는다 · 막대보다 위", async () => {
    await seed();
    const db = await dbPromise;
    const [oai] = await db.select({ id: institutions.id }).from(institutions).where(eq(institutions.slug, "openai"));
    await db.insert(entitySections).values([
      { entityKind: "institution", entityId: oai.id, sectionKey: "definition", text: "OpenAI는 연구소다([홈페이지](https://openai.com)).", actor: "llm" },
      { entityKind: "institution", entityId: oai.id, sectionKey: "usage", text: "2018년 Glow가 서재에 있다(서재 논문).", actor: "llm" },
    ]);
    await db.insert(entityRevisions).values({
      entityKind: "institution", entityId: oai.id, sectionKey: "usage", action: "create", actor: "llm",
      reviewedPaperIds: [], passDVersion: "ip1", createdAt: new Date("2026-11-20T03:00:00Z"),
    });
    const html = await page("openai");
    const text = textOf(html);
    const flat = html.replace(/<[^>]+>/g, ""); // 링크가 글 가운데 있어 태그 자리를 빈칸 없이 지운다
    expect(flat).toContain("소개OpenAI는 연구소다(홈페이지).");
    expect(html).toContain('href="https://openai.com"');
    expect(text).toContain("내 서재에서 2018년 Glow가 서재에 있다(서재 논문).");
    expect(text).toContain("2026년 11월 20일 서재 기준 · 그 뒤 서재 논문 1편 더 — 다음 자동 처리에서 다시 씁니다");
    expect((text.match(/Glow가 서재에 있다/g) ?? []).length).toBe(1);
    const at = (m: string) => html.indexOf(m);
    expect(at("<h1")).toBeLessThan(at('class="entity-leads"'));
    expect(at('class="entity-leads"')).toBeLessThan(at("해마다 OpenAI가"));
  });
});
