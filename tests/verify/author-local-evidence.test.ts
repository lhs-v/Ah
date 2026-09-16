// 결정론 겹침(스펙 §4.3 overlap) — 서재 논문 s2Id/arxivId ∩ 스냅샷 topCited∪recent. 순수 함수.
import { describe, it, expect } from "vitest";
import { computeOverlap } from "@/verify/author/local-evidence";
import { snapPaper, snapshotOf } from "./author-fixture";

const lib = [
  { s2Id: "s2-a", arxivId: null },
  { s2Id: null, arxivId: "2401.00001v2" }, // 버전 접미는 무시
  { s2Id: "s2-c", arxivId: "2401.00003" },
];

describe("computeOverlap", () => {
  it("k/N — s2Id 또는 arxivId(버전 무시·대소문자 무시) 어느 쪽이든 닿으면 1편, 양쪽 표에 겹쳐도 1편", () => {
    const snap = snapshotOf({
      topCited: [snapPaper({ s2Id: "s2-a" }), snapPaper({ s2Id: "x", arxivId: "2401.00001" })],
      recent: [snapPaper({ s2Id: "s2-a" }), snapPaper({ s2Id: "y", arxivId: "2401.00003V1" })],
    });
    expect(computeOverlap(lib, snap)).toEqual({ k: 3, n: 3, undecidable: false });
  });
  it("0/N — 오해소 의심 재료(undecidable false)", () => {
    expect(computeOverlap(lib, snapshotOf({ topCited: [snapPaper({ s2Id: "z" })] }))).toEqual({ k: 0, n: 3, undecidable: false });
  });
  it("판정 불가: 스냅샷 없음·절단(truncated)·서재 0편", () => {
    expect(computeOverlap(lib, null)).toEqual({ k: 0, n: 3, undecidable: true });
    expect(computeOverlap(lib, snapshotOf({ truncated: true, topCited: [snapPaper({ s2Id: "s2-a" })] })))
      .toEqual({ k: 1, n: 3, undecidable: true }); // k는 세되 판정 불가 표시
    expect(computeOverlap([], snapshotOf())).toEqual({ k: 0, n: 0, undecidable: true });
  });
});
