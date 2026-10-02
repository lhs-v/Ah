/**
 * POST /api/classify — note_benchmark_link 디스패치 핀(라우트 **실물** 관통).
 *
 * 존재 이유(Task 4 리뷰 실측): 라우트의 벤치마크 3분기를 제거해도 기존 스위트 전량이 초록이었다 —
 * note_benchmark_link 승인이 어느 note_* 분기에도 안 걸리면 말단 generic-approve로 떨어져
 * **부작용 없이 조용히 approved**가 되는데(HTTP 200·approved까지 정상), 로직 함수 단위 테스트는
 * 라우트를 안 지나므로 그 구멍에 트립와이어가 없었다. 그래서 이 테스트만은 로직 함수가 아니라
 * 라우트 POST를 그대로 부르고, 200이 아니라 **엔티티·링크의 실생성**을 단언한다 — 분기를 빼면
 * 여기서 빨개진다(무력화 실측 완료).
 *
 * 기법: 라우트는 `@/db/client`의 싱글턴 db를 쓰므로(DI 없음) vi.mock으로 그 모듈을 PGlite 테스트
 * DB로 바꿔친다. 실 모듈은 import 시점에 DATABASE_URL을 요구하므로 mock이 로드 자체를 대체하는
 * 것이 실DB 무접촉의 보장이기도 하다.
 */
import { describe, it, expect, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { papers, benchmarks, paperBenchmarks, classifyInbox } from "@/db/schema";

// vi.mock은 파일 최상단으로 호이스트된다 — 팩토리가 참조할 값은 vi.hoisted로 함께 끌어올린다.
const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { POST } from "@/app/api/classify/route";

describe("POST /api/classify — note_benchmark_link 디스패치", () => {
  it("벤치마크 카드 승인 POST가 엔티티(origin promoted)+링크(source note)를 실제로 생성한다", async () => {
    const db = await dbPromise;
    const [p] = await db.insert(papers).values({ title: "P", status: "ready" }).returning();
    const [card] = await db.insert(classifyInbox).values({
      kind: "note_benchmark_link", status: "pending",
      payload: { paperId: p.id, slug: "brand-new-bench", reason: "r", quotes: ["근거 인용"], isNew: true },
    }).returning();

    const res = await POST(new Request("http://localhost/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approve: card.id }),
    }));
    expect(res.status).toBe(200);

    // 핀의 본체 — 200·approved만 보면 분기 없는 generic-approve(부작용 0)와 구분되지 않는다.
    const [bench] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "brand-new-bench"));
    expect(bench).toBeDefined();
    expect(bench.origin).toBe("promoted");
    expect(bench.status).toBe("active");
    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, bench.id));
    expect(links).toHaveLength(1);
    expect(links[0].paperId).toBe(p.id);
    expect(links[0].source).toBe("note");
    expect(links[0].quotes).toEqual(["근거 인용"]);

    const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, card.id));
    expect(row.status).toBe("approved");
  });
});

// 앵커 묶음 T9 — tests/api/classify-seed-route.test.ts(삭제)의 계약 둘을 이어받는다.
describe("POST /api/classify — 은퇴 갈래", () => {
  const post = (body: unknown) => POST(new Request("http://localhost/api/classify", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }));

  it("없는 인박스 행 — 승인·거부 둘 다 404 { error: not_found, message }(오류 계약 감사 B6)", async () => {
    const MISSING = "123e4567-e89b-12d3-a456-426614174000";
    const a = await post({ approve: MISSING });
    expect([a.status, await a.json()]).toEqual([404, { error: "not_found", message: "인박스 행 없음" }]);
    const r = await post({ reject: MISSING });
    expect([r.status, await r.json()]).toEqual([404, { error: "not_found", message: "인박스 행 없음" }]);
  });

  it("{seed:true}는 더 이상 갈래가 아니다 — 400(내 Area 층 은퇴, 앵커는 /api/anchors)", async () => {
    expect((await post({ seed: true })).status).toBe(400);
  });

  it("enum 밖 잔존 kind 행(0053 전 DB 가정)의 승인은 400 · 행은 pending 그대로(조용한 approved 금지)", async () => {
    const db = await dbPromise;
    // TS enum은 3종이라 drizzle insert로는 못 심는다 — 컬럼은 text라 raw SQL로 과거 행을 흉내 낸다.
    const r = await db.execute<{ id: string }>(sql`insert into classify_inbox (kind, payload, status) values ('unmapped_task', '{}'::jsonb, 'pending') returning id`);
    const id = r.rows[0].id;
    expect((await post({ approve: id })).status).toBe(400);
    const [after] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, id));
    expect(after.status).toBe("pending");
  });
});
