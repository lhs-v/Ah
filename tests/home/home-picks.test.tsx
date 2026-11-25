/**
 * 홈 읽기 블록 "밖에서 이번 주"(2026-10-21 추천 스펙 §4 · 브리프 F).
 *   ① 데이터 loadHomePicks — 묶음 없으면 null · 최신 묶음의 미처리 행만(position 순·최대 5) · remaining = 미처리 수
 *   ② 렌더 — 행 5(한 줄 TABLE_ROW_H)·제목 링크(arXiv abs / S2, 새 탭)·연도·이유(전문 title)·[+ 수집](arXiv 또는 공개 PDF — 둘 다 없으면 "PDF 없음")·[관심 없음]·
 *      묶음 줄 "10-21 묶음 · 남은 N편" · 묶음이 없으면 절 생략(SSR엔 위 절도 없으니 블록 자체가 비어 있다)
 * (DOM 없는 node 환경 — 낙관 갱신 동작은 소스로 본다: 행은 display none으로 숨겨 마운트를 유지한다.)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { recommendationBatches, recommendations } from "@/db/schema";
import { createTestDb } from "../helpers/db";
import { loadHomePicks, HOME_PICKS_MAX, type HomePicks } from "@/app/home/home-data";
import NextReadBlock, { OutsidePicks } from "@/app/home/next-read-block";
import { outsideHref } from "@/recommend/vocab";
import { TABLE_ROW_H } from "@/app/home/home-scale";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const wrap = (el: React.ReactElement) => renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
const COMPONENTS = {
  interest: 0.5, similarity: 0.5, structural: 1, velocity: null, centroidId: null, centroidLabel: null, centroidKind: null,
  sources: { kinds: [], citers: 0, citedBy: 0, seedPaperId: null }, taskAffinity: 0, methodAffinity: 0, titleOnly: false,
};

describe("loadHomePicks", () => {
  it("묶음이 없으면 null", async () => {
    expect(await loadHomePicks(await createTestDb())).toBeNull();
  });

  it("최신 묶음의 미처리 행만 — position 순 · 최대 5 · remaining은 미처리 수", async () => {
    const db = await createTestDb();
    const [old] = await db.insert(recommendationBatches).values({ createdAt: new Date("2026-10-14T03:00:00Z"), trigger: "weekly", profile: { computedAt: "x", centroids: [] }, poolSize: 9 }).returning();
    const [b] = await db.insert(recommendationBatches).values({ createdAt: new Date("2026-10-21T03:00:00Z"), trigger: "weekly", profile: { computedAt: "x", centroids: [] }, poolSize: 9 }).returning();
    await db.insert(recommendations).values({ batchId: old.id, position: 0, s2Id: "OLD", title: "옛", slot: "exploit", score: 1, components: COMPONENTS, reason: "r" });
    await db.insert(recommendations).values(Array.from({ length: 7 }, (_, i) => ({
      batchId: b.id, position: i, s2Id: `S${i}`, arxivId: i === 0 ? "2501.00001" : null, title: `T${i}`, year: 2025, slot: "exploit" as const,
      score: 1, components: COMPONENTS, reason: `이유 ${i}`, action: i === 1 ? ("dismissed" as const) : null,
    })));
    const p = await loadHomePicks(db);
    expect(p!.batchCreatedAt).toBe("2026-10-21T03:00:00.000Z");
    expect(p!.remaining).toBe(6);
    expect(p!.rows.map((r) => r.s2Id)).toEqual(["S0", "S2", "S3", "S4", "S5"]);
    expect(p!.rows).toHaveLength(HOME_PICKS_MAX);
    expect(p!.rows[0]).toEqual({ id: expect.any(String), s2Id: "S0", arxivId: "2501.00001", openAccessPdfUrl: null, title: "T0", year: 2025, reason: "이유 0" });
  });
});

const PICKS: HomePicks = {
  batchCreatedAt: "2026-10-21T03:00:00.000Z",
  remaining: 5,
  rows: Array.from({ length: 5 }, (_, i) => ({
    // 0·1 = arXiv · 2 = 공개 PDF만(0071) · 3·4 = 둘 다 없음
    id: `00000000-0000-4000-8000-00000000000${i}`, s2Id: `S${i}`, arxivId: i < 2 ? `2501.0000${i}` : null,
    openAccessPdfUrl: i === 2 ? "https://x.org/s2.pdf" : null, title: `Title ${i}`,
    year: 2020 + i, reason: `앵커 'X'와 가까움(0.4${i}) · 서재 ${i}편이 인용`,
  })),
};

describe("OutsidePicks 렌더", () => {
  const html = wrap(<OutsidePicks picks={PICKS} />);
  it("절 라벨 · 묶음 줄(날짜·남은 수·/recommend 링크)", () => {
    expect(html).toContain("밖에서 이번 주");
    expect(html).toContain("10-21 묶음 · 남은 5편");
    expect(html).toContain('href="/recommend?from=%2F"');
  });
  it("행 5 — 한 줄 행 높이 TABLE_ROW_H · 제목 링크 새 탭(arXiv 있으면 abs, 없으면 S2) · 연도 · 이유 전문 title", () => {
    expect(html.match(/<li /g)).toHaveLength(5);
    expect(html.match(new RegExp(`min-height:${TABLE_ROW_H}px`, "g"))).toHaveLength(5);
    expect(html).toContain('href="https://arxiv.org/abs/2501.00000" target="_blank" rel="noopener noreferrer"');
    expect(html).toContain('href="https://www.semanticscholar.org/paper/S4" target="_blank"');
    expect(html).toContain(">2024<");
    expect(html).toContain(`title="앵커 &#x27;X&#x27;와 가까움(0.43) · 서재 3편이 인용"`);
    expect(outsideHref({ s2Id: "Z", arxivId: null })).toBe("https://www.semanticscholar.org/paper/Z");
  });
  it("버튼 3갈래 — arXiv(0·1)·공개 PDF만(2)이면 [+ 수집], 둘 다 없으면(3·4) [+ 서지만 수집](2026-11-25 — 서지만 있는 논문으로 들인다) · [관심 없음]은 모든 행", () => {
    expect(html.match(/>\+ 수집</g)).toHaveLength(3);
    expect(html.match(/>\+ 서지만 수집</g)).toHaveLength(2);
    expect(html).not.toContain(">PDF 없음<");
    expect(html.match(/>관심 없음</g)).toHaveLength(5);
    const li = html.split("<li ").slice(1);
    expect(li.map((h) => (h.includes(">+ 수집<") ? "collect" : h.includes(">+ 서지만 수집<") ? "biblio" : "?"))).toEqual(["collect", "collect", "collect", "biblio", "biblio"]);
    expect(li[3]).toContain(`title="arXiv에도 공개 PDF에도 없어 본문(PDF) 없이 서지만 들입니다 — PDF는 논문 페이지에서 올릴 수 있습니다"`);
  });
});

describe("NextReadBlock — 위 절(서재) + 아래 절(밖)", () => {
  it("묶음이 없으면 아래 절을 통째로 생략 — SSR엔 위 절도 아직 없어 블록이 비어 있다", () => {
    expect(wrap(<NextReadBlock candidates={[]} picks={null} />)).toBe("");
    expect(wrap(<NextReadBlock candidates={[]} />)).toBe("");
  });
  it("묶음이 있으면 SSR에서도 아래 절이 선다", () => {
    const h = wrap(<NextReadBlock candidates={[]} picks={PICKS} />);
    expect(h).toContain("밖에서 이번 주");
    expect(h).not.toContain("Next Read");
  });
});

describe("낙관 갱신 — 소스 계약", () => {
  const src = fs.readFileSync(path.join(process.cwd(), "src", "app", "home", "next-read-block.tsx"), "utf8");
  it("행은 display none으로 숨긴다(마운트 유지 — 수집 실패 문구가 살아 있게) · 실패면 되돌린다", () => {
    expect(src).toContain('display: gone.has(r.id) ? "none" : "flex"');
    expect(src).toContain("onStart={() => hide(r.id, true)}");
    expect(src).toContain("onDone={(ok) => { if (!ok) hide(r.id, false); }}");
    expect(src).toContain("hide(id, false); // 실패면 되돌린다");
    expect(src).toContain("`/api/recommend/${id}/dismiss`");
  });
});
