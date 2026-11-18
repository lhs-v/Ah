/**
 * 출처 보이기 시안의 재료(institutions/position-view.ts paperSourceRows — 기관 스펙 §17.1 "출처 보이기 시안에서 더한 말")와 화면 말(position-words.ts).
 * 잡는 계약:
 *   - 출처(주소·문장)가 있는 지금 소속 확인은 그 저자의 마지막 자리로 선다(저자 검증뿐이어도 — 시안 안에서만) · 출처 없는 확인과 검증기가 모호하다고
 *     판정한 사람은 덧말·길·카드·요약 어디에도 서지 않는다.
 *   - 시안 셋의 글 꼴: A 덧말이 근거 종류를 말한다 · B 길(처음 적힌 해 · 확인 달 · 함께 적힘 · 그때 소속과 같은 계열이면 이름 없이) · C 한 줄 꼴(판 이름을 말 안에).
 *   - 기본 화면은 그대로 — 시안을 고르지 않은 요청엔 재료가 없고, 줄은 시안 재료를 실어도 같다.
 * 무대: tests/institutions/source-variants-stage.ts(렌더 테스트와 한 벌).
 */
import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { READ, segText, stage } from "./source-variants-stage";
import { loadPaperAuthorBlock, type SourceRow } from "@/institutions/position-view";
import {
  CO_LISTED_NOTE, checkMonthsText, nowSummaryHead, sourceVariantOf, versionInline,
} from "@/institutions/position-words";

const rowOf = (rows: readonly SourceRow[], name: string): SourceRow => rows.find((r) => segText(r.name) === name)!;

describe("출처 보이기 시안 — 지금 소속(마지막 자리) · 출처 없는 확인은 어디에도 서지 않는다", () => {
  it("Attention — Kaiser: 다른 때(2021 논문) + 지금(출처 있는 확인) · A는 근거 종류를 말 안에 · 작은 칸 근거 · B 길 한 점", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.attention, READ, undefined, { variants: true });
    const k = rowOf(block.variants!.rows, "Łukasz Kaiser");
    expect(segText(k.then)).toBe("Google Brain, 지금은 Google DeepMind");
    expect(segText(k.thenWords)).toBe("Google Brain, 2023년 4월부터 Google DeepMind");
    expect(k.claims.map((c) => [c.kind, segText(c.segs), segText(c.words)])).toEqual([
      ["later", "2021년엔 OpenAI 소속", "2021년 논문엔 OpenAI 소속"],
      ["now", "OpenAI (2026년 11월 확인)", "OpenAI (2026년 11월 forum.example.org에서 확인)"],
    ]);
    // 다른 때의 근거는 그 논문(제목 링크) — 확인은 지금 소속 쪽에만
    const [later, now] = k.claims;
    expect(later.evidence.map((e) => [e.kind, segText(e.line), e.quote])).toEqual([["paper", "2021년 7월 논문 Evaluating Large Language Models Trained on Code에 적힌 소속", "OpenAI"]]);
    expect(later.place).toMatchObject({ text: "OpenAI", href: "/institutions/openai" });
    expect(now.evidence).toEqual([{
      kind: "check", head: [{ text: "2026년 11월 확인" }], line: [{ text: "2026년 11월 확인 — forum.example.org의 문장" }], quoteJoin: " ",
      quote: "Lukasz is a deep learning researcher at OpenAI.", link: { label: "forum.example.org", href: "https://forum.example.org/about" }, version: null,
      tail: "페이지에 적힌 날짜 2025년 10월", // 보이는 달은 우리가 확인한 달(2026-11) · 페이지가 밝힌 날은 덧말
    }]);
    expect(k.trail).toEqual([{ name: "OpenAI", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    expect(k.merged).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐짐"]);
  });

  it("Shazeer — 저자 검증뿐인 확인도 출처가 있으면 마지막 자리로 선다(기본 줄엔 여전히 없다) · B 카드 = 소속 이력 + 줄마다 근거", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.attention, READ, undefined, { variants: true });
    const sh = rowOf(block.variants!.rows, "Noam Shazeer");
    expect(sh.claims.map((c) => [c.kind, segText(c.segs), segText(c.words)])).toEqual([
      ["now", "OpenAI (2026년 11월 확인)", "OpenAI (2026년 11월 noamshazeer.example에서 확인)"],
    ]);
    expect(sh.trail).toEqual([{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    const card = sh.card!;
    expect(card.title).toBe("Noam Shazeer의 소속 이력");
    expect(card.authorHref).toBe("/authors/noam-shazeer");
    expect(card.lines.map((l) => l.cells.map(segText).join(" · "))).toEqual(["Google Brain, 지금은 Google DeepMind · 2017", "OpenAI · 2026년 11월 확인"]);
    expect(card.lines.map((l) => [segText(l.source?.parts), l.source?.quote, l.more])).toEqual([
      ["2017년 6월 논문 Attention Is All You Need에 적힌 소속", "Google Brain", 0],
      ["2026년 11월 확인 — noamshazeer.example의 문장", "Noam Shazeer is a computer scientist at OpenAI.", 0],
    ]);
    // 기본 줄(출처 ▾)은 그대로 — 저자 검증뿐인 자리는 한눈 자리에 서지 않는다(§16.6)
    expect(block.lines.find((l) => segText(l.cells[0]) === "Noam Shazeer")!.cells.map(segText)).toEqual(["Noam Shazeer", "Google Brain, 지금은 Google DeepMind"]);
  });

  it("출처 없는 확인(Vaswani · Sutskever)과 판정 모호(Jones)는 덧말 · 길 · 카드 · 요약 어디에도 없다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    for (const paper of [s.attention, s.gpt]) {
      const block = await loadPaperAuthorBlock(db, paper, READ, undefined, { variants: true });
      for (const name of ["Ashish Vaswani", "Llion Jones", "Ilya Sutskever"]) {
        const r = block.variants!.rows.find((x) => segText(x.name) === name);
        if (!r) continue;
        expect([r.claims, r.trail, r.card]).toEqual([[], [], null]);
      }
      const all = JSON.stringify(block.variants);
      expect(all).not.toMatch(/Essential AI|Sakana AI|Safe Superintelligence|출처 페이지 기록 없음/);
    }
  });

  it("Adam — Kingma: A `2017년 개정판엔 OpenAI에도 소속 외 1곳` · C 한 줄 꼴은 판 이름을 말 안에 · B 길 `OpenAI 2017(함께 적힘) → Google Brain 2020`", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.adam, READ, undefined, { variants: true });
    const k = rowOf(block.variants!.rows, "Diederik P. Kingma");
    expect(k.claims.map((c) => [segText(c.segs), segText(c.words)])).toEqual([["2017년엔 OpenAI에도 소속 외 1곳", "2017년 개정판엔 OpenAI에도 소속 외 1곳"]]);
    const [later] = k.claims;
    expect(later.evidence.map((e) => [segText(e.head), segText(e.line), e.quote, e.link])).toEqual([
      ["2017년 1월 개정판에 적힌 소속", "2017년 1월 개정판(arXiv v9)에 적힌 소속", "University of Amsterdam, OpenAI", { label: "arXiv v9", href: "https://arxiv.org/abs/1412.6980v9" }],
      ["2020년 11월 논문 Score-Based Generative Modeling through Stochastic Differential Equations에 적힌 소속",
        "2020년 11월 논문 Score-Based Generative Modeling through Stochastic Differential Equations에 적힌 소속", "Google Brain", null],
    ]);
    expect(later.notes).toEqual([CO_LISTED_NOTE]);
    expect(k.trail).toEqual([
      { name: "OpenAI", year: "2017", check: null, coListed: true, sameAsThen: false },
      { name: "Google Brain", year: "2020", check: null, coListed: false, sameAsThen: false },
    ]);
    expect(k.merged).toEqual(["Google Brain은 2023년 4월 Google DeepMind로 합쳐짐"]);
    // Ba — 뒤 자리 · 확인 없음: 덧말도 길도 없다
    expect(rowOf(block.variants!.rows, "Jimmy Ba")).toMatchObject({ claims: [], trail: [], card: null });
  });

  it("GPT-3 꼴(7명) — 요약 셋째 줄 `지금 소속이 확인된 저자 2명 — Anthropic 1명 · OpenAI 1명 (2026년 11월 확인)` · 논문과 같은 계열(Chen)은 길에 이름 없이", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    const block = await loadPaperAuthorBlock(db, s.gpt, READ, undefined, { variants: true });
    expect(block.collapsed).toBe(true);
    // 이름과 수는 한 덩이(`Anthropic\u00a01명` — 줄은 덩이 사이에서만 바뀐다)
    expect(segText(block.variants!.nowSummary)).toBe("지금 소속이 확인된 저자 2명 — Anthropic\u00a01명 · OpenAI\u00a01명 (2026년 11월 확인)");
    const chen = rowOf(block.variants!.rows, "Mark Chen");
    expect(chen.claims.map((c) => segText(c.segs))).toEqual(["OpenAI (2026년 11월 확인)"]);
    expect(chen.trail).toEqual([{ name: "OpenAI", year: null, check: "2026년 11월 확인", coListed: false, sameAsThen: true }]);
    const brown = rowOf(block.variants!.rows, "Tom B. Brown");
    expect(brown.trail).toEqual([{ name: "Anthropic", year: "2021", check: "2026년 11월 확인", coListed: false, sameAsThen: false }]);
    // 요약이 없는 논문(저자 7명 미만)은 셋째 줄도 없다
    expect((await loadPaperAuthorBlock(db, s.attention, READ, undefined, { variants: true })).variants!.nowSummary).toBeNull();
  });

  it("기본 화면은 그대로 — 시안을 고르지 않으면 재료가 없고, 줄은 시안 재료를 실어도 같다", async () => {
    const db = await createTestDb();
    const s = await stage(db);
    for (const paper of [s.adam, s.attention, s.gpt]) {
      const plain = await loadPaperAuthorBlock(db, paper, READ);
      const withVariants = await loadPaperAuthorBlock(db, paper, READ, undefined, { variants: true });
      expect(plain.variants).toBeUndefined();
      expect({ ...withVariants, variants: undefined }).toEqual({ ...plain, variants: undefined });
    }
  });
});

describe("출처 보이기 시안 — 화면 말(position-words)", () => {
  it("주소 값 → 시안(모르는 값은 기본) · 확인한 달 범위 · 판 이름을 말 안에 · 요약 머리", () => {
    expect([sourceVariantOf("words"), sourceVariantOf("card"), sourceVariantOf("notes"), sourceVariantOf("x"), sourceVariantOf(undefined), sourceVariantOf(["words"])])
      .toEqual(["words", "card", "notes", "pill", "pill", "pill"]);
    expect(checkMonthsText(["2026-11-16", "2026-11-17"])).toBe(" (2026년 11월 확인)");
    expect(checkMonthsText(["2026-09-20", "2026-11-16", null])).toBe(" (2026년 9–11월 확인)");
    expect(checkMonthsText(["2025-10-08", "2026-11-16"])).toBe(" (2025년 10월–2026년 11월 확인)");
    expect(checkMonthsText([null])).toBe("");
    expect(versionInline("2017년 1월 개정판에 적힌 소속", "v9")).toBe("2017년 1월 개정판(arXiv v9)에 적힌 소속");
    expect(versionInline("2019년 5월 판 각주", "v2")).toBe("2019년 5월 판(arXiv v2) 각주");
    expect(versionInline("의 각주", "v1")).toBe("의 각주(arXiv v1)");
    expect(nowSummaryHead(7)).toBe("지금 소속이 확인된 저자 7명");
  });
});
