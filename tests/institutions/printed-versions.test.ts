// 판(기관 스펙 §16) — 첫 쪽 arXiv 스탬프 파서 · v2 이후 판에만 보인 이름 · now_at 각주 · 관찰 입력 조립. 순수(DB 0).
import { describe, it, expect } from "vitest";
import type { PrintedAffiliations, PrintedInstitution, PrintedKind } from "@/db/schema";
import { laterOnlyByPosition, nowAtByPosition, parseArxivStamp, versionNumberOf } from "@/institutions/printed-shape";
import { paperObservations, stampFields } from "@/institutions/printed";

type Read = Extract<PrintedAffiliations, { status: "read" }>;
const inst = (name: string, authorPositions: number[], kind: PrintedKind = "affiliation", printed = name): PrintedInstitution =>
  ({ name, unit: null, printed, kind, authorPositions });
const read = (institutions: PrintedInstitution[], over: Partial<Read> = {}): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-16T00:00:00.000Z", model: "claude:sonnet",
  hasInfo: true, authorListMatches: true, unassigned: [], institutions, ...over,
});

describe("parseArxivStamp — 첫 쪽 왼쪽 여백의 arXiv 스탬프", () => {
  it("실DB 모양 — 판·분류·날짜(YYYY-MM-DD) · 4·5자리 번호 · 두 자리 판", () => {
    expect(parseArxivStamp("ADAM\narXiv:1412.6980v9 [cs.LG] 30 Jan 2017\nDiederik P. Kingma"))
      .toEqual({ arxivId: "1412.6980", version: 9, category: "cs.LG", date: "2017-01-30" });
    expect(parseArxivStamp("x arXiv:2409.12259v2 [cs.CV] 26 Mar 2025 y")).toEqual({ arxivId: "2409.12259", version: 2, category: "cs.CV", date: "2025-03-26" });
    expect(parseArxivStamp("arXiv:2106.09685v13 [eess.AS] 1 Oct 2021")).toMatchObject({ version: 13, category: "eess.AS", date: "2021-10-01" });
    expect(parseArxivStamp("arXiv:2101.00001v1 [q-bio.NC] 5 Jan 2021")).toMatchObject({ version: 1, category: "q-bio.NC" });
  });

  it("분류·날짜가 없는 자기 인용은 스탬프가 아니다 — 같은 줄의 진짜 스탬프를 고른다(11-16 실DB 1편)", () => {
    expect(parseArxivStamp("Preprint arXiv:2603.06642v1.arXiv:2603.06642v2 [cs.LG] 22 Jul 2026"))
      .toEqual({ arxivId: "2603.06642", version: 2, category: "cs.LG", date: "2026-07-22" });
  });

  it("공백·줄바꿈이 끼거나 빠져도 읽는다 · 옛 형식 번호(cs/0601001 · math.GT/0309136)", () => {
    expect(parseArxivStamp("arXiv:1706.03762v7  [cs.CL]\n2  Aug  2023")).toMatchObject({ arxivId: "1706.03762", version: 7, date: "2023-08-02" });
    expect(parseArxivStamp("arXiv : 1706.03762 v7 [ cs.CL ] 2 Aug 2023")).toMatchObject({ version: 7, date: "2023-08-02" });
    expect(parseArxivStamp("arXiv:1706.03762v5[cs.CL]6Dec2017")).toMatchObject({ version: 5, date: "2017-12-06" });
    expect(parseArxivStamp("arXiv:cs/0601001v2 [cs.LG] 3 Jan 2006")).toEqual({ arxivId: "cs/0601001", version: 2, category: "cs.LG", date: "2006-01-03" });
    expect(parseArxivStamp("arXiv:math.GT/0309136v1 [math.GT] 9 Sep 2003")).toMatchObject({ arxivId: "math.GT/0309136", version: 1 });
  });

  it("세로 스탬프가 거꾸로 뽑힌 쪽도 읽는다", () => {
    const reversed = [..."arXiv:1412.6980v9 [cs.LG] 30 Jan 2017"].reverse().join("");
    expect(reversed).toBe("7102 naJ 03 ]GL.sc[ 9v0896.2141:viXra");
    expect(parseArxivStamp(`Title\n${reversed}\nAuthors`)).toMatchObject({ arxivId: "1412.6980", version: 9, date: "2017-01-30" });
  });

  it("스탬프 없음 → null — 판 없는 번호 · 없는 날짜 · 빈 쪽 · 본문 인용만", () => {
    expect(parseArxivStamp("JOURNAL HEADER 1\nEvaluation of Zadoff-Chu ...")).toBeNull();
    expect(parseArxivStamp("arXiv:1412.6980 [cs.LG] 30 Jan 2017")).toBeNull();
    expect(parseArxivStamp("arXiv:1412.6980v1 [cs.LG] 31 Feb 2017")).toBeNull();
    expect(parseArxivStamp("see arXiv:1412.6980v2 for details")).toBeNull();
    expect(parseArxivStamp("")).toBeNull();
    expect(parseArxivStamp(null)).toBeNull();
  });

  it("stampFields·versionNumberOf — 기록의 판 칸(\"v9\"·날짜, 스탬프 없으면 둘 다 null)과 판 번호", () => {
    expect(stampFields(parseArxivStamp("arXiv:1412.6980v9 [cs.LG] 30 Jan 2017"))).toEqual({ version: "v9", versionDate: "2017-01-30" });
    expect(stampFields(null)).toEqual({ version: null, versionDate: null });
    expect(versionNumberOf(read([], { version: "v9" }))).toBe(9);
    expect(versionNumberOf(read([], { version: null }))).toBeNull();
    expect(versionNumberOf(read([]))).toBeNull(); // 판을 적기 전의 옛 기록
  });
});

describe("laterOnlyByPosition — 뒤 판에만 보인 논문 당시 이름(관찰 재료)", () => {
  // Adam: v1은 Amsterdam(0)·Toronto(1), v9는 Amsterdam·OpenAI(0)·Toronto(1).
  const v1 = read([inst("University of Amsterdam", [0]), inst("University of Toronto", [1])], { version: "v1", versionDate: "2014-12-22" });
  const v9 = read([
    inst("University of Amsterdam", [0], "affiliation", "University of Amsterdam, OpenAI"),
    inst("OpenAI", [0], "affiliation", "University of Amsterdam, OpenAI"),
    inst("University of Toronto", [1]),
  ], { version: "v9", versionDate: "2017-01-30" });

  it("Adam — v9에만 있는 OpenAI가 위치 0의 관찰 재료가 된다(이름·인쇄 원문 그대로)", () => {
    expect([...laterOnlyByPosition(v1, v9)]).toEqual([[0, [inst("OpenAI", [0], "affiliation", "University of Amsterdam, OpenAI")]]]);
  });

  it("표기만 다른 같은 이름은 관찰이 아니다(비교 키 = preprocessAffiliation) · now_at·바이라인은 이 재료가 아니다", () => {
    const later = read([
      inst("UNIVERSITY OF AMSTERDAM.", [0]), inst("Google DeepMind", [1], "now_at"), inst("Qwen Team", [], "team"),
    ], { version: "v2" });
    expect(laterOnlyByPosition(v1, later).size).toBe(0);
  });

  it("v1이 소속을 못 찾은 저자(unassigned)는 건너뛰고, v1에 아예 없던 저자(뒤 판에 더해짐)는 그 판의 소속이 재료가 된다", () => {
    const first = read([inst("MIT", [0])], { unassigned: [1] });
    const later = read([inst("MIT", [0]), inst("Stanford University", [1]), inst("Anthropic", [2])], { version: "v3" });
    expect([...laterOnlyByPosition(first, later)].map(([p, list]) => [p, list.map((i) => i.name)])).toEqual([[2, ["Anthropic"]]]);
  });

  it("두 읽기 중 하나라도 저자 목록이 다르다고 읽혔으면 빈 지도(위치를 믿지 않는다)", () => {
    expect(laterOnlyByPosition({ ...v1, authorListMatches: false }, v9).size).toBe(0);
    expect(laterOnlyByPosition(v1, { ...v9, authorListMatches: false }).size).toBe(0);
  });
});

describe("nowAtByPosition·paperObservations — 관찰 입력(§16)", () => {
  it("now_at은 저자 위치가 있는 것만 · 같은 위치·같은 키는 한 번 · 저자 목록 다름이면 빈 지도", () => {
    const r = read([
      inst("Google DeepMind", [1, 2], "now_at", "† Now at Google DeepMind."), inst("Google DeepMind", [1], "now_at"),
      inst("Anthropic", [], "now_at"), inst("MIT", [0]),
    ]);
    expect([...nowAtByPosition(r)].map(([p, l]) => [p, l.map((i) => i.printed)])).toEqual([[1, ["† Now at Google DeepMind."]], [2, ["† Now at Google DeepMind."]]]);
    expect(nowAtByPosition({ ...r, authorListMatches: false }).size).toBe(0);
  });

  it("paperObservations — 뒤 판 이름은 paper_version(그 판의 날짜·판), now_at은 그 쪽의 판·날짜 · 모르는 위치·모호한 저자(null)는 건너뛴다", () => {
    const v1 = read([inst("University of Amsterdam", [0]), inst("University of Toronto", [1]), inst("Google Brain", [1], "now_at", "*Now at Google Brain")],
      { version: "v1", versionDate: "2014-12-22" });
    // v9 첫 쪽(실제): Kingma "University of Amsterdam, OpenAI" — 두 이름이 한 칸에 함께 적혔다(11-15 시험값과 같은 읽기 모양).
    const v9 = read([
      inst("University of Amsterdam", [0], "affiliation", "University of Amsterdam, OpenAI"), inst("OpenAI", [0], "affiliation", "University of Amsterdam, OpenAI"),
      inst("Vector Institute", [1]), inst("Google", [2], "now_at"),
    ], { version: "v9", versionDate: "2017-01-30" });
    const ids: Record<number, string | null> = { 0: "kingma", 1: "ba", 2: null };
    // 뒤 판 관찰의 근거 samePage = 그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부(첫 항목 = 그 쪽의 주 소속 — 함께 적힘 규칙의 재료)
    expect(paperObservations({ paperId: "P", paperTime: v1, later: v9, authorAt: (p) => ids[p] ?? null })).toEqual([
      { authorId: "kingma", raw: "OpenAI", validFrom: "2017-01-30", source: "paper_version", paperId: "P", paperVersion: "v9",
        evidence: { printed: "University of Amsterdam, OpenAI", kind: "affiliation", unit: null, samePage: ["University of Amsterdam", "OpenAI"] } },
      { authorId: "ba", raw: "Vector Institute", validFrom: "2017-01-30", source: "paper_version", paperId: "P", paperVersion: "v9",
        evidence: { printed: "Vector Institute", kind: "affiliation", unit: null, samePage: ["Vector Institute"] } },
      { authorId: "ba", raw: "Google Brain", validFrom: "2014-12-22", source: "now_at", paperId: "P", paperVersion: "v1",
        evidence: { printed: "*Now at Google Brain", kind: "now_at", unit: null } },
    ]);
    // 뒤 판 없이(오늘의 길·최신판을 논문 당시로 둔 기록) now_at만 · 판 없는 쪽이면 날짜·판 null
    expect(paperObservations({ paperId: "P", paperTime: { ...v1, version: null, versionDate: null }, later: null, authorAt: (p) => ids[p] ?? null }))
      .toEqual([{ authorId: "ba", raw: "Google Brain", validFrom: null, source: "now_at", paperId: "P", paperVersion: null,
        evidence: { printed: "*Now at Google Brain", kind: "now_at", unit: null } }]);
    // 판을 모르는 뒤 판 읽기는 paper_version을 싣지 않는다(그 관찰은 판이 있어야 한다)
    expect(paperObservations({ paperId: "P", paperTime: v1, later: { ...v9, version: undefined }, authorAt: (p) => ids[p] ?? null })
      .filter((o) => o.source === "paper_version")).toEqual([]);
  });
});
