/**
 * 인박스 무대 + 출처 확정 흐름 카드 정적 렌더(스펙 §2 venue 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 질문 · i / N · 근거(제목 링크 · 원문 출처 · 제안마다 일치 종류) · "판단하면" 줄
 *   ② 행동 = 제안(최대 3, 있는 만큼) + 마지막 "목록·새 출처", 강조는 1번만, 되돌릴 수 있다("되돌릴 수 없음" 없음)
 *   ③ 목록 select(전체 출처) · 새 출처(약칭·종류) — 확인 단계는 누른 뒤에 열린다(정적 렌더에는 없다)
 *   ④ 선택 목록(arXiv) 카드는 꼬리표·제안 없음, 빈 흐름은 "진행할 목록 없음"
 * 확인 단계 키(Enter/Esc)는 tests/journey/journey-keys.test.ts(confirmStepKey)가 핀한다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import type { VenueItem } from "@/inbox/load-venue";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const allVenues = [{ venueId: "v-acl", shortName: "ACL" }, { venueId: "v-icml", shortName: "ICML" }];
const linked: VenueItem = {
  paperId: "p1", title: "Scaling Laws", venueText: "Proc. ICML 2023", pubYear: 2023, scope: "unlinked", allVenues,
  suggestions: [
    { venueId: "v-icml", shortName: "ICML", slug: "icml", match: "token" },
    { venueId: "v-icmlw", shortName: "ICMLW", slug: "icmlw", match: "prefix" },
    { venueId: "v-a", shortName: "A", slug: "a", match: "token" },
    { venueId: "v-b", shortName: "B4", slug: "b4", match: "token" }, // 넷째 제안 — 행동 줄에 서지 않는다
  ],
};
const other: VenueItem = { ...linked, paperId: "p2", title: "Other", suggestions: [] };

describe("InboxStage — 출처 확정 카드", () => {
  const html = render(<InboxStage stream="venue" from={null} items={[linked, other]} below={<p>아래 줄</p>} />);

  it("질문 · i / N · 판단하면 줄 · 아래 줄(흐름 단위)", () => {
    expect(html).toContain(STREAM_META.venue.question);
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.venue.effect);
    expect(html).toContain("<p>아래 줄</p>");
  });
  it("근거: 제목(논문 페이지 — 인박스 복귀) · 원문 출처 · 제안마다 일치 종류", () => {
    expect(html).toContain(`href="/papers/p1?from=%2Finbox%3Fstream%3Dvenue"`);
    expect(html).toContain("Proc. ICML 2023");
    expect(html).toContain("토큰 일치 (icml)");
    expect(html).toContain("접두 일치 (icmlw)");
  });
  it("행동: 제안 1~3 + 4 목록·새 출처, 강조는 1번만, 되돌릴 수 있다", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>ICML<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>ICMLW<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>3<\/kbd>A<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>4<\/kbd>목록·새 출처<\/button>/);
    expect(html).not.toMatch(/<kbd[^>]*>\d<\/kbd>B4/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).not.toContain("되돌릴 수 없음");
  });
  it("목록 select(전체 출처 — 4번이 registerLocal로 포커스) · 새 출처 약칭·종류 — 확인 단계는 아직 닫혀 있다", () => {
    expect(html).toContain('aria-label="기존 출처 목록"');
    expect(html).not.toContain("inbox-venue-pick-");
    expect(html).toContain('<option value="v-acl">ACL</option>');
    expect(html).toContain('placeholder="약칭 (예: TMLR)"');
    expect(html).toContain('<option value="journal">저널</option>');
    expect(html).not.toContain("확정할까요?");
  });
});

describe("출처 확정 카드 — 갈래", () => {
  it("제안이 없으면 1번이 목록·새 출처(강조)", () => {
    const html = render(<InboxStage stream="venue" from={null} items={[other]} />);
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>목록·새 출처<\/button>/);
    expect(html).not.toContain("제안 — 원문과");
  });
  it("선택 목록(arXiv) 카드: 꼬리표 · 원문이 출처 표기가 아니라는 안내 · 제안 없음", () => {
    const arxiv: VenueItem = { ...other, paperId: "p3", venueText: "arXiv.org", scope: "arxiv" };
    const html = render(<InboxStage stream="venue" from={null} items={[arxiv]} />);
    // 화면 코드에는 "게재처"를 쓰지 않는다(terms.test 문구 통일표 — 감사 B5 A98). 선택 목록의 이름은 카드 위 줄(venueOptionalLabel).
    expect(html).toContain("선택(대기 수에 넣지 않음)");
    expect(html).toContain("출처 정보 없음(원문 &quot;arXiv.org&quot; — 출처 표기가 아니다)");
    expect(html).toContain("자동 제안은 없습니다");
    expect(html).toContain("선택 1 / 1"); // 대기 수 밖 — 선택 구간으로 센다
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote, 위·아래 줄은 그대로 선다", () => {
    const html = render(<InboxStage stream="venue" from={null} items={[]} above={<p>위 줄</p>} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.venue.emptyNote);
    expect(html).toContain("<p>위 줄</p>");
  });
});
