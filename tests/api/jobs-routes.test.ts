/**
 * /api/jobs/* — 상태 GET + 쓰기 4종(실행 구조 리뉴얼 Task 8 · 스펙 §6). 입력 검증·상태 코드·오류 형상 { error }.
 *
 * 라우트는 @/db/client 싱글턴을 쓰므로 curate-now.test.ts와 같은 기법으로 PGlite를 끼운다(파일 하나 = DB 하나 —
 * 테스트끼리 서로 다른 잡·공급자를 만져 순서 의존을 피한다). NOTIFY 페이로드는 데몬의 parseSignal과 맞아야
 * 뜻이 통하므로(한쪽만 바뀌면 조용히 무시된다 — 송신은 Task 3 formatSignal 한 벌, R42) logic 단위에서 주입한
 * notify의 인자를 파서로 되읽어 못박는다.
 * 202(받았다)와 200(끝났다)의 구분도 여기서 고정한다 — [지금 실행]은 데몬이 하는 일이라 끝났다고 쓰면 거짓말이다.
 */
import { describe, it, expect, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { parseSignal } from "@/jobs/signals";
import { JOB_ORDER } from "@/jobs/registry-meta";
import { loadJobPolicies, loadLlmPolicy, pauseProvider } from "@/jobs/policy";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET as getState } from "@/app/api/jobs/state/route";
import { GET as getLlmPolicy, POST as postLlmPolicy } from "@/app/api/jobs/policy/route";
import { POST as postJobPolicy } from "@/app/api/jobs/[id]/policy/route";
import { POST as postRun } from "@/app/api/jobs/[id]/run/route";
import { POST as postResume } from "@/app/api/jobs/resume/route";
import { resumeProviderBody } from "@/app/api/jobs/resume/logic";
import { applyLlmPolicyBody } from "@/app/api/jobs/policy/logic";
import { applyJobPolicyBody } from "@/app/api/jobs/[id]/policy/logic";

const post = (url: string, body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
// 인자를 타입까지 적는 이유: 빈 vi.fn(async () => {})은 0-인자로 추론돼 mock.calls[0][1]이 tsc 빨강이 된다(curate-now 관례).
const notifySpy = () => vi.fn(async (_db: Db, _payload: string) => {});

describe("GET /api/jobs/state", () => {
  it("200 — 잡 행 전부(JOB_ORDER) · 상단 띠 · 이력(레지스트리 hasWork 기본 경로 스모크)", async () => {
    const res = await getState(new Request("http://localhost/api/jobs/state"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.jobs.map((j: { id: string }) => j.id)).toEqual([...JOB_ORDER]);
    expect(body.daemon).toEqual({
      alive: false, lockHeld: false, tickAt: null, startedAt: null, tickStale: false, lastWork: null,
    });
    expect(body.today.calls).toBe(0);
    expect(Array.isArray(body.recent)).toBe(true);
  });

  it("?job= 이력 필터 — 현행·구 값은 200, 어휘 밖은 400 { error }", async () => {
    expect((await getState(new Request("http://localhost/api/jobs/state?job=verify.author"))).status).toBe(200);
    expect((await getState(new Request("http://localhost/api/jobs/state?job=notes"))).status).toBe(200);
    const bad = await getState(new Request("http://localhost/api/jobs/state?job=nope"));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "알 수 없는 잡: nope" });
  });
});

describe("GET·POST /api/jobs/policy — 전역 정책", () => {
  it("GET 200 — 없으면 기본 행을 만들어 준다", async () => {
    const res = await getLlmPolicy();
    expect(res.status).toBe(200);
    expect((await res.json()).provider).toBe("claude");
  });

  it("400 — 깨진 JSON · 비객체 · 허용 밖 공급자(오류 형상 { error: string })", async () => {
    for (const body of ["{", "null", [1], { provider: "gemini" }]) {
      const res = await postLlmPolicy(post("http://localhost/api/jobs/policy", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("200 — 저장 뒤 다시 읽은 행을 돌려준다", async () => {
    const res = await postLlmPolicy(post("http://localhost/api/jobs/policy", { fallback: false }));
    expect(res.status).toBe(200);
    expect((await res.json()).fallback).toBe(false);
    expect((await loadLlmPolicy(await dbPromise)).fallback).toBe(false);
  });

  it("저장 성공 뒤 NOTIFY 'tick'(재리뷰 N2② — 비싼 셈 캐시를 곧바로 다시 세게) · 400이면 안 보낸다 · 신호 실패는 삼킨다", async () => {
    const db = await createTestDb();
    const notify = notifySpy();
    expect((await applyLlmPolicyBody(db, { provider: "gpt" }, { notify })).ok).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect((await applyLlmPolicyBody(db, { dailyCap: 50 }, { notify })).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "tick" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = vi.fn(async (_db: Db, _p: string) => { throw new Error("NOTIFY 실패"); });
    const r = await applyLlmPolicyBody(db, { dailyCap: 60 }, { notify: boom });
    expect(r).toMatchObject({ ok: true, policy: { dailyCap: 60 } }); // 저장은 끝났다
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("POST /api/jobs/[id]/policy — 잡별 정책", () => {
  it("404 — 잡이 아니다(은퇴한 구 이름 포함)", async () => {
    const res = await postJobPolicy(post("http://localhost/api/jobs/evolution/policy", { enabled: false }), idParams("evolution"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found", message: "알 수 없는 잡: evolution" });
  });

  it("400 — 본문 검증 실패 · 모드에 안 맞는 칸(주기 잡 perHour / 즉시·배치 잡 intervalDays — Task 2 검증기가 거절, 라우트가 400으로 편다)", async () => {
    expect((await postJobPolicy(post("http://localhost/api/jobs/github/policy", "null"), idParams("github"))).status).toBe(400);
    const periodic = await postJobPolicy(post("http://localhost/api/jobs/cwc/policy", { perHour: 5 }), idParams("cwc"));
    expect(periodic.status).toBe(400);
    expect((await periodic.json()).error).toContain("intervalDays");
    const immediate = await postJobPolicy(post("http://localhost/api/jobs/note/policy", { intervalDays: 3 }), idParams("note"));
    expect(immediate.status).toBe(400);
    expect((await immediate.json()).error).toContain("perHour");
  });

  it("200 — 저장 뒤 유효 정책(EffectiveJobPolicy)을 돌려준다", async () => {
    const off = await postJobPolicy(post("http://localhost/api/jobs/github/policy", { enabled: false }), idParams("github"));
    expect(off.status).toBe(200);
    expect(await off.json()).toMatchObject({ jobId: "github", enabled: false });
    const cap = await postJobPolicy(post("http://localhost/api/jobs/enrich/policy", { perHour: 3 }), idParams("enrich"));
    expect(cap.status).toBe(200);
    expect((await cap.json()).perHour).toBe(3);
    const p = await loadJobPolicies(await dbPromise);
    expect(p.github.enabled).toBe(false);
    expect(p.enrich.perHour).toBe(3);
  });

  it("저장 성공 뒤 NOTIFY 'tick'(재리뷰 N2②) · 404·400이면 안 보낸다 · 신호 실패는 삼킨다", async () => {
    const db = await createTestDb();
    const notify = notifySpy();
    expect((await applyJobPolicyBody(db, "evolution", { enabled: false }, { notify })).ok).toBe(false);
    expect((await applyJobPolicyBody(db, "cwc", { perHour: 5 }, { notify })).ok).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect((await applyJobPolicyBody(db, "enrich", { enabled: false }, { notify })).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "tick" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = vi.fn(async (_db: Db, _p: string) => { throw new Error("NOTIFY 실패"); });
    const r = await applyJobPolicyBody(db, "enrich", { perHour: 2 }, { notify: boom });
    expect(r).toMatchObject({ ok: true, policy: { jobId: "enrich", perHour: 2 } });
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("POST /api/jobs/[id]/run — [지금 실행]", () => {
  it("404 — 잡이 아니다", async () => {
    const res = await postRun(post("http://localhost/api/jobs/weekly/run", {}), idParams("weekly"));
    expect(res.status).toBe(404);
  });

  it("202 { ok, queued } — 받았다(끝났다가 아니다) · 표지 manual_requested_at이 선다(본체 requestJobRun은 tests/jobs/manual-request.test.ts)", async () => {
    const res = await postRun(post("http://localhost/api/jobs/verify.author/run", {}), idParams("verify.author"));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, queued: true }); // 공급자 정상 — providerPaused 없음
    expect((await loadJobPolicies(await dbPromise))["verify.author"].manualRequestedAt).toBeInstanceOf(Date);
  });
});

describe("POST /api/jobs/resume — 공급자 수동 재개", () => {
  it("400 — 공급자 없음·어휘 밖·깨진 JSON", async () => {
    for (const body of [{}, { provider: "gemini" }, "{", "null"]) {
      const res = await postResume(post("http://localhost/api/jobs/resume", body));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
  });

  it("400 — provider 밖의 키는 거부(정책 라우트와 같은 규약 — 수정 라운드 1 m4) · 정지 칸은 그대로", async () => {
    const db = await dbPromise;
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    const res = await postResume(post("http://localhost/api/jobs/resume", { provider: "claude", pausedClaudeUntil: null }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "알 수 없는 필드: pausedClaudeUntil" });
    expect((await loadLlmPolicy(db)).pausedClaudeUntil).toEqual(until);
  });

  it("200 — 그 공급자의 정지 칸이 풀린 전역 정책을 돌려준다", async () => {
    const db = await dbPromise;
    await pauseProvider(db, "codex", new Date(Date.now() + 3_600_000));
    const res = await postResume(post("http://localhost/api/jobs/resume", { provider: "codex" }));
    expect(res.status).toBe(200);
    expect((await res.json()).pausedCodexUntil).toBeNull();
  });

  it("NOTIFY 'resume:<provider>' · 다른 공급자의 정지는 건드리지 않는다", async () => {
    const db = await createTestDb();
    const until = new Date(Date.now() + 3_600_000);
    await pauseProvider(db, "claude", until);
    await pauseProvider(db, "codex", until);
    const notify = notifySpy();
    const r = await resumeProviderBody(db, { provider: "claude" }, { notify });
    expect(r.ok).toBe(true);
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "resume", provider: "claude" });
    const llm = await loadLlmPolicy(db);
    expect(llm.pausedClaudeUntil).toBeNull();
    expect(llm.pausedCodexUntil).toEqual(until);
  });
});
