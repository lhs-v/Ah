/**
 * 앵커 묶음 0053(스펙 §2) — 어휘·팔레트·잔여 라벨 핀 + anchors 표 왕복 + 구 인박스 kind 정리.
 *
 * 어휘를 핀하는 이유: 문턱·여유·겹침·τ는 §1 탐침으로 잰 값이다. 범례의 편수와 지도의 색이 **같은 숫자**를 봐야
 * 한다(한 벌: src/anchors/vocab.ts). 팔레트를 리터럴로 핀하는 이유는 "새 색 발명 금지"다(구 my-areas HUE·view3
 * LANE_HUE 6색을 그대로 옮김). 원천 파일은 T9에서 사라지므로 비교 대상을 import하지 않고 값을 따로 적는다.
 * 잔여 라벨을 핀하는 이유: 도넛·범례·칩·궤적·저자 절·/tasks가 같은 이름·같은 키를 봐야 버킷이 둘로 갈라지지
 * 않는다(구 MISC_AREA가 G-1에서 막은 결함). 키는 anchorId 자리에 들어가는 "residual" 하나다(R17·R23).
 * 순수성(import 0)을 보는 이유: schema.ts가 vocab.ts를 상대 경로로 읽고(drizzle-kit은 @/를 못 푼다 — src/jobs/ids.ts
 * 전례), "use client" 범례·토글·지도가 둘 다 읽는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import {
  ANCHOR_KINDS, ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN,
  DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT,
} from "@/anchors/vocab";
import { ANCHOR_HUES, RESIDUAL_ANCHOR, RESIDUAL_HUE, anchorLabelOf, hueForPosition } from "@/anchors/palette";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { randomUUID } from "node:crypto";
import * as schema from "@/db/schema";
import { anchors } from "@/db/schema";
import { createTestDb } from "../helpers/db";

describe("앵커 어휘(src/anchors/vocab.ts)", () => {
  it("상수 한 벌 — 스펙 §2·§3 값 그대로", () => {
    expect([...ANCHOR_KINDS]).toEqual(["method", "task"]);
    expect({ ANCHOR_MAX, ANCHOR_THRESHOLD, AMBIGUOUS_MARGIN, OVERLAP_WARN, DEF_PRIOR_WEIGHT, CLUSTER_TAU, RESIDUAL_RADIUS, PROPOSAL_LIMIT })
      .toEqual({ ANCHOR_MAX: 6, ANCHOR_THRESHOLD: 0.2, AMBIGUOUS_MARGIN: 0.05, OVERLAP_WARN: 0.8, DEF_PRIOR_WEIGHT: 3, CLUSTER_TAU: 0.15, RESIDUAL_RADIUS: 1.15, PROPOSAL_LIMIT: 3 });
  });

  it("vocab.ts·palette.ts는 import가 0개다(drizzle-kit·클라 번들 양쪽이 읽는다)", () => {
    for (const f of ["vocab.ts", "palette.ts"]) {
      const src = fs.readFileSync(path.join(process.cwd(), "src", "anchors", f), "utf8");
      expect(src).not.toMatch(/^\s*import\s/m);
      expect(src).not.toMatch(/\brequire\(/);
    }
  });
});

describe("앵커 팔레트(src/anchors/palette.ts)", () => {
  it("6색 = 구 HUE/LANE_HUE 순서(lm·vision·generative·rl-agents·multimodal·foundations) · 잔여 회색", () => {
    expect([...ANCHOR_HUES]).toEqual(["#6f9dff", "#5ecb8a", "#f2994a", "#b07cff", "#e07aa8", "#8a9bb5"]);
    expect(ANCHOR_HUES).toHaveLength(ANCHOR_MAX); // 앵커 상한과 색 수가 같아야 6번째 앵커도 제 색을 받는다
    expect(RESIDUAL_HUE).toBe("#6b7280");
    expect(ANCHOR_HUES).not.toContain(RESIDUAL_HUE);
  });

  it("hueForPosition — 0..5는 순서대로, 범위 밖·비정수는 잔여 회색(색을 지어내지 않는다)", () => {
    expect([0, 1, 2, 3, 4, 5].map(hueForPosition)).toEqual([...ANCHOR_HUES]);
    for (const bad of [-1, 6, 99, 1.5, Number.NaN]) expect(hueForPosition(bad)).toBe(RESIDUAL_HUE);
  });

  it("RESIDUAL_ANCHOR — 키·slug residual · 이름 잔여 · 색 RESIDUAL_HUE(소비처 폴백의 단일 원천)", () => {
    expect(RESIDUAL_ANCHOR).toEqual({ key: "residual", slug: "residual", name: "잔여", hue: RESIDUAL_HUE });
  });

  it("anchorLabelOf — 소속은 key = anchorId, 잔여·이름 없음은 RESIDUAL_ANCHOR(anchorId null)", () => {
    const residual = { key: "residual", anchorId: null, slug: "residual", name: "잔여", hue: RESIDUAL_HUE };
    expect(anchorLabelOf({ anchorId: null, slug: null, name: null, hue: RESIDUAL_HUE, residual: true })).toEqual(residual);
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0), residual: false }))
      .toEqual({ key: "a1", anchorId: "a1", slug: "rl", name: "RL", hue: hueForPosition(0) });
    // residual 표지가 이기면 이름·id가 있어도 잔여다 — 로더 구현이 1순위 id를 실어도 버킷이 갈라지지 않는다.
    expect(anchorLabelOf({ anchorId: "a1", slug: "rl", name: "RL", hue: "#000000", residual: true })).toEqual(residual);
    // 이름이 비어 있으면(방어) 잔여로 접는다 — 이름 없는 버킷을 만들지 않는다.
    expect(anchorLabelOf({ anchorId: "a2", slug: "x", name: null, hue: "#000000", residual: false })).toEqual(residual);
  });
});

describe("anchors 표(0053)", () => {
  it("kind enum = ANCHOR_KINDS · 기본값(position 0·def null·created_at) · jsonb 벡터 왕복", async () => {
    expect([...anchors.kind.enumValues]).toEqual([...ANCHOR_KINDS]);
    const db = await createTestDb();
    const [m] = await db.insert(anchors).values({ kind: "method", entityId: randomUUID() }).returning();
    expect(m).toMatchObject({ kind: "method", position: 0, defVector: null, defModel: null });
    expect(m.createdAt).toBeInstanceOf(Date);
    const [t] = await db.insert(anchors).values({
      kind: "task", entityId: randomUUID(), position: 1, defVector: [0.25, -0.5, 1], defModel: "mxbai-embed-large",
    }).returning();
    expect(t.defVector).toEqual([0.25, -0.5, 1]);
  });

  it("(kind, entity_id) 유니크 — 같은 쌍 거절, 같은 id라도 kind가 다르면 별개 · FK 없음(R1: 없는 엔티티 id도 들어간다)", async () => {
    const db = await createTestDb();
    const id = randomUUID(); // methods·tasks 어디에도 없는 id — FK가 있으면 여기서 깨진다
    await db.insert(anchors).values({ kind: "method", entityId: id });
    await expect(db.insert(anchors).values({ kind: "method", entityId: id })).rejects.toThrow();
    await db.insert(anchors).values({ kind: "task", entityId: id });
    expect(await db.select().from(anchors)).toHaveLength(2);
  });
});

/**
 * 정리 문장은 0053을 적용하는 순간 한 번 도는 DELETE다. createTestDb(빈 DB) 경로에서는 지울 행이 없다. 그래서
 * 0052까지만 적용한 DB(= 0053 직전 실DB 모양)에 구 kind 행을 심고 0053 **파일을 통째로** 적용한다(job-runner-schema
 * 관례). 문장을 복사해 쓰면 SQL을 고쳐도 테스트가 옛 문장으로 통과한다. 시드는 raw SQL이라 T9가 enum을 좁힌 뒤에도 돈다.
 */
const MIGRATIONS_DIR = path.join(process.cwd(), "drizzle");
const THIS_MIGRATION = "0053_anchor_bundle.sql";
const CLEANUP_MARK = "cleanup(0053)";
const OLD_KINDS = ["unmapped_task", "unclassified_paper", "split_proposal", "merge_proposal", "note_area_suggest"];
const LINK_KINDS = ["note_benchmark_link", "note_concept_link", "note_task_link"];

async function applyFile(pg: PGlite, file: string): Promise<void> {
  const text = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) await pg.exec(stmt);
}

describe("0053 정리 — classify_inbox 구 kind 5값 행 삭제(스펙 §2 — 실측 unclassified_paper rejected 25행)", () => {
  it("마커 문장은 정확히 1개(DELETE) · 0053에 DROP 없음(DROP은 T9의 0054 — R7)", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, THIS_MIGRATION), "utf8");
    const marked = text.split("--> statement-breakpoint").filter((s) => s.includes(CLEANUP_MARK));
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/DELETE FROM "classify_inbox"/);
    expect(text).not.toMatch(/DROP TABLE/);
  });

  it("구 5값 행은 사라지고 링크 3종 행은 상태와 무관하게 남는다", async () => {
    const pg = new PGlite();
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
      if (f >= THIS_MIGRATION) break;
      await applyFile(pg, f);
    }
    const values = [...OLD_KINDS, ...LINK_KINDS].map((k, i) => `('${k}', '{}', '${i % 2 ? "rejected" : "pending"}')`);
    await pg.exec(`INSERT INTO "classify_inbox" ("kind", "payload", "status") VALUES ${values.join(", ")}`);
    await applyFile(pg, THIS_MIGRATION);
    const db = drizzle(pg, { schema });
    const rows = await db.select({ kind: schema.classifyInbox.kind }).from(schema.classifyInbox);
    expect(rows.map((r) => r.kind).sort()).toEqual(LINK_KINDS);
  });
});

/**
 * 0054 — 내 Area 층 은퇴(앵커 묶음 R7). 0053이 anchors를 더하고 구 kind 행을 지운 뒤, 소비처가 전부 앵커 로더로 옮겨진 다음에야
 * 표를 지운다(job-runner 0051/0052 전례). 파일은 생성 뒤 손질한다: 자식(task_area_map → my_areas FK) 먼저, CASCADE 없이 —
 * 예상 밖 의존(뷰·다른 FK)이 생겼으면 조용히 끌려 지워지지 말고 적용이 실패해야 한다.
 */
const DROP_MIGRATION = "0054_drop_my_areas.sql";

describe("0054 — my_areas·task_area_map DROP", () => {
  it("파일은 DROP 두 문장뿐 — 자식 먼저, CASCADE 없음", () => {
    const text = fs.readFileSync(path.join(MIGRATIONS_DIR, DROP_MIGRATION), "utf8");
    const stmts = text.split("--> statement-breakpoint")
      .map((s) => s.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n").trim())
      .filter(Boolean);
    expect(stmts).toEqual(['DROP TABLE "task_area_map";', 'DROP TABLE "my_areas";']);
  });

  it("0053 뒤 모양(행 있음)에 0054를 적용하면 두 표만 사라지고 anchors·classify_inbox·tasks는 남는다", async () => {
    const pg = new PGlite();
    for (const f of fs.readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith(".sql")).sort()) {
      if (f >= DROP_MIGRATION) break;
      await applyFile(pg, f);
    }
    await pg.exec(`INSERT INTO "my_areas" ("slug", "name", "hue") VALUES ('lm', '언어모델', '#6f9dff')`);
    await pg.exec(`INSERT INTO "tasks" ("name", "slug") VALUES ('lm task', 'lm-task')`);
    await pg.exec(`INSERT INTO "task_area_map" ("task_id", "my_area_id") SELECT t.id, a.id FROM "tasks" t, "my_areas" a`);
    await applyFile(pg, DROP_MIGRATION);
    const r = await pg.query<{ table_name: string }>(
      `select table_name from information_schema.tables where table_name in ('my_areas', 'task_area_map', 'anchors', 'classify_inbox', 'tasks') order by 1`,
    );
    expect(r.rows.map((x) => x.table_name)).toEqual(["anchors", "classify_inbox", "tasks"]);
  });
});
