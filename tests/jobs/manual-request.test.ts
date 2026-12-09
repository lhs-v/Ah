/**
 * 수동 실행 입구 한 벌(R20) — requestJobRun = 표지(job_policy.manual_requested_at) + NOTIFY `run:<id>` + 정지 공급자 경고.
 * 표지와 신호를 **둘 다** 남기는 이유: 신호만이면 데몬이 없던 사이의 요청이 사라지고, 표지만이면 30초 안전망까지 모른다.
 * 페이로드는 데몬의 parseSignal로 되읽어 못박는다(송신은 formatSignal 한 벌 — 한쪽만 바뀌면 조용히 무시된다). 경고는
 * 막지 않는다 — 표지는 그대로 서고 공급자가 풀리는 첫 판정에 돈다(수동 요청은 정지 공급자만 존중 — Task 3).
 */
import { describe, it, expect, vi } from "vitest";
import type { Db } from "@/db/client";
import { createTestDb } from "../helpers/db";
import { jobPolicy, llmPolicy } from "@/db/schema";
import { requestJobRun, providerPausedFor } from "@/jobs/manual-request";
import { parseSignal } from "@/jobs/signals";
import { loadJobPolicies, loadLlmPolicy, pauseProvider, saveJobPolicy, saveLlmPolicy } from "@/jobs/policy";

const NOW = new Date("2026-09-23T06:00:00Z");

describe("requestJobRun", () => {
  it("표지 + NOTIFY 'run:<id>'(parseSignal이 그 잡으로 읽는다) · 공급자 정상이면 경고 없음", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async (_db: Db, _payload: string) => {});
    expect(await requestJobRun(db, "verify.institution", { notify, now: NOW })).toEqual({ queued: true });
    expect(notify).toHaveBeenCalledOnce();
    expect(parseSignal(notify.mock.calls[0][1])).toEqual({ kind: "run", jobId: "verify.institution" });
    expect((await loadJobPolicies(db))["verify.institution"].manualRequestedAt).toBeInstanceOf(Date);
  });

  it("providerPausedFor(R22) = 받을 공급자가 없을 때만 주 공급자 · 폴백이 받으면 null · requestJobRun이 같은 답을 싣는다 · NOTIFY 실패해도 queued", async () => {
    const db = await createTestDb();
    const failing = vi.fn(async (_db: Db, _payload: string) => { throw new Error("connection lost"); });
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await pauseProvider(db, "claude", new Date(NOW.getTime() + 3_600_000));
    await db.insert(jobPolicy).values({ jobId: "enrich", provider: "codex" }); // 이 잡만 codex — 정지 아님
    // 기본 fallback=true — claude가 막혀도 codex가 받는다(R11)
    expect(await providerPausedFor(db, "note", NOW)).toBeNull();
    await loadLlmPolicy(db);
    await db.update(llmPolicy).set({ fallbackProvider: null });
    expect(await providerPausedFor(db, "note", NOW)).toBe("claude");
    expect(await providerPausedFor(db, "enrich", NOW)).toBeNull();
    expect(await providerPausedFor(db, "cwc", NOW)).toBeNull(); // 수확 — usesProvider false
    expect(await requestJobRun(db, "note", { notify: failing, now: NOW })).toEqual({ queued: true, providerPaused: "claude" });
    expect(await requestJobRun(db, "cwc", { notify: failing, now: NOW })).toEqual({ queued: true });
    expect((await loadJobPolicies(db)).note.manualRequestedAt).toBeInstanceOf(Date); // 경고는 막지 않는다
    errSpy.mockRestore();
  });

  // 데몬의 수동 허용(scheduler manualAllowed)과 같은 규칙 — 잡이 부르는 종류 하나라도 쓸 공급자가 없으면 요청은 서 있기만 한다. 경고도 그 공급자를 말해야 한다.
  it("providerPausedFor — 종류 하나가 막힌 잡은 그 종류의 정지 공급자를 말한다(폴백 끔 · 연결 제안 잡이 codex · codex 정지 → 정리 노트 잡 요청에 codex) · 폴백이 켜지면 null", async () => {
    const db = await createTestDb();
    await saveLlmPolicy(db, { provider: "claude", fallbackProvider: null });
    await saveJobPolicy(db, "suggest", { provider: "codex", model: "gpt-6.2-sol", effort: "low" });
    await pauseProvider(db, "codex", new Date(NOW.getTime() + 3_600_000));
    expect(await providerPausedFor(db, "note", NOW)).toBe("codex");    // 잡 단위 공급자(claude)는 살아 있다
    expect(await providerPausedFor(db, "suggest", NOW)).toBe("codex"); // 잡 단위로 막힌 쪽은 그대로
    expect(await providerPausedFor(db, "enrich", NOW)).toBeNull();
    expect(await requestJobRun(db, "note", { notify: async () => {}, now: NOW })).toEqual({ queued: true, providerPaused: "codex" });
    await saveLlmPolicy(db, { fallbackProvider: "codex" });
    expect(await providerPausedFor(db, "note", NOW)).toBeNull();
  });
});
