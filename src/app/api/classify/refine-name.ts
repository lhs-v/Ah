/**
 * refineName 로직 — classify/route.ts에서 분리해 테스트 가능하게(M1).
 * provider를 주입 받아 Ollama 의존 없이 단위 테스트 가능.
 */
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { myAreas, tasks, taskAreaMap } from "@/db/schema";
import type { LlmProvider } from "@/llm/types";

export type RefineResult = { status: number; body: Record<string, unknown> };

/**
 * Area 이름 다듬기: Ollama로 2~4자 한국어명 제안.
 * provider=null이면 Ollama 미가동으로 간주 → 400.
 */
export async function refineAreaName(
  db: Db,
  areaId: string,
  provider: LlmProvider | null,
): Promise<RefineResult> {
  const [area] = await db.select().from(myAreas).where(eq(myAreas.id, areaId));
  if (!area) return { status: 404, body: { error: "존재하지 않는 Area" } };

  if (!provider) {
    return { status: 400, body: { error: "Ollama 미가동 — 이름 제안 불가(로컬 데몬 확인)" } };
  }

  // 이 Area에 매핑된 태스크명(제안 근거) 상위 목록.
  const mapRows = await db.select({ taskId: taskAreaMap.taskId }).from(taskAreaMap).where(eq(taskAreaMap.myAreaId, areaId));
  const taskIds = mapRows.map((r) => r.taskId);
  const taskRows = taskIds.length
    ? await db.select({ name: tasks.name }).from(tasks).where(inArray(tasks.id, taskIds))
    : [];
  const taskNames = taskRows.map((t) => t.name).filter(Boolean).slice(0, 20);
  const prompt = [
    `An AI research area currently named "${area.name}" groups these fine-grained tasks:`,
    taskNames.length ? taskNames.join(", ") : "(no tasks mapped)",
    ``,
    `Propose a concise Korean display name of 2 to 4 Korean characters that best captures this area.`,
    `Respond with strict JSON only: {"name":"제안명"}`,
  ].join("\n");

  try {
    const res = await provider({
      system: "You suggest short Korean display names for AI research areas. Respond with strict JSON only.",
      prompt,
      format: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
      maxTokens: 100,
    });
    const text = res.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
    let name: string | null = null;
    try {
      const o = JSON.parse(text) as { name?: unknown };
      if (typeof o?.name === "string" && o.name.trim()) name = o.name.trim().slice(0, 12);
    } catch {
      /* 비 JSON — name null */
    }
    if (!name) return { status: 502, body: { error: "제안 파싱 실패", raw: res.text.slice(0, 200) } };
    return { status: 200, body: { ok: true, areaId, current: area.name, suggestion: name } };
  } catch (e) {
    return { status: 502, body: { error: String(e instanceof Error ? e.message : e).slice(0, 300) } };
  }
}
