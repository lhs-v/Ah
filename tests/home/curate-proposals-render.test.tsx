/**
 * /concepts/proposals "개념 제안"(개념 층 §3.2·§5 · 실행 구조 리뉴얼 §6-4 → 2026-10 전용 화면으로 이사) 정적 렌더 — useRouter를 쓰므로 AppRouterContext
 * 스텁(author-refresh-button-render와 같은 기법). fetch는 안 불린다(렌더만).
 *   ① 행마다 개념·동작·이유 ② [적용]·[무시] 두 버튼 ③ 0건이어도 버튼 블록은 남고, 빈 상태는 한 줄 + /concepts 링크("무엇이 올라오나"는 페이지 머리 한 곳)
 *   ④ [지금 큐레이션] 문구는 "요청"이지 "완료"가 아니다(웹은 LLM을 안 부른다 — §7.8).
 *   ⑤ guard(R15) — 강등된 merge·rename 제안은 "왜 자동이 아니었나"를 말로 적는다: user_touched →
 *      "사용자가 손댄 개념이라 제안으로" / cwc_pair → "CWC 개념끼리라 제안으로". split·discard는
 *      애초에 자동 후보가 아니라 guard가 없다(null) — 문구를 안 붙인다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { CurateProposals } from "@/app/concepts/proposals/curate-proposals";
import type { ProposalRow } from "@/curate/proposals";
import type { JobRunStatus } from "@/jobs/ids";
import { STATUS_VOCAB } from "@/jobs/status-vocab";

const routerStub = { push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {} } as never;
const row = (
  n: number, action: ProposalRow["action"], name: string, reason: string,
  guard: ProposalRow["guard"] = null,
): ProposalRow => ({
  revisionId: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
  methodId: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000001`,
  methodName: name, methodSlug: name.toLowerCase().replace(/ /g, "-"), action, reason, after: {}, guard, createdAt: new Date("2026-09-20T00:00:00Z"),
});
const render = (proposals: ProposalRow[], lastRun: { when: string; summary: string; status: JobRunStatus } | null = null) =>
  renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <CurateProposals proposals={proposals} lastRun={lastRun} />
    </AppRouterContext.Provider>,
  );

describe("CurateProposals", () => {
  it("행마다 개념·동작·이유와 [적용]·[무시]", () => {
    const html = render([row(1, "split", "Attention", "두 뜻이 섞였다"), row(2, "discard", "Foo Bar", "논문 0편")]);
    expect(html).toContain("Attention");
    expect(html).toContain("분리");
    expect(html).toContain("두 뜻이 섞였다");
    expect(html).toContain("Foo Bar");
    expect(html).toContain("폐기");
    expect(html.match(/>적용</g) ?? []).toHaveLength(2);
    expect(html.match(/>무시</g) ?? []).toHaveLength(2);
  });

  it("개념명은 개념 페이지 링크이고 이 화면(/concepts/proposals)으로 복귀처를 싣는다(audit A97)", () => {
    const html = render([row(1, "discard", "Foo Bar", "논문 0편")]);
    expect(html).toContain('href="/concepts/foo-bar?from=%2Fconcepts%2Fproposals"');
  });

  it("0건이면 '판단을 기다리는 제안이 없다'를 명시한다 — '기능 없음'과 구분(처리 실패 블록 관례) · 막다른 화면이 아니다", () => {
    const html = render([]);
    expect(html).toContain("판단을 기다리는 제안이 없습니다");
    expect(html).toContain('href="/concepts"');
    expect(html).not.toContain(">적용<");
  });

  it("[지금 큐레이션]은 항상 있고, 마지막 회차 요약이 있으면 함께 보인다", () => {
    const html = render([], { when: "2026-09-19 09:00", summary: "큐레이션 후보 3 · 병합 1", status: "ok" });
    expect(html).toContain("지금 큐레이션");
    expect(html).toContain("2026-09-19 09:00");
    expect(html).toContain("큐레이션 후보 3 · 병합 1");
    expect(html).toContain(`>${STATUS_VOCAB.ok.label}<`);
  });

  it("마지막 회차의 상태 라벨·색(수정 라운드 1) — 실패 회차가 요약만으로 성공처럼 읽히지 않는다", () => {
    const html = render([], { when: "2026-09-19 09:00", summary: "오류", status: "failed" });
    expect(html).toContain(`>${STATUS_VOCAB.failed.label}<`);
    expect(html).toContain("var(--err)");
  });

  it("guard가 있으면 강등 사유를 말로 적는다(R15) — 강등된 merge·rename만 guard를 갖는다", () => {
    const html = render([
      row(1, "merge", "KV Cache", "이웃 쌍 sim 0.91", "user_touched"),
      row(2, "rename", "MoE", "별칭 정리", "cwc_pair"),
    ]);
    expect(html).toContain("사용자가 손댄 개념이라 제안으로");
    expect(html).toContain("CWC 개념끼리라 제안으로");
  });

  it("guard가 없으면(split·discard) 강등 문구를 안 붙인다", () => {
    const html = render([row(3, "split", "Attention", "두 뜻이 섞였다")]);
    expect(html).not.toContain("제안으로");
  });
});
