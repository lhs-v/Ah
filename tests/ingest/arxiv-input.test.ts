/**
 * 업로드 독의 한 입력(§3.2) — 사람이 붙여넣는 것은 ID일 수도 abs 링크일 수도 pdf 링크일 수도 있다.
 * 그 전부를 **하나의 정규화 ID**(`\d{4}\.\d{4,5}`, 버전 접미 제거)로 접거나 null로 거절한다.
 * 거절이 관대하면 화면은 "arXiv에 없는 ID"로 만든 유령 논문을 만든다 — 그래서 표가 곧 계약이다.
 */
import { describe, it, expect } from "vitest";
import { parseArxivInput } from "@/ingest/arxiv-input";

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
