/**
 * /status 페이지 갱신 절(EntityFeedSection) 정적 렌더 — renderToStaticMarkup + AppRouterContext 스텁. 줄 재료는 페이지와 같은 길
 * (groupFeedRows → PREVIEW_ROWS줄)로 만든다. 여기서 잡는 계약:
 *   ① LLM 줄 — 이름(엔티티 링크 · kind별 경로 + ?from=/status) · 행위별 수 · 고친 절 · 근거 논문 · 절마다의 사유는 펼침 단추.
 *   ② user 줄 — "직접 수정"뿐, 인과 덧말 없음(user_edit은 sourcePaperTitle·reason이 계약상 null — 값이 새어 들어와도 렌더가 무시한다).
 *   ③ 0건이어도 제목 + "없음"(2026-10-19 한 화면 — 자리가 사라지면 2열 격자가 흔들린다) · 최근 PREVIEW_ROWS줄 + "모두 보기 N →".
 * 2026-11-26: 줄은 change-log.tsx FeedRows(드릴다운과 같은 부품) — 옛 FeedLine(좁은 꼴 32px 한 줄)을 걷었다.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { EntityFeedSection, PREVIEW_ROWS } from "@/app/status/entity-feed";
import { groupFeedRows } from "@/app/status/change-groups";
import type { FeedRow } from "@/classify/entity-history";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;

const at = new Date("2026-08-07T00:00:00Z");
const now = at.getTime() + 3_600_000; // 1시간 뒤 기준 — fmtWhen이 "1시간 전"을 내는 고정 시각

/** /status의 절 — 페이지(status/page.tsx)와 같은 길: 묶고 앞 PREVIEW_ROWS줄. */
function render(rows: FeedRow[], total = rows.length) {
  const groups = groupFeedRows(rows, now, "/status").slice(0, PREVIEW_ROWS);
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <EntityFeedSection groups={groups} total={total} />
    </AppRouterContext.Provider>,
  );
}

const base = { sectionKey: "definition" as const, createdAt: at, reason: null, sourcePaperTitle: null };

describe("EntityFeedSection", () => {
  it("LLM 줄 — 이름 링크 /concepts/<slug>?from=/status · '절 1개 갱신' · 고친 절 · 근거 논문 · 사유는 펼침 단추(닫힘)", () => {
    const html = render([
      { ...base, kind: "method", slug: "softmax", name: "Softmax", action: "update",
        actor: "llm", reason: "새 근거 반영", sourcePaperTitle: "Attention Is All You Need" },
    ]);
    expect(html).toContain("페이지 갱신");
    expect(html).toContain(`href="/concepts/softmax?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain(">Softmax<");
    expect(html).toContain(">절 1개 갱신<");
    expect(html).toContain(">정의·핵심 아이디어<");
    expect(html).toContain(">근거 Attention Is All You Need<");
    expect(html).toMatch(/<button type="button" class="cl-more" aria-expanded="false">사유<\/button>/);
    expect(html).not.toContain("새 근거 반영"); // 사유는 펼쳐야 보인다
  });

  it("때 — 상대 · 절대를 한 줄로(사용자 요청 08-06 — 좁은 칸에서도 같은 문자열)", () => {
    const html = render([{ ...base, kind: "method", slug: "softmax", name: "Softmax", action: "update", actor: "llm", reason: "x" }]);
    expect(html).toMatch(/>1시간 전 · \d{2}-\d{2} \d{2}:\d{2}</);
  });

  it("최근 PREVIEW_ROWS(2)줄 + '모두 보기 N →' /status/feed(2026-10-19 한 화면 — 전체는 드릴다운)", () => {
    const rows: FeedRow[] = Array.from({ length: 5 }, (_, i) => ({ ...base, kind: "method" as const, slug: `m${i}`, name: `개념${i}`, action: "update", actor: "llm" as const }));
    const html = render(rows, 1387);
    expect(html.match(/>개념\d</g) ?? []).toHaveLength(2);
    expect(html).toContain('href="/status/feed"');
    expect(html).toContain(">모두 보기 1387 →<");
  });

  it("분야 줄은 /tasks/<slug> 링크 — kind로 경로가 갈린다", () => {
    const html = render([
      { ...base, kind: "task", slug: "language-modelling", name: "Language Modelling",
        action: "create", actor: "llm", reason: "첫 생성" },
    ]);
    expect(html).toContain(`href="/tasks/language-modelling?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain(">절 1개 생성<");
  });

  // Task 1 리뷰가 찾은 구멍: 이분 삼항이 benchmark를 /tasks/<slug>로 보냈다 — 그 경로엔 그 slug가 없어 404다.
  it("benchmark 줄의 href는 /benchmarks/<slug>다 — /tasks 404로 흘리지 않는다 · 절 설명은 다섯 엔티티를 안다", () => {
    const html = render([
      { ...base, kind: "benchmark", slug: "aime-2024", name: "AIME 2024",
        action: "create", actor: "llm", reason: "첫 생성" },
    ]);
    expect(html).toContain(`href="/benchmarks/aime-2024?from=${encodeURIComponent("/status")}"`);
    expect(html).not.toContain("/tasks/aime-2024");
    expect(html).toContain("개념·태스크·벤치마크·저자·기관 페이지의");
  });

  it("author 줄 — 절 이름이 '누구인가'(SECTION_LABEL_BY_KIND.author) · href는 /authors/<slug>", () => {
    const html = render([
      { ...base, kind: "author", slug: "ilya-sutskever", name: "Ilya Sutskever",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/authors/ilya-sutskever?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain(">누구인가<");
    expect(html).not.toContain(">정의·핵심 아이디어<");
  });

  it("institution 줄 — 절 이름이 '어떤 곳인가' · href는 /institutions/<slug>", () => {
    const html = render([
      { ...base, kind: "institution", slug: "google-deepmind", name: "Google DeepMind",
        action: "create", actor: "llm", reason: "첫 프로필" },
    ]);
    expect(html).toContain(`href="/institutions/google-deepmind?from=${encodeURIComponent("/status")}"`);
    expect(html).toContain(">어떤 곳인가<");
  });

  it("user 줄 — '직접 수정'뿐, 값이 새어 들어와도 인과 덧말·사유 단추를 만들지 않는다", () => {
    // 생산 계약(section-edit.ts)상 user_edit은 둘 다 null이지만, 렌더가 actor로 거르는지를 못박기 위해 일부러 값을 실어 본다.
    const html = render([
      { ...base, kind: "method", slug: "probe", name: "Probe", action: "user_edit",
        actor: "user", reason: "몰래 온 reason", sourcePaperTitle: "몰래 온 논문" },
    ]);
    expect(html).toContain(">절 1개 직접 수정<");
    expect(html).not.toContain("몰래 온 reason");
    expect(html).not.toContain("몰래 온 논문");
    expect(html).not.toContain(">사유<");
  });

  it("미지의 action은 라벨 폴백으로 원문 그대로 선다 — FeedRow.action은 string(SQL 필터)", () => {
    const html = render([{ ...base, kind: "method", slug: "probe", name: "Probe", action: "future_action", actor: "llm" }]);
    expect(html).toContain(">절 1개 future_action<");
  });

  it("0건이어도 제목 + '없음' — 자리가 사라지면 2열 격자가 흔들린다(2026-10-19 · 인박스 0건 흐름 규칙과 같다)", () => {
    const html = render([]);
    expect(html).toContain("페이지 갱신");
    expect(html).toContain(">없음<");
    expect(html).toContain(">모두 보기 0 →<");
  });
});
