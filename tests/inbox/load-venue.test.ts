/**
 * 출처 확정 흐름 로더(src/inbox/load-venue.ts) — 스펙 §2 venue 행 · §0 H6.
 *   ① 기본(unlinked) = 대기 수(loadInboxCounts.venue)와 같은 집합, 제안(일치 종류) 첨부
 *   ② scope=arxiv = 출처가 없는 논문(선택 목록 — 제안 없음), arxivCount는 범위와 무관하게 그 수
 *   ③ 카드마다 정본 출처 전체 목록(사전순) ④ ?scope= 해석 · 선택 목록 문구 한 벌(venueOptionalLabel)
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "../helpers/db";
import { papers, venues } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  VENUE_ARXIV_HREF, VENUE_LLM_HREF, countVenueLlmRecent, loadVenueDeck, parseVenueScope, venueLlmLabel, venueOptionalLabel,
} from "@/inbox/load-venue";
import { loadVenueGap } from "@/ops/venue-confirm";
import { saveJobPolicy } from "@/jobs/policy";

async function seed() {
  const db = await createTestDb();
  const [icml] = await db.insert(venues).values([
    { slug: "icml", shortName: "ICML", fullName: "International Conference on Machine Learning", kind: "conference" },
    { slug: "acl", shortName: "ACL", fullName: "ACL", kind: "conference" },
  ]).returning();
  await db.insert(papers).values([
    { title: "B 미연결", venue: "ICML 2023", publicationDate: "2023-07-01", mapStatus: "active" },
    { title: "A 미연결", venue: "Some Workshop", mapStatus: "active" },
    { title: "arXiv 전용", venue: "arXiv.org", mapStatus: "active" },
    { title: "문자열 없음", venue: null, mapStatus: "active" },
    { title: "지도 밖", venue: "ICML", mapStatus: "pending_entry" },
    { title: "연결됨", venue: "ICML", venueId: icml.id, mapStatus: "active" },
  ]);
  return { db, icml };
}

describe("loadVenueDeck", () => {
  it("기본 = 대기 목록(출처 검증 잡이 꺼져 있으면 loadVenueGap unlinked 전부), 제목순, 제안 첨부, arXiv 수", async () => {
    const { db, icml } = await seed();
    await saveJobPolicy(db, "verify.venue", { enabled: false });
    const { items, arxivCount } = await loadVenueDeck(db, "unlinked");
    expect(items.map((i) => i.title)).toEqual(["A 미연결", "B 미연결"]);
    expect(items.length).toBe((await loadVenueGap(db)).unlinked.length);
    expect(items.every((i) => i.llm === null && i.assigned === null)).toBe(true);
    const b = items[1];
    expect(b).toMatchObject({ scope: "unlinked", venueText: "ICML 2023", pubYear: 2023 });
    expect(b.suggestions[0]).toMatchObject({ venueId: icml.id, shortName: "ICML" });
    expect(arxivCount).toBe(2);
  });

  it("scope=arxiv = 출처가 없는 논문(제안 없음), 카드마다 출처 전체 목록(사전순)", async () => {
    const { db } = await seed();
    const { items, arxivCount } = await loadVenueDeck(db, "arxiv");
    expect(items.map((i) => i.title)).toEqual(["arXiv 전용", "문자열 없음"]);
    expect(items.every((i) => i.scope === "arxiv" && i.suggestions.length === 0)).toBe(true);
    expect(items[0].allVenues.map((v) => v.shortName)).toEqual(["ACL", "ICML"]);
    expect(arxivCount).toBe(2);
  });

  it("기계 차례 줄은 두 흐름이 같은 부품·같은 수 원천을 쓴다(src/inbox/llm-turn.ts — 수·목록은 tests/inbox/llm-turn.test.ts)", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page).toContain('{await turnLine("venue")}');
    expect(page).toContain('{await turnLine("citation")}');
    expect(page).toContain("<InboxRail counts={counts} llmTurn={llmTurn} current={stream} from={from} />");
  });

  it("출처 검증 잡이 켜져 있으면(기본) 대기 = LLM이 끝내지 못한 미연결 후보만 — LLM 기록을 싣는다(스펙 §7)", async () => {
    const { db } = await seed();
    expect((await loadVenueDeck(db, "unlinked")).items).toEqual([]); // 둘 다 아직 LLM 차례
    const at = new Date("2026-10-01T03:00:00Z");
    await db.update(papers).set({ venueCheckedAt: at, venueCheck: { verdict: "unsure", reason: "두 학회", url: "https://x.org/a" } })
      .where(eq(papers.title, "A 미연결"));
    const { items } = await loadVenueDeck(db, "unlinked");
    expect(items.map((i) => i.title)).toEqual(["A 미연결"]);
    expect(items[0].llm).toEqual({ verdict: "unsure", reason: "두 학회", url: "https://x.org/a", at: at.toISOString(), overruled: false, attempts: 0, recheckNote: null });
  });

  it("scope=arxiv 카드의 LLM 기록은 재확인 한 마디(recheckNote)를 싣는다 — 연속 출처 없음 중단 · 발표 연도 경과 · 다음 재확인 날짜 · 안 본 논문은 기록 없음", async () => {
    const { db } = await seed();
    const now = new Date(2026, 9, 4, 12); // 로컬 2026-10-04 정오(fmtYmd는 로컬 날짜)
    const at = new Date(2026, 8, 1, 12);  // 로컬 2026-09-01 정오 — + 90일 = 2026-11-30
    await db.update(papers).set({ publicationDate: "2025-03-01", venueCheckedAt: at, venueCheck: { verdict: "unpublished", reason: "r", unpublishedStreak: 2 } })
      .where(eq(papers.title, "arXiv 전용"));
    const read = async () => (await loadVenueDeck(db, "arxiv", now)).items.map((i) => i.llm?.recheckNote ?? null);
    expect(await read()).toEqual(["재확인 중단 — 2회 연속 출처 없음", null]);
    await db.update(papers).set({ venueCheck: { verdict: "unpublished", reason: "r", unpublishedStreak: 1 } }).where(eq(papers.title, "arXiv 전용"));
    expect(await read()).toEqual(["다음 재확인 2026-11-30쯤", null]);
    await db.update(papers).set({ publicationDate: "2019-06-01" }).where(eq(papers.title, "arXiv 전용"));
    expect(await read()).toEqual(["재확인 안 함 — 발표 3년 경과", null]);
  });

  it("scope=llm = LLM이 최근 30일에 지정한 출처(최근 먼저) — 지정 출처·연도·비고 · 30일 지난 것·사람 지정은 빠진다 · 대기 목록의 llmCount와 같은 수", async () => {
    const { db, icml } = await seed();
    const now = new Date("2026-10-04T00:00:00Z");
    const day = 86_400_000;
    await db.insert(papers).values([
      { title: "LLM 최근", venue: "ICML", venueId: icml.id, venueSource: "llm", venueYear: 2023, venueNote: "oral",
        venueCheckedAt: new Date(now.getTime() - 2 * day), venueCheck: { verdict: "assigned", reason: "accepted 목록", url: "https://icml.cc/a" } },
      { title: "LLM 더 최근", venue: "ICML", venueId: icml.id, venueSource: "llm", venueCheckedAt: new Date(now.getTime() - day),
        venueCheck: { verdict: "assigned", reason: "r" } },
      { title: "LLM 오래됨", venue: "ICML", venueId: icml.id, venueSource: "llm", venueCheckedAt: new Date(now.getTime() - 40 * day),
        venueCheck: { verdict: "assigned", reason: "r" } },
      { title: "사람 지정", venue: "ICML", venueId: icml.id, venueSource: "user", venueCheckedAt: new Date(now.getTime() - day),
        venueCheck: { verdict: "unsure", reason: "r" } },
    ]);
    const { items, llmCount } = await loadVenueDeck(db, "llm", now);
    expect(items.map((i) => i.title)).toEqual(["LLM 더 최근", "LLM 최근"]);
    expect(llmCount).toBe(2);
    expect(items[1]).toMatchObject({
      scope: "llm", assigned: { venueId: icml.id, shortName: "ICML", year: 2023, note: "oral" },
      llm: { verdict: "assigned", reason: "accepted 목록", url: "https://icml.cc/a" },
    });
    expect((await loadVenueDeck(db, "unlinked", now)).llmCount).toBe(2);
    expect(await countVenueLlmRecent(db, now)).toBe(2);
  });

  it("?scope= 해석과 선택 목록 주소 · 문구", () => {
    expect(parseVenueScope("arxiv")).toBe("arxiv");
    expect(parseVenueScope("llm")).toBe("llm");
    expect(parseVenueScope(null)).toBe("unlinked");
    expect(parseVenueScope("ARXIV")).toBe("unlinked");
    expect(VENUE_ARXIV_HREF).toBe("/inbox?stream=venue&scope=arxiv");
    expect(VENUE_LLM_HREF).toBe("/inbox?stream=venue&scope=llm");
    expect(venueLlmLabel(3)).toBe("LLM이 확정한 출처 3건(최근 30일) — 살펴보기");
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page).toContain("venueLlmLabel(deck.llmCount)");
    expect(page).toContain("venueLlmCountLabel(deck.llmCount)");
  });
  it("선택 목록 문구는 한 벌 — 대기 목록 아래 링크 줄과 scope=arxiv 머리 줄이 같은 함수를 쓴다", () => {
    expect(venueOptionalLabel(35)).toBe("출처가 없는 논문 35편 — 원하면 지정"); // 용어 "출처" 한 낱말(감사 B5 A98)
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page.match(/venueOptionalLabel\(deck\.arxivCount\)/g)).toHaveLength(2);
    expect(page).not.toContain("arXiv 논문 {deck.arxivCount}");
  });
});
