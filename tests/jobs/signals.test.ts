/**
 * 데몬 채널 신호 어휘(실행 구조 리뉴얼 스펙 §3). 송신자(도착 알림·[지금 실행]·[재개])와 수신자(데몬)는
 * 서로 다른 프로세스라 철자가 어긋나도 tsc가 못 잡는다 — 신호가 조용히 버려질 뿐이다. 그래서 받아들이는
 * 표·거부하는 표·송신 문자열 왕복을 여기서 못박는다. 거부 표에 구 어휘를 적는 곳은 이 테스트뿐이다
 * (src에는 주석으로도 쓰지 않는다 — T9 트립와이어).
 */
import { describe, it, expect } from "vitest";
import { JOB_IDS } from "@/jobs/ids";
import { parseSignal, formatSignal, type Signal } from "@/jobs/signals";

const UUID = "0f3b1f6a-0000-4000-8000-000000000000";

describe("parseSignal — 받아들이는 표", () => {
  const table: Array<[string, Signal]> = [
    ["tick", { kind: "tick" }],
    [`paper_ready:${UUID}`, { kind: "paper_ready", paperId: UUID }],
    // 대문자 uuid도 uuid다(Postgres는 소문자로 내지만 형식 검사는 뜻만 본다). id는 그대로 싣는다.
    [`paper_ready:${UUID.toUpperCase()}`, { kind: "paper_ready", paperId: UUID.toUpperCase() }],
    ["run:note", { kind: "run", jobId: "note" }],
    ["run:verify.author", { kind: "run", jobId: "verify.author" }],
    ["run:conferences", { kind: "run", jobId: "conferences" }],
    ["resume:claude", { kind: "resume", provider: "claude" }],
    ["resume:codex", { kind: "resume", provider: "codex" }],
  ];
  for (const [payload, expected] of table) {
    it(payload, () => { expect(parseSignal(payload)).toEqual(expected); });
  }

  it("JOB_IDS 전부가 run:<id>로 읽힌다(잡을 추가하면 [지금 실행]이 따로 손대지 않아도 통한다)", () => {
    for (const id of JOB_IDS) expect(parseSignal(`run:${id}`)).toEqual({ kind: "run", jobId: id });
  });
});

describe("parseSignal — 거부 표(null → 호출부가 로그만 남기고 무시)", () => {
  const table: Array<[string, string]> = [
    ["", "빈 문자열"],
    ["TICK", "대소문자를 관대하게 받지 않는다(송신자는 formatSignal 한 곳)"],
    [" tick", "앞 공백"],
    ["tick ", "뒤 공백"],
    ["run_now", "구 어휘 — run:note로 갈아탔다"],
    ["curate", "구 어휘 — run:curate로 갈아탔다"],
    ["resume", "구 어휘 — 공급자 없는 재개는 이제 뜻이 없다(정지가 공급자별이다)"],
    ["resume:", "공급자 빈칸"],
    ["resume:ollama", "공급자 어휘 밖(Ollama는 정지 대상이 아니다)"],
    ["resume:CLAUDE", "공급자 대소문자"],
    ["run:", "잡 빈칸"],
    ["run:weekly", "은퇴한 묶음 잡"],
    ["run:evolution", "은퇴한 잡"],
    ["run:notes", "구 job_runs 이름(잡 id는 note)"],
    ["run:verify", "검증은 잡 3개로 갈렸다(verify.benchmark·verify.author·verify.institution)"],
    ["run:Note", "잡 id 대소문자"],
    ["run:note:extra", "꼬리 붙은 잡 id"],
    ["paper_ready", "id 없는 도착"],
    ["paper_ready:", "id 빈칸"],
    ["paper_ready:not-a-uuid", "uuid 형식 아님"],
    [`paper_ready:${UUID} `, "uuid 뒤 공백"],
    [`paper_ready:${UUID}x`, "uuid 뒤 꼬리"],
  ];
  for (const [payload, why] of table) {
    it(`${JSON.stringify(payload)} — ${why}`, () => { expect(parseSignal(payload)).toBeNull(); });
  }
});

describe("formatSignal — 송신 문자열 한 벌(parseSignal과 왕복)", () => {
  const all: Signal[] = [
    { kind: "tick" },
    { kind: "paper_ready", paperId: UUID },
    { kind: "resume", provider: "claude" },
    { kind: "resume", provider: "codex" },
    ...JOB_IDS.map((jobId): Signal => ({ kind: "run", jobId })),
  ];
  for (const s of all) {
    it(`${formatSignal(s)} 왕복`, () => { expect(parseSignal(formatSignal(s))).toEqual(s); });
  }

  it("모양 핀 — 채널에 실리는 문자열은 스펙 §3 어휘 그대로", () => {
    expect(formatSignal({ kind: "run", jobId: "verify.author" })).toBe("run:verify.author");
    expect(formatSignal({ kind: "resume", provider: "codex" })).toBe("resume:codex");
    expect(formatSignal({ kind: "paper_ready", paperId: UUID })).toBe(`paper_ready:${UUID}`);
    expect(formatSignal({ kind: "tick" })).toBe("tick");
  });
});
