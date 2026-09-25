/**
 * AuthorRefreshButton(클라 컴포넌트) 정적 렌더 — 상태기 5상태 문구·버튼 노출 계약(스펙 §7·§9 ⑤).
 * useRouter를 쓰므로 AppRouterContext 스텁(entity-sections-view-render와 같은 기법). fetch는 호출되지 않는다
 * (렌더만 — 클릭 없음).
 *   ① 상태 문구가 그대로 선다(state.text) ② idle(canRequest)·done → "프로필 갱신 요청", failed → "다시 요청",
 *   requested → "요청 취소"만, running → 버튼 없음 ③ 공급자 정지 경고 ④ 잠긴 절 안내는 lockedSectionCount>0일 때만.
 */
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { AuthorRefreshButton } from "@/app/authors/author-refresh-button";
import { AMBIGUOUS_BLOCKED_TEXT, PROVIDER_PAUSED_WARNING, type AuthorRefreshState } from "@/app/authors/author-refresh-state";

const routerStub = {
  push() {}, replace() {}, prefetch() {}, back() {}, forward() {}, refresh() {},
} as never;
const id = "00000000-0000-4000-8000-000000000001";
const at = new Date("2026-09-10T03:00:00Z");
function render(state: AuthorRefreshState, lockedSectionCount = 0) {
  return renderToStaticMarkup(
    <AppRouterContext.Provider value={routerStub}>
      <AuthorRefreshButton authorId={id} state={state} lockedSectionCount={lockedSectionCount} />
    </AppRouterContext.Provider>,
  );
}

describe("AuthorRefreshButton", () => {
  it("idle(요청 가능) — 문구 + '프로필 갱신 요청' 버튼", () => {
    const html = render({ state: "idle", text: "아직 프로필 없음", canRequest: true });
    expect(html).toContain("아직 프로필 없음");
    expect(html).toContain(">프로필 갱신 요청<");
    expect(html).not.toContain("요청 취소");
  });
  it("idle(최초 검증 전) — 버튼 없음·대기 안내", () => {
    const html = render({ state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false });
    expect(html).not.toContain("<button");
    expect(html).toContain("최초 검증 대기");
  });
  it("idle(ambiguous 차단) — 버튼 없음 · 차단 문구만(최초 검증 안내와 겹치지 않는다)", () => {
    // 두 idle·요청불가 갈래가 다른 말을 한다: 여기 탈출구는 "기다림"이 아니라 S2 id 지정·재검증이다(§5.2).
    const html = render({ state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false });
    expect(html).not.toContain("<button");
    expect(html).toContain(AMBIGUOUS_BLOCKED_TEXT);
    expect(html).not.toContain("검증기가 정체성을 확인한 뒤");
  });
  it("requested — '요청 취소'만 + 공급자 정지 경고", () => {
    const html = render({ state: "requested", text: "갱신 요청됨 09-10 12:00 · 대기", requestedAt: at, warning: PROVIDER_PAUSED_WARNING });
    expect(html).toContain("갱신 요청됨 09-10 12:00 · 대기");
    expect(html).toContain(">요청 취소<");
    expect(html).not.toContain("프로필 갱신 요청");
    expect(html).toContain(PROVIDER_PAUSED_WARNING);
  });
  it("running — 버튼 없음", () => {
    const html = render({ state: "running", text: "실행 중" });
    expect(html).toContain("실행 중");
    expect(html).not.toContain("<button");
  });
  it("failed — '다시 요청' 버튼", () => {
    const html = render({ state: "failed", text: "3회 실패 — 다시 요청" });
    expect(html).toContain(">다시 요청<");
  });
  it("done — 문구 + 요청 버튼 · 잠긴 절 안내는 lockedSectionCount>0일 때만", () => {
    const state: AuthorRefreshState = { state: "done", text: "마지막 프로필 갱신 09-10 12:00", reason: "신규 3편", canRequest: true };
    expect(render(state)).not.toContain("잠긴 절");
    const locked = render(state, 1);
    expect(locked).toContain("잠긴 절 1개는 갱신되지 않습니다");
    expect(locked).toContain(">프로필 갱신 요청<");
    // 감사 B5 A104: CLI 명령을 화면에 노출하지 않는다 — 손잡이는 잡 관리의 [지금 실행]이다.
    expect(locked).not.toContain("npm run");
    expect(locked).toContain('href="/status/jobs"');
    expect(locked).not.toContain("--stage");
  });
});
