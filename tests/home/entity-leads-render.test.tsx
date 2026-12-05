/**
 * 엔티티 상세 머리 끝 소개 칸(2026-11-27 — 사용자 "일단 현재 구조로는 C가 좋아보이는데" → "추천대로 1번으로 해줘" ·
 * "기관 관련해서도 동일하게 개선해줘"). 저자·기관 페이지가 같은 부품(app/entity-leads.tsx).
 * - 원문 마크다운 그대로 — 출처 링크가 산다(소개 328개 중 174개가 본문에 링크, 74개는 머리 링크 줄에 없는 주소).
 * - 더 보기 없음 — 카드는 미리보기라 첫 문장 + 더 보기, 페이지는 그 사람·곳을 알려고 온 곳이라 전문.
 * - 2026-12-06 멈춤 — 호출 종류 설계 §4: 머리는 소개 한 칸만 선다. 옛 '내 서재에서' 칸과 그 아래 "언제 기준" 줄은 없다
 *   (저장된 글은 관리(▸) 안 절 보기에 그대로 — tests/home/entity-sections-view-render.test.tsx).
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { EntityLeads } from "@/app/entity-leads";
import { LeadText } from "@/app/graph/lead-text";
import { READ_MEASURE_W } from "@/app/home/home-scale";

const plain = (html: string) => html.replace(/<[^>]+>/g, "");
/** 그려진 칸 수 — 칸마다 LeadText 한 벌(data-lead-text). */
const cellCount = (html: string) => (html.match(/data-lead-text/g) ?? []).length;

describe("EntityLeads — 머리 끝은 소개 한 칸", () => {
  it("머리는 소개 한 칸만 선다 — 원문 링크가 산다 · 더 보기 없음 · 글 열 폭 · 내 서재에서도 두 칸 틀도 없다", () => {
    const html = renderToStaticMarkup(<EntityLeads kind="author"
      definition="Kyle Lo는 사전학습을 연구한다([홈페이지](https://kyle.org))." absent={null} />);
    expect(html).toContain('class="entity-leads"');
    expect(plain(html)).toContain("소개Kyle Lo는 사전학습을 연구한다(홈페이지).");
    expect(html).toContain('href="https://kyle.org"');
    expect(cellCount(html)).toBe(1);
    expect(html).toContain(`max-width:${READ_MEASURE_W}px`); // 한 칸은 글 열 폭으로 묶인다
    expect(html).not.toContain("entity-leads-grid two");
    for (const gone of ["내 서재에서", "서재 기준", "더 보기"]) expect({ gone, has: plain(html).includes(gone) }).toEqual({ gone, has: false });
  });
  it("소개가 없으면 왜 없는지 한 줄이 한 칸으로 선다 — 빈 두 칸 틀이 아니다 · 소개가 있으면 그 줄은 서지 않는다", () => {
    const absent = "서재 논문이 3편이 되면 소개를 씁니다.";
    const none = renderToStaticMarkup(<EntityLeads kind="institution" definition={null} absent={absent} />);
    expect(plain(none)).toContain(`소개${absent}`);
    expect(cellCount(none)).toBe(1);
    expect(none).not.toContain("entity-leads-grid two");
    const both = renderToStaticMarkup(<EntityLeads kind="institution" definition="Ai2는 연구소다." absent={absent} />);
    expect(plain(both)).toContain("소개Ai2는 연구소다.");
    expect(plain(both)).not.toContain(absent);
  });
  it("소개도 왜 없는지도 없으면 아무것도 그리지 않는다", () => {
    expect(renderToStaticMarkup(<EntityLeads kind="author" definition={null} absent={null} />)).toBe("");
  });
  it("기관도 같은 부품·같은 머리 낱말(INTRO_HEAD)", () => {
    const html = renderToStaticMarkup(<EntityLeads kind="institution" definition="Ai2는 연구소다(홈페이지)." absent={null} />);
    expect(plain(html)).toContain("소개Ai2는 연구소다(홈페이지).");
    expect(cellCount(html)).toBe(1);
  });
  it("머리에서 내린 '언제 기준' 줄의 말(libraryAsOfText)은 더 내보내지 않는다 — 2026-12-06 멈춤", async () => {
    const words = await import("@/institutions/position-words");
    expect(words).not.toHaveProperty("libraryAsOfText");
  });
});

describe("LeadText — 본문을 받으면 그대로(접지 않는다)", () => {
  it("children이 있으면 그 본문을 칸 안에 그대로 — 첫 문장 자르기·더 보기 없음", () => {
    const html = renderToStaticMarkup(<LeadText head="소개"><p>첫 문장. 둘째 문장.</p></LeadText>);
    expect(plain(html)).toBe("소개첫 문장. 둘째 문장.");
    expect(html).toContain('data-lead-text=""');
  });
});
