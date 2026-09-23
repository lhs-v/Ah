/**
 * 갱신 상태기 일반형(기관 스펙 §8 — 저자 author-refresh-state의 kind 매개변수화 승격본).
 * 저자 갈래는 tests/home/author-refresh-state.test.ts가 **무변으로** 지킨다 — 여기는 kind 축만 본다:
 *   ① 차단 규칙이 kind별로 다르다(author: identityVerdict ambiguous · institution: 흡수됨) ② 나머지 5상태는 공통.
 */
import { describe, it, expect } from "vitest";
import {
  entityRefreshState, AMBIGUOUS_BLOCKED_TEXT, INITIAL_PROFILE_FAILED_TEXT, MERGED_BLOCKED_TEXT,
  NO_PROFILE_PENDING_TEXT, REFRESH_PENDING_HINT, type EntityRefreshInput,
} from "@/app/entity-refresh-state";
import { authorRefreshState } from "@/app/authors/author-refresh-state";

const at = new Date("2026-09-10T03:00:00Z");
const fmt = (d: Date) => `T${d.getTime()}`;
const base: EntityRefreshInput = {
  kind: "institution", checkedAt: at, profileRefreshRequestedAt: null, verifyAttempts: 0,
  runnerActiveSinceRequest: false, latestReview: null, providerPaused: false,
};

describe("entityRefreshState — kind 축", () => {
  it("institution: 흡수된 기관은 모든 상태보다 앞서 닫힌다(API 409와 한 쌍)", () => {
    const s = entityRefreshState({ ...base, mergedInto: true, latestReview: { createdAt: at, action: "update", reason: "x" } }, fmt);
    expect(s).toEqual({ state: "idle", text: MERGED_BLOCKED_TEXT, canRequest: false });
    expect(MERGED_BLOCKED_TEXT).toContain("흡수처");
  });
  it("institution: ambiguous 어휘가 없다 — identityVerdict 미지정이 정상 경로", () => {
    expect(entityRefreshState(base, fmt)).toEqual({ state: "idle", text: "아직 프로필 없음", canRequest: true });
    expect(entityRefreshState({ ...base, checkedAt: null }, fmt)).toEqual({ state: "idle", text: NO_PROFILE_PENDING_TEXT, canRequest: false });
  });
  it("author: ambiguous 차단은 일반형에서도 그대로 — 시ム이 같은 값을 돌려준다", () => {
    const via = entityRefreshState({ ...base, kind: "author", identityVerdict: "ambiguous" }, fmt);
    expect(via).toEqual({ state: "idle", text: AMBIGUOUS_BLOCKED_TEXT, canRequest: false });
    expect(authorRefreshState({
      identityCheckedAt: at, identityVerdict: "ambiguous", profileRefreshRequestedAt: null, verifyAttempts: 0,
      runnerActiveSinceRequest: false, latestReview: null, providerPaused: false,
    }, fmt)).toEqual(via);
  });
  it("공통 5상태(failed > running > requested > done > idle)는 kind와 무관", () => {
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, verifyAttempts: 3, runnerActiveSinceRequest: true }, fmt).state).toBe("failed");
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, runnerActiveSinceRequest: true }, fmt).state).toBe("running");
    expect(entityRefreshState({ ...base, profileRefreshRequestedAt: at, providerPaused: true }, fmt).state === "requested").toBe(true);
    expect(entityRefreshState({ ...base, latestReview: { createdAt: at, action: "no_change", reason: "x" } }, fmt).state).toBe("done");
  });
  // 최초 프로필 3회 실패는 기다려도 안 풀린다(initial 버킷 술어가 attempts<3) — 상태기가 버튼을 연다.
  it("institution: checked null ∧ attempts 소진은 '최초 검증 대기'보다 앞서 버튼을 연다", () => {
    const stuck = entityRefreshState({ ...base, checkedAt: null, verifyAttempts: 3 }, fmt);
    expect(stuck).toEqual({ state: "idle", text: INITIAL_PROFILE_FAILED_TEXT, canRequest: true });
    expect(stuck.text).not.toBe(NO_PROFILE_PENDING_TEXT); // 안내문("기다리면 된다")이 겹치지 않는다
    // 저자는 이 갈래가 없다 — 재검증이 탈출구라 최초 대기 그대로다(저자 테스트 무변의 근거).
    expect(entityRefreshState({ ...base, kind: "author", checkedAt: null, verifyAttempts: 3 }, fmt))
      .toEqual({ state: "idle", text: NO_PROFILE_PENDING_TEXT, canRequest: false });
  });
  it("최초 대기 안내문은 kind별로 다른 말을 한다(저자는 정체성, 기관은 프로필)", () => {
    expect(REFRESH_PENDING_HINT.author).toContain("정체성");
    expect(REFRESH_PENDING_HINT.institution).toContain("프로필");
  });
});
