/**
 * 앵커 픽스처(앵커 묶음 T6·T8 공용 — 판정 m30) — 구 seedMyAreas + task_area_map 시드를 대신하는 한 벌.
 * 소속은 저장되지 않고 loadPaperAnchors가 읽을 때 계산하므로(가드레일 ①) 시드는 재료 셋이다:
 *   ① embeddings(논문 벡터) ② paper_tasks·paper_methods 링크 ③ anchors 행(addAnchor — position = 삽입 순서).
 * ⚠ 모델: 로더는 embeddings.model = embedModelName() 행만 읽는다(판정 R12). 다른 이름으로 심으면 벡터가 0개라
 *   모든 논문이 잔여로 떨어진다 — 그래서 모델 이름은 여기 한 곳에서만 정한다.
 * 벡터는 축 단위 벡터(axis)만 쓴다: 서재 평균을 뺀 코사인에서 "같은 축 = 그 앵커 1.0, 다른 축 = 음수"가 손계산으로
 * 확정돼 문턱(0.2)·애매 여유 근처에서 흔들리지 않는다. 벡터 없는 논문은 잔여(R3).
 * 경계값 검사는 tests/anchors/*의 몫 — 여기는 소비처 회귀용(깨끗한 소속)만.
 */
import { eq } from "drizzle-orm";
import { embeddings, methods, paperMethods, paperTasks, tasks } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { addAnchor } from "@/anchors/store";
import type { TestDb } from "./db";

export const axis = (i: number, dim: number): number[] => Array.from({ length: dim }, (_, k) => (k === i ? 1 : 0));

export async function seedPaperVector(db: TestDb, paperId: string, vector: number[]): Promise<void> {
  await db.insert(embeddings).values({ paperId, model: embedModelName(), vector });
}

/** 태스크(slug로 찾고 없으면 생성) + 논문 링크 + 앵커 행. */
export async function seedTaskAnchor(
  db: TestDb, opts: { slug: string; name?: string; paperIds: readonly string[]; primary?: boolean },
): Promise<{ taskId: string; anchorId: string }> {
  let [t] = await db.select().from(tasks).where(eq(tasks.slug, opts.slug));
  if (!t) [t] = await db.insert(tasks).values({ cwcId: `t-${opts.slug}`, name: opts.name ?? opts.slug, slug: opts.slug }).returning();
  for (const paperId of opts.paperIds) {
    await db.insert(paperTasks).values({ paperId, taskId: t.id, isPrimary: opts.primary ?? true }).onConflictDoNothing();
  }
  const r = await addAnchor(db, "task", t.id);
  if (!r.ok) throw new Error(`seedTaskAnchor(${opts.slug}): ${r.reason}`);
  return { taskId: t.id, anchorId: r.row.id };
}

/** 활성 개념(slug로 찾고 없으면 생성) + 논문 링크 + 앵커 행. */
export async function seedMethodAnchor(
  db: TestDb, opts: { slug: string; name?: string; paperIds: readonly string[] },
): Promise<{ methodId: string; anchorId: string }> {
  let [m] = await db.select().from(methods).where(eq(methods.slug, opts.slug));
  if (!m) [m] = await db.insert(methods).values({ name: opts.name ?? opts.slug, slug: opts.slug, origin: "auto" }).returning();
  for (const paperId of opts.paperIds) {
    await db.insert(paperMethods).values({ paperId, methodId: m.id }).onConflictDoNothing();
  }
  const r = await addAnchor(db, "method", m.id);
  if (!r.ok) throw new Error(`seedMethodAnchor(${opts.slug}): ${r.reason}`);
  return { methodId: m.id, anchorId: r.row.id };
}
