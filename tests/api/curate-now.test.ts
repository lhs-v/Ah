/**
 * POST /api/notes/curate-now — /status [지금 큐레이션](개념 층 §3.1·§5).
 *
 * 웹이 하는 일은 NOTIFY 한 줄뿐이다(§7.8 — 웹 서버는 LLM을 부르지 않는다). 그래서 200(끝났다)이
 * 아니라 **202(받았다)**이고, 그 사실을 이 테스트가 고정한다. 페이로드 문자열은 데몬의
 * parseNotifyPayload와 맞아야만 뜻이 통하므로 그것도 함께 못박는다(한쪽만 바뀌면 조용히 무시된다).
 * 라우트는 @/db/client 싱글턴을 쓰므로 classify-route-dispatch와 같은 기법으로 PGlite를 끼운다.
 */
import { describe, it, expect, vi } from "vitest";
import { parseNotifyPayload } from "@/notes/note-runner-loop";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/notes/curate-now/route";
import { notifyCurate } from "@/notes/notify";

describe("notifyCurate", () => {
  it("채널 페이로드는 'curate' — 데몬의 parseNotifyPayload가 읽는 그 문자열이다", async () => {
    const db = await dbPromise;
    const notify = vi.fn(async () => {});
    expect(await notifyCurate(db, { notify })).toEqual({ notified: true });
    expect(notify).toHaveBeenCalledWith(db, "curate");
    expect(parseNotifyPayload(notify.mock.calls[0][1])).toBe("curate");
  });
});

describe("POST /api/notes/curate-now", () => {
  it("202 — 러너가 할 일을 받았다는 뜻이지 끝났다는 뜻이 아니다", async () => {
    const res = await POST();
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true, queued: true });
  });
});
