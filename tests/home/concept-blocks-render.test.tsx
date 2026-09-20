/**
 * 개념 페이지 블록 정적 렌더(개념 층 §4 — 6블록). page.tsx는 async 서버 컴포넌트라 정적 렌더가
 * 안 되므로, 블록을 컴포넌트로 분리한 경계가 곧 테스트 경계다(tests/home/author-blocks-render.test.tsx
 * 머리주석 계승). ConceptWiki는 그 조립부를 **동기** 컴포넌트로 내린 것이라 블록 **순서**까지 여기서
 * 못박힌다 — 순서가 곧 스펙(§4 ①~⑥)이다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import type { ReactElement } from "react";
import { ConceptHeader } from "@/app/concepts/concept-header";
import { ConceptLineageBlock } from "@/app/concepts/concept-lineage-block";
import { ConceptUsageTimeline } from "@/app/concepts/concept-usage-timeline";
import { RelatedConceptsBlock } from "@/app/concepts/related-concepts-block";
import { ConceptChangeLog } from "@/app/concepts/concept-change-log";
import { ConceptWiki } from "@/app/concepts/concept-wiki";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo, TimelineRow } from "@/curate/history";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
function render(el: ReactElement) {
  return renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);
}
const at = new Date("2026-09-10T03:00:00Z");
const PAPER = "00000000-0000-4000-8000-0000000000a1";

const detail: ConceptDetail = {
  methodId: "00000000-0000-4000-8000-000000000001", slug: "attention", name: "Attention",
  fullName: null, description: { text: "정의 본문", source: "curated" }, introducedYear: 2017,
  imageUrl: null, sourcePaperArxivId: "1706.03762", sourcePaperId: PAPER,
  aliases: ["self-attention"], status: "active", mergedIntoSlug: null,
  usage: [{ id: PAPER, title: "Transformer", year: "2017", source: "note_auto" }],
};
const lineage: ConceptLineageInfo = {
  firstPaper: { id: PAPER, title: "Transformer" }, quotes: ["인용 하나", "인용 둘", "인용 셋"],
  createdBy: "auto", createdReason: "노트 제안", createdAt: at,
};

describe("ConceptHeader — ① 이름·별칭·계보 한 줄·배지", () => {
  it("이름·별칭·계보 한 줄('처음: <논문> · 만든 주체')과 1편 배지", () => {
    const html = render(<ConceptHeader detail={{ ...detail }} lineage={lineage} />);
    expect(html).toContain("Attention");
    expect(html).toContain("self-attention");
    // "처음: "과 논문 제목 사이에는 <a>가 끼어 한 문자열이 아니다(브리프 기대값의 이 한 줄만 갈랐다).
    expect(html).toContain("처음:");
    expect(html).toContain(">Transformer<");
    expect(html).toContain("자동(LLM 연결 제안)");
    expect(html).toContain("이 논문에서만"); // usage 1편
  });

  it("2편 이상이면 배지가 없다(파생 규칙 — §2.3)", () => {
    const two = { ...detail, usage: [...detail.usage, { id: "x", title: "BERT", year: "2018", source: "cwc" as const }] };
    expect(render(<ConceptHeader detail={two} lineage={lineage} />)).not.toContain("이 논문에서만");
  });
});

describe("ConceptLineageBlock — ③ 계보(구 '도입 논문' 흡수)", () => {
  it("처음 논문 링크 · 인용 2개까지 · 주체·시각 · CWC 도입 논문 줄", () => {
    const html = render(<ConceptLineageBlock detail={detail} lineage={lineage} />);
    expect(html).toContain("계보");
    expect(html).toContain(`href="/papers/${PAPER}?from=${encodeURIComponent("/concepts/attention")}"`);
    expect(html).toContain("인용 하나");
    expect(html).toContain("인용 둘");
    expect(html).not.toContain("인용 셋"); // ≤2
    expect(html).toContain("노트 제안");
    expect(html).toContain("arXiv:1706.03762");
  });

  it("처음 논문이 없으면 그 줄만 빠지고 블록은 남는다", () => {
    const html = render(<ConceptLineageBlock detail={{ ...detail, sourcePaperArxivId: null, sourcePaperId: null }}
      lineage={{ ...lineage, firstPaper: null, quotes: [] }} />);
    expect(html).toContain("계보");
    expect(html).not.toContain("처음 나온 논문");
  });
});

describe("ConceptUsageTimeline — ④ 사용 타임라인 + [자동 링크 빼기]", () => {
  it("note_auto 링크에만 빼기 버튼이 선다", () => {
    const html = render(<ConceptUsageTimeline detail={detail} />);
    expect(html).toContain("Transformer");
    expect(html).toContain("자동 링크 빼기");
  });

  it("cwc·manual·note 링크에는 버튼이 없다(사람 승인·재수확 링크는 대상 아님)", () => {
    const html = render(<ConceptUsageTimeline detail={{ ...detail, usage: [{ ...detail.usage[0], source: "cwc" as const }] }} />);
    expect(html).not.toContain("자동 링크 빼기");
  });
});

describe("RelatedConceptsBlock — ⑤ 관련 개념", () => {
  it("이름 링크 + 유사도 %", () => {
    const html = render(<RelatedConceptsBlock slug="attention" related={[
      { id: "1", slug: "self-attention", name: "Self Attention", sim: 0.9123 },
    ]} />);
    expect(html).toContain('href="/concepts/self-attention');
    expect(html).toContain("91%");
  });

  it("빈 배열이면 블록째 없다(임베딩 없는 개념 — §4 ⑤)", () => {
    expect(render(<RelatedConceptsBlock slug="attention" related={[]} />)).toBe("");
  });
});

describe("ConceptChangeLog — ⑥ 변경 이력", () => {
  const rows: TimelineRow[] = [
    { at, kind: "curate", label: "병합됨: A → B", actor: "llm", reason: "동의어", revisionId: "r1", revertable: true },
    { at, kind: "section", label: "정의 생성", actor: "llm", reason: null, revisionId: null, revertable: false },
  ];
  it("행 라벨·사유가 서고 revertable 행에만 [되돌리기]가 선다", () => {
    const html = render(<ConceptChangeLog methodId={detail.methodId} rows={rows} />);
    expect(html).toContain("병합됨: A → B");
    expect(html).toContain("동의어");
    expect(html).toContain("되돌리기");
    expect(html.match(/되돌리기/g)!).toHaveLength(1); // 절 행에는 없다
  });
  it("행이 없으면 블록째 없다", () => {
    expect(render(<ConceptChangeLog methodId={detail.methodId} rows={[]} />)).toBe("");
  });
});

describe("ConceptWiki — 블록 순서(§4 ①~⑥)", () => {
  it("헤더 → 절 → 계보 → 사용 타임라인 → 관련 개념 → 변경 이력", () => {
    const html = render(
      <ConceptWiki
        detail={detail}
        lineage={lineage}
        sections={{ definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at } }}
        view={{
          provenance: {}, updateCandidates: {},
          // 절 이력이 **있어도** 접이식이 서지 않아야 한다(ConceptWiki가 hideHistory를 넘긴다) — ⑥
          // 변경 이력이 같은 사건을 이미 싣기 때문이다. 빈 이력으로 두면 이 핀이 공짜로 통과한다.
          history: [{
            sectionKey: "definition" as const, action: "create" as const, actor: "llm" as const,
            before: null, after: "정의 본문", reason: null, sourcePaperTitle: null, createdAt: at,
          }],
        }}
        cwcDescription={null}
        related={[{ id: "1", slug: "self-attention", name: "Self Attention", sim: 0.9 }]}
        timeline={[{ at, kind: "curate", label: "개명됨: A → B", actor: "llm", reason: null, revisionId: "r1", revertable: true }]}
        knownSlugs={new Set<string>()}
      />,
    );
    const order = ["Attention", "계보", "사용 타임라인", "관련 개념", "변경 이력"].map((s) => html.indexOf(s));
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // 구 "도입 논문" 블록은 계보에 흡수돼 제목이 사라진다(§4 마지막 줄).
    expect(html).not.toContain(">도입 논문<");
    expect(html).not.toContain("수정 이력"); // 절 이력 접이식은 ⑥이 대신한다(hideHistory)
  });

  it("related 절 본문의 slug는 **서재에 있는 것만** 링크가 된다(판정 (a) — 렌더 시점 해석)", () => {
    const html = render(
      <ConceptWiki
        detail={detail}
        lineage={lineage}
        sections={{
          definition: { text: "정의 본문", actor: "llm", lockedAt: null, updatedAt: at },
          related: { text: "`self-attention`과 다르고 `rotary-embedding`과도 다르다.", actor: "llm", lockedAt: null, updatedAt: at },
        }}
        view={{ provenance: {}, updateCandidates: {}, history: [] }}
        cwcDescription={null}
        related={[]}
        timeline={[]}
        knownSlugs={new Set(["self-attention"])}
      />,
    );
    expect(html).toContain('href="/concepts/self-attention');
    expect(html).not.toContain('href="/concepts/rotary-embedding');
    expect(html).toContain("rotary-embedding"); // 평문(코드 스팬)으로는 남는다
  });
});
