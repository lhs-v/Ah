/**
 * 논문 페이지 /papers/[id] — 저자 소속 기록 시안을 페이지 **실물**로 그린다(PGlite · next/navigation 목 — 기관 상세 테스트와 같은 기법).
 * 잡는 계약: 기본 = line(레인 기준 줄 밑 한 줄 · 펼침 버튼) · chip(칩 줄 끝) · head(머리 저자 줄 꼬리 — 버튼 없음) · off(없음) · 막대는 늘 선다 ·
 * Adam(v1 첫 쪽 Amsterdam·Toronto · v9 관찰 OpenAI 2017-01-30) 줄 = `OpenAI · 2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽`.
 */
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { eq } from "drizzle-orm";
import { papers, type PrintedAffiliations } from "@/db/schema";
import { addAuthorObservations } from "@/institutions/relations";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
  usePathname: () => "/papers/x",
  useSearchParams: () => new URLSearchParams(),
}));

import PaperPage from "@/app/papers/[id]/page";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
let adamId = "";
let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    const uva = await seedInstitution(db, "university-of-amsterdam", { name: "University of Amsterdam" });
    const uoft = await seedInstitution(db, "university-of-toronto", { name: "University of Toronto" });
    const oai = await seedInstitution(db, "openai", { name: "OpenAI" });
    await seedAlias(db, "University of Amsterdam", uva);
    await seedAlias(db, "University of Toronto", uoft);
    await seedAlias(db, "OpenAI", oai);
    adamId = await seedPaper(db, { title: "Adam: A Method for Stochastic Optimization", date: "2014-12-22" });
    const read: Read = {
      v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: true, unassigned: [],
      institutions: [
        { name: "University of Amsterdam", unit: null, printed: "University of Amsterdam dpkingma@uva.nl", kind: "affiliation", authorPositions: [0] },
        { name: "University of Toronto", unit: null, printed: "University of Toronto", kind: "affiliation", authorPositions: [1] },
      ],
      version: "v1", versionDate: "2014-12-22",
    };
    await db.update(papers).set({ arxivId: "1412.6980", printedAffiliations: read }).where(eq(papers.id, adamId));
    const k = await seedAuthorRow(db, "diederik-p-kingma", { name: "Diederik P. Kingma" });
    const b = await seedAuthorRow(db, "jimmy-ba", { name: "Jimmy Ba" });
    await linkAuthor(db, adamId, k, 0, "University of Amsterdam");
    await linkAuthor(db, adamId, b, 1, "University of Toronto");
    await rebuildPaperInstitutions(db);
    await addAuthorObservations(db, [{
      authorId: k, raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: adamId, paperVersion: "v9",
      evidence: { kind: "affiliation", unit: null, printed: "University of Amsterdam, OpenAI", samePage: ["University of Amsterdam", "OpenAI"] },
    }]);
  })();
  return seeded;
}

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
async function page(later?: string): Promise<string> {
  await seed();
  const el = await PaperPage({ params: Promise.resolve({ id: adamId }), searchParams: Promise.resolve(later ? { later } : {}) });
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el as ReactElement}</AppRouterContext.Provider>);
}
const LINE = "2017년 1월 Kingma, University of Amsterdam과 OpenAI 함께 · v9 첫 쪽";

describe("논문 페이지 — 저자 소속 기록 시안(Adam)", () => {
  it("기본(line): 레인 기준 줄 밑 한 줄 펼침 버튼 · 막대(현재 = 한 줄)", async () => {
    const html = await page();
    expect(html).toContain(`<span style="color:var(--text)">OpenAI</span> · ${LINE}`);
    expect(html.indexOf("논문 첫 쪽에 적힌 소속")).toBeLessThan(html.indexOf('aria-controls="inst-panel-later"'));
    expect(html).toMatch(/aria-current="page"[^>]*>한 줄\(기본\)</);
    expect(html).toContain("이 논문 1곳");
  });
  it("chip: 칩 줄 끝 · head: 머리 저자 줄 꼬리(버튼 없음) · off: 없음", async () => {
    const chip = await page("chip");
    expect(chip.indexOf('aria-controls="inst-panel-later"')).toBeLessThan(chip.indexOf("논문 첫 쪽에 적힌 소속"));
    const head = await page("head");
    const tail = "Kingma, 2017년 1월 v9에 University of Amsterdam과 OpenAI 함께";
    expect(head).toContain(tail);
    expect(head.indexOf(tail)).toBeLessThan(head.indexOf("</summary>")); // 머리 저자 줄(다저자 summary) 안 — 레인보다 앞
    expect(head).not.toContain("inst-panel-later");
    const off = await page("off");
    expect(off).not.toContain("inst-panel-later");
    expect(off).not.toContain("v9에 University of Amsterdam");
    expect(off).toMatch(/aria-current="page"[^>]*>끄기</);
  });
});
