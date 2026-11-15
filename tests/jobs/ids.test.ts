/**
 * 잡 id 정본(실행 구조 리뉴얼 §2·§5) — src/jobs/ids.ts의 값·순서 핀 + 순수성 트립와이어.
 *
 * 왜 핀하나: 이 배열이 job_policy.job_id·job_runs.job의 TS enum이고, 신호 `run:<jobId>`·API `[id]`·
 * 레지스트리 키가 전부 이 한 벌을 본다. 이름 하나가 바뀌면 과거 job_runs 행과 job_policy 행이 조용히
 * 고아가 된다(text 컬럼이라 DB는 막지 않는다).
 *
 * 왜 순수성까지 보나: schema.ts(drizzle-kit이 경로 별칭 없이 읽는다)와 "use client" 컴포넌트(레지스트리
 * 메타 경유)가 둘 다 이 파일을 import한다. 여기에 import가 하나라도 생기면 drizzle-kit generate가
 * `@/` 해석 실패로 멈추거나, 클라 번들이 서버 모듈을 끌고 간다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  JOB_IDS, JOB_STATUSES, LEGACY_JOB_NAMES, JOB_RUN_NAMES, isJobId,
} from "@/jobs/ids";

describe("잡 id 정본", () => {
  it("JOB_IDS 19개 — 계약 순서 그대로, 중복 없음(구 judge는 2026-09-24 은퇴 → LEGACY · spotlight는 2026-10-02 · verify.citation·verify.venue는 2026-10-04 · recommend는 2026-10-21 · citations.snapshot은 2026-10-23 · affiliations는 2026-11-15 verify.institution 앞에 추가)", () => {
    expect([...JOB_IDS]).toEqual([
      "note", "suggest", "enrich", "verify.benchmark", "verify.author", "affiliations", "verify.institution", "verify.citation", "verify.venue",
      "curate", "cwc", "github", "conferences", "s2", "authors", "rebuild", "spotlight", "recommend", "citations.snapshot",
    ]);
    expect(new Set(JOB_IDS).size).toBe(JOB_IDS.length);
  });

  it("상태 5어휘 — partial은 blocked·failed와 다른 칸이다(부분 실패는 1단계 백오프 1h — 틱 리듬, 연속 실패를 끊는다)", () => {
    expect([...JOB_STATUSES]).toEqual(["ok", "partial", "failed", "blocked", "aborted"]);
  });

  it("job_runs 이름 = JOB_IDS ∪ 과거 이름 4(weekly·evolution·notes·judge) — 둘은 겹치지 않는다", () => {
    expect([...LEGACY_JOB_NAMES]).toEqual(["weekly", "evolution", "notes", "judge"]);
    for (const legacy of LEGACY_JOB_NAMES) expect((JOB_IDS as readonly string[]).includes(legacy)).toBe(false);
    expect([...JOB_RUN_NAMES]).toEqual([...JOB_IDS, ...LEGACY_JOB_NAMES]);
    // 0051 이전 job_runs enum 11값이 전부 남아 있어야 과거 행이 타입 밖으로 떨어지지 않는다.
    for (const old of ["weekly", "cwc", "github", "conferences", "s2", "authors", "rebuild", "judge", "evolution", "notes", "curate"])
      expect(JOB_RUN_NAMES as readonly string[]).toContain(old);
  });

  it("isJobId — 현행 id만 참(과거 이름·대소문자 변형·비문자열은 거짓)", () => {
    for (const id of JOB_IDS) expect(isJobId(id)).toBe(true);
    expect(isJobId("weekly")).toBe(false);
    expect(isJobId("notes")).toBe(false);
    expect(isJobId("Verify.Author")).toBe(false);
    expect(isJobId("")).toBe(false);
    expect(isJobId(undefined)).toBe(false);
    expect(isJobId(7)).toBe(false);
  });

  it("ids.ts는 import가 0개다(drizzle-kit·클라 번들 양쪽이 읽는 순수 상수 모듈)", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src", "jobs", "ids.ts"), "utf8");
    expect(src).not.toMatch(/^\s*import\s/m);
    expect(src).not.toMatch(/\brequire\(/);
  });
});
