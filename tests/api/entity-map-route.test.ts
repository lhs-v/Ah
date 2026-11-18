/**
 * GET /api/graph/entity(엔티티 지도 스펙 §5 · 골격 Task 5). 라우트 **실물**을 부른다.
 * 기법(tests/api 관례): 라우트는 `@/db/client` 싱글턴을 쓰므로 vi.mock으로 그 모듈을 PGlite 테스트 DB로 바꾼다.
 * 실 모듈은 import 시점에 DATABASE_URL을 요구한다. mock이 로드 자체를 대체하므로 실DB에 닿지 않는다.
 * 픽스처: Google ← DeepMind(자식). 저자 a가 Google 1편, DeepMind 2편을 쓴다.
 */
import { describe, it, expect, vi } from "vitest";
import { rebuildPaperInstitutions } from "@/institutions/rebuild";
import type { EntityMap } from "@/entity-map/types";
import { linkAuthor, seedAlias, seedAuthorRow, seedInstitution, seedPaper } from "../institutions/fixture";

const { dbPromise } = vi.hoisted(() => ({
  dbPromise: import("../helpers/db").then(({ createTestDb }) => createTestDb()),
}));
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

import { GET, dynamic } from "@/app/api/graph/entity/route";

let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const db = await dbPromise;
    const g = await seedInstitution(db, "google", { name: "Google" });
    const d = await seedInstitution(db, "deepmind", { name: "DeepMind", parentId: g });
    await seedAlias(db, "Google", g); await seedAlias(db, "DeepMind", d);
    const a = await seedAuthorRow(db, "a");
    await linkAuthor(db, await seedPaper(db, { title: "P1", date: "2020-01-01" }), a, 0, "Google");
    await linkAuthor(db, await seedPaper(db, { title: "P2", date: "2021-01-01" }), a, 0, "DeepMind");
    await linkAuthor(db, await seedPaper(db, { title: "P3", date: "2022-01-01" }), a, 0, "DeepMind");
    await rebuildPaperInstitutions(db);
  })();
  return seeded;
}

async function call(qs: string): Promise<{ status: number; body: unknown }> {
  await seed();
  const res = await GET(new Request(`http://localhost/api/graph/entity${qs}`));
  return { status: res.status, body: await res.json() };
}
const slugsOf = (body: unknown) => (body as EntityMap).nodes.map((n) => n.slug);

describe("GET /api/graph/entity", () => {
  it("force-dynamic(지도 API 관례 — /api/graph/stats와 같다)", () => {
    expect(dynamic).toBe("force-dynamic");
  });

  it("lens 누락·오타 → 400 { error: \"lens\" }", async () => {
    expect(await call("")).toEqual({ status: 400, body: { error: "lens" } });
    expect(await call("?lens=actor")).toEqual({ status: 400, body: { error: "lens" } });
  });

  it("collapse 기본 1 — DeepMind가 Google로 접혀 Google 3편 한 노드", async () => {
    const r = await call("?lens=institution");
    expect(r.status).toBe(200);
    expect((r.body as EntityMap).collapsed).toBe(true);
    expect(slugsOf(r.body)).toEqual(["google"]);
    expect((r.body as EntityMap).nodes[0].papers).toBe(3);
  });

  it("collapse=0 — 펼치면 Google 1편은 그 외 · min=1이면 둘 다 노드", async () => {
    const off = await call("?lens=institution&collapse=0");
    expect((off.body as EntityMap).collapsed).toBe(false);
    expect(slugsOf(off.body)).toEqual(["deepmind"]);
    expect((off.body as EntityMap).others.count).toBe(1);
    expect(slugsOf((await call("?lens=institution&collapse=0&min=1")).body)).toEqual(["deepmind", "google"]);
  });

  it("collapse·min 형식 오류 → 400", async () => {
    expect(await call("?lens=institution&collapse=yes")).toEqual({ status: 400, body: { error: "collapse" } });
    expect(await call("?lens=institution&min=0")).toEqual({ status: 400, body: { error: "min" } });
    expect(await call("?lens=institution&min=abc")).toEqual({ status: 400, body: { error: "min" } });
  });

  it("lens=author — 저자 a 3편(저자 문턱 3)", async () => {
    const r = await call("?lens=author");
    expect(r.status).toBe(200);
    expect((r.body as EntityMap).lens).toBe("author");
    expect(slugsOf(r.body)).toEqual(["a"]);
  });
});
