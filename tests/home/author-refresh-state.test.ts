/**
 * 프로필 갱신 상태기(스펙 §7 — idle/requested/running/failed/done) 순수 판정. 우선순위가 계약이다:
 * failed(attempts≥3 ∧ requested) > running(requested ∧ 러너 요청 뒤 기동) > requested > done(최신 llm 행) > idle.
 * 시각 포맷은 주입(fmt) — 로컬 시각 의존을 테스트에서 끊는다.
 */
import { describe, it, expect } from "vitest";
import {
  AMBIGUOUS_BLOCKED_TEXT, authorRefreshState, PROVIDER_PAUSED_WARNING, type AuthorRefreshInput,
} from "@/app/authors/author-refresh-state";

const at = new Date("2026-09-10T03:00:00Z");
const fmt = (d: Date) => `T${d.getTime()}`;
const base: AuthorRefreshInput = {
  identityCheckedAt: at, identityVerdict: "confirmed", profileRefreshRequestedAt: null, verifyAttempts: 0,
  runnerActiveSinceRequest: false, latestReview: null, providerPaused: false,
};

describe("authorRefreshState", () => {
  it("idle — 최초 검증 전이면 요청 불가 문구, 검증 후 프로필 없음이면 요청 가능", () => {
    const pre = authorRefreshState({ ...base, identityCheckedAt: null }, fmt);
    expect(pre).toEqual({ state: "idle", text: "아직 프로필 없음 · 최초 검증 대기", canRequest: false });
    const post = authorRefreshState(base, fmt);
    expect(post).toEqual({ state: "idle", text: "아직 프로필 없음", canRequest: true });
  });

  it("🔴 ambiguous — 모든 상태보다 앞서 idle·canRequest false(버튼 자체가 닫힌다 · API 409와 한 쌍)", () => {
    const s = authorRefreshState({ ...base, identityVerdict: "ambiguous" }, fmt);
    expect(s).toEqual({ state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false });
    // 탈출구 셋 — 확정(인박스·저자 페이지 [맞다]) · S2 id 지정 · 재검증. API 409 문구도 같은 셋을 말한다(author-refresh.test).
    expect(AMBIGUOUS_BLOCKED_TEXT).toContain("먼저 이 프로필로 확정하거나");
    // 옛 usage 전용 회차(2026-12-06 멈춤 — 호출 종류 설계 §4)가 이력에 남긴 llm 행("마지막 프로필 갱신")이 있어도 done으로 새지 않는다.
    const withReview = authorRefreshState({ ...base, identityVerdict: "ambiguous", latestReview: { createdAt: at, action: "update", reason: "궤적 갱신" } }, fmt);
    expect(withReview).toEqual({ state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false });
  });

  it("requested — '갱신 요청됨 <시각> · 대기' + 공급자 정지면 경고", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at }, fmt);
    expect(s.state).toBe("requested");
    expect(s.text).toBe(`갱신 요청됨 ${fmt(at)} · 대기`);
    expect(s.state === "requested" && s.warning).toBeNull();
    const zero = authorRefreshState({ ...base, profileRefreshRequestedAt: at, providerPaused: true }, fmt);
    expect(zero.state === "requested" && zero.warning).toBe(PROVIDER_PAUSED_WARNING);
  });

  it("running — 열린 verify.author 행(단위 진행 중)이 있으면 '실행 중'(requested보다 우선)", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at, runnerActiveSinceRequest: true }, fmt);
    expect(s).toEqual({ state: "running", text: "실행 중" });
  });

  it("failed — attempts ≥ 3 ∧ requested: '3회 실패 — 다시 요청'(running보다 우선)", () => {
    const s = authorRefreshState({ ...base, profileRefreshRequestedAt: at, verifyAttempts: 3, runnerActiveSinceRequest: true }, fmt);
    expect(s).toEqual({ state: "failed", text: "3회 실패 — 다시 요청" });
    // requested가 null이면 attempts 3이어도 failed가 아니다(그건 헤더 배지 AUTO_FAILED_BADGE의 몫).
    expect(authorRefreshState({ ...base, verifyAttempts: 3 }, fmt).state).toBe("idle");
  });

  it("done — 최신 llm 행: no_change면 '변화 없음 · <시각>'(reason null), 변경이면 '마지막 프로필 갱신 <시각>' + reason", () => {
    const nc = authorRefreshState({ ...base, latestReview: { createdAt: at, action: "no_change", reason: "x" } }, fmt);
    expect(nc).toEqual({ state: "done", text: `변화 없음 · ${fmt(at)}`, reason: null, canRequest: true });
    const up = authorRefreshState({ ...base, latestReview: { createdAt: at, action: "update", reason: "신규 3편·인용 +412 · 소속 변경" } }, fmt);
    expect(up).toEqual({ state: "done", text: `마지막 프로필 갱신 ${fmt(at)}`, reason: "신규 3편·인용 +412 · 소속 변경", canRequest: true });
  });
});
