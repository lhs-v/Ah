// tests/institutions/printed-shape.test.ts — 첫 쪽 소속 읽기 원본의 순수 투영(기관 스펙 §15 — src/institutions/printed-shape.ts). DB 없음.
// 저자 행 펼치기(소속 읽기 잡·백필)·재구축 ②·씨앗 paper_byline 층·승격 집계·논문 허브가 같은 규칙을 쓰는지의 정본 핀: 위치별 순서(종류 우선 →
// 읽기 순), 같은 이름의 두 종류는 앞선 종류, now_at은 논문 당시 소속이 아니다, 저자 목록 불일치면 위치를 믿지 않는다(전부 바이라인).
import { describe, it, expect } from "vitest";
import type { PrintedAffiliations, PrintedInstitution, PrintedKind } from "@/db/schema";
import { authorListMismatch, bylineEntries, bylineNames, paperTimeNamesByPosition, readOf } from "@/institutions/printed-shape";

type Read = Extract<PrintedAffiliations, { status: "read" }>;

const inst = (name: string, kind: PrintedKind, authorPositions: number[]): PrintedInstitution =>
  ({ name, unit: null, printed: name, kind, authorPositions });
const read = (institutions: PrintedInstitution[], authorListMatches: boolean | null = true): Read => ({
  v: 1, status: "read", source: "llm", readAt: "2026-11-15T00:00:00.000Z", model: null,
  hasInfo: true, authorListMatches, unassigned: [], institutions,
});

describe("paperTimeNamesByPosition — 위치 → 논문 당시 소속 이름", () => {
  it("연구한 곳(work_done_at)이 먼저 읽혀도 저자 칸 소속(affiliation)이 첫 이름이다 — 첫 이름이 paper_authors.affiliation(주 소속)", () => {
    const m = paperTimeNamesByPosition(read([
      inst("Google", "work_done_at", [0]),
      inst("Visiting Lab", "visiting", [0]),
      inst("Stanford University", "affiliation", [0, 1]),
      inst("cs.cmu.edu", "email_domain", [0]),
    ]));
    expect(m.get(0)).toEqual(["Stanford University", "cs.cmu.edu", "Google", "Visiting Lab"]);
    expect(m.get(1)).toEqual(["Stanford University"]);
  });

  it("같은 이름이 두 종류로 오면 한 번만, 앞선 종류의 자리로 센다", () => {
    // Google: visiting(4)로 먼저, affiliation(0)으로 나중 → 0으로 센다. 그냥 두면(4) work_done_at(3)인 Stanford 뒤로 밀린다.
    const m = paperTimeNamesByPosition(read([
      inst("Google", "visiting", [0]),
      inst("Stanford University", "work_done_at", [0]),
      inst("Google", "affiliation", [0]),
    ]));
    expect(m.get(0)).toEqual(["Google", "Stanford University"]);
  });

  it("now_at은 투영에 오지 않는다 · 이름은 trim하고 빈 이름은 버린다 · 같은 종류 안에서는 읽기 순", () => {
    const m = paperTimeNamesByPosition(read([
      inst("Google DeepMind", "now_at", [0, 1]),
      inst("  Princeton University ", "affiliation", [0]),
      inst("   ", "affiliation", [1]),
      inst("University of Chicago", "affiliation", [0]),
    ]));
    expect(m.get(0)).toEqual(["Princeton University", "University of Chicago"]);
    expect(m.has(1)).toBe(false); // now_at·빈 이름뿐인 저자는 지도에 없다(저자 행은 비워진다)
    expect(bylineEntries(read([inst("Google DeepMind", "now_at", [])]))).toEqual([]); // 위치 없는 now_at도 바이라인이 아니다
  });

  it("저자 목록 불일치(authorListMatches false)면 위치를 믿지 않는다 — 빈 지도, 논문 당시 항목은 위치가 있어도 전부 바이라인(now_at 제외)", () => {
    const r = read([
      inst("Université de Montréal", "affiliation", [0, 1]),
      inst("Mila", "affiliation", [1]),
      inst("Google", "now_at", [0]),
      inst("Qwen Team", "team", []),
      inst("Mila", "visiting", [2]),
    ], false);
    expect(authorListMismatch(r)).toBe(true);
    expect(paperTimeNamesByPosition(r)).toEqual(new Map());
    expect(bylineEntries(r).map((i) => [i.name, i.kind])).toEqual([
      ["Université de Montréal", "affiliation"], ["Mila", "affiliation"], ["Qwen Team", "team"], ["Mila", "visiting"],
    ]);
    expect(bylineNames(r)).toEqual(["Université de Montréal", "Mila", "Qwen Team"]); // 첫 등장 순·중복 제거
  });

  it("일치(true)·대조 없음(null)이면 위치 없는 논문 당시 항목만 바이라인이다", () => {
    for (const matches of [true, null]) {
      const r = read([inst("Stanford University", "affiliation", [0]), inst("Qwen Team", "team", []), inst("  ", "team", [])], matches);
      expect(authorListMismatch(r)).toBe(false);
      expect(paperTimeNamesByPosition(r).get(0)).toEqual(["Stanford University"]);
      expect(bylineNames(r)).toEqual(["Qwen Team"]);
    }
  });
});

describe("readOf", () => {
  it("읽은 결과만 — null·실패 기록은 null", () => {
    const r = read([]);
    expect(readOf(r)).toBe(r);
    expect(readOf(null)).toBeNull();
    expect(readOf(undefined)).toBeNull();
    expect(readOf({ v: 1, status: "failed", attempts: 1, at: "2026-11-15T00:00:00.000Z", error: "x" })).toBeNull();
  });
});
