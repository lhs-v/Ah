/**
 * related 절 slug 해석의 순수 규칙(코디네이터 판정 (a)).
 *
 * 여기서 잡는 것은 "없는 개념으로 가는 링크를 세우지 않는다" 하나다 — 프롬프트가 후보 어휘를 닫아도
 * (ENRICH_RELATED_RULE) 절 본문은 병합·폐기보다 오래 살아남아 어제 맞던 slug가 오늘 404가 된다.
 */
import { describe, it, expect } from "vitest";
import { linkifyConceptSlugs } from "@/app/concepts/related-links";

const known = new Set(["self-attention", "layer-norm"]);
const BACK = "/concepts/attention";
const link = (slug: string) => `[${slug}](/concepts/${slug}?from=${encodeURIComponent(BACK)})`;

describe("linkifyConceptSlugs", () => {
  it("서재에 있는 slug는 코드 스팬·맨몸 둘 다 링크가 된다", () => {
    expect(linkifyConceptSlugs("`self-attention`과 layer-norm은 다르다", known, BACK))
      .toBe(`${link("self-attention")}과 ${link("layer-norm")}은 다르다`);
  });

  it("서재에 없는 slug는 입력 그대로 남는다(지우지도, 링크하지도 않는다)", () => {
    const text = "`rotary-embedding`과 flash-attention은 여기 없다";
    expect(linkifyConceptSlugs(text, known, BACK)).toBe(text);
  });

  it("이미 마크다운 링크인 자리와 펜스 코드 블록은 건드리지 않는다", () => {
    const text = "[self-attention](/x) 그리고\n```\nself-attention\n```\n끝";
    expect(linkifyConceptSlugs(text, known, BACK)).toBe(text);
  });

  it("하이픈 없는 낱말은 후보가 아니다(본문 영어 단어가 우연히 개념 이름과 겹쳐도 링크가 안 선다)", () => {
    expect(linkifyConceptSlugs("attention은 그대로", new Set(["attention"]), BACK)).toBe("attention은 그대로");
  });

  it("빈 어휘집이면 본문이 통째로 그대로다(임베딩·카탈로그가 비어도 글은 읽힌다)", () => {
    const text = "`self-attention`과 layer-norm";
    expect(linkifyConceptSlugs(text, new Set(), BACK)).toBe(text);
  });
});
