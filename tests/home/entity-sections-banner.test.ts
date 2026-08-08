/**
 * Pass D 프런트 Task 4 — 잠긴 절 갱신 후보 배너의 표시 목록 자르기(목업 ④: 제목 3편까지 +
 * 초과분은 "외 N편"). JSX 조건(빈 배열이면 배너 자체가 안 선다 — updateCandidates의 "키 존재 =
 * 잠김" 계약과의 구분)은 컴포넌트 테스트 인프라가 없어 여기서 못 보고, 순수 계산만 못박는다.
 */
import { describe, it, expect } from "vitest";
import { splitBannerTitles } from "@/app/entity-sections-view";

const c = (n: number) => Array.from({ length: n }, (_, i) => ({ paperId: `p${i}`, title: `T${i}` }));

describe("splitBannerTitles", () => {
  it("상한(3편) 이하는 전부 이름을 부르고 rest 0 — '외 0편'은 소비처가 rest > 0로 거른다", () => {
    expect(splitBannerTitles(c(1))).toEqual({ shown: c(1), rest: 0 });
    expect(splitBannerTitles(c(3))).toEqual({ shown: c(3), rest: 0 });
  });

  it("초과분은 앞 3편 + '외 N편' 숫자 — 5편이면 rest 2", () => {
    const r = splitBannerTitles(c(5));
    expect(r.shown.map((x) => x.paperId)).toEqual(["p0", "p1", "p2"]);
    expect(r.rest).toBe(2);
  });

  it("빈 배열은 shown []·rest 0 — 잠긴 무후보 절(빈 배열 키)에서 음수·빈 배너가 안 나온다", () => {
    expect(splitBannerTitles([])).toEqual({ shown: [], rest: 0 });
  });
});
