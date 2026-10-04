/**
 * 인박스 무대 + 수집 복구·메타 확인 흐름 카드 정적 렌더(스펙 §2 repair 행 · §3) — stage-render.test.tsx와 같은 기법.
 *   ① 메타 확인: 질문(STREAM_META.repair.question) · 근거(붙은 서지 vs 본문 추정 제목 — 여정 카드와 같은 표시부) ·
 *      1 맞음(강조, 되돌릴 수 있음) · 2 다른 논문(되돌릴 수 없음) · arXiv ID 입력칸
 *   ② 복구: 질문 "왜 못 들어왔나?" · 근거(멈춘 사유·단계·오류) · 갈래 셋(repairMode — 서버 retry가 하는 일):
 *      실패 → 1 다시 시도(입력칸 없음) · 2 PDF 올리기 / 메타 미해소 ∧ 본문 → 1 다시 시도(arXiv·제목) · 2 PDF 올리기 /
 *      본문 없음 ∧ 실패 아님 → 1 PDF 올리기뿐 · 숨은 파일 입력
 *   ③ 흡수 알림 줄(닫기) — 카드 위 흐름 줄 ④ 빈 흐름
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import InboxStage from "@/app/inbox/inbox-stage";
import { REPAIR_QUESTION, isSameArxivId } from "@/app/inbox/repair-card";
import AbsorbedNotices from "@/app/home/absorbed-notice";
import type { RepairItem } from "@/inbox/load-repair";
import { STREAM_META } from "@/inbox/streams";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const render = (el: React.ReactElement) =>
  renderToStaticMarkup(<AppRouterContext.Provider value={routerStub}>{el}</AppRouterContext.Provider>);

const meta: RepairItem = {
  stage: "confirm_meta",
  paper: {
    id: "p-meta", title: "Attention Is All You Need", authors: ["A", "B"], year: "2017", venue: "NeurIPS",
    arxivId: "1706.03762", s2Id: "s2-1", guessedTitle: "Attention Is All You Need",
  },
};
const failed: RepairItem = {
  stage: "repair",
  paper: { id: "p-fail", title: "Broken", status: "failed", arxivId: null, hasPdf: true, failure: { step: "extract", error: "pdf parse error" } },
};
const resolve: RepairItem = {
  stage: "repair",
  paper: { id: "p-resolve", title: "Unresolved", status: "needs_review", arxivId: null, hasPdf: true, failure: null },
};
const noPdf: RepairItem = {
  stage: "repair",
  paper: { id: "p-nopdf", title: "No Body", status: "needs_review", arxivId: null, hasPdf: false, failure: null },
};

describe("InboxStage — 메타 확인 카드", () => {
  const html = render(<InboxStage stream="repair" from={null} items={[meta, failed]} />);
  it("질문 · 단계 꼬리표 · i / N · 판단하면 줄", () => {
    expect(html).toContain(STREAM_META.repair.question);
    expect(html).toContain("메타 확인");
    expect(html).toContain("1 / 2");
    expect(html).toContain(STREAM_META.repair.effect);
  });
  it("근거: 붙은 서지 vs 본문 추정 제목 · 논문 페이지(인박스 복귀)", () => {
    expect(html).toContain("A, B · 2017 · NeurIPS");
    expect(html).toContain("본문 추정 제목");
    expect(html).toContain(`href="/papers/p-meta?from=%2Finbox%3Fstream%3Drepair"`);
  });
  it("행동: 1 맞음(강조·되돌릴 수 있음) · 2 다른 논문(되돌릴 수 없음) · arXiv 입력칸(2번이 포커스)", () => {
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>맞음<\/button><\/span>/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>다른 논문<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html.match(/border:1px solid var\(--accent-gold\)/g)).toHaveLength(1);
    expect(html).toContain('aria-label="올바른 arXiv ID"'); // 2번(local)이 registerLocal로 포커스하는 칸
  });
  it("다른 논문 입력칸은 비어 있다(지금 ID로 미리 채우지 않는다) — 지금 ID와 같은 값은 제출을 막는다(최종 리뷰 S10a)", () => {
    expect(html).not.toContain('value="1706.03762"');
    expect(isSameArxivId("1706.03762", "1706.03762")).toBe(true);
    expect(isSameArxivId(" 1706.03762 ", "1706.03762")).toBe(true);
    expect(isSameArxivId("2401.00001", "1706.03762")).toBe(false);
    expect(isSameArxivId("", "1706.03762")).toBe(false);
    expect(isSameArxivId("1706.03762", null)).toBe(false);
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/repair-card.tsx"), "utf8");
    expect(src).toContain("if (otherId && !sameAsCurrent) decide(retry(it, otherId, true));");
    expect(src).toContain("지금 붙은 arXiv ID와 같습니다 — 다른 논문의 ID를 넣으세요");
  });
});

describe("InboxStage — 복구 카드", () => {
  it("실패: 멈춘 단계·오류 · 다시 시도가 하는 일 · 1 다시 시도 · 2 PDF 올리기 — arXiv 입력칸 없음(서버가 쓰지 않는다)", () => {
    const html = render(<InboxStage stream="repair" from={null} items={[failed]} />);
    expect(html).toContain(REPAIR_QUESTION);
    expect(html).toContain("복구");
    expect(html).toMatch(/멈춘 단계: <span[^>]*>텍스트 추출<\/span>/);
    expect(html).toContain("pdf parse error");
    expect(html).toContain("다시 시도하면 실패한 단계(텍스트 추출)를 다시 돌린다");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>다시 시도<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>PDF 올리기<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).not.toContain("arXiv ID 수동 입력");
    expect(html).toContain('aria-label="PDF 파일 선택"');      // 2번(local)이 여는 파일 선택
    expect(html).not.toContain("inbox-repair-");              // DOM id 우회 없음(계약 registerLocal)
  });
  it("실패는 본문이 없어도 다시 시도를 낸다(fetch_pdf 실패도 재시도가 된다)", () => {
    const html = render(<InboxStage stream="repair" from={null} items={[{ ...failed, paper: { ...failed.paper, hasPdf: false, failure: null } }]} />);
    expect(html).toContain("본문(PDF)이 없습니다");
    expect(html).toContain("다시 시도하면 실패한 잡을 다시 돌린다");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>다시 시도<\/button>/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>PDF 올리기<\/button>/);
  });
  it("메타 미해소 ∧ 본문 있음: 1 다시 시도(arXiv ID 또는 제목) · 2 PDF 올리기", () => {
    const html = render(<InboxStage stream="repair" from={null} items={[resolve]} />);
    expect(html).toContain("본문은 있습니다 — 메타를 해소하면 이어집니다");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>다시 시도<\/button><span[^>]*>되돌릴 수 없음/);
    expect(html).toMatch(/<kbd[^>]*>2<\/kbd>PDF 올리기<\/button>/);
    expect(html).toContain('aria-label="arXiv ID 수동 입력"'); // 1번(local)이 이 칸의 값으로 제출
    expect(html).not.toContain("다시 돌린다");
  });
  it("본문 없음 ∧ 실패 아님: 1 PDF 올리기뿐(재해소 손잡이 없음)", () => {
    const html = render(<InboxStage stream="repair" from={null} items={[noPdf]} />);
    expect(html).toContain("본문(PDF)이 없습니다");
    expect(html).toMatch(/<kbd[^>]*>1<\/kbd>PDF 올리기<\/button>/);
    expect(html).not.toContain("다시 시도");
    expect(html).not.toContain("inbox-repair-arxiv-");
  });
  it("처리 중(본문 없이 기계가 돌리는 중 — 다시 시도 직후 등): '처리 중 — 끝나면 사라진다', 행동 없음(최종 리뷰 S1)", () => {
    const processing: RepairItem = {
      stage: "repair", paper: { id: "p-proc", title: "Fetching", status: "processing", arxivId: "2401.00001", hasPdf: false, failure: null },
    };
    const html = render(<InboxStage stream="repair" from={null} items={[processing]} />);
    expect(html).toContain("처리 중 — 끝나면 사라진다");
    expect(html).toMatch(/data-stage-actions="repair:p-proc"[^>]*><\/div>/); // 행동 줄이 비었다
    expect(html).not.toContain("PDF 올리기");
    expect(html).not.toContain('aria-label="PDF 파일 선택"');
  });
  it("입력칸 스타일은 stage-parts의 field 한 벌(카드 셋이 복제하지 않는다 — 최종 리뷰 S10c)", () => {
    for (const f of ["repair-card.tsx", "venue-card.tsx", "alias-card.tsx"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src/app/inbox", f), "utf8");
      expect(src).not.toMatch(/const field = \{\s*height: CHIP_MIN_H/);
      expect(src).toMatch(/import \{[^}]*\bfield\b[^}]*\} from "\.\/stage-parts"/);
    }
  });
});

describe("수집 복구 흐름 줄", () => {
  it("흡수 알림: 홈 정리 블록과 같은 컴포넌트 한 벌(최종 리뷰 S10b) — 제목(이 흐름을 복귀처로)·흡수 문구·닫기, 없으면 아무것도", () => {
    const html = render(
      <AbsorbedNotices notices={[{ eventId: "e1", paperId: "p1", title: "Dup", uploadedAt: new Date("2026-09-03T03:00:00Z") }]} from="/inbox?stream=repair" />,
    );
    expect(html).toContain("Dup");
    expect(html).toContain("같은 논문이라 기존 논문에 흡수했습니다");
    expect(html).toContain(`href="/papers/p1?from=%2Finbox%3Fstream%3Drepair"`);
    expect(html).toContain("닫기");
    expect(render(<AbsorbedNotices notices={[]} />)).toBe("");
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/inbox/page.tsx"), "utf8");
    expect(page).toContain('import AbsorbedNotices from "@/app/home/absorbed-notice"');
    expect(fs.readFileSync(path.join(process.cwd(), "src/app/inbox/repair-card.tsx"), "utf8")).not.toContain("export function AbsorbedNotices");
  });
  it("빈 흐름은 진행할 목록 없음 + emptyNote, 아래 줄(노트 대기)은 선다", () => {
    const html = render(<InboxStage stream="repair" from={null} items={[]} below={<p>정리 노트를 기다리는 논문 2편</p>} />);
    expect(html).toContain("진행할 목록 없음");
    expect(html).toContain(STREAM_META.repair.emptyNote);
    expect(html).toContain("정리 노트를 기다리는 논문 2편");
  });
});
