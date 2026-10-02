/**
 * G-2c §4 읽기 큐 상태 전환 로직(테스트 가능 분리 — map-status logic 동형).
 *   papers.queueState: null=자동 / 'pinned'=주력 / 'later'=나중에. 사람 판단 컬럼(가드레일 ③).
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type QueueState = "later" | "pinned" | null;
const VALID: QueueState[] = ["later", "pinned", null];

export type QueueStateResult =
  | { ok: true; state: QueueState }
  | { ok: false; status: 404 | 400; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function queueStateRouteLogic(db: Db, paperId: string, state: QueueState): Promise<QueueStateResult> {
  if (!VALID.includes(state)) return { ok: false, status: 400, error: "잘못된 상태 값" };

  const [paper] = await db.select({ id: papers.id }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };

  await db.update(papers).set({ queueState: state }).where(eq(papers.id, paperId));
  return { ok: true, state };
}
