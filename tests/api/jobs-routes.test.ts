/**
 * /api/jobs/* — 상태 GET + 쓰기 5종(실행 구조 리뉴얼 Task 8 · 스펙 §6 · 종류별 정책은 호출 종류 설계 §5). 입력 검증·상태 코드·오류 형상 { error }.
 *
 * 라우트는 @/db/client 싱글턴을 쓰므로 curate-now.test.ts와 같은 기법으로 PGlite를 끼운다(파일 하나 = DB 하나 —
 * 테스트끼리 서로 다른 잡·공급자를 만져 순서 의존을 피한다). NOTIFY 페이로드는 데몬의 parseSignal과 맞아야
 * 뜻이 통하므로(한쪽만 바뀌면 조용히 무시된다 — 송신은 Task 3 formatSignal 한 벌, R42) logic 단위에서 주입한
 * notify의 인자를 파서로 되읽어 못박는다.
 * 202(받았다)와 200(끝났다)의 구분도 여기서 고정한다 — [지금 실행]은 데몬이 하는 일이라 끝났다고 쓰면 거짓말이다.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { parseSignal } from "@/jobs/signals";
import { JOB_ORDER } from "@/jobs/registry-meta";
import {
  loadJobPolicies, loadJobPolicyRows, loadKindPolicyRows, loadLlmPolicy, pauseProvider, saveLlmPolicy, type LlmPolicy,
} from "@/jobs/policy";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET as getState } from "@/app/api/jobs/state/route";
import { GET as getLlmPolicy, POST as postLlmPolicy } from "@/app/api/jobs/policy/route";
import { POST as postJobPolicy } from "@/app/api/jobs/[id]/policy/route";
import { POST as postKindPolicy } from "@/app/api/jobs/kinds/[kind]/policy/route";
import { POST as postRun } from "@/app/api/jobs/[id]/run/route";
import { POST as postResume } from "@/app/api/jobs/resume/route";
import { resumeProviderBody } from "@/app/api/jobs/resume/logic";
import { applyLlmPolicyBody } from "@/app/api/jobs/policy/logic";
import { applyJobPolicyBody } from "@/app/api/jobs/[id]/policy/logic";
import { applyKindPolicyBody } from "@/app/api/jobs/kinds/[kind]/policy/logic";

const post = (url: string, body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });
const postKind = async (kind: string, body: unknown) => {
  const res = await postKindPolicy(post(`http://localhost/api/jobs/kinds/${kind}/policy`, body), { params: Promise.resolve({ kind }) });
  return { status: res.status, body: await res.json() };
};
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
    const res = await postLlmPolicy(post("http://localhost/api/jobs/policy", { fallbackProvider: null }));
    expect(res.status).toBe(200);
    expect((await res.json()).fallbackProvider).toBeNull();
    expect((await loadLlmPolicy(await dbPromise)).fallbackProvider).toBeNull();
  });

  // 폴백 공급자는 주와 달라야 한다 — 한 칸만 보낸 저장이 저장된 다른 칸과 같아지게 만들면 거부(화면은 두 칸을 함께 보낸다)
  it("400 — 저장하면 주와 폴백 공급자가 같아지는 부분 저장 · 함께 보내 서로 바꾸면 200", async () => {
    const db = await createTestDb();
    await applyLlmPolicyBody(db, { provider: "codex", fallbackProvider: "claude" }, { notify: notifySpy() });
    expect(await applyLlmPolicyBody(db, { fallbackProvider: "codex" }, { notify: notifySpy() })).toMatchObject({ ok: false, status: 400 });
    expect(await applyLlmPolicyBody(db, { provider: "claude" }, { notify: notifySpy() })).toMatchObject({ ok: false, status: 400 });
    expect((await loadLlmPolicy(db))).toMatchObject({ provider: "codex", fallbackProvider: "claude" });
    expect(await applyLlmPolicyBody(db, { provider: "claude", fallbackProvider: "codex" }, { notify: notifySpy() })).toMatchObject({ ok: true });
    expect(await applyLlmPolicyBody(db, { provider: "agy" }, { notify: notifySpy() })).toMatchObject({ ok: true, policy: { provider: "agy", fallbackProvider: "codex" } });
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

  it("400 — 폴백 공급자가 그 잡의 실효 주 공급자와 같다(전역 claude에서 claude 폴백) · 다른 공급자면 200 + 저장", async () => {
    const same = await postJobPolicy(post("http://localhost/api/jobs/suggest/policy", { fallbackProvider: "claude" }), idParams("suggest"));
    expect(same.status).toBe(400);
    expect((await same.json()).error).toContain("claude");
    expect((await loadJobPolicyRows(await dbPromise)).suggest).toBeUndefined(); // 거부된 저장은 행을 만들지 않는다
    const ok = await postJobPolicy(
      post("http://localhost/api/jobs/suggest/policy", { fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low" }),
      idParams("suggest"),
    );
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ jobId: "suggest", provider: "claude" });
    expect((await loadJobPolicyRows(await dbPromise)).suggest).toMatchObject({ fallbackProvider: "codex", fallbackModel: "gpt-6.2-sol", fallbackEffort: "low" });
  });

  it("폴백 공급자 검사는 저장한 값끼리 — 주를 잡 칸에서 바꿔 폴백과 같아지면 거부 · 맞바꾸면 통과 · 폴백 칸을 안 건드리면 묻지 않는다 · 거부는 신호를 안 보낸다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" }); // 운영 모양 — 전역 codex
    const notify = notifySpy();
    expect(await applyJobPolicyBody(db, "note", { fallbackProvider: "codex" }, { notify })).toMatchObject({ ok: false, status: 400 });
    expect(notify).not.toHaveBeenCalled();
    expect((await applyJobPolicyBody(db, "note", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "high" }, { notify })).ok).toBe(true);
    expect(await applyJobPolicyBody(db, "note", { provider: "claude" }, { notify })).toMatchObject({ ok: false, status: 400 }); // 저장된 claude 폴백과 같아진다
    expect((await applyJobPolicyBody(db, "note", { provider: "claude", fallbackProvider: "codex" }, { notify })).ok).toBe(true);
    expect((await applyJobPolicyBody(db, "note", { enabled: false }, { notify })).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(3);
    expect((await loadJobPolicyRows(db)).note).toMatchObject({ provider: "claude", fallbackProvider: "codex", enabled: false });
  });
});

describe("POST /api/jobs/kinds/[kind]/policy — 종류별 정책", () => {
  // 운영 모양 — 전역 codex · 폴백 켜짐. 이 파일의 DB는 하나라 끝나면 되돌린다(앞의 시험이 폴백을 껐다).
  let before: LlmPolicy;
  beforeAll(async () => {
    const db = await dbPromise;
    before = await loadLlmPolicy(db);
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
  });
  afterAll(async () => {
    await saveLlmPolicy(await dbPromise, { provider: before.provider, fallbackProvider: before.fallbackProvider });
  });

  it("404 · 400(같은 공급자) · 200", async () => {
    const unknown = await postKind("nope", {});
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "not_found", message: "알 수 없는 호출 종류: nope" });
    expect((await postKind("note", { fallbackProvider: "codex" })).status).toBe(400); // 주 공급자 codex(운영)
    const ok = await postKind("suggest", { provider: "claude", model: "opus", effort: "high" });
    expect(ok.status).toBe(200);
    expect(ok.body.primary).toMatchObject({ provider: "claude", model: "opus", source: "kind" });
  });

  it("404는 본문 검증보다 먼저 — 모르는 종류에 깨진 본문을 보내도 404", async () => {
    const res = await postKindPolicy(post("http://localhost/api/jobs/kinds/nope/policy", "{"), { params: Promise.resolve({ kind: "nope" }) });
    expect(res.status).toBe(404);
  });

  it("400 — 깨진 JSON · 비객체 · 빈 본문 · 묶음 규칙 위반 · 종류 칸이 아닌 키(오류 형상 { error: string })", async () => {
    for (const body of ["{", "null", [1], {}, { model: "opus" }, { provider: "codex", model: "sonnet" }, { fallbackModel: "opus" }, { enabled: false }]) {
      const r = await postKindPolicy(post("http://localhost/api/jobs/kinds/note/policy", body), { params: Promise.resolve({ kind: "note" }) });
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(typeof (await r.json()).error).toBe("string");
    }
    expect((await loadKindPolicyRows(await dbPromise)).note).toBeUndefined(); // 거부된 저장은 행을 만들지 않는다
  });

  it("200 — 저장 뒤 풀린 호출 정책(EffectiveCallPolicy)을 돌려준다 · 폴백 묶음은 폴백 칸이 되고 행이 남는다", async () => {
    const r = await postKind("curate", { fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "max" });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      kind: "curate", home: "curate",
      primary: { provider: "codex" },
      fallback: { provider: "claude", model: "opus", effort: "max", source: "kind" },
    });
    expect((await loadKindPolicyRows(await dbPromise)).curate).toMatchObject({ fallbackProvider: "claude", fallbackModel: "opus", fallbackEffort: "max" });
    // 주 묶음을 따로 저장해도 폴백 묶음은 그대로
    const again = await postKind("curate", { provider: "codex", model: "gpt-6.2-sol", effort: "medium" });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({
      primary: { provider: "codex", model: "gpt-6.2-sol", effort: "medium", source: "kind" },
      fallback: { provider: "claude", model: "opus", effort: "max", source: "kind" },
    });
  });

  it("저장 성공 뒤 NOTIFY 'tick' · 404·400(검증 · 같은 공급자)이면 안 보낸다 · 신호 실패는 삼킨다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    const notify = notifySpy();
    expect((await applyKindPolicyBody(db, "nope", { provider: "claude" }, { notify })).ok).toBe(false);
    expect((await applyKindPolicyBody(db, "note", { model: "opus" }, { notify })).ok).toBe(false);
    expect((await applyKindPolicyBody(db, "note", { fallbackProvider: "codex" }, { notify })).ok).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect(await loadKindPolicyRows(db)).toEqual({});
    expect((await applyKindPolicyBody(db, "note", { fallbackProvider: "claude" }, { notify })).ok).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "tick" });
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = vi.fn(async (_db: Db, _p: string) => { throw new Error("NOTIFY 실패"); });
    const r = await applyKindPolicyBody(db, "note", { provider: "codex", model: "gpt-6.2-sol", effort: "low" }, { notify: boom });
    expect(r).toMatchObject({ ok: true, policy: { kind: "note", primary: { provider: "codex", model: "gpt-6.2-sol", source: "kind" } } }); // 저장은 끝났다
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("검사는 저장한 값끼리 — 종류 칸에서 주를 바꿔 저장된 폴백과 같아지면 거부 · 맞바꾸면 통과 · 그 종류의 집 잡 칸이 정한 주와도 견준다", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "codex", fallbackProvider: "claude" });
    expect((await applyKindPolicyBody(db, "note", { fallbackProvider: "claude" })).ok).toBe(true);
    expect(await applyKindPolicyBody(db, "note", { provider: "claude" })).toMatchObject({ ok: false, status: 400 }); // 저장된 claude 폴백과 같아진다
    expect((await applyKindPolicyBody(db, "note", { provider: "claude", fallbackProvider: "codex" })).ok).toBe(true);
    // 연결 제안의 집은 연결 제안 잡이다 — 정리 노트 잡 칸이 주를 claude로 정해도 연결 제안 종류에는 닿지 않는다
    expect((await applyJobPolicyBody(db, "note", { provider: "claude" })).ok).toBe(true);
    expect((await applyKindPolicyBody(db, "suggest", { fallbackProvider: "claude" })).ok).toBe(true);
    // 개념 페이지 글 보강의 집은 절 보강 잡(enrich) — 그 잡 칸이 주를 정하면 그 주와 견준다
    expect((await applyJobPolicyBody(db, "enrich", { provider: "claude" })).ok).toBe(true);
    expect(await applyKindPolicyBody(db, "concept-sections", { fallbackProvider: "claude" })).toMatchObject({ ok: false, status: 400 });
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
