/**
 * /status 내부 피드(EntityFeedSection) 정적 렌더 — entity-sections-view-render.test.tsx와 같은 기법
 * (renderToStaticMarkup + AppRouterContext 스텁, 신규 의존성 0). 페이지 전체는 async 서버 컴포넌트라
 * 정적 렌더가 안 돼, 피드를 컴포넌트로 분리한 경계가 곧 테스트 경계다. 여기서 잡는 계약 셋:
 *   ① LLM 행 — 논문명 · reason 뒷부분 + 엔티티 링크(kind별 경로 + ?from=/status).
 *   ② user 행 — action 라벨("직접 수정")뿐, 인과 덧말 없음(user_edit은 sourcePaperTitle·reason이
 *      계약상 null이지만, 값이 새어 들어와도 렌더가 무시하는 것까지 못박는다 — 앞 리뷰 경고 1).
 *   ③ 0건이면 섹션 자체 생략(제목 "페이지 갱신"조차 없음) — JSX 가드는 렌더까지 봐야 닫힌다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EntityFeedSection } from "@/app/status/entity-feed";
import type { FeedRow } from "@/classify/entity-history";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const at = new Date("2026-08-07T00:00:00Z");
const now = at.getTime() + 3_600_000; // 1시간 뒤 기준 — fmtWhen이 "1시간 전"을 내는 고정 시각

function render(rows: FeedRow[]) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <EntityFeedSection rows={rows} now={now} />
    </AppRouterContext.Provider>,
  );
}

const base = { sectionKey: "definition" as const, createdAt: at, reason: null, sourcePaperTitle: null };

describe("EntityFeedSection", () => {
  it("LLM 행 — 논문명 · reason 뒷부분, 개념 링크는 /concepts/<slug>?from=/status", () => {
    const html = render([
      { ...base, kind: "method", slug: "softmax", name: "Softmax", action: "update",
        actor: "llm", reason: "새 근거 반영", sourcePaperTitle: "Attention Is All You Need" },
    ]);
    expect(html).toContain("페이지 갱신");
    expect(html).toContain("Softmax");
    // withFrom의 ?from=%2Fstatus — 이름 클릭이 개념 페이지로, 백링크가 상태로 복귀.
    expect(html).toContain(`href="/concepts/softmax?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("정의");
    expect(html).toContain("갱신");
    expect(html).toContain("Attention Is All You Need · 새 근거 반영");
  });

  it("한 줄 행(10-07 통일 3묶음) — 시각은 상대 · 절대 한 줄 병기(옛 10px 둘째 줄 없음) · 행 높이 32 · 절 제목은 FS_BADGE 11 자간 0.8", () => {
    const html = render([{ ...base, kind: "method", slug: "softmax", name: "Softmax", action: "update", actor: "llm", reason: "x" }]);
    expect(html).toContain("1시간 전 · ");
    expect(html).not.toContain("font-size:10px");
    expect(html).toContain("min-height:32px;padding:0 8px");
    expect(html).toMatch(/<h2 style="font-size:11px;font-weight:600;letter-spacing:0.8px;text-transform:uppercase/);
  });

  it("분야 행은 /tasks/<slug> 링크 — kind로 경로가 갈린다", () => {
    const html = render([
      { ...base, kind: "task", slug: "language-modelling", name: "Language Modelling",
        action: "create", actor: "llm", reason: "첫 생성" },
    ]);
    expect(html).toContain(`href="/tasks/language-modelling?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("생성");
  });

  // Task 1 리뷰가 찾은 구멍: 이분 삼항이 benchmark를 /tasks/<slug>로 보냈다 — 그 경로엔 그 slug가
  // 없어 404다. 페이지 자체는 Task 6에서 생기지만 href **계약**은 렌더 테스트가 있는 여기서 못박는다.
  it("benchmark 행의 href는 /benchmarks/<slug>다 — /tasks 404로 흘리지 않는다", () => {
    const html = render([
      { ...base, kind: "benchmark", slug: "aime-2024", name: "AIME 2024",
        action: "create", actor: "llm", reason: "첫 생성" },
    ]);
    expect(html).toContain(`href="/benchmarks/aime-2024?from=${encodeURIComponent("/status")}"`);
    expect(html).not.toContain("/tasks/aime-2024");
    // 섹션 설명문도 다섯 번째 엔티티를 안다 — 저자 사이클에 이어 기관 사이클에서도 반쪽 사실이 된다.
    expect(html).toContain("개념·태스크·벤치마크·저자·기관 페이지의");
  });

  it("author 행 — 절 라벨이 '누구인가'(SECTION_LABEL_BY_KIND.author)·href는 /authors/<slug>", () => {
    const html = render([
      { ...base, kind: "author", slug: "ilya-sutskever", name: "Ilya Sutskever",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("누구인가");
    expect(html).not.toContain(">정의<");
  });

  it("institution 행 — 절 라벨이 '어떤 곳인가'(SECTION_LABEL_BY_KIND.institution)·href는 /institutions/<slug>", () => {
    const html = render([
      { ...base, kind: "institution", slug: "google-deepmind", name: "Google DeepMind",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/institutions/google-deepmind?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain("어떤 곳인가");
    expect(html).not.toContain(">정의<");
  });

  it("user 행 — '직접 수정'뿐, 값이 새어 들어와도 인과 덧말을 만들지 않는다", () => {
    const html = render([
      // 생산 계약(section-edit.ts)상 user_edit은 둘 다 null이지만, 렌더가 actor로 거르는지를 못박기
      // 위해 일부러 값을 실어 본다 — actor 분기가 죽고 null 검사만 남으면 여기서 빨갛다.
      { ...base, kind: "method", slug: "probe", name: "Probe", action: "user_edit",
        actor: "user", reason: "몰래 온 reason", sourcePaperTitle: "몰래 온 논문" },
    ]);
    expect(html).toContain("직접 수정");
    expect(html).not.toContain("몰래 온 reason");
    expect(html).not.toContain("몰래 온 논문");
  });

  it("미지의 action은 라벨 폴백으로 원문 그대로 선다 — FeedRow.action은 string(SQL 필터)", () => {
    const html = render([
      { ...base, kind: "method", slug: "probe", name: "Probe", action: "future_action", actor: "llm" },
    ]);
    expect(html).toContain("future_action");
  });

  it("0건이면 섹션 자체가 없다 — 제목조차 렌더되지 않는다", () => {
    expect(render([])).toBe("");
  });
});
