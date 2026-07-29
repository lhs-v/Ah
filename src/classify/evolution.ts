/**
 * E-4 §1.10 — 내 Area 분화·병합 실행.
 *
 * 진화 제안(classifyInbox split_proposal/merge_proposal)의 승인 시 실제 재구성을 수행한다.
 * my-areas.ts(제안 생성·시드)와 짝: 여기는 "실행"만 담당.
 *
 * 불변식:
 *  - 활성 Area 상한 TOP_CAP=6(misc 제외, 스펙 §5c 6+misc=7과 정합) — split이 이를 넘기면 거부("병합 먼저").
 *  - taskAreaMap 재배치는 source(seed|manual|inbox|cwc_area)를 절대 바꾸지 않는다(수동 판단 보존, 가드레일 §6.5).
 *  - merge는 멱등(이미 merged면 no-op).
 *  - 색은 새로 발명하지 않는다 — LANE_HUE 팔레트에서 미사용 슬롯을 재배정.
 *    F-1(2026-07-25 실측): AREA_PALETTE 6색 전부 소진 시 과거엔 misc 회색으로 조용히 폴백했다 —
 *    이는 "색 자리 없음"을 사용자에게 은폐하는 실버그였다. 지금은 회색 생성 없이 정직하게 거부한다
 *    ({ok:false, error:"색 자리 없음 — 기존 분야 반납(강등·병합) 먼저"}). 정리는 사람 결정(F-2 이후).
 */

import { eq, and, inArray, sql } from "drizzle-orm";
import { myAreas, taskAreaMap, classifyInbox, tasks, paperTasks } from "@/db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

// LANE_HUE 팔레트(my-areas.ts HUE와 동기화 — 새 색 발명 금지). 분화 시 미사용 슬롯 우선 재배정.
// export 이유(G-1): 분화로 태어난 Area가 받는 hue의 원천이라, "Area 색과 충돌 금지" 계약 테스트가
// MY_AREA_SEED와 함께 이 배열도 순회해야 한다(한쪽만 검사하면 다른 쪽이 고명도 슬롯을 얻을 때 구멍).
export const AREA_PALETTE = [
  "#6f9dff", // lm (G-2b: --link 충돌 해소 — my-areas.ts HUE와 동기화)
  "#5ecb8a", // vision
  "#f2994a", // generative
  "#b07cff", // rl-agents
  "#e07aa8", // multimodal·audio
  "#8a9bb5", // foundations
] as const;
// TOP_CAP: 활성 Area 상한(misc 제외). 스펙 §5c "6+misc=7" 정합(구 CAP=8은 2 어긋나 있었다 — F-1).
// AREA_PALETTE.length(6)와 의도적으로 동일 — 상한과 색 예산이 같은 6이라 "상한 이내 = 색 자리 있음"이 보장된다.
const TOP_CAP = 6;

export type EvolutionResult = { ok: boolean; error?: string; areaId?: string };

/** slug 접두 유틸: 지배 태스크 slug를 새 Area slug의 씨앗으로. 충돌 시 짧은 접미 부여. */
function slugify(name: string, fallback: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return base || fallback;
}

/**
 * computeSplitLine — 과밀 Area의 분화선 결정(결정론).
 *  Area의 태스크를 논문 편수 내림 → 이름 오름 정렬 → 상위 절반(ceil)이 분화군.
 *  지배 태스크명 = 편수 1위 태스크명(동률은 이름 오름). 태스크 0~1개면 분화 불가(null).
 *  API 승인 시 payload에 splitTaskIds·dominantName을 채우는 데 쓴다.
 */
export async function computeSplitLine(
  db: Db,
  areaId: string,
): Promise<{ splitTaskIds: string[]; dominantName: string } | null> {
  const mapRows = await db
    .select({ taskId: taskAreaMap.taskId })
    .from(taskAreaMap)
    .where(eq(taskAreaMap.myAreaId, areaId));
  const taskIds = mapRows.map((r: { taskId: string }) => r.taskId);
  if (taskIds.length < 2) return null; // 태스크 1개는 분화 무의미

  const taskRows = await db
    .select({ id: tasks.id, name: tasks.name })
    .from(tasks)
    .where(inArray(tasks.id, taskIds));
  const nameOf = new Map<string, string>(
    taskRows.map((t: { id: string; name: string }) => [t.id, t.name ?? ""] as const),
  );

  // 태스크별 primary 논문 편수.
  const countRows = await db
    .select({ taskId: paperTasks.taskId, n: sql<number>`count(distinct ${paperTasks.paperId})` })
    .from(paperTasks)
    .where(and(inArray(paperTasks.taskId, taskIds), eq(paperTasks.isPrimary, true)))
    .groupBy(paperTasks.taskId);
  const countOf = new Map<string, number>(
    countRows.map((r: { taskId: string; n: number }) => [r.taskId, Number(r.n)] as const),
  );

  // 편수 내림 → 이름 오름 정렬(결정론).
  const sorted = [...taskIds].sort((a, b) => {
    const d = (countOf.get(b) ?? 0) - (countOf.get(a) ?? 0);
    if (d !== 0) return d;
    return (nameOf.get(a) ?? "").localeCompare(nameOf.get(b) ?? "");
  });

  const half = Math.ceil(sorted.length / 2);
  const splitTaskIds = sorted.slice(0, half);
  const dominantName = nameOf.get(sorted[0]) ?? "새 분야";
  return { splitTaskIds, dominantName };
}

/**
 * executeSplit — split_proposal 승인 실행.
 *  payload: { areaSlug, areaId, splitTaskIds: string[], dominantName }
 *  - splitTaskIds(지배 태스크군)를 새 myArea로 재배치(source 불변).
 *  - 새 Area 이름 = dominantName(지배 태스크명), hue = 미사용 팔레트 슬롯, position = 말미.
 *  - 활성(misc 제외) 7번째가 되면 거부(TOP_CAP=6).
 *  - F-1: 미사용 팔레트 슬롯이 없으면 회색으로 성공시키지 않고 정직 실패({ok:false, error:"색 자리 없음"}).
 *    이 체크를 상한 체크보다 먼저 한다 — AREA_PALETTE.length === TOP_CAP(둘 다 6)이라 "상한 이내"이면
 *    수학적으로 항상 빈 색이 최소 1개 보장되므로(활성 비-misc ≤ 5 → 서로 다른 색 최대 5개 소비),
 *    "색 자리 없음"이 뜨는 상황은 이미 상한도 넘긴 상태(또는 그와 동치)뿐이다 — 더 구체적인 사유를 먼저 알린다.
 */
export async function executeSplit(db: Db, proposalId: string): Promise<EvolutionResult> {
  const [prop] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, proposalId));
  if (!prop || prop.kind !== "split_proposal") return { ok: false, error: "split 제안 없음" };
  if (prop.status !== "pending") return { ok: false, error: "이미 처리된 제안" };

  const payload = prop.payload as {
    areaSlug: string;
    areaId: string;
    splitTaskIds?: string[];
    dominantName?: string;
  };
  const splitTaskIds = payload.splitTaskIds ?? [];
  const dominantName = (payload.dominantName ?? payload.areaSlug ?? "새 분야").trim() || "새 분야";

  const activeAreas = await db.select().from(myAreas).where(eq(myAreas.status, "active"));

  // 미사용 팔레트 슬롯 확인 — 없으면 회색(MISC_HUE)으로 조용히 성공시키지 않고 거부한다(F-1).
  const usedHues = new Set(activeAreas.map((a: typeof myAreas.$inferSelect) => a.hue));
  const freeHue = AREA_PALETTE.find((h) => !usedHues.has(h));
  if (!freeHue) {
    return { ok: false, error: "색 자리 없음 — 기존 분야 반납(강등·병합) 먼저" };
  }

  // 상한 강제: 현재 활성(misc 제외) + 1 > TOP_CAP 이면 거부.
  const activeNonMisc = activeAreas.filter((a: typeof myAreas.$inferSelect) => a.slug !== "misc").length;
  if (activeNonMisc + 1 > TOP_CAP) {
    return { ok: false, error: `활성 Area 상한 ${TOP_CAP} 초과 — 병합 먼저` };
  }

  // position 말미: 현재 최대 + 1.
  const maxPosition = activeAreas.reduce(
    (m: number, a: typeof myAreas.$inferSelect) => Math.max(m, a.position),
    -1,
  );

  // slug 충돌 방지: 지배 slug 접두 + 필요 시 숫자 접미.
  const allAreas = await db.select({ slug: myAreas.slug }).from(myAreas);
  const existingSlugs = new Set(allAreas.map((a: { slug: string }) => a.slug));
  let slug = slugify(dominantName, payload.areaSlug + "-split");
  if (existingSlugs.has(slug)) {
    let n = 2;
    while (existingSlugs.has(`${slug}-${n}`)) n++;
    slug = `${slug}-${n}`;
  }

  const [created] = await db
    .insert(myAreas)
    .values({ slug, name: dominantName, hue: freeHue, position: maxPosition + 1, status: "active" })
    .returning();

  // 지배 태스크군 재배치 — source 보존(기존 행의 source를 읽어 그대로 유지).
  for (const taskId of splitTaskIds) {
    const [existing] = await db.select().from(taskAreaMap).where(eq(taskAreaMap.taskId, taskId));
    if (!existing) continue; // 매핑 없는 태스크는 건너뜀(방어)
    await db
      .update(taskAreaMap)
      .set({ myAreaId: created.id }) // source는 건드리지 않는다
      .where(eq(taskAreaMap.taskId, taskId));
  }

  await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, proposalId));
  return { ok: true, areaId: created.id };
}

/**
 * executeMerge — merge_proposal 승인 실행.
 *  payload: { areaSlug, areaId, neighborSlug }
 *  - 위축 Area의 taskAreaMap 전부를 이웃 Area로 재배치(source 불변).
 *  - 위축 Area status='merged'.
 *  - 멱등: 이미 merged면 no-op(제안만 approved로).
 */
export async function executeMerge(db: Db, proposalId: string): Promise<EvolutionResult> {
  const [prop] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, proposalId));
  if (!prop || prop.kind !== "merge_proposal") return { ok: false, error: "merge 제안 없음" };

  const payload = prop.payload as { areaSlug: string; areaId: string; neighborSlug?: string | null };
  if (!payload.neighborSlug) return { ok: false, error: "병합 대상 이웃이 없음" };

  const [shrinking] = await db.select().from(myAreas).where(eq(myAreas.id, payload.areaId));
  if (!shrinking) return { ok: false, error: "위축 Area 없음" };

  const [neighbor] = await db.select().from(myAreas).where(eq(myAreas.slug, payload.neighborSlug));
  if (!neighbor) return { ok: false, error: "이웃 Area 없음" };

  // 멱등: 이미 merged면 재배치 생략(제안만 approved 처리하고 종료).
  if (shrinking.status !== "merged") {
    // 위축 Area의 taskAreaMap 전부를 이웃으로 — source 불변.
    await db
      .update(taskAreaMap)
      .set({ myAreaId: neighbor.id })
      .where(eq(taskAreaMap.myAreaId, shrinking.id));
    await db.update(myAreas).set({ status: "merged" }).where(eq(myAreas.id, shrinking.id));
  }

  if (prop.status === "pending") {
    await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, proposalId));
  }
  return { ok: true, areaId: neighbor.id };
}
