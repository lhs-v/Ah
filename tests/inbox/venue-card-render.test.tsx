/**
 * 인박스 무대 + 출처 확정 흐름 카드 정적 렌더(스펙 §2 venue 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 질문 · i / N · 근거(제목 링크 · 원문 출처 · 제안마다 일치 종류) · "판단하면" 줄
 *   ② 행동 = 제안(최대 3, 있는 만큼) + 마지막 "목록·새 출처", 강조는 첫 행동만, 되돌릴 수 있다("되돌릴 수 없음" 없음)
 *   ③ 목록 select(전체 출처) · 새 출처(약칭·종류) — 확인 단계는 누른 뒤에 열린다(정적 렌더에는 없다)
 *   ④ 선택 목록(arXiv) 카드는 꼬리표·제안 없음, 빈 흐름은 "진행할 목록 없음"
 * 확인 단계 키(Enter/Esc)는 tests/journey/journey-keys.test.ts(confirmStepKey)가 핀한다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import { venueCard, venueLlmNote } from "@/app/inbox/venue-card";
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
  llm: null, assigned: null,
};
const other: VenueItem = { ...linked, paperId: "p2", title: "Other", suggestions: [] };

describe("InboxStage — 출처 확정 카드", () => {
  const html = render(<InboxStage stream="venue" items={[linked, other]} below={<p>아래 줄</p>} />);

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
  it("행동: 제안 셋 + 마지막 목록·새 출처(이 순서), 강조는 첫 행동만, 되돌릴 수 있다", () => {
    expect(html).toMatch(/<button[^>]*>ICML<\/button>[\s\S]*<button[^>]*>ICMLW<\/button>[\s\S]*<button[^>]*>A<\/button>[\s\S]*<button[^>]*>목록·새 출처<\/button>/);
    expect(html).not.toMatch(/<button[^>]*>B4<\/button>/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).not.toContain("되돌릴 수 없음");
  });
  it("목록 select(전체 출처 — 마지막 행동이 registerLocal로 포커스) · 새 출처 약칭·종류 — 확인 단계는 아직 닫혀 있다", () => {
    expect(html).toContain('aria-label="기존 출처 목록"');
    expect(html).not.toContain("inbox-venue-pick-");
    expect(html).toContain('<option value="v-acl">ACL</option>');
    expect(html).toContain('placeholder="약칭 (예: TMLR)"');
    expect(html).toContain('<option value="journal">저널</option>');
    expect(html).not.toContain("확정할까요?");
  });
});

describe("출처 확정 카드 — 갈래", () => {
  it("제안이 없으면 첫 행동이 목록·새 출처(강조)", () => {
    const html = render(<InboxStage stream="venue" items={[other]} />);
    expect(html).toMatch(/border:1px solid var\(--accent-gold\)[^>]*>목록·새 출처<\/button>/);
    expect(html).not.toContain("제안 — 원문과");
  });
  it("선택 목록(arXiv) 카드: 꼬리표 · 원문이 출처 표기가 아니라는 안내 · 제안 없음", () => {
    const arxiv: VenueItem = { ...other, paperId: "p3", venueText: "arXiv.org", scope: "arxiv" };
    const html = render(<InboxStage stream="venue" items={[arxiv]} />);
    // 화면 코드에는 "게재처"를 쓰지 않는다(terms.test 문구 통일표 — 감사 B5 A98). 선택 목록의 이름은 카드 위 줄(venueOptionalLabel).
    expect(html).toContain("선택(대기 수에 넣지 않음)");
    expect(html).toContain("출처 정보 없음(원문 &quot;arXiv.org&quot; — 출처 표기가 아니다)");
    expect(html).toContain("자동 제안은 없습니다");
    expect(html).toContain("선택 1 / 1"); // 대기 수 밖 — 선택 구간으로 센다
  });
  it("LLM 기록 없는 카드에는 LLM 줄이 없다", () => {
    expect(render(<InboxStage stream="venue" items={[other]} />)).not.toContain("LLM");
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote, 위·아래 줄은 그대로 선다", () => {
    const html = render(<InboxStage stream="venue" items={[]} above={<p>위 줄</p>} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.venue.emptyNote);
    expect(html).toContain("<p>위 줄</p>");
  });
});

// LLM 출처 확인(verify.venue — 2026-10-04 인박스 스펙 §7): 카드의 LLM 기록 한 줄 · arXiv 목록의 "LLM 확인" 표시 · ?scope=llm 카드.
const llmRec = (over: Partial<NonNullable<VenueItem["llm"]>>): NonNullable<VenueItem["llm"]> => ({
  verdict: null, reason: null, url: null, at: null, overruled: false, attempts: 0, recheckNote: null, ...over,
});
const AT = new Date(2026, 9, 1, 12).toISOString(); // 로컬 2026-10-01 정오(fmtYmd는 로컬 날짜)

describe("venueLlmNote — LLM 기록 한 줄", () => {
  it("대기 카드: 못 정함 사유 · 되돌린 논문 · 출처를 못 찾음 · 답 못 읽음(시도 수) · 기록 없음은 null", () => {
    expect(venueLlmNote({ ...linked, llm: llmRec({ verdict: "unsure", reason: "학회 두 곳에 같은 제목" }) })).toBe("LLM이 못 정함 — 학회 두 곳에 같은 제목");
    expect(venueLlmNote({ ...linked, llm: llmRec({ verdict: "assigned", overruled: true }) })).toBe("LLM 지정을 되돌린 논문 — LLM은 다시 묻지 않는다");
    expect(venueLlmNote({ ...linked, llm: llmRec({ verdict: "unpublished", reason: "프리프린트뿐" }) })).toBe("LLM이 출처를 찾지 못함(원문 출처 표기와 어긋남) — 프리프린트뿐");
    expect(venueLlmNote({ ...linked, llm: llmRec({ attempts: 3 }) })).toBe("LLM이 판정하지 못했다(시도 3회)");
    expect(venueLlmNote(linked)).toBeNull();
  });
  it("arXiv 목록: LLM 확인: 출처 없음(날짜) · 못 정함(날짜)", () => {
    const arxiv: VenueItem = { ...other, scope: "arxiv", llm: llmRec({ verdict: "unpublished", reason: "r", at: AT }) };
    expect(venueLlmNote(arxiv)).toBe("LLM 확인: 출처 없음(2026-10-01)");
    expect(venueLlmNote({ ...arxiv, llm: llmRec({ verdict: "unsure", at: AT }) })).toBe("LLM이 못 정함(2026-10-01)");
  });
  it("arXiv 목록: 재확인 한 마디(로더가 실은 recheckNote)를 기록 줄 뒤에 붙인다 · 대기 카드에는 붙이지 않는다", () => {
    const stop = "재확인 중단 — 2회 연속 출처 없음";
    const arxiv: VenueItem = { ...other, scope: "arxiv", llm: llmRec({ verdict: "unpublished", reason: "r", at: AT, recheckNote: stop }) };
    expect(venueLlmNote(arxiv)).toBe(`LLM 확인: 출처 없음(2026-10-01) · ${stop}`);
    expect(venueLlmNote({ ...arxiv, llm: llmRec({ verdict: "unsure", at: AT, recheckNote: "재확인 안 함 — 발표 3년 경과" }) }))
      .toBe("LLM이 못 정함(2026-10-01) · 재확인 안 함 — 발표 3년 경과");
    expect(venueLlmNote({ ...linked, llm: llmRec({ verdict: "unsure", reason: "두 학회", recheckNote: stop }) })).not.toContain("재확인");
  });
});

describe("InboxStage — 출처 카드 × LLM", () => {
  it("unsure 대기 카드: 사유 줄 + 근거 URL 링크 · 행동은 그대로", () => {
    const it0: VenueItem = { ...linked, llm: llmRec({ verdict: "unsure", reason: "근거 URL이 열리지 않음 — 학회 페이지", url: "https://icml.cc/x", at: AT }) };
    const html = render(<InboxStage stream="venue" items={[it0]} />);
    expect(html).toContain("LLM이 못 정함 — 근거 URL이 열리지 않음 — 학회 페이지");
    expect(html).toContain('href="https://icml.cc/x"');
    expect(html).toMatch(/<button[^>]*>목록·새 출처<\/button>/);
  });
  it("arXiv 목록 카드: LLM 확인: 출처 없음(날짜)", () => {
    const arxiv: VenueItem = { ...other, paperId: "p9", venueText: "arXiv", scope: "arxiv", llm: llmRec({ verdict: "unpublished", reason: "r", at: AT }) };
    expect(render(<InboxStage stream="venue" items={[arxiv]} />)).toContain("LLM 확인: 출처 없음(2026-10-01)");
    const stopped: VenueItem = { ...arxiv, llm: llmRec({ verdict: "unpublished", reason: "r", at: AT, recheckNote: "재확인 중단 — 2회 연속 출처 없음" }) };
    expect(render(<InboxStage stream="venue" items={[stopped]} />)).toContain("LLM 확인: 출처 없음(2026-10-01) · 재확인 중단 — 2회 연속 출처 없음");
  });
  it("카드 id는 덱(scope) 접두(리뷰 F1) — 같은 논문이 대기·arXiv·llm 덱에서 서로 다른 id(무대 숨김이 덱 사이에서 겹치지 않는다)", () => {
    const ids = (["unlinked", "arxiv", "llm"] as const).map((scope) => venueCard.idOf({ ...linked, scope }));
    expect(ids).toEqual(["unlinked:p1", "arxiv:p1", "llm:p1"]);
  });
  it("?scope=llm 카드: 질문 · 꼬리표 · LLM 지정 한 줄(출처·연도·비고·사유) · 근거 URL · 행동 [LLM 지정 취소] 하나 · 선택 구간 · '진행할 목록 없음' 없음", () => {
    const llmItem: VenueItem = {
      ...other, paperId: "p7", title: "Flash", venueText: "NeurIPS", scope: "llm",
      llm: llmRec({ verdict: "assigned", reason: "학회 accepted 목록", url: "https://neurips.cc/p7", at: AT }),
      assigned: { venueId: "v-n", shortName: "NeurIPS", year: 2022, note: "oral" },
    };
    const html = render(<InboxStage stream="venue" items={[llmItem]} above={<p>위 줄</p>} />);
    expect(html).toContain("LLM의 이 출처 지정이 맞는가?");
    expect(html).toContain("LLM 지정 — 선택(대기 수에 넣지 않음)");
    expect(html).toContain("LLM 지정: NeurIPS 2022 oral — 학회 accepted 목록");
    expect(html).toContain('href="https://neurips.cc/p7"');
    expect(html.match(/<button[^>]*>LLM 지정 취소<\/button>/g)).toHaveLength(1);
    expect(html).not.toMatch(/<button[^>]*>되돌리기<\/button>/); // 최근 결정 줄의 [되돌리기]와 이름이 다르다
    expect(html).toContain('data-stage-actions="llm:p7"');
    expect(html).not.toMatch(/<button[^>]*>목록·새 출처<\/button>/);
    expect(html).not.toContain('aria-label="기존 출처 목록"');
    expect(html).toContain("선택 1 / 1");
    expect(html).not.toContain("진행할 목록 없음");
  });
});

// 실린 해 없는 논문(2026-11-19 — item.linked): 같은 카드 · 같은 흐름. 질문 "X에 실린 해는?" · 근거 = 이어진 출처 · 확인 단계가 그 출처를 미리 고른 채
// 열려 있다(실린 해 입력) · 행동 = 그 출처 · 목록·새 출처. LLM 지정 목록의 해만 채운 지정은 "LLM이 실린 해를 채움" + [실린 해 취소].
describe("InboxStage — 실린 해 없는 논문 카드", () => {
  const yearless: VenueItem = {
    ...other, paperId: "p8", title: "Proactive Agents", venueText: "CHI Conference on Human Factors in Computing Systems", pubYear: 2025,
    linked: { venueId: "v-chi", shortName: "CHI", fullName: "Conference on Human Factors in Computing Systems", slug: "chi", kind: "conference", source: "s2", note: null },
    llm: llmRec({ verdict: "unsure", reason: "알려진 출처 CHI와 어긋남(실린 기록을 찾지 못함) — 프리프린트뿐", at: AT }),
  };
  const html = render(<InboxStage stream="venue" items={[yearless]} />);
  it("질문 · 근거(이어진 출처 · 실린 해 모름 · 원문 표기) · LLM 기록 줄", () => {
    expect(html).toContain("이 논문이 CHI에 실린 해는?");
    expect(html).toContain("<strong");
    expect(html).toContain(">CHI</strong>");
    expect(html).toContain("· 실린 해 모름 · 원문 출처 &quot;CHI Conference on Human Factors in Computing Systems&quot;");
    expect(html).toContain("LLM이 못 정함 — 알려진 출처 CHI와 어긋남(실린 기록을 찾지 못함) — 프리프린트뿐");
  });
  it("확인 단계가 이어진 출처를 미리 고른 채 열려 있다(실린 해 입력 하나 — 목록·새 출처 칸은 닫혀 있다)", () => {
    expect(html).toContain("이 논문이 <strong>CHI</strong>에 실린 해를 넣고 확정하세요(빈칸이면 해 없이 출처만 확정하고 다시 묻지 않습니다).");
    expect(html).toContain('aria-label="실린 해"');
    expect(html).toContain("2025 (발표 연도·확인 요)");
    expect(html).not.toContain('aria-label="기존 출처 목록"');
  });
  it("행동 = 그 출처(강조) · 목록·새 출처 — 제안 줄은 없다", () => {
    expect(html).toMatch(/border:1px solid var\(--accent-gold\)[^>]*>CHI<\/button>[\s\S]*<button[^>]*>목록·새 출처<\/button>/);
    expect(html).not.toContain("제안 — 원문과");
    expect(html).toContain("1 / 1"); // 대기 수에 든다(선택 목록이 아니다)
  });
  it("LLM 지정 목록 — 해만 채운 지정은 'LLM이 실린 해를 채움' · 질문 · 행동 [실린 해 취소]", () => {
    const filled: VenueItem = {
      ...other, paperId: "p9", title: "LoRA", venueText: "ICLR", scope: "llm",
      llm: llmRec({ verdict: "assigned", reason: "DBLP ICLR 2022 항목", url: "https://dblp.org/rec/conf/iclr/HuSWALWWC22", at: AT, yearOnly: true }),
      assigned: { venueId: "v-iclr", shortName: "ICLR", year: 2022, note: null },
    };
    expect(venueLlmNote(filled)).toBe("LLM이 실린 해를 채움: ICLR 2022 — DBLP ICLR 2022 항목");
    const h = render(<InboxStage stream="venue" items={[filled]} />);
    expect(h).toContain("LLM이 채운 실린 해가 맞는가?");
    expect(h.match(/<button[^>]*>실린 해 취소<\/button>/g)).toHaveLength(1);
    expect(h).not.toMatch(/<button[^>]*>LLM 지정 취소<\/button>/);
  });
});
