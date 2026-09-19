/**
 * 한도 감지 커널(인박스 여정 스펙 §8.1) — 순수 모듈. `claude -p`·codex를 실제로 부르지 않는다
 * (구독 소모 금지 — claude-args.test.ts와 같은 층: 러너의 판단 조각만 src로 빼서 여기서 본다).
 *
 * 원본 패턴은 사이드 프로젝트의 `asr/judge.py:246-286` `_limit_of` — 봉투의 상태값이 가장 확실하고,
 * 없으면 본문 키워드를 보되 **보수적으로** 판정한다. 아닌 것을 한도라 부르면 "기다리면 된다"는
 * 거짓 안내가 되어 진짜 고장을 덮는다(그리고 러너가 멀쩡한 백로그를 통째로 세운다).
 *
 * 잡는 계약 다섯:
 *   ① 키워드표 6개가 각각 잡힌다 — stdout·stderr 어느 쪽이든, 대소문자 무시.
 *   ② api_error_status 429는 본문이 조용해도 한도. 429가 아닌 상태(401·500)는 한도가 아니다.
 *   ③ reset 시각은 `usage limit reached|<epoch>` 꼴에서만 나온다 — 못 읽으면 null(지어내지 않는다, D10).
 *   ④ 그 밖은 "other" = 기존 failed 경로 그대로(§8.5).
 *   ⑤ blocked/failed 갈림(decideAfterFailure)과 그 좁히기 형태(asLimitError)가 **같은 판정**이다.
 */
import { describe, it, expect } from "vitest";
import {
  LimitError, LIMIT_KEYWORDS, classifyProviderFailure, extractResetEpoch, decideAfterFailure, asLimitError,
} from "@/notes/llm-limit";

const base: { stdout: string; stderr: string; exitCode: number | null } = { stdout: "", stderr: "", exitCode: 1 };

describe("llm-limit/LIMIT_KEYWORDS", () => {
  it("실측 어휘표 그대로(값·순서) — 표를 고치면 여기가 먼저 빨개진다", () => {
    expect([...LIMIT_KEYWORDS]).toEqual([
      "usage limit", "weekly limit", "5-hour", "too many requests", "rate limit", "한도",
    ]);
  });
});

describe("llm-limit/classifyProviderFailure", () => {
  it.each([...LIMIT_KEYWORDS])("키워드 '%s'가 stdout에 있으면 한도(claude 경로)", (kw) => {
    expect(classifyProviderFailure({ ...base, stdout: `모델이 답하길: ${kw} 입니다` }).kind).toBe("limit");
  });

  it.each([...LIMIT_KEYWORDS])("키워드 '%s'가 stderr에 있어도 한도(codex 경로 — 사유가 stderr로 온다)", (kw) => {
    expect(classifyProviderFailure({ ...base, stderr: `Error: ${kw}` }).kind).toBe("limit");
  });

  it("대소문자를 무시한다 — CLI 표기가 회차마다 다르다", () => {
    expect(classifyProviderFailure({ ...base, stdout: "Claude AI USAGE LIMIT reached" }).kind).toBe("limit");
    expect(classifyProviderFailure({ ...base, stderr: "Too Many Requests" }).kind).toBe("limit");
  });

  it("api_error_status 429는 본문이 조용해도 한도(봉투가 가장 확실한 신호)", () => {
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 429 })).toEqual({ kind: "limit", resetAt: null });
  });

  it("429가 아닌 상태(401·500)는 한도가 아니다 — 고장을 한도로 부르면 러너가 거짓 이유로 선다", () => {
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 500, isError: true })).toEqual({ kind: "other" });
    expect(classifyProviderFailure({ ...base, apiErrorStatus: 401, isError: true })).toEqual({ kind: "other" });
  });

  it("한도면 reset 시각을 함께 준다(epoch 초 표기)", () => {
    expect(classifyProviderFailure({ ...base, stdout: "Claude AI usage limit reached|1788310000" }))
      .toEqual({ kind: "limit", resetAt: new Date(1788310000 * 1000) });
  });

  it("한도지만 시각을 못 읽으면 resetAt은 null — 모르는 것을 지어내지 않는다(D10)", () => {
    expect(classifyProviderFailure({ ...base, stdout: "You've hit your weekly limit · resets 9am (Asia/Seoul)" }))
      .toEqual({ kind: "limit", resetAt: null });
  });

  it("그 밖의 실패는 other — 사유 판정이 기존 failed 경로를 삼키지 않는다(§8.5)", () => {
    expect(classifyProviderFailure({ ...base, stderr: "ENOENT: claude.cmd not found" })).toEqual({ kind: "other" });
    expect(classifyProviderFailure({ ...base, stdout: "", stderr: "", exitCode: null })).toEqual({ kind: "other" });
  });
});

describe("llm-limit/extractResetEpoch", () => {
  it("초 epoch(10자리)를 Date로", () => {
    expect(extractResetEpoch("Claude AI usage limit reached|1788310000")).toEqual(new Date(1788310000 * 1000));
  });

  it("밀리초 epoch(13자리)도 같은 시각 — 두 표기가 섞여 나온다(judge.py _limit_of와 같은 분기)", () => {
    expect(extractResetEpoch("usage limit reached|1788310000000")).toEqual(new Date(1788310000 * 1000));
  });

  it("대소문자 무시", () => {
    expect(extractResetEpoch("USAGE LIMIT REACHED|1788310000")).toEqual(new Date(1788310000 * 1000));
  });

  it("꼴이 아니면 null — 시각을 지어내지 않는다", () => {
    expect(extractResetEpoch("weekly limit · resets 9am")).toBeNull();
    expect(extractResetEpoch("usage limit reached|abc")).toBeNull();
    expect(extractResetEpoch("usage limit reached|123")).toBeNull(); // 9자리 미만은 epoch가 아니다
    expect(extractResetEpoch("")).toBeNull();
  });
});

describe("llm-limit/LimitError · decideAfterFailure · asLimitError", () => {
  it("LimitError는 provider·resetAt을 들고 다닌다(일시정지 사유·재설정 표시의 원천)", () => {
    const e = new LimitError("codex", new Date("2026-09-20T00:00:00Z"), "too many requests");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("LimitError");
    expect(e.provider).toBe("codex");
    expect(e.resetAt).toEqual(new Date("2026-09-20T00:00:00Z"));
    expect(e.message).toBe("too many requests");
  });

  it("decideAfterFailure — LimitError만 blocked, 그 밖은 전부 failed(§8.3·§8.5)", () => {
    expect(decideAfterFailure(new LimitError("claude", null, "usage limit"))).toBe("blocked");
    expect(decideAfterFailure(new Error("boom"))).toBe("failed");
    expect(decideAfterFailure("문자열 throw")).toBe("failed");
    expect(decideAfterFailure(null)).toBe("failed");
  });

  it("asLimitError는 같은 판정의 좁히기 형태 — 둘이 갈라지지 않는다(러너는 provider가 필요해 이쪽을 쓴다)", () => {
    const limit = new LimitError("claude", null, "usage limit");
    expect(asLimitError(limit)).toBe(limit);
    expect(asLimitError(new Error("boom"))).toBeNull();
    for (const e of [limit, new Error("boom"), "x", null, undefined]) {
      expect(decideAfterFailure(e)).toBe(asLimitError(e) ? "blocked" : "failed");
    }
  });
});
