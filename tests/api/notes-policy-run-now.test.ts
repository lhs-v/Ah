/**
 * T9 §7.8 — /status [지금 실행]은 플래그(run_now_requested=true)와 신호(NOTIFY run_now)를 **둘 다**
 * 남긴다. 신호만 보내면 데몬이 안 떠 있던 사이의 요청이 사라지고(다음 기동이 못 본다), 플래그만
 * 세우면 데몬이 30초 안전망까지 모른다. 데몬은 둘을 같은 뜻으로 소비한다.
 */
import { describe, it, expect, vi } from "vitest";
import { createTestDb } from "../helpers/db";
import { applyPolicyPatch } from "@/app/api/notes/policy/logic";
import { loadOrInitPolicy } from "@/notes/policy-store";

describe("applyPolicyPatch", () => {
  it("runNowRequested=true면 플래그를 세우고 run_now를 보낸다", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => {});
    const saved = await applyPolicyPatch(db, { runNowRequested: true }, { notify });
    expect(saved.runNowRequested).toBe(true);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(db, "run_now");
    expect((await loadOrInitPolicy(db)).runNowRequested).toBe(true);
  });

  it("그 밖의 갱신은 러너를 깨우지 않는다(모델만 바꿨는데 회차가 돌지 않게)", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => {});
    const saved = await applyPolicyPatch(db, { model: "sonnet", limitPerRun: 3 }, { notify });
    expect(saved.model).toBe("sonnet");
    expect(notify).not.toHaveBeenCalled();
  });

  it("NOTIFY가 실패해도 저장 결과는 돌아온다(플래그가 남아 안전망이 집는다)", async () => {
    const db = await createTestDb();
    const notify = vi.fn(async () => { throw new Error("connection lost"); });
    const saved = await applyPolicyPatch(db, { runNowRequested: true }, { notify });
    expect(saved.runNowRequested).toBe(true);
  });
});
