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
 *   ⑤ blocked/failed 갈림은 asLimitError 한 판정이다(LimitError만 한도).
 */
import { describe, it, expect } from "vitest";
import {
  LimitError, LIMIT_KEYWORDS, classifyProviderFailure, extractResetEpoch, asLimitError,
  execErrorParts, limitFromExecError, readProviderOutput, agyLimitFromUsage,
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

describe("llm-limit/LimitError · asLimitError", () => {
  it("LimitError는 provider·resetAt을 들고 다닌다(일시정지 사유·재설정 표시의 원천)", () => {
    const e = new LimitError("codex", new Date("2026-09-20T00:00:00Z"), "too many requests");
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("LimitError");
    expect(e.provider).toBe("codex");
    expect(e.resetAt).toEqual(new Date("2026-09-20T00:00:00Z"));
    expect(e.message).toBe("too many requests");
  });

  it("asLimitError — LimitError만 한도(그 자신을 돌려준다), 그 밖은 전부 null(§8.3·§8.5)", () => {
    const limit = new LimitError("claude", null, "usage limit");
    expect(asLimitError(limit)).toBe(limit);
    for (const e of [new Error("boom"), "문자열 throw", null, undefined]) expect(asLimitError(e)).toBeNull();
  });
});

/**
 * 러너의 execCommand가 쓰는 두 입구(§8.1). 여기까지 순수로 내려와 있어야 러너(scripts/·테스트 없음)에
 * 남는 것이 "어느 입구를 부르는가"뿐이 된다.
 *   · 성공 경로 readProviderOutput — claude면 봉투를 풀고, 봉투가 에러라고 말할 때만 판정으로 간다.
 *   · 예외 경로 limitFromExecError — 예외는 실패 확정이라 게이트 없이 바로 판정한다.
 */
describe("llm-limit/readProviderOutput", () => {
  it("claude 성공 봉투는 result만 돌려준다 — 다음 파서는 봉투를 모른다", () => {
    const raw = JSON.stringify({ is_error: false, result: "## 노트\n본문" });
    expect(readProviderOutput("claude", raw)).toBe("## 노트\n본문");
  });

  it("🔴 성공 응답 본문에 'rate limit'이 있어도 한도가 아니다 — 게이트는 봉투의 is_error·상태값이다", () => {
    const raw = JSON.stringify({ is_error: false, result: "이 논문은 rate limit 문제를 다룬다" });
    expect(readProviderOutput("claude", raw)).toBe("이 논문은 rate limit 문제를 다룬다");
  });

  it("봉투가 한도면 LimitError(provider·resetAt 포함)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 429, result: "usage limit reached|1788310000" });
    try {
      readProviderOutput("claude", raw);
      expect.unreachable("LimitError가 나왔어야 한다");
    } catch (e) {
      expect(e).toBeInstanceOf(LimitError);
      expect((e as LimitError).provider).toBe("claude");
      expect((e as LimitError).resetAt).toEqual(new Date(1788310000 * 1000));
    }
  });

  it("봉투가 한도가 아닌 오류면 일반 Error — 기존 failed 경로(§8.5)", () => {
    const raw = JSON.stringify({ is_error: true, api_error_status: 500, result: "internal error" });
    expect(() => readProviderOutput("claude", raw)).toThrow(new Error("internal error"));
    expect(() => readProviderOutput("claude", raw)).not.toThrow(LimitError);
  });

  it("codex는 봉투가 없다 — stdout 그대로(성공 경로에서 내용을 해석하지 않는다)", () => {
    expect(readProviderOutput("codex", '{"is_error":true,"result":"x"}'))
      .toBe('{"is_error":true,"result":"x"}');
    expect(readProviderOutput("codex", "usage limit")).toBe("usage limit"); // 성공은 성공이다
  });
});

describe("llm-limit/execErrorParts · limitFromExecError", () => {
  /** execFileSync 예외 흉내 — Node는 stdout·stderr·status를 오류 객체에 얹는다. */
  const execError = (p: { stdout?: string; stderr?: string; status?: number }) =>
    Object.assign(new Error("Command failed: claude.cmd -p"), p);

  it("execErrorParts — stdout·stderr·status를 문자열·숫자로 뽑는다(없으면 빈 문자열·null)", () => {
    expect(execErrorParts(execError({ stdout: "O", stderr: "E", status: 1 })))
      .toEqual({ stdout: "O", stderr: "E", exitCode: 1 });
    expect(execErrorParts(new Error("timeout"))).toEqual({ stdout: "", stderr: "", exitCode: null });
    expect(execErrorParts(null)).toEqual({ stdout: "", stderr: "", exitCode: null });
  });

  it("claude 예외의 stdout에 봉투가 실려 오면 429를 읽는다", () => {
    const e = execError({ stdout: JSON.stringify({ is_error: true, api_error_status: 429, result: "limit" }), status: 1 });
    const limit = limitFromExecError("claude", e);
    expect(limit).toBeInstanceOf(LimitError);
    expect(limit?.provider).toBe("claude");
    expect(limit?.resetAt).toBeNull();
  });

  it("codex 예외는 stderr 키워드로 잡는다 — 사유가 stderr로만 온다(러너 stderr pipe 실측)", () => {
    const limit = limitFromExecError("codex", execError({ stderr: "WARNING …\nError: too many requests", status: 1 }));
    expect(limit).toBeInstanceOf(LimitError);
    expect(limit?.provider).toBe("codex");
    expect(limit?.message).toContain("too many requests");
  });

  it("한도가 아니면 null — 호출자가 원 예외를 그대로 다시 던진다(사유를 갈아치우지 않는다)", () => {
    expect(limitFromExecError("claude", execError({ stderr: "ENOENT", status: 1 }))).toBeNull();
    expect(limitFromExecError("codex", new Error("timeout"))).toBeNull();
  });

  // codex는 `--json`으로 불러 stdout이 사건 줄이다(설계 §8) — 거기에는 모델의 답이 그대로 실린다. 판정 재료는 stderr와 오류 사건(error · turn.failed)의 글뿐이다.
  describe("codex 예외의 stdout은 사건 줄이다 — 답 글은 판정 재료가 아니다", () => {
    const ev = (type: string, rest: Record<string, unknown> = {}) => JSON.stringify({ type, ...rest });
    const answer = (text: string) => ev("item.completed", { item: { id: "m", type: "agent_message", text } });

    it("답 글에 한도 낱말이 있어도 한도가 아니다(시간 초과 같은 다른 실패가 한도로 둔갑하지 않는다)", () => {
      for (const kw of LIMIT_KEYWORDS) {
        expect(limitFromExecError("codex", execError({ stdout: answer(`이 문서는 ${kw}를 요약한다`), stderr: "timed out", status: 1 })), kw).toBeNull();
      }
    });

    it("error · turn.failed 사건의 글은 한도로 읽는다 — 사유는 그 글이다", () => {
      const viaError = limitFromExecError("codex", execError({ stdout: [answer("답"), ev("error", { message: "You've hit your usage limit. Try again later." })].join("\n"), status: 1 }));
      expect(viaError).toBeInstanceOf(LimitError);
      expect(viaError?.provider).toBe("codex");
      expect(viaError?.message).toContain("usage limit");
      const viaFailed = limitFromExecError("codex", execError({ stdout: ev("turn.failed", { error: { message: "Too many requests" } }), status: 1 }));
      expect(viaFailed).toBeInstanceOf(LimitError);
      expect(viaFailed?.message).toContain("Too many requests");
    });

    it("재설정 시각은 오류 글에서만 읽는다 · stderr는 그대로 본다", () => {
      const limit = limitFromExecError("codex", execError({ stdout: ev("error", { message: "usage limit reached|1788310000" }), status: 1 }));
      expect(limit?.resetAt).toEqual(new Date(1788310000 * 1000));
      expect(limitFromExecError("codex", execError({ stdout: answer("답"), stderr: "Error: usage limit reached|1788310000", status: 1 }))?.resetAt).toEqual(new Date(1788310000 * 1000));
      expect(limitFromExecError("codex", execError({ stdout: answer("usage limit reached|1788310000"), stderr: "timed out", status: 1 }))).toBeNull();
    });

    it("사건 줄이 아닌 stdout(깨진 줄 · 배너)은 판정 재료가 아니다 — claude의 stdout 판정은 그대로", () => {
      expect(limitFromExecError("codex", execError({ stdout: "usage limit\n{깨진", status: 1 }))).toBeNull();
      expect(limitFromExecError("claude", execError({ stdout: "usage limit", status: 1 }))).toBeInstanceOf(LimitError);
    });
  });

  it("사유 문자열은 뒤 300자 — codex는 결정적 줄 앞에 배너를 먼저 찍는다(primaryFailureReason과 같은 규율)", () => {
    const limit = limitFromExecError("codex", execError({ stderr: `${"배너 ".repeat(200)}Error: usage limit`, status: 1 }));
    expect(limit?.message.length).toBeLessThanOrEqual(300);
    expect(limit?.message).toContain("usage limit");
  });
});

// 호출 종류 설계 §13.4 — agy는 한도가 차면 오류 없이 빈 답을 낸다(2026-12-05 실측). 그래서 답이 없을 때 `agy usage --json`(토큰을 쓰지 않는다)으로 Gemini 묶음을 본다.
describe("agyLimitFromUsage — Gemini 묶음의 주간 · 5시간 창", () => {
  /** 2026-12-09 실측 `agy usage --json` 모양 — 남은 몫만 바꾼다. */
  const usage = (weekly: number, fiveHour: number, other = 0) => JSON.stringify({
    conversation_id: "", status: "SUCCESS", response: "…",
    command: { name: "usage", data: { groups: [
      { name: "Gemini Models", buckets: [
        { id: "gemini-weekly", window: "weekly", remaining_fraction: weekly, reset_time: "2026-12-15T14:34:14Z" },
        { id: "gemini-5h", window: "5h", remaining_fraction: fiveHour, reset_time: "2026-12-09T09:48:58Z" },
      ] },
      { name: "Claude and GPT models", buckets: [
        { id: "3p-weekly", window: "weekly", remaining_fraction: 0.5, reset_time: "2026-12-16T01:39:57Z" },
        { id: "3p-5h", window: "5h", remaining_fraction: other, reset_time: "2026-12-09T06:39:57Z" },
      ] },
    ] } },
  });
  it("둘 다 남았으면 한도가 아니다 — Claude · GPT 묶음이 0이어도(쓰지 않는 묶음)", () => {
    expect(agyLimitFromUsage(usage(0.89, 1, 0))).toBeNull();
  });
  it("5시간 창만 0이면 5시간 창이 다시 차는 시각까지", () => {
    const e = agyLimitFromUsage(usage(0.4, 0));
    expect(e).toBeInstanceOf(LimitError);
    expect(e).toMatchObject({ provider: "agy", resetAt: new Date("2026-12-09T09:48:58Z") });
  });
  it("주간이 0이면 주간이 다시 차는 시각까지 — 5시간 창이 먼저 차도 쓸 수 없다", () => {
    expect(agyLimitFromUsage(usage(0, 0))).toMatchObject({ provider: "agy", resetAt: new Date("2026-12-15T14:34:14Z") });
    expect(agyLimitFromUsage(usage(0, 0.7))).toMatchObject({ provider: "agy", resetAt: new Date("2026-12-15T14:34:14Z") });
  });
  it("못 읽으면 한도로 보지 않는다(null) — 일반 실패로 폴백이 받는다", () => {
    expect(agyLimitFromUsage("")).toBeNull();
    expect(agyLimitFromUsage("Error: not logged in")).toBeNull();
    expect(agyLimitFromUsage(JSON.stringify({ command: { data: { groups: [] } } }))).toBeNull();
  });
  it("다시 차는 시각이 깨져 있으면 미상(null) — 데몬이 1시간 뒤 다시 본다(R2)", () => {
    const broken = usage(0, 0.5).replace("2026-12-15T14:34:14Z", "곧");
    expect(agyLimitFromUsage(broken)).toMatchObject({ provider: "agy", resetAt: null });
  });
});
