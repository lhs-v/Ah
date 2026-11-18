/**
 * 논문 허브 — 논문에 적힌 소속을 읽은 상태(papers.printed_affiliations — 기관 스펙 §15.1)와 논문 페이지 배선(§17.4 논문 — 저자 블록).
 * 옛 기관 칩 레인(institution-lane.tsx — 칩 · 펼친 칸 · 기준 줄 printedBasis · 어긋남 줄 printedMismatchNote · 뒤 소속 줄 nowLine·footnoteLine)은
 * 자리 줄 저자 블록(institutions/position-view.ts · app/papers/[id]/paper-author-block.tsx)이 대신해 지웠다 — 저자·기관·때의 짝은 자리 한 벌
 * (positions.ts §16.6)이 세우고 허브 로더는 읽기 상태(printed)만 싣는다. 까닭 한 줄의 말은 position-words.ts(§17.1).
 * printed — 안 읽은 논문은 첫 쪽 글이 없음(noFirstPage) · 저자 행에 지난 값이 남음(rereading) · 그 밖(unread)으로 가르고, s2Pending = 다시 받기로 해 둠.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { papers, type PrintedAffiliations, type PrintedInstitution, type PrintedKind } from "@/db/schema";
import { loadPaperHubData, printedState } from "@/app/papers/[id]/paper-hub-data";
import { PRINTED_MIN_FIRST_PAGE } from "@/institutions/printed-shape";
import { READING_STATE_TEXT, mismatchText } from "@/institutions/position-words";
import { linkAuthor, seedAuthorRow, seedPaper } from "../institutions/fixture";

/** 소속 읽기 잡이 읽는 길이의 첫 쪽 글(PRINTED_MIN_FIRST_PAGE 이상) — "아직 안 읽음"이 "첫 쪽 글 없음"과 갈리게. */
const FIRST_PAGE = "x".repeat(PRINTED_MIN_FIRST_PAGE);
async function setFirstPage(db: TestDb, paperId: string, text: string | null = FIRST_PAGE): Promise<void> {
  await db.update(papers).set({ firstPage: text }).where(eq(papers.id, paperId));
}

type Read = Extract<PrintedAffiliations, { status: "read" }>;

/** 첫 쪽에 적힌 기관 하나(§15.1). */
const at = (name: string, kind: PrintedKind, printed: string, authorPositions: number[]): PrintedInstitution =>
  ({ name, unit: null, printed, kind, authorPositions });

/** 읽기 원본 — 기본은 소속을 찾았고 첫 쪽 저자와 서재 저자 목록이 같다. */
const reading = (institutions: PrintedInstitution[], over: Partial<Read> = {}): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches: true, unassigned: [], institutions, ...over,
});

async function setPrinted(db: TestDb, paperId: string, v: PrintedAffiliations): Promise<void> {
  await db.update(papers).set({ printedAffiliations: v }).where(eq(papers.id, paperId));
}

describe("loadPaperHubData — 논문에 적힌 소속을 읽은 상태(저자 블록 까닭 한 줄의 재료)", () => {
  it("printed — 첫 쪽 읽기 상태: 안 읽음 · 읽음(못 찾은 저자 수) · 표기 없음(now_at 각주만이어도) · 실패 · 저자 목록 어긋남은 칩이 없어도 싣는다", async () => {
    const db = await createTestDb();
    const unread = await seedPaper(db, { title: "U" });
    await setFirstPage(db, unread);
    const read = await seedPaper(db, { title: "R" });
    await setPrinted(db, read, reading([at("Beta", "affiliation", "1Beta", [0])], { unassigned: [2, 3, 3] }));
    const none = await seedPaper(db, { title: "N" });
    await setPrinted(db, none, reading([], { hasInfo: false }));
    const nowOnly = await seedPaper(db, { title: "O" });
    await setPrinted(db, nowOnly, reading([at("Anthropic", "now_at", "§Anthropic.", [1])]));
    const failed = await seedPaper(db, { title: "F" });
    await setPrinted(db, failed, { v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "답을 읽지 못함" });
    const other = await seedPaper(db, { title: "Generative Adversarial Nets" });
    await setPrinted(db, other, reading([at("Université de Montréal", "affiliation", "Université de Montréal", [0])], { authorListMatches: false }));
    const got = async (id: string) => (await loadPaperHubData(db, id)).printed;
    const off = { s2Pending: false };
    expect(await got(unread)).toEqual({ state: "unread", unassigned: 0, authorListMatches: null, ...off });
    expect(await got(read)).toEqual({ state: "read", unassigned: 2, authorListMatches: true, ...off }); // 같은 위치는 한 번
    expect(await got(none)).toEqual({ state: "noInfo", unassigned: 0, authorListMatches: true, ...off });
    expect(await got(nowOnly)).toEqual({ state: "noInfo", unassigned: 0, authorListMatches: true, ...off }); // now_at은 논문 당시 소속이 아니다
    expect(await got(failed)).toEqual({ state: "failed", unassigned: 0, authorListMatches: null, ...off });
    expect((await loadPaperHubData(db, other)).printed.authorListMatches).toBe(false); // 링크가 없어도(기관 목록에 없는 이름) 어긋남은 싣는다
  });

  it("printed — 안 읽은 논문 셋: 첫 쪽 글 없음·짧음(잡이 읽지 않는다) · 저자 행에 지난 첫 쪽 값(다시 읽는 중) · 그 밖 · s2Pending = s2_id 있고 s2_fetched_at 빔", async () => {
    const db = await createTestDb();
    const blank = await seedPaper(db, { title: "B" }); // first_page null
    const short = await seedPaper(db, { title: "S" });
    await setFirstPage(db, short, "x".repeat(PRINTED_MIN_FIRST_PAGE - 1)); // 99자 모델 카드 같은 추출 실패 쪽
    const exact = await seedPaper(db, { title: "E" });
    await setFirstPage(db, exact); // 하한 그대로는 읽는다(잡 술어 length >= 하한)
    const again = await seedPaper(db, { title: "A" });
    await setFirstPage(db, again);
    const w = await seedAuthorRow(db, "w"); const v = await seedAuthorRow(db, "v");
    await linkAuthor(db, again, w, 0, null); // 비었다
    await linkAuthor(db, again, v, 1, "Beta", ["Beta"]); // 저자 목록이 바뀌어 읽기 원본은 비워졌고 저자 행은 지난 첫 쪽 값을 옮겨 왔다
    const got = async (id: string) => (await loadPaperHubData(db, id)).printed.state;
    expect([await got(blank), await got(short), await got(exact), await got(again)]).toEqual(["noFirstPage", "noFirstPage", "unread", "rereading"]);
    // s2Pending — S2를 다시 받기로 해 두었다(어긋남을 읽은 잡이 s2_fetched_at을 비운다). id가 없으면 받을 것도 없다.
    await db.update(papers).set({ s2Id: "s2-a" }).where(eq(papers.id, exact));
    await db.update(papers).set({ s2Id: "s2-b", s2FetchedAt: new Date("2026-11-15T00:00:00Z") }).where(eq(papers.id, again));
    const pending = async (id: string) => (await loadPaperHubData(db, id)).printed.s2Pending;
    expect([await pending(blank), await pending(exact), await pending(again)]).toEqual([false, true, false]);
  });

  it("printedState(순수) — 읽기 원본이 있으면 첫 쪽 길이와 무관 · 첫 쪽이 없으면 남은 저자 값이 있어도 noFirstPage(잡이 읽지 않으니 다시 읽는 중이 아니다)", () => {
    const facts = (firstPageLength: number | null, authorsWithAffiliations = 0) => ({ firstPageLength, authorsWithAffiliations, s2Pending: false });
    expect(printedState(reading([at("Beta", "affiliation", "1Beta", [0])]), facts(null)).state).toBe("read");
    expect(printedState({ v: 1, status: "failed", attempts: 3, at: "2026-11-15T00:00:00.000Z", error: "x" }, facts(null)).state).toBe("failed");
    expect(printedState(null, facts(null, 2)).state).toBe("noFirstPage");
    expect(printedState(null, facts(PRINTED_MIN_FIRST_PAGE, 2)).state).toBe("rereading");
    expect(printedState(null, facts(PRINTED_MIN_FIRST_PAGE)).state).toBe("unread");
  });

  it("까닭 한 줄의 말(§17.1) — 읽기 상태마다 하나 · 저자 목록 어긋남은 다시 받는 동안만 그 사실을 덧붙인다 · 내부 말(첫 쪽·S2) 없음", () => {
    expect(READING_STATE_TEXT).toEqual({
      noInfo: "논문에 저자 소속이 적혀 있지 않음",
      unread: "논문에 적힌 소속을 아직 읽지 않음",
      failed: "논문에 적힌 소속을 읽지 못함",
      noFirstPage: "논문 본문을 받지 못해 소속을 읽지 않음",
      rereading: "저자 목록이 바뀌어 논문에 적힌 소속을 다시 읽는 중",
    });
    expect(mismatchText(true)).toBe("논문에 적힌 저자가 서재의 저자 목록과 달라 저자마다 소속을 붙이지 않음 · Semantic Scholar에서 저자 목록을 다시 받는 중");
    expect(mismatchText(false)).toBe("논문에 적힌 저자가 서재의 저자 목록과 달라 저자마다 소속을 붙이지 않음");
    for (const t of [...Object.values(READING_STATE_TEXT), mismatchText(true)]) expect(t).not.toMatch(/첫 쪽|S2|바이라인/);
  });
});

describe("논문 페이지 배선(§17.4 논문 — 저자 블록 · 기관 칩 레인·기준 줄·뒤 기록 줄·메타 줄 기관 꼬리·?later= 시안은 없다)", () => {
  it("메타 줄 `날짜 · 학회 · 저자 N명` → 저자 블록(자리 한 벌 로더) → 왜 보는가 → 레인 · 옛 레인과 시안 막대는 지웠다", () => {
    const dir = path.join(process.cwd(), "src", "app", "papers", "[id]");
    const page = fs.readFileSync(path.join(dir, "page.tsx"), "utf8");
    expect(fs.existsSync(path.join(dir, "institution-lane.tsx"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "src", "app", "institutions", "[slug]", "later-proto.tsx"))).toBe(false);
    expect(page).toContain("loadPaperAuthorBlock(db, id,");
    expect(page).toContain("<PaperAuthorBlockView block={authorBlock}");
    expect(page).toContain("authorCountText(authorRows.length)");
    expect(page).toContain("{entryLine(paper, capture)}"); // 들임 줄(옛 입장 배지 "시드(MM-DD)" — 코디네이터 11-18)
    // 태스크 고치기 — 주 태스크를 정한 길·바꾸기·빼기는 기본 닫힌 접힘 하나에, 칩 옆 배지는 없다
    expect(page).toMatch(/<details[^>]*>\s*<summary[^>]*>\{TASK_MANAGE\}<\/summary>[\s\S]*<PrimaryTaskControl/);
    expect(page).not.toMatch(/badge,\s*\n/);
    for (const gone of ["InstitutionLane", "LaterProtoBar", "printedBasis", "printedMismatchNote", "orgLine", "loadPaperOrgs", "afterwards", "searchParams.later", "외 ${restAuthors.length}명"]) {
      expect({ gone, has: page.includes(gone) }).toEqual({ gone, has: false });
    }
    // 블록 순서 — 메타 줄 → 저자 블록 → 왜 보는가 → 분야 레인
    const order = ["{metaLine}", "<PaperAuthorBlockView", "<WhyNoteEdit", 'label={tKo("fields")}'].map((m) => page.indexOf(m));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
