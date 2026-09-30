/**
 * 앵커 후보 검색(앵커 공간 /anchors) — `GET /api/palette?q=&scope=anchor`. ⌘K 항목 형상(PaletteItem)의 **개념·태스크만**,
 * 질의마다 서버에서 찾는다(저자 검색 authors.ts와 같은 모양: 이름·slug ILIKE 부분 일치 · 2자 미만 빈 결과 · 종류마다 상위 limit).
 *   - 술어는 ⌘K 소스와 같다: 태스크는 전부, 개념은 active · 1편 이상(conceptList). 편수 내림 → 이름 오름. 태스크 먼저(소스 순서).
 *   - 이미 앵커인 것은 뺀다(앵커 목록에서 kind별 entityId). /anchors가 후보를 고르면 entityId(uuid)로 미리보기를 부르므로 싣는다.
 * ⌘K는 이 모드를 부르지 않는다(scope 없는 ?q=는 저자 검색 그대로).
 */
import { and, asc, count, desc, eq, notInArray, or, sql, type SQL } from "drizzle-orm";
import { methods, paperMethods, paperTasks, tasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { listAnchors } from "@/anchors/store";
import { AUTHOR_PALETTE_LIMIT, ilikeContains } from "./authors";
import type { PaletteItem } from "./route";

const notAnchored = (col: typeof tasks.id | typeof methods.id, ids: string[]): SQL | undefined =>
  ids.length === 0 ? undefined : notInArray(col, ids);

/** 종류마다 상위 limit(기본 = 저자 검색과 같은 수). */
export async function anchorCandidatePaletteItems(db: Db, q: string, limit = AUTHOR_PALETTE_LIMIT): Promise<PaletteItem[]> {
  const needle = q.trim();
  if (needle.length < 2) return [];
  const pat = ilikeContains(needle);
  const rows = await listAnchors(db);
  const anchored = (kind: "method" | "task") => rows.filter((r) => r.kind === kind).map((r) => r.entityId);

  const tn = count(paperTasks.paperId);
  const taskRows = await db
    .select({ id: tasks.id, slug: tasks.slug, name: tasks.name, n: tn })
    .from(tasks)
    .leftJoin(paperTasks, eq(paperTasks.taskId, tasks.id))
    .where(and(or(sql`${tasks.name} ilike ${pat} escape '!'`, sql`${tasks.slug} ilike ${pat} escape '!'`), notAnchored(tasks.id, anchored("task"))))
    .groupBy(tasks.id, tasks.slug, tasks.name)
    .orderBy(desc(tn), asc(tasks.name))
    .limit(limit);

  const mn = sql<number>`count(distinct ${paperMethods.paperId})`;
  const methodRows = await db
    .select({ id: methods.id, slug: methods.slug, name: methods.name, n: mn })
    .from(methods)
    .innerJoin(paperMethods, eq(paperMethods.methodId, methods.id))
    .where(and(
      eq(methods.status, "active"),
      or(sql`${methods.name} ilike ${pat} escape '!'`, sql`${methods.slug} ilike ${pat} escape '!'`),
      notAnchored(methods.id, anchored("method")),
    ))
    .groupBy(methods.id, methods.slug, methods.name)
    .orderBy(desc(mn), asc(methods.name))
    .limit(limit);

  return [
    ...taskRows.map((t) => ({
      id: `task:${t.slug}`, type: "task" as const, label: t.name, sub: `태스크 · ${Number(t.n)}편`, href: `/tasks/${t.slug}`,
      title: t.name, alias: t.slug, entityId: t.id,
    })),
    ...methodRows.map((m) => ({
      id: `concept:${m.slug}`, type: "concept" as const, label: m.name, sub: `개념 · ${Number(m.n)}편`, href: `/concepts/${m.slug}`,
      title: m.name, alias: m.slug, entityId: m.id,
    })),
  ];
}
