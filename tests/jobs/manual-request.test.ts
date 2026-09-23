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
import { loadJobPolicies, loadLlmPolicy, pauseProvider } from "@/jobs/policy";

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
    await db.update(llmPolicy).set({ fallback: false });
    expect(await providerPausedFor(db, "note", NOW)).toBe("claude");
    expect(await providerPausedFor(db, "enrich", NOW)).toBeNull();
    expect(await providerPausedFor(db, "judge", NOW)).toBeNull(); // Ollama — usesProvider false
    expect(await requestJobRun(db, "note", { notify: failing, now: NOW })).toEqual({ queued: true, providerPaused: "claude" });
    expect(await requestJobRun(db, "judge", { notify: failing, now: NOW })).toEqual({ queued: true });
    expect((await loadJobPolicies(db)).note.manualRequestedAt).toBeInstanceOf(Date); // 경고는 막지 않는다
    errSpy.mockRestore();
  });
});
