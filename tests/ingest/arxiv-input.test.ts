/**
 * 업로드 독의 한 입력(§3.2) — 사람이 붙여넣는 것은 ID일 수도 abs 링크일 수도 pdf 링크일 수도 있다.
 * 그 전부를 **하나의 정규화 ID**(`\d{4}\.\d{4,5}`, 버전 접미 제거)로 접거나 null로 거절한다.
 * 거절이 관대하면 화면은 "arXiv에 없는 ID"로 만든 유령 논문을 만든다 — 그래서 표가 곧 계약이다.
 */
import { describe, it, expect } from "vitest";
import { parseArxivInput, parseArxivList } from "@/ingest/arxiv-input";

describe("parseArxivInput — 통과 표", () => {
  const ok: Array<[string, string]> = [
    ["2312.11805", "2312.11805"],
    ["2312.11805v2", "2312.11805"],
    [" 2312.11805 ", "2312.11805"],
    ["arXiv:2312.11805", "2312.11805"],
    ["arxiv:2312.11805v13", "2312.11805"],
    ["1706.03762", "1706.03762"],
    ["2401.12345", "2401.12345"],
    ["arxiv.org/abs/2312.11805", "2312.11805"],
    ["https://arxiv.org/abs/2312.11805v2", "2312.11805"],
    ["http://arxiv.org/abs/2312.11805", "2312.11805"],
    ["https://www.arxiv.org/abs/2312.11805", "2312.11805"],
    ["https://arxiv.org/pdf/2312.11805.pdf", "2312.11805"],
    ["https://arxiv.org/pdf/2312.11805v2.pdf", "2312.11805"],
    ["https://arxiv.org/pdf/2312.11805", "2312.11805"],
    ["https://arxiv.org/abs/2312.11805?context=cs", "2312.11805"],
    ["https://arxiv.org/abs/2312.11805#v1", "2312.11805"],
  ];
  for (const [input, expected] of ok) {
    it(`"${input}" → ${expected}`, () => {
      expect(parseArxivInput(input)).toBe(expected);
    });
  }
});

describe("parseArxivInput — 거절 표", () => {
  const no = [
    "",
    "   ",
    "hello",
    "231.1180", // 자릿수 미달
    "23124.11805", // 앞 5자리
    "2312.118", // 뒤 3자리
    "2312.118056", // 뒤 6자리
    "hep-th/9901001", // 구식 ID는 이번 범위 밖(§4 — `\\d{4}\\.\\d{4,5}`만)
    "https://example.com/abs/2312.11805", // arxiv.org가 아니다
    "https://arxiv.org/list/cs.CL/recent",
    "https://openreview.net/forum?id=abc",
    "10.1145/3292500", // DOI는 이월(§5)
  ];
  for (const input of no) {
    it(`"${input}" → null`, () => {
      expect(parseArxivInput(input)).toBeNull();
    });
  }
});

/**
 * 여러 개를 한 칸에(브리프 §5) — 끊기만 하고 판정은 parseArxivInput 한 벌에 맡긴다.
 * 한 개짜리 칸과 여러 개짜리 칸이 서로 다른 것을 받으면 사람은 어느 모양이 통하는지 매번 시험한다.
 */
describe("parseArxivList", () => {
  it("줄바꿈·쉼표·공백으로 끊고 같은 규칙으로 접는다", () => {
    expect(parseArxivList("2312.11805\n2401.00001, 2401.00002  arxiv.org/abs/2403.00003"))
      .toEqual(["2312.11805", "2401.00001", "2401.00002", "2403.00003"]);
  });

  it("중복은 한 번만 — 판본 접미가 달라도 같은 논문이다(순서는 적은 순서)", () => {
    expect(parseArxivList("2312.11805, 2312.11805v2, 2401.00001, 2312.11805"))
      .toEqual(["2312.11805", "2401.00001"]);
  });

  it("못 읽는 조각은 조용히 버린다(빈 줄·주석 같은 군더더기가 섞이는 것이 정상 입력이다)", () => {
    expect(parseArxivList("2312.11805\n\nhello,  , https://example.com/abs/2312.11805"))
      .toEqual(["2312.11805"]);
    expect(parseArxivList("")).toEqual([]);
    expect(parseArxivList("   \n  ")).toEqual([]);
  });
});
