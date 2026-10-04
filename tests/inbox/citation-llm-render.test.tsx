/**
 * 인박스 인용 흐름 × LLM 인용 확인(2026-10-04 인박스 스펙 §7) — 정적 렌더(stage-render.test.tsx와 같은 기법).
 *   ① 신원 카드에 LLM이 남긴 기록 한 줄(못 정함의 사유 · 되돌린 쌍 · 답을 못 읽은 쌍) — 없으면 줄도 없다
 *   ② `?scope=llm` 카드: 질문·"LLM 판정 — 선택" 꼬리표·판정과 사유 한 줄·행동 [LLM 판정 취소] 하나 · 카드 id `llm|` 접두 · "선택 i / M" · 위에 "진행할 목록 없음"을
 *      적지 않는다(따로인 선택 목록 — page가 위 줄을 그린다)
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import { citationCard, citationLlmNote } from "@/app/inbox/citation-card";
import type { CitationItem } from "@/inbox/load-citation";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const base: CitationItem = {
  kind: "identity", citingId: "c1", citedId: "d1", citingTitle: "New LLM", citedTitle: "Attention Is All You Need",
  citedArxivId: "1706.03762", citedYear: "2017", citedFirstAuthor: "Ashish Vaswani", citedAuthorCount: 8, mentions: [],
  signals: { excerpt: "[2] A. Vaswani et al. Attention is all you need" },
};
const unsure: CitationItem = { ...base, signals: { ...base.signals, identityLlm: { verdict: "unsure", reason: "발췌가 잘려 제목을 확인할 수 없다", attempts: 1 } } };

describe("citationLlmNote — LLM 기록 한 줄", () => {
  it("신원: 못 정함 사유 · 되돌린 쌍 · 답 못 읽음(시도 수) · 기록 없음은 null", () => {
    expect(citationLlmNote(unsure)).toBe("LLM이 못 정함 — 발췌가 잘려 제목을 확인할 수 없다");
    expect(citationLlmNote({ ...base, signals: { identityLlm: { verdict: "same", overruled: true } } })).toBe("LLM 판정을 되돌린 쌍 — LLM은 다시 묻지 않는다");
    expect(citationLlmNote({ ...base, signals: { identityLlm: { attempts: 3 } } })).toBe("LLM이 판정하지 못했다(시도 3회)");
    expect(citationLlmNote(base)).toBeNull();
  });
  it("LLM 판정 카드: 같은 논문 → 승인 / 다른 논문 → 거절 + 사유", () => {
    expect(citationLlmNote({ ...base, kind: "llm", signals: { identityLlm: { verdict: "same", reason: "제목·저자 일치" } } }))
      .toBe("LLM 판정: 같은 논문 → 승인 — 제목·저자 일치");
    expect(citationLlmNote({ ...base, kind: "llm", signals: { identityLlm: { verdict: "different", reason: "후속작" } } }))
      .toBe("LLM 판정: 다른 논문 → 거절 — 후속작");
  });
});

describe("InboxStage — 신원 카드의 LLM 사유 줄", () => {
  it("unsure 카드는 사유 한 줄을 근거 위에 싣고, 기록 없는 카드는 싣지 않는다 · 행동은 그대로(맞다·아니다)", () => {
    const html = render(<InboxStage stream="citation" items={[unsure]} />);
    expect(html).toContain("LLM이 못 정함 — 발췌가 잘려 제목을 확인할 수 없다");
    expect(html).toContain(STREAM_META.citation.question);
    expect(html).toMatch(/<button[^>]*>맞다<\/button>[\s\S]*<button[^>]*>아니다<\/button>/);
    expect(render(<InboxStage stream="citation" items={[base]} />)).not.toContain("LLM이"); // (제목 "New LLM"은 별개)
  });
});

describe("InboxStage — ?scope=llm 선택 목록 카드", () => {
  const llmSame: CitationItem = { ...base, kind: "llm", signals: { ...base.signals, decidedBy: "llm", identityLlm: { verdict: "same", reason: "제목·1저자·연도 일치" } } };
  const llmDiff: CitationItem = { ...llmSame, citingId: "c2", signals: { decidedBy: "llm", identityLlm: { verdict: "different", reason: "후속작" } } };
  const html = render(<InboxStage stream="citation" items={[llmSame, llmDiff]} above={<p>위 줄</p>} />);

  it("질문 · 꼬리표 · 판정과 사유 · 근거(발췌 ↔ 서재 서지)", () => {
    expect(html).toContain("LLM의 이 판정이 맞는가?");
    expect(html).toContain("LLM 판정 — 선택(대기 수에 넣지 않음)");
    expect(html).toContain("LLM 판정: 같은 논문 → 승인 — 제목·1저자·연도 일치");
    expect(html).toContain("PDF 참고문헌 발췌");
    expect(html).toContain("<p>위 줄</p>");
  });
  it("카드 id는 `llm|` 접두 — 같은 쌍의 대기 카드와 무대 숨김이 겹치지 않는다(취소한 쌍이 대기 목록에서 숨지 않게)", () => {
    expect(citationCard.idOf(llmSame)).toBe("llm|c1|d1");
    expect(citationCard.idOf(base)).toBe("c1|d1");
    expect(citationCard.idOf(llmSame)).not.toBe(citationCard.idOf({ ...llmSame, kind: "identity" }));
    expect(html).toContain('data-stage-actions="llm|c1|d1"');
  });
  it("행동은 [LLM 판정 취소] 하나(강조 — 최근 결정 줄의 [되돌리기]와 이름이 다르다) — 맞다·아니다는 없다 · 선택 구간으로 센다 · 위에 '진행할 목록 없음'을 적지 않는다", () => {
    expect(html.match(/<button[^>]*>LLM 판정 취소<\/button>/g)).toHaveLength(1);
    expect(html).not.toMatch(/<button[^>]*>되돌리기<\/button>/);
    expect(html).not.toMatch(/<button[^>]*>맞다<\/button>/);
    expect(html).toContain("선택 1 / 2");
    expect(html).not.toContain("진행할 목록 없음");
    expect(html).not.toContain("되돌릴 수 없음");
  });
});
