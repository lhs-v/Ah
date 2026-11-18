/**
 * 논문 저자 블록의 재료(institutions/position-view.ts paperAuthorBlock — 출처 보이기 B "사람 미리보기", 기관 스펙 §17.1·§17.3·§17.8)와 그 화면 말
 * (position-words.ts). 잡는 계약:
 *   - 줄 = 이름 · 그때 소속(그때 이름만 — §17.1 규칙 6) · 길(이 논문 뒤 다른 계열 자리 · 처음 적힌 해 · 확인 달 · 함께 적힘 · 그때 소속과 같은 계열이면
 *     이름 없이) · 사람 카드(길이 있을 때만 — 소속 이력 + 줄마다 가장 늦은 근거 한 줄).
 *   - 출처(주소·문장)가 있는 지금 소속 확인은 그 저자의 마지막 자리로 길에 선다(저자 검증뿐이어도) · 출처 없는 확인과 검증기가 모호하다고 판정한 사람은
 *     길 · 카드 · 요약 어디에도 서지 않는다.
 *   - 합쳐진 기관은 블록마다 한 번(블록 merged · 카드 merged) — 사람 줄에는 합쳐진 곳의 이름이 없다. 덧말 문장은 기관이 주어(조사는 lib/ko-particle.ts).
 * 무대: tests/institutions/person-card-stage.ts(렌더 테스트와 한 벌).
 */
import { describe, it, expect } from "vitest";
import { inArray } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { papers, type PrintedAffiliations } from "@/db/schema";
import { READ, segText, stage } from "./person-card-stage";
import { linkAuthor, seedAuthorRow, seedPaper } from "./fixture";
import { loadPaperAuthorBlock, type PaperAuthorRow } from "@/institutions/position-view";
import {
  CO_LISTED_NOTE, checkMonthsText, checkParen, mergeNoteTexts, nowSummaryHead, trailWhenParts, unionMergeFacts, type MergeFact,
} from "@/institutions/position-words";

const rowOf = (rows: readonly PaperAuthorRow[], name: string): PaperAuthorRow => rows.find((r) => segText(r.name) === name)!;
const BRAIN: MergeFact = { name: "Google Brain", into: "Google DeepMind", since: "2023-04-20" };

describe("논문 저자 블록(B) — 그때 소속 · 길 · 사람 카드 · 출처 없는 확인은 어디에도 서지 않는다", () => {
  it("Attention — Kaiser: 그때 소속 `Google Brain`(지금은 … 없음) · 길 한 점(2021 논문 + 지금 소속 확인) · 블록 끝 합쳐진 기관 한 번", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.attention, READ);
    const k = rowOf(block.rows, "Łukasz Kaiser");
    expect(segText(k.then)).toBe("Google Brain");
    expect(k.then![0]).toMatchObject({ text: "Google Brain", href: "/institutions/google-deepmind" }); // 그때 이름의 링크는 지금 그 기관 페이지
    expect(k.trail).toEqual([{ name: "OpenAI", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    expect(k.trailMore).toBe(0);
    // 합쳐진 사실은 블록 끝 한 번 — 사람 줄의 조각 어디에도 합쳐진 곳의 이름이 없다
    expect(block.merged).toEqual([BRAIN]);
    expect(mergeNoteTexts(block.merged)).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    for (const r of block.rows) expect(JSON.stringify([r.name, r.then, r.trail])).not.toMatch(/지금은|Google DeepMind/);
    expect(JSON.stringify(block)).not.toContain("지금은");
  });

  it("Shazeer — 저자 검증뿐인 확인도 출처가 있으면 마지막 자리로 길에 선다 · 사람 카드 = 소속 이력 + 줄마다 근거 + 카드의 합쳐진 기관", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.attention, READ);
    const sh = rowOf(block.rows, "Noam Shazeer");
    expect(sh.trail).toEqual([{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    const card = sh.card!;
    expect([card.name, card.authorHref, card.notes]).toEqual(["Noam Shazeer", "/authors/noam-shazeer", []]);
    expect(card.lines.map((l) => l.cells.map(segText).join(" · "))).toEqual(["Google Brain · 2017", "OpenAI · 2026년 11월 확인"]);
    expect(card.lines.map((l) => [segText(l.source?.parts), l.source?.quote, l.more])).toEqual([
      ["2017년 6월 논문 Attention Is All You Need에 적힌 소속", "Google Brain", 0],
      ["2026년 11월 확인 — noamshazeer.example의 문장", "Noam Shazeer is a computer scientist at OpenAI.", 0],
    ]);
    expect(card.merged).toEqual([BRAIN]);
  });

  it("출처 없는 확인(Vaswani · Sutskever)과 판정 모호(Jones)는 길 · 카드 · 요약 어디에도 없다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    for (const paper of [s.attention, s.gpt]) {
      const block = await loadPaperAuthorBlock(db, paper, READ);
      for (const name of ["Ashish Vaswani", "Llion Jones", "Ilya Sutskever"]) {
        const r = block.rows.find((x) => segText(x.name) === name);
        if (!r) continue;
        expect([r.trail, r.card]).toEqual([[], null]);
      }
      expect(JSON.stringify(block)).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence|출처 페이지 기록 없음/);
    }
  });

  it("Adam — Kingma: 길 `→ OpenAI 2017(함께 적힘) → Google Brain 2020` · 카드는 이 논문의 개정판을 짧게(arXiv v9) · 함께 적힘 덧말 · 길에 선 Google Brain의 합쳐진 사실", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.adam, READ);
    const k = rowOf(block.rows, "Diederik P. Kingma");
    expect(segText(k.then)).toBe("University of Amsterdam");
    expect(k.trail).toEqual([
      { name: "OpenAI", year: "2017", check: null, coListed: true, sameAsThen: false },
      { name: "Google Brain", year: "2020", check: null, coListed: false, sameAsThen: false },
    ]);
    const [uva, brain] = k.card!.lines;
    expect(uva.cells.map(segText).join(" · ")).toBe("University of Amsterdam · 2014–2017 · 2017년엔 OpenAI에도 소속");
    expect([segText(uva.source?.parts), uva.source?.quote, uva.source?.links, uva.more, uva.notes]).toEqual([
      "2017년 1월 개정판에 적힌 소속", "University of Amsterdam, OpenAI", [{ label: "arXiv v9 ↗", href: "https://arxiv.org/abs/1412.6980v9", external: true }], 1, [CO_LISTED_NOTE],
    ]);
    expect([brain.cells.map(segText).join(" · "), brain.source?.quote]).toEqual(["Google Brain · 2020", "Google Brain"]);
    expect(block.merged).toEqual([BRAIN]); // 길의 Google Brain
    // Ba — 뒤 자리 · 확인 없음: 길도 카드도 없다
    expect(rowOf(block.rows, "Jimmy Ba")).toMatchObject({ trail: [], card: null });
  });

  it("GPT-3 꼴(7명) — 요약 셋째 줄 `지금 소속이 확인된 저자 2명 — …` · 논문과 같은 계열의 확인(Chen)은 이름 없이 · 합쳐진 기관이 없으면 덧말도 없다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.gpt, READ);
    expect(block.collapsed).toBe(true);
    // 이름과 수는 한 덩이(`Anthropic 1명` — 줄은 덩이 사이에서만 바뀐다)
    expect(segText(block.summary.at(-1))).toBe("지금 소속이 확인된 저자 2명 — Anthropic 1명 · OpenAI 1명 (2026년 11월 확인)");
    expect(rowOf(block.rows, "Mark Chen").trail).toEqual([{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: true }]);
    expect(rowOf(block.rows, "Tom B. Brown").trail).toEqual([{ name: "Anthropic", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    expect(block.merged).toEqual([]);
    // 요약이 없는 논문(저자 7명 미만)은 셋째 줄도 없다
    expect((await loadPaperAuthorBlock(db, s.attention, READ)).summary).toEqual([]);
  });

  it("팀 이름만 적힌 논문 — 사람이 있으면 `저자 N명 · …만 적힘`, 사람이 없으면(S2 목록이 팀 이름뿐 — 저자 스펙 §17.7) 수 없이", async () => {
    const db = await createTestDb();
    const team: PrintedAffiliations = {
      v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null, hasInfo: true, authorListMatches: null, unassigned: [],
      institutions: [{ name: "Qwen Team", unit: null, printed: "Qwen Team", kind: "team", authorPositions: [] }],
    };
    const nobody = await seedPaper(db, { title: "TTS Report" });
    const two = await seedPaper(db, { title: "Image Report" });
    await db.update(papers).set({ printedAffiliations: team }).where(inArray(papers.id, [nobody, two]));
    for (const [i, slug] of ["jane-doe", "john-roe"].entries()) await linkAuthor(db, two, await seedAuthorRow(db, slug), i, null);
    const none = await loadPaperAuthorBlock(db, nobody, READ);
    expect([none.total, none.summary.map(segText), none.rows]).toEqual([0, ["논문에는 팀 이름 Qwen Team만 적힘"], []]);
    expect((await loadPaperAuthorBlock(db, two, READ)).summary.map(segText)).toEqual(["저자 2명 · 논문에는 팀 이름 Qwen Team만 적힘"]);
  });
});

describe("화면 말(position-words) — 합쳐진 기관 덧말 · 길의 때 · 확인한 달", () => {
  it("합쳐진 기관 덧말 — 기관이 주어 · 합쳐진 곳과 날마다 한 문장 · 조사는 끝소리로(과/와 · 은/는 · 으로/로) · `지금은` 없음", () => {
    const deepmind: MergeFact = { name: "DeepMind", into: "Google DeepMind", since: "2023-04-20" };
    expect(mergeNoteTexts([BRAIN, deepmind])).toEqual(["Google Brain과 DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    expect(mergeNoteTexts([deepmind, BRAIN])).toEqual(["DeepMind와 Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    expect(mergeNoteTexts([BRAIN])).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    expect(mergeNoteTexts([deepmind])).toEqual(["DeepMind는 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    // 셋이면 `A, B와 C는` · 받침 있는 곳은 `으로` · 날짜를 모르면 날짜 없이 · 합쳐진 곳이 다르면 문장이 둘
    expect(mergeNoteTexts([BRAIN, deepmind, { name: "Google Research", into: "Google DeepMind", since: "2023-04-20" }]))
      .toEqual(["Google Brain, DeepMind와 Google Research는 2023년 4월 Google DeepMind로 합쳐졌습니다."]);
    expect(mergeNoteTexts([{ name: "Qwen", into: "Qwen Team", since: null }, { name: "Element AI", into: "ServiceNow", since: "2021-01-08" }]))
      .toEqual(["Qwen은 Qwen Team으로 합쳐졌습니다.", "Element AI는 2021년 1월 ServiceNow로 합쳐졌습니다."]);
    expect(mergeNoteTexts([])).toEqual([]);
    // 여러 줄의 사실을 하나로(그때 이름이 같으면 한 번 — 처음 나온 순서)
    expect(unionMergeFacts([[BRAIN], [deepmind, BRAIN], undefined])).toEqual([BRAIN, deepmind]);
  });

  it("길의 때 — 처음 적힌 해 · 함께 적힘 · 괄호 확인 달(확인한 달이지 옮긴 달이 아니다 — 사용자 11-18)", () => {
    expect(trailWhenParts({ year: "2021", coListed: false, check: "2026년 11월 확인" })).toEqual(["2021", "(2026년 11월 확인)"]);
    expect(trailWhenParts({ year: null, coListed: false, check: "2026년 11월 확인" })).toEqual(["(2026년 11월 확인)"]);
    expect(trailWhenParts({ year: "2017", coListed: true, check: null })).toEqual(["2017(함께 적힘)"]);
    expect(checkParen("2026년 9월 확인")).toBe("(2026년 9월 확인)");
  });

  it("확인한 달 범위 · 요약 머리", () => {
    expect(checkMonthsText(["2026-11-16", "2026-11-17"])).toBe(" (2026년 11월 확인)");
    expect(checkMonthsText(["2026-09-20", "2026-11-16", null])).toBe(" (2026년 9–11월 확인)");
    expect(checkMonthsText(["2025-10-08", "2026-11-16"])).toBe(" (2025년 10월–2026년 11월 확인)");
    expect(checkMonthsText([null])).toBe("");
    expect(nowSummaryHead(7)).toBe("지금 소속이 확인된 저자 7명");
  });
});
