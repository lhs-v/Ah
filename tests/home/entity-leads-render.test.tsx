/**
 * 엔티티 상세 머리 끝 두 칸 — 소개 · 내 서재에서(2026-11-27 — 사용자 "일단 현재 구조로는 C가 좋아보이는데" → "추천대로 1번으로 해줘" ·
 * "기관 관련해서도 동일하게 개선해줘"). 저자·기관 페이지가 같은 부품(app/entity-leads.tsx).
 * - 원문 마크다운 그대로 — 출처 링크가 산다(소개 328개 중 174개가 본문에 링크, 74개는 머리 링크 줄에 없는 주소).
 * - 더 보기 없음 — 카드는 미리보기라 첫 문장 + 더 보기, 페이지는 그 사람·곳을 알려고 온 곳이라 전문.
 * - 내 서재에서 아래 "언제 기준" 줄 — 마지막 검토 날짜 · 그 뒤 붙은 서재 논문 수(review-baseline — 잡의 다시 쓰기 선별과 같은 차집합).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityLeads } from "@/app/entity-leads";
import { LeadText } from "@/app/graph/lead-text";

const at = new Date("2026-11-20T03:00:00Z");
const plain = (html: string) => html.replace(/<[^>]+>/g, "");

describe("EntityLeads — 소개 · 내 서재에서", () => {
  it("두 칸(칸 폭 600 이상 나란히) · 원문 링크가 산다 · 더 보기 없음 · 내 서재에서 아래 언제 기준(그 뒤 새 논문 수)", () => {
    const html = renderToStaticMarkup(<EntityLeads kind="author"
      definition="Kyle Lo는 사전학습을 연구한다([홈페이지](https://kyle.org))." usage="2020년에는 TLDR에 참여했다(서재 논문)."
      asOf={{ reviewedAt: at, fresh: 2, locked: false }} absent={null} />);
    expect(html).toContain('class="entity-leads"');
    expect(html).toContain('class="entity-leads-grid two"');
    expect(plain(html)).toContain("소개Kyle Lo는 사전학습을 연구한다(홈페이지).");
    expect(html).toContain('href="https://kyle.org"');
    expect(plain(html)).toContain("내 서재에서2020년에는 TLDR에 참여했다(서재 논문).");
    expect(plain(html)).toContain("2026년 11월 20일 서재 기준 · 그 뒤 서재 논문 2편 더 — 다음 자동 처리에서 다시 씁니다");
    expect(plain(html)).not.toContain("더 보기");
  });
  it("그 뒤 새 논문이 없으면 날짜만 · 사람이 고친 글이면 자동으로 다시 쓰지 않는다고만 · 검토 기록이 없으면 줄 없음", () => {
    const one = (asOf: { reviewedAt: Date; fresh: number; locked: boolean } | null) =>
      plain(renderToStaticMarkup(<EntityLeads kind="author" definition={null} usage="글(서재 논문)." asOf={asOf} absent={null} />));
    expect(one({ reviewedAt: at, fresh: 0, locked: false })).toContain("2026년 11월 20일 서재 기준");
    expect(one({ reviewedAt: at, fresh: 0, locked: false })).not.toContain("그 뒤");
    expect(one({ reviewedAt: at, fresh: 3, locked: true })).toContain("사람이 고친 글 — 자동으로 다시 쓰지 않습니다");
    expect(one({ reviewedAt: at, fresh: 3, locked: true })).not.toContain("그 뒤 서재 논문");
    expect(one(null)).not.toContain("서재 기준");
  });
  it("소개가 없으면 그 칸에 왜 없는지 한 줄 · 내 서재에서만 있으면 한 칸 · 둘 다 없으면 아무것도 없다", () => {
    const html = renderToStaticMarkup(<EntityLeads kind="author" definition={null} usage="글(서재 논문)." asOf={null} absent="신원이 모호해 소개를 쓰지 않았습니다." />);
    expect(plain(html)).toContain("소개신원이 모호해 소개를 쓰지 않았습니다.");
    expect(html).toContain('class="entity-leads-grid two"');
    const onlyUsage = renderToStaticMarkup(<EntityLeads kind="author" definition={null} usage="글(서재 논문)." asOf={null} absent={null} />);
    expect(onlyUsage).toContain('class="entity-leads-grid"');
    expect(plain(onlyUsage)).not.toContain("소개");
    expect(renderToStaticMarkup(<EntityLeads kind="author" definition={null} usage={null} asOf={null} absent={null} />)).toBe("");
  });
  it("기관도 같은 부품·같은 이름표(정본 SECTION_LABEL_BY_KIND — 저자·기관 모두 내 서재에서)", () => {
    const html = plain(renderToStaticMarkup(<EntityLeads kind="institution" definition="Ai2는 연구소다(홈페이지)." usage="2020년부터 서재 논문(서재 논문)." asOf={null} absent={null} />));
    expect(html).toContain("소개Ai2는 연구소다(홈페이지).");
    expect(html).toContain("내 서재에서2020년부터 서재 논문(서재 논문).");
  });
});

describe("LeadText — 본문을 받으면 그대로(접지 않는다)", () => {
  it("children이 있으면 그 본문을 칸 안에 그대로 — 첫 문장 자르기·더 보기 없음", () => {
    const html = renderToStaticMarkup(<LeadText head="소개"><p>첫 문장. 둘째 문장.</p></LeadText>);
    expect(plain(html)).toBe("소개첫 문장. 둘째 문장.");
    expect(html).toContain('data-lead-text=""');
  });
});
