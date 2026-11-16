/**
 * 기관 상세 /institutions/[slug] — 저자 소속 기록 시안 네 갈래를 페이지 **실물**로 그린다(detail-page-redirect.test.ts와 같은 기법:
 * `@/db/client`는 PGlite, next/navigation은 던지는 목). 잡는 계약: 기본 = section(⑥ 뒤 절) · inline(⑥ 안 꼬리표) · authors(⑧ 사람 단위) · off(지금) ·
 * 어느 시안에서도 머리 수(서재 n편)·⑥ 편수는 이 기관 논문만 · 시안 막대는 늘 선다(현재 시안 aria-current).
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { eq } from "drizzle-orm";
import { papers, type PrintedAffiliations } from "@/db/schema";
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
async function page(later?: string): Promise<string> {
  await seed();
  const el = await InstitutionDetailPage({ params: Promise.resolve({ slug: "openai" }), searchParams: Promise.resolve(later ? { later } : {}) });
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el as ReactElement}</AppRouterContext.Provider>);
}

describe("기관 상세 — 저자 소속 기록 시안", () => {
  it("기본(section): ⑥ 뒤 따로 선 절 · 머리 수와 ⑥ 편수는 OpenAI 논문(Glow)만 · ⑥ 곁말 링크 · 막대", async () => {
    const html = await page();
    expect(html).toContain("서재 1편");
    expect(html).toContain("연도별 서재 논문 1편");
    expect(html).toContain('href="#later-papers"');
    expect(html).toContain("OpenAI로 오기 전 저자가 쓴 논문 1편 · 첫 쪽엔 OpenAI 없음");
    expect(html).toMatch(/>Kingma<\/a>, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께/);
    expect(html.indexOf('id="papers"')).toBeLessThan(html.indexOf('id="later-papers"'));
    expect(html.indexOf('id="later-papers"')).toBeLessThan(html.indexOf("서재 저자 "));
    expect(html).toContain('aria-label="시안 고르기"');
    expect(html).toMatch(/aria-current="page"[^>]*>따로 선 절\(기본\)</);
  });
  it("inline: ⑥ 안 꼬리표 행 · ⑥ 편수는 그대로 · 따로 선 절은 없다", async () => {
    const html = await page("inline");
    expect(html).toMatch(/연도별 서재 논문 1편<span[^>]*> · 저자 기록으로 이어진 1편은 세지 않음/);
    expect(html).toContain("저자 기록</span>");
    expect(html.indexOf(">Adam: A Method")).toBeLessThan(html.indexOf(">Glow:")); // 해 자리(2014 < 2018)
    expect(html).not.toContain('id="later-papers"');
    expect(html).toContain("서재 1편");
  });
  it("authors: ⑧ 들어온 사람 단위 표 · off: 아무것도 없다(막대만)", async () => {
    const authors = await page("authors");
    expect(authors).toContain("OpenAI로 온 저자 1명 · 그 기록 날짜 전에 쓴 서재 논문");
    expect(authors).toContain("2017년 1월 Adam v9 첫 쪽");
    expect(authors).not.toContain('id="later-papers"');
    const off = await page("off");
    expect(off).not.toContain("오기 전 저자가 쓴 논문");
    expect(off).not.toContain("저자 기록으로 이어진");
    expect(off).not.toContain("OpenAI로 온 저자");
    expect(off).toMatch(/aria-current="page"[^>]*>끄기</);
  });
});
