/**
 * F-1 §6.6 지도 멤버십 상태 전환 로직(테스트 가능 분리).
 *   3상태(pending_entry·active·shelved) 자유 전환. pending_entry→active는 ready 미검사 —
 *   사용자 의지 존중(도착 카드가 미완 경고만 하고 [그래도 입장]을 허용). 저장은 papers.mapStatus 1필드.
 */
import { eq } from "drizzle-orm";
import { papers } from "@/db/schema";
import type { Db } from "@/db/client";

export type MapStatus = "pending_entry" | "active" | "shelved";
const VALID: MapStatus[] = ["pending_entry", "active", "shelved"];

export type MapStatusResult =
  | { ok: true; status: MapStatus }
  | { ok: false; status: 404 | 400; error: string; message?: string }; // 404 = { error: "not_found", message }(감사 B6)

export async function mapStatusRouteLogic(db: Db, paperId: string, status: MapStatus): Promise<MapStatusResult> {
  if (!VALID.includes(status)) return { ok: false, status: 400, error: "잘못된 상태 값" };

  const [paper] = await db.select({ id: papers.id }).from(papers).where(eq(papers.id, paperId));
  if (!paper) return { ok: false, status: 404, error: "not_found", message: "논문 없음" };

  await db.update(papers).set({ mapStatus: status }).where(eq(papers.id, paperId));
  return { ok: true, status };
}
