/**
 * 논문 페이지 /papers/[id] — 저자 블록(기관 스펙 §17.4 논문 · 자리 줄)을 페이지 **실물**로 그린다(PGlite · next/navigation 목 — 기관 상세
 * 테스트와 같은 기법). 잡는 계약:
 *   - 메타 줄 `2014년 12월 · 저자 2명`(기관 꼬리·1저자·"외 N명" 없음) → 저자 블록(저자 순서) → 레인.
 *   - 출처 보이기 B가 기본(2026-11-18 사용자 결정): Adam(v1 Amsterdam·Toronto · v9 관찰 OpenAI 2017-01-30) Kingma 줄 =
 *     `Diederik P. Kingma · University of Amsterdam · → OpenAI 2017(함께 적힘)` — 길이 사람 카드를 여는 단추 · `출처 ▾` 알약 없음.
 *   - 옛 기관 칩 레인 · "논문 첫 쪽에 적힌 소속" 기준 줄 · 뒤 기록 줄 · 시안 막대(?later= · ?src=)는 없다(옛 주소 칸은 무시된다).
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

const { dbPromise, cookieJar } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
  cookieJar: new Map<string, string>(),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));
// 요청 밖에서 페이지 함수를 부르므로 쿠키는 이 단지로(원문 접힘의 서버 사본 — viewer-pref.ts).
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (cookieJar.has(name) ? { name, value: cookieJar.get(name)! } : undefined) }),
}));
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
        { name: "University of Amsterdam", unit: null, printed: "University of Amsterdam", kind: "affiliation", authorPositions: [0] },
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
async function page(searchParams: Record<string, string> = {}): Promise<string> {
  await seed();
  const el = await PaperPage({ params: Promise.resolve({ id: adamId }), searchParams: Promise.resolve(searchParams) });
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el as ReactElement}</AppRouterContext.Provider>);
}
const textOf = (html: string) => html.replace(/<[^>]+>/g, "").replace(/\u00a0/g, " ");

describe("논문 페이지 — 저자 블록(Adam)", () => {
  it("메타 줄 `2014년 12월 · 저자 2명` → 저자 블록(저자 순서 · 자리 줄) — 기관 꼬리·외 N명 없음", async () => {
    const html = await page();
    const text = textOf(html);
    expect(text).toMatch(/2014년 12월 · 저자 2명/);
    expect(text).not.toContain("외 1명");
    expect(text).toContain("Diederik P. Kingma · University of Amsterdam · → OpenAI 2017(함께 적힘)");
    expect(text).toContain("Jimmy Ba · University of Toronto");
    expect(html.indexOf("Diederik P. Kingma")).toBeLessThan(html.indexOf("Jimmy Ba"));
    // 길이 사람 카드를 여는 단추(B) — 알약 · `지금은` 없음 · 카드는 누른 뒤에만
    expect(html).toMatch(/<button id="paper-author-tap-[^"]+" type="button" class="pc-tap" aria-expanded="false" aria-controls="paper-author-card-[^"]+" aria-haspopup="dialog">/);
    expect(text).not.toMatch(/출처 ▾|지금은/);
    expect(html).not.toContain('role="dialog"');
    // 메타 줄의 들임 줄은 쉬운 말(옛 "시드(MM-DD)" 없음 — 날짜는 서재에 들어온 날)
    expect(text).toMatch(/\d{4}년 \d{1,2}월 \d{1,2}일 서재에 들임/);
    expect(text).not.toMatch(/시드\(|경로 미상/);
  });
  it("옛 칩 레인·기준 줄·뒤 기록 줄·시안 막대가 없다 · 옛 ?later= 주소 칸은 무시된다", async () => {
    for (const later of [undefined, "chip", "head"]) {
      const text = textOf(await page(later ? { later, refs: "1", src: "words" } : {}));
      for (const gone of ["논문 첫 쪽에 적힌 소속", "v9 첫 쪽", "시안", "저자 소속 기록", "inst-panel"]) {
        expect({ later, gone, has: text.includes(gone) }).toEqual({ later, gone, has: false });
      }
    }
  });
  it("원문 접힘의 서버 사본(쿠키) — 접힘이면 첫 그림부터 접힌 채(수화 뒤 펼침 → 접힘으로 튀지 않는다) · 쿠키가 없으면 펼침", async () => {
    const open = await page();
    expect([open.includes("접기 ◂"), open.includes("원문 ▸")]).toEqual([true, false]);
    cookieJar.set("paper_viewer_collapsed", "1");
    try {
      const folded = await page();
      expect([folded.includes("접기 ◂"), folded.includes("원문 ▸")]).toEqual([false, true]);
      expect(folded).toContain('class="reader-split-left" data-collapsed="1" style="flex:0 0 auto'); // data-collapsed — 좁은 폭 70vh 고정에서 접힌 칸을 뺀다(11-26)
    } finally {
      cookieJar.clear();
    }
  });
});
