/**
 * E-3 §1.10 — 내 Area 진화 레이어
 *
 * 시드 룰: 순수 함수 seedRuleArea (name+slug 소문자 매칭, 첫 매치 승).
 * DB 함수: seedMyAreas, mapAllTasks, paperMyArea, evolutionProposals, proposeTasksForUnclassified.
 *
 * 색 원칙: 새 색 발명 금지 — LANE_HUE 팔레트(6색)를 슬러그별 재매핑 + misc=회색.
 */

import { eq, inArray, and, sql, notInArray, desc } from "drizzle-orm";
import { myAreas, taskAreaMap, classifyInbox, tasks, paperTasks, papers, methods, paperMethods } from "@/db/schema";
import { areaFromCwcArea } from "@/classify/area-bridge";
import type { TestDb } from "../../tests/helpers/db";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "@/db/schema";

// 로컬 Db 타입 — PGlite(테스트)와 node-postgres(운영) 양쪽 호환
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

// ── 확정 색 팔레트 (LANE_HUE 재사용 — view3.ts 와 동기화) ──────────────
// 기존 6색: NLP·LLM=#6f9dff, Vision=#5ecb8a, Generative=#f2994a, RL·Agent=#b07cff,
//           Multimodal·Audio=#e07aa8, Architecture=#8a9bb5, 기타=#6b7280
const HUE = {
  lm:          "#6f9dff",   // NLP·LLM 재사용(G-2b: 구 #5b8cff=--link 충돌 해소 — view3.ts LANE_HUE와 동기화)
  vision:      "#5ecb8a",   // Vision 재사용
  generative:  "#f2994a",   // Generative 재사용
  "rl-agents": "#b07cff",   // RL·Agent 재사용
  multimodal:  "#e07aa8",   // Multimodal·Audio 재사용
  audio:       "#e07aa8",   // Multimodal·Audio 공유 (6색 내 재사용)
  foundations: "#8a9bb5",   // Architecture 재사용
  misc:        "#6b7280",   // 기타(회색) — 새 색 발명 없음
} as const;

/**
 * 미분류 폴백 Area 단일 원천 (G-1).
 * "primary task 없음 / taskAreaMap 미매핑" 논문이 떨어지는 자리 — 지도(query2)가 이 색으로 칠하고
 * 통계 도넛(map-stats)이 이 이름으로 센다. 폴백 규칙이 두 곳에서 따로 선언되면 둘이 갈라진다.
 */
export const MISC_AREA = { slug: "misc", name: "기타", hue: HUE.misc } as const;

/** 8종 내 Area 시드 상수 (순서=초기 지도 섹터 순서) */
export const MY_AREA_SEED = [
  { slug: "rl-agents",    name: "RL/에이전트",    hue: HUE["rl-agents"],   position: 0 },
  { slug: "multimodal",   name: "멀티모달",        hue: HUE.multimodal,     position: 1 },
  { slug: "generative",   name: "생성모델",        hue: HUE.generative,     position: 2 },
  { slug: "audio",        name: "음성",            hue: HUE.audio,          position: 3 },
  { slug: "vision",       name: "비전",            hue: HUE.vision,         position: 4 },
  { slug: "lm",           name: "언어모델",        hue: HUE.lm,             position: 5 },
  { slug: "foundations",  name: "기반",            hue: HUE.foundations,    position: 6 },
  // misc는 MISC_AREA에서 파생 — 여기서 slug·name을 다시 적으면 DB misc 행(매핑된 논문이 읽는 이름)과
  //   폴백 리터럴(미매핑 논문이 받는 이름)이 갈라져 같은 도넛에 버킷이 둘 생긴다(G-1 결함의 재발 경로).
  { ...MISC_AREA, position: 7 },
] as const;

// ── 시드 룰 키워드 (소문자 매칭, 첫 매치 승 — 순서 중요) ─────────────────
// 순서: 1=rl-agents · 2=multimodal · 3=generative · 4=audio · 5=vision · 6=lm · 7=foundations · 8=misc
const SEED_RULES: { slug: string; pattern: RegExp }[] = [
  { slug: "rl-agents",   pattern: /reinforcement|agent|robot|game|policy|control/ },
  { slug: "multimodal",  pattern: /multimodal|multi-modal|vision-language|vqa|visual question|captioning|grounding/ },
  { slug: "generative",  pattern: /generation|generative|diffusion|synthesis|gan|text-to-/ },
  { slug: "audio",       pattern: /speech|audio|voice|music|sound/ },
  { slug: "vision",      pattern: /image|video|visual|object|segmentation|detection|pose|depth|3d|ocr/ },
  { slug: "lm",          pattern: /language|text|question|translation|summari|nlp|reasoning|dialogue|entity|sentiment|retrieval|rag|code/ },
  { slug: "foundations", pattern: /optimization|regulariz|normaliz|architecture|attention|efficien|quantiz|pruning|distill|scaling|tokeniz/ },
];

/**
 * 태스크 이름·슬러그로 내 Area slug 결정 (순수 함수, 첫 매치 승).
 * misc = 어떤 룰도 매칭 안 될 때의 폴백.
 */
export function seedRuleArea(name: string, slug: string): string {
  const haystack = `${name} ${slug}`.toLowerCase();
  for (const rule of SEED_RULES) {
    if (rule.pattern.test(haystack)) return rule.slug;
  }
  return "misc";
}

/**
 * 내 Area 8종 멱등 upsert.
 * slug unique — 이미 있으면 name·hue·position·status 갱신.
 */
export async function seedMyAreas(db: Db): Promise<void> {
  for (const area of MY_AREA_SEED) {
    await db
      .insert(myAreas)
      .values({ ...area, status: "active" })
      .onConflictDoUpdate({
        target: myAreas.slug,
        set: { name: area.name, hue: area.hue, position: area.position, status: "active" },
      });
  }
}

/**
 * 전 태스크를 매핑한다. 우선순위(F-1 Task 2 — §5e "CWC=기본값 계층"과 정합):
 *  1. areaFromCwcArea(task.areaCwcId) — CWC 분류 사실. 있으면 source="cwc_area".
 *  2. 없으면(모호: General·Other·null) 기존 seedRuleArea(이름 regex) — 콜드스타트 폴백, source="seed".
 *  3. 그것도 misc면 taskAreaMap 대신 classifyInbox unmapped_task 행 (멱등: 동일 taskId 중복 금지).
 *
 * 가드레일: source가 manual·inbox인 기존 행은 절대 건드리지 않는다(사람 판단 보존).
 * source가 seed인 기존 행은 cwc_area 결정론이 있으면 승격한다(근거가 더 강하므로 —
 * myAreaId·source를 cwc_area 기준으로 갱신. Area가 이미 같아도 provenance는 정직하게 갱신).
 */
export async function mapAllTasks(db: Db): Promise<void> {
  const allTasks = await db.select().from(tasks);
  const allAreas = await db.select().from(myAreas);
  const areaBySlug = new Map<string, typeof myAreas.$inferSelect>(
    allAreas.map((a: typeof myAreas.$inferSelect) => [a.slug, a] as const),
  );

  // 이미 인박스에 있는 unmapped_task taskId 집합 (중복 방지)
  const existingInbox = await db
    .select()
    .from(classifyInbox)
    .where(eq(classifyInbox.kind, "unmapped_task"));
  const inboxedTaskIds = new Set(
    existingInbox.map((r: typeof classifyInbox.$inferSelect) =>
      (r.payload as { taskId: string }).taskId
    )
  );

  // 이미 taskAreaMap에 있는 행(taskId→{myAreaId, source}) — 중복 방지 + 승격 판단용.
  const existingMaps = await db.select().from(taskAreaMap);
  const mapByTaskId = new Map<string, typeof taskAreaMap.$inferSelect>(
    existingMaps.map((r: typeof taskAreaMap.$inferSelect) => [r.taskId, r] as const),
  );

  for (const task of allTasks) {
    const existing = mapByTaskId.get(task.id);
    const cwcSlug = areaFromCwcArea(task.areaCwcId);

    // ── 1순위: CWC 분류 사실(결정론) ──
    if (cwcSlug) {
      const area = areaBySlug.get(cwcSlug);
      if (area) {
        if (!existing) {
          await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "cwc_area" });
          mapByTaskId.set(task.id, { taskId: task.id, myAreaId: area.id, source: "cwc_area" });
        } else if (existing.source === "seed") {
          // 승격: seed(regex) → cwc_area(CWC 사실) — 근거가 더 강하다. manual·inbox는 손대지 않는다(가드레일).
          await db
            .update(taskAreaMap)
            .set({ myAreaId: area.id, source: "cwc_area" })
            .where(eq(taskAreaMap.taskId, task.id));
          mapByTaskId.set(task.id, { ...existing, myAreaId: area.id, source: "cwc_area" });
        }
        // existing.source가 manual·inbox·이미 cwc_area면 불변(가드레일 ③).
        continue;
      }
    }

    // ── 이미 매핑된 행(어떤 source든)은 여기서 더 손대지 않는다 ──
    if (existing) continue;

    // ── 2순위 폴백: 이름 regex(콜드스타트) ──
    const targetSlug = seedRuleArea(task.name ?? "", task.slug ?? "");

    if (targetSlug === "misc") {
      // misc: taskAreaMap 대신 인박스 (멱등)
      if (!inboxedTaskIds.has(task.id)) {
        await db.insert(classifyInbox).values({
          kind: "unmapped_task",
          payload: { taskId: task.id, taskName: task.name, taskSlug: task.slug },
          status: "pending",
        });
        inboxedTaskIds.add(task.id);
      }
    } else {
      const area = areaBySlug.get(targetSlug);
      if (!area) continue;
      await db.insert(taskAreaMap).values({ taskId: task.id, myAreaId: area.id, source: "seed" });
      mapByTaskId.set(task.id, { taskId: task.id, myAreaId: area.id, source: "seed" });
    }
  }

  // 정리: cwc_area 다리(또는 regex)로 방금(혹은 과거 실행에서 이미) 해소된 태스크가
  // classifyInbox에 pending unmapped_task로 낡게 남아있으면 approved 처리한다 — taskAreaMap은
  // 이미 있는데 인박스만 "미매핑"이라 우기는 불일치를 남기지 않는다(F-1 다리 메우기의 핵심 목적).
  // 여전히 misc(어느 쪽도 해소 못함)인 태스크는 mapByTaskId에 없으므로 손대지 않는다.
  for (const inboxRow of existingInbox) {
    if (inboxRow.status !== "pending") continue;
    const taskId = (inboxRow.payload as { taskId: string }).taskId;
    if (mapByTaskId.has(taskId)) {
      await db.update(classifyInbox).set({ status: "approved" }).where(eq(classifyInbox.id, inboxRow.id));
    }
  }
}

/**
 * 논문 → primary task → myArea 조회 유틸.
 * primary task가 없거나 taskAreaMap 없으면 null.
 */
export async function paperMyArea(
  db: Db,
  paperId: string
): Promise<typeof myAreas.$inferSelect | null> {
  // primary task 조회
  const ptRows = await db
    .select({ taskId: paperTasks.taskId })
    .from(paperTasks)
    .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));

  if (ptRows.length === 0) return null;

  const taskId = ptRows[0].taskId;
  const mapRows = await db
    .select({ myAreaId: taskAreaMap.myAreaId })
    .from(taskAreaMap)
    .where(eq(taskAreaMap.taskId, taskId));

  if (mapRows.length === 0) return null;

  const areaRows = await db
    .select()
    .from(myAreas)
    .where(eq(myAreas.id, mapRows[0].myAreaId));

  return areaRows[0] ?? null;
}

/**
 * 진화 제안 생성 (LLM 없음 — 제안만, 이름은 시드명 그대로).
 *
 * 규칙:
 * 1. 과밀: Area가 서재의 35%+ AND 12편+ → split_proposal
 * 2. 미매핑 3+ 동일 선두 키워드 → (이번 구현에서는 unmapped_task 기반으로 탐지, 향후 확장)
 * 3. 2편 이하 Area → merge_proposal (인접 매핑 룰 순서상 이웃 제안)
 *
 * 멱등: 동일 areaSlug의 pending 제안 중복 생성 금지.
 */
export async function evolutionProposals(db: Db): Promise<void> {
  // 이미 pending인 제안 수집 (중복 방지)
  const existingProposals = await db
    .select()
    .from(classifyInbox)
    .where(
      and(
        eq(classifyInbox.status, "pending"),
        // split_proposal 또는 merge_proposal
        sql`${classifyInbox.kind} IN ('split_proposal', 'merge_proposal')`
      )
    );
  const proposedKeys = new Set(
    existingProposals.map(
      (r: typeof classifyInbox.$inferSelect) =>
        `${r.kind}:${(r.payload as { areaSlug: string }).areaSlug}`
    )
  );

  // 모든 active area별 논문 수 집계 (paperTasks→tasks→taskAreaMap→myAreas)
  // 각 area의 primary paper 수를 센다
  const allAreas = await db.select().from(myAreas).where(eq(myAreas.status, "active"));

  // 전체 서재 논문 수 (uploaded 포함)
  const totalPapersResult = await db
    .select({ count: sql<number>`count(*)` })
    .from(paperTasks)
    .where(eq(paperTasks.isPrimary, true));
  const totalPapers = Number(totalPapersResult[0]?.count ?? 0);

  // Area별 논문 수
  const areaCounts: Map<string, { count: number; area: typeof myAreas.$inferSelect }> = new Map();
  for (const area of allAreas) {
    // taskAreaMap에서 이 area의 taskId들
    const taskIds = await db
      .select({ taskId: taskAreaMap.taskId })
      .from(taskAreaMap)
      .where(eq(taskAreaMap.myAreaId, area.id));

    if (taskIds.length === 0) {
      areaCounts.set(area.slug, { count: 0, area });
      continue;
    }

    const ids = taskIds.map((t: { taskId: string }) => t.taskId);
    const paperCount = await db
      .select({ count: sql<number>`count(distinct ${paperTasks.paperId})` })
      .from(paperTasks)
      .where(and(inArray(paperTasks.taskId, ids), eq(paperTasks.isPrimary, true)));

    areaCounts.set(area.slug, { count: Number(paperCount[0]?.count ?? 0), area });
  }

  // 규칙 1: 과밀 → split_proposal
  if (totalPapers > 0) {
    for (const [slug, { count, area }] of areaCounts) {
      const pct = count / totalPapers;
      if (pct >= 0.35 && count >= 12) {
        const key = `split_proposal:${slug}`;
        if (!proposedKeys.has(key)) {
          await db.insert(classifyInbox).values({
            kind: "split_proposal",
            payload: {
              areaSlug: slug,
              areaId: area.id,
              paperCount: count,
              totalPapers,
              pct: Math.round(pct * 1000) / 10,
              reason: `${slug} area has ${count}/${totalPapers} papers (${Math.round(pct * 100)}% ≥ 35% AND ≥ 12)`,
            },
            status: "pending",
          });
          proposedKeys.add(key);
        }
      }
    }
  }

  // 규칙 3: 2편 이하 → merge_proposal
  // misc는 인박스 수집이므로 merge 제안 대상 제외
  for (const [slug, { count, area }] of areaCounts) {
    if (slug === "misc") continue;
    if (count <= 2) {
      const key = `merge_proposal:${slug}`;
      if (!proposedKeys.has(key)) {
        // 인접 이웃: MY_AREA_SEED 순서상 이전/다음 (misc 제외)
        const seedOrder = MY_AREA_SEED.map((a) => a.slug).filter((s) => s !== "misc");
        const idx = seedOrder.indexOf(slug as typeof seedOrder[number]);
        const neighborSlug = idx > 0 ? seedOrder[idx - 1] : seedOrder[idx + 1] ?? null;

        await db.insert(classifyInbox).values({
          kind: "merge_proposal",
          payload: {
            areaSlug: slug,
            areaId: area.id,
            paperCount: count,
            neighborSlug,
            reason: `${slug} area has only ${count} papers (≤ 2), suggest merge with ${neighborSlug}`,
          },
          status: "pending",
        });
        proposedKeys.add(key);
      }
    }
  }
}

/**
 * Fix 1: unclassified_paper 승인 헬퍼.
 * candidateTaskId가 tasks에 실존하는지 검증 — 없으면 {ok:false, error:'태스크 없음'} 반환.
 * unmapped_task의 myAreaId 400 가드와 대칭.
 */
export async function approveUnclassifiedPaper(
  db: Db,
  inboxId: string,
  candidateTaskId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (candidateTaskId) {
    const taskRows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(eq(tasks.id, candidateTaskId));
    if (taskRows.length === 0) {
      return { ok: false, error: "태스크 없음" };
    }

    // paperId 조회
    const inboxRows = await db
      .select()
      .from(classifyInbox)
      .where(eq(classifyInbox.id, inboxId));
    if (inboxRows.length === 0) return { ok: false, error: "인박스 행 없음" };
    const payload = inboxRows[0].payload as { paperId: string };

    const existingPrimary = await db
      .select()
      .from(paperTasks)
      .where(and(eq(paperTasks.paperId, payload.paperId), eq(paperTasks.isPrimary, true)));

    await db
      .insert(paperTasks)
      .values({
        paperId: payload.paperId,
        taskId: candidateTaskId,
        isPrimary: existingPrimary.length === 0,
        source: "manual",
      })
      .onConflictDoNothing();
  }

  await db
    .update(classifyInbox)
    .set({ status: "approved" })
    .where(eq(classifyInbox.id, inboxId));

  return { ok: true };
}

/**
 * Fix 4: 메서드 공유 코퍼스 논문들의 primary task 다수결.
 * methodIds: 대상 논문의 methodId 배열.
 * 반환: 다수결 승자 taskId (동률 → 전체 서재 논문 수 최다), 없으면 null.
 */
export async function majorityTaskForMethods(
  db: Db,
  methodIds: string[],
): Promise<{ taskId: string } | null> {
  if (methodIds.length === 0) return null;

  // 이 메서드들을 사용하는 코퍼스 논문의 paperIds
  const pmRows = await db
    .select({ paperId: paperMethods.paperId })
    .from(paperMethods)
    .where(inArray(paperMethods.methodId, methodIds));

  if (pmRows.length === 0) return null;

  const corpusPaperIds: string[] = [...new Set((pmRows as { paperId: string }[]).map((r) => r.paperId))];

  // 그 논문들의 primary task 집계 (다수결)
  const ptRows = await db
    .select({ taskId: paperTasks.taskId })
    .from(paperTasks)
    .where(and(inArray(paperTasks.paperId, corpusPaperIds), eq(paperTasks.isPrimary, true)));

  if (ptRows.length === 0) return null;

  // 태스크별 빈도 집계
  const freq = new Map<string, number>();
  for (const r of ptRows as { taskId: string }[]) {
    freq.set(r.taskId, (freq.get(r.taskId) ?? 0) + 1);
  }

  // 최빈값 결정 (동률 → 전체 서재 논문 수 최다)
  const maxCount = Math.max(...freq.values());
  const tied = [...freq.entries()].filter(([, c]) => c === maxCount).map(([id]) => id);

  if (tied.length === 1) return { taskId: tied[0] };

  // 동률 해소: 전체 서재 논문 수 (isPrimary=true) 최다 태스크
  let bestTaskId = tied[0];
  let bestLibCount = 0;
  for (const taskId of tied) {
    const libRows = await db
      .select({ cnt: sql<number>`count(*)` })
      .from(paperTasks)
      .where(and(eq(paperTasks.taskId, taskId), eq(paperTasks.isPrimary, true)));
    const cnt = Number(libRows[0]?.cnt ?? 0);
    if (cnt > bestLibCount) {
      bestLibCount = cnt;
      bestTaskId = taskId;
    }
  }
  return { taskId: bestTaskId };
}

/**
 * Fix 4: areaCwcId 경로 폴백 개선 — 해당 Area 태스크 중 서재 논문 수 최다 선택.
 */
async function bestTaskForArea(db: Db, myAreaId: string): Promise<string | null> {
  const taskMapRows = await db
    .select({ taskId: taskAreaMap.taskId })
    .from(taskAreaMap)
    .where(eq(taskAreaMap.myAreaId, myAreaId));
  if (taskMapRows.length === 0) return null;

  const taskIds = taskMapRows.map((r: { taskId: string }) => r.taskId);
  // 각 태스크별 서재 논문 수 계산
  let bestTaskId = taskIds[0];
  let bestCount = 0;
  for (const taskId of taskIds) {
    const cntRows = await db
      .select({ cnt: sql<number>`count(*)` })
      .from(paperTasks)
      .where(and(eq(paperTasks.taskId, taskId), eq(paperTasks.isPrimary, true)));
    const cnt = Number(cntRows[0]?.cnt ?? 0);
    if (cnt > bestCount) {
      bestCount = cnt;
      bestTaskId = taskId;
    }
  }
  return bestTaskId;
}

/**
 * 단건 논문에 대해 unclassified_paper 인박스 제안 (업로드 파이프라인 cwc 스텝용).
 * proposeTasksForUnclassified의 단건 스코프 버전 — 전체 스캔 없이 해당 논문만 처리.
 * 멱등: 동일 paperId가 이미 인박스에 있으면 no-op.
 *
 * Fix 4: 1순위 = 메서드 공유 논문 primary task 다수결 → 2순위 = areaCwcId → 3순위 = fieldsOfStudy.
 */
export async function proposeForPaper(db: Db, paperId: string): Promise<void> {
  // 이미 인박스에 있으면 no-op
  const existing = await db
    .select()
    .from(classifyInbox)
    .where(
      and(
        eq(classifyInbox.kind, "unclassified_paper"),
        sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
      ),
    );
  if (existing.length > 0) return;

  const paperRows = await db.select().from(papers).where(eq(papers.id, paperId));
  if (paperRows.length === 0) return;
  const paper = paperRows[0];

  let candidateTaskSlug: string | null = null;
  let candidateTaskId: string | null = null;

  // paperMethods 조회
  const methodRows = await db
    .select({ methodId: paperMethods.methodId })
    .from(paperMethods)
    .where(eq(paperMethods.paperId, paperId));

  if (methodRows.length > 0) {
    const methodIds = methodRows.map((r: { methodId: string }) => r.methodId);

    // ── 1순위: 메서드 공유 논문 primary task 다수결 ──
    const majority = await majorityTaskForMethods(db, methodIds);
    if (majority) {
      candidateTaskId = majority.taskId;
      const taskRow = await db.select({ slug: tasks.slug }).from(tasks).where(eq(tasks.id, candidateTaskId));
      candidateTaskSlug = taskRow[0]?.slug ?? null;
    }

    // ── 2순위 폴백: areaCwcId → Area → 서재 논문 수 최다 태스크 ──
    if (!candidateTaskId) {
      const methodAreaRows = await db
        .select({ areaCwcId: methods.areaCwcId })
        .from(methods)
        .where(inArray(methods.id, methodIds));

      const areaCwcIds = methodAreaRows
        .map((r: { areaCwcId: string | null }) => r.areaCwcId)
        .filter(Boolean) as string[];

      if (areaCwcIds.length > 0) {
        const taskRows = await db
          .select({ id: tasks.id, slug: tasks.slug, areaCwcId: tasks.areaCwcId })
          .from(tasks)
          .where(inArray(tasks.areaCwcId, areaCwcIds));

        if (taskRows.length > 0) {
          // 서재 논문 수 최다 태스크 선택
          let bestCount = -1;
          for (const t of taskRows as { id: string; slug: string }[]) {
            const cntRows = await db
              .select({ cnt: sql<number>`count(*)` })
              .from(paperTasks)
              .where(and(eq(paperTasks.taskId, t.id), eq(paperTasks.isPrimary, true)));
            const cnt = Number(cntRows[0]?.cnt ?? 0);
            if (cnt > bestCount) {
              bestCount = cnt;
              candidateTaskId = t.id;
              candidateTaskSlug = t.slug;
            }
          }
          // 전부 0이면 첫 번째 선택
          if (!candidateTaskId && taskRows.length > 0) {
            candidateTaskId = (taskRows[0] as { id: string }).id;
            candidateTaskSlug = (taskRows[0] as { slug: string }).slug;
          }
        }
      }
    }
  }

  // ── 3순위 폴백: fieldsOfStudy → seedRuleArea → Area → 서재 논문 수 최다 태스크 ──
  if (!candidateTaskSlug && paper.fieldsOfStudy && (paper.fieldsOfStudy as string[]).length > 0) {
    const fos = (paper.fieldsOfStudy as string[]).join(" ").toLowerCase();
    const areaSlug = seedRuleArea(fos, "");
    const areaRows = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
    if (areaRows.length > 0) {
      const tid = await bestTaskForArea(db, areaRows[0].id);
      if (tid) candidateTaskId = tid;
    }
  }

  await db.insert(classifyInbox).values({
    kind: "unclassified_paper",
    payload: {
      paperId: paper.id,
      title: paper.title,
      candidateTaskId,
      candidateTaskSlug,
      fieldsOfStudy: paper.fieldsOfStudy,
      signal: methodRows.length > 0 ? "paper_methods" : "fields_of_study",
    },
    status: "pending",
  });
}

/**
 * paperTasks가 없는 논문(미분류)에 대해 unclassified_paper 인박스 제안.
 * 신호: fieldsOfStudy (paper) + methods.areaCwcId (paperMethods) → 상위 1 태스크 후보.
 * 멱등: 동일 paperId 중복 금지.
 */
export async function proposeTasksForUnclassified(db: Db): Promise<void> {
  // 이미 인박스에 있는 unclassified_paper paperId 집합
  const existing = await db
    .select()
    .from(classifyInbox)
    .where(eq(classifyInbox.kind, "unclassified_paper"));
  const proposedPaperIds = new Set(
    existing.map(
      (r: typeof classifyInbox.$inferSelect) =>
        (r.payload as { paperId: string }).paperId
    )
  );

  // paperTasks에 등록된 paperId 집합
  const classifiedRows = await db
    .select({ paperId: paperTasks.paperId })
    .from(paperTasks);
  const classifiedPaperIds = new Set(classifiedRows.map((r: { paperId: string }) => r.paperId));

  // 전체 논문 목록
  const allPapers = await db.select().from(papers);

  for (const paper of allPapers) {
    // 이미 분류됐거나 인박스에 있으면 스킵
    if (classifiedPaperIds.has(paper.id)) continue;
    if (proposedPaperIds.has(paper.id)) continue;

    // 신호: fieldsOfStudy에서 가장 유사한 task 후보 탐색
    // paperMethods → methods.areaCwcId로 관련 task 후보 조회
    let candidateTaskSlug: string | null = null;
    let candidateTaskId: string | null = null;

    // paperMethods를 통한 areaCwcId 신호
    const methodRows = await db
      .select({ methodId: paperMethods.methodId })
      .from(paperMethods)
      .where(eq(paperMethods.paperId, paper.id));

    if (methodRows.length > 0) {
      const methodIds = methodRows.map((r: { methodId: string }) => r.methodId);

      // ── 1순위: 메서드 공유 논문 primary task 다수결 ──
      const majority = await majorityTaskForMethods(db, methodIds);
      if (majority) {
        candidateTaskId = majority.taskId;
        const taskRow = await db.select({ slug: tasks.slug }).from(tasks).where(eq(tasks.id, candidateTaskId));
        candidateTaskSlug = taskRow[0]?.slug ?? null;
      }

      // ── 2순위 폴백: areaCwcId → 서재 논문 수 최다 태스크 ──
      if (!candidateTaskId) {
        const methodAreaRows = await db
          .select({ areaCwcId: methods.areaCwcId })
          .from(methods)
          .where(inArray(methods.id, methodIds));

        const areaCwcIds = methodAreaRows
          .map((r: { areaCwcId: string | null }) => r.areaCwcId)
          .filter(Boolean) as string[];

        if (areaCwcIds.length > 0) {
          const taskRows = await db
            .select({ id: tasks.id, slug: tasks.slug })
            .from(tasks)
            .where(inArray(tasks.areaCwcId, areaCwcIds));

          if (taskRows.length > 0) {
            let bestCount = -1;
            for (const t of taskRows as { id: string; slug: string }[]) {
              const cntRows = await db
                .select({ cnt: sql<number>`count(*)` })
                .from(paperTasks)
                .where(and(eq(paperTasks.taskId, t.id), eq(paperTasks.isPrimary, true)));
              const cnt = Number(cntRows[0]?.cnt ?? 0);
              if (cnt > bestCount) {
                bestCount = cnt;
                candidateTaskId = t.id;
                candidateTaskSlug = t.slug;
              }
            }
            if (!candidateTaskId && taskRows.length > 0) {
              candidateTaskId = (taskRows[0] as { id: string }).id;
              candidateTaskSlug = (taskRows[0] as { slug: string }).slug;
            }
          }
        }
      }
    }

    // fieldsOfStudy 신호 (fallback — seedRuleArea 활용, 서재 논문 수 최다 태스크)
    if (!candidateTaskSlug && paper.fieldsOfStudy && (paper.fieldsOfStudy as string[]).length > 0) {
      const fos = (paper.fieldsOfStudy as string[]).join(" ").toLowerCase();
      const areaSlug = seedRuleArea(fos, "");
      const areaRows = await db
        .select()
        .from(myAreas)
        .where(eq(myAreas.slug, areaSlug));
      if (areaRows.length > 0) {
        const tid = await bestTaskForArea(db, areaRows[0].id);
        if (tid) candidateTaskId = tid;
      }
    }

    await db.insert(classifyInbox).values({
      kind: "unclassified_paper",
      payload: {
        paperId: paper.id,
        title: paper.title,
        candidateTaskId,
        candidateTaskSlug,
        fieldsOfStudy: paper.fieldsOfStudy,
        signal: methodRows.length > 0 ? "paper_methods" : "fields_of_study",
      },
      status: "pending",
    });
    proposedPaperIds.add(paper.id);
  }
}

/**
 * pending unclassified_paper 행들의 후보 재계산 (멱등 — 새 다수결 로직 적용).
 * /api/classify {reproposeAll:true} 에서 호출.
 * 반환: {updated: 갱신 수, sample: [{title, candidateTaskId}×3]}
 */
export async function reproposeAllPending(
  db: Db,
): Promise<{ updated: number; sample: { title: string | null; candidateTaskId: string | null }[] }> {
  const pendingRows = await db
    .select()
    .from(classifyInbox)
    .where(and(eq(classifyInbox.kind, "unclassified_paper"), eq(classifyInbox.status, "pending")));

  let updated = 0;
  const sample: { title: string | null; candidateTaskId: string | null }[] = [];

  for (const row of pendingRows) {
    const payload = row.payload as { paperId: string; title?: string; candidateTaskId?: string | null };

    // 이 논문의 메서드 조회
    const methodRows = await db
      .select({ methodId: paperMethods.methodId })
      .from(paperMethods)
      .where(eq(paperMethods.paperId, payload.paperId));

    let newCandidateTaskId: string | null = null;
    let newCandidateTaskSlug: string | null = null;

    if (methodRows.length > 0) {
      const methodIds = (methodRows as { methodId: string }[]).map((r) => r.methodId);

      // 1순위: 다수결
      const majority = await majorityTaskForMethods(db, methodIds);
      if (majority) {
        newCandidateTaskId = majority.taskId;
        const taskRow = await db.select({ slug: tasks.slug }).from(tasks).where(eq(tasks.id, newCandidateTaskId));
        newCandidateTaskSlug = taskRow[0]?.slug ?? null;
      }

      // 2순위: areaCwcId 폴백
      if (!newCandidateTaskId) {
        const methodAreaRows = await db
          .select({ areaCwcId: methods.areaCwcId })
          .from(methods)
          .where(inArray(methods.id, methodIds));
        const areaCwcIds = (methodAreaRows as { areaCwcId: string | null }[])
          .map((r) => r.areaCwcId)
          .filter(Boolean) as string[];
        if (areaCwcIds.length > 0) {
          const taskRows = await db
            .select({ id: tasks.id, slug: tasks.slug })
            .from(tasks)
            .where(inArray(tasks.areaCwcId, areaCwcIds));
          if (taskRows.length > 0) {
            let bestCount = -1;
            for (const t of taskRows as { id: string; slug: string }[]) {
              const cntRows = await db
                .select({ cnt: sql<number>`count(*)` })
                .from(paperTasks)
                .where(and(eq(paperTasks.taskId, t.id), eq(paperTasks.isPrimary, true)));
              const cnt = Number(cntRows[0]?.cnt ?? 0);
              if (cnt > bestCount) {
                bestCount = cnt;
                newCandidateTaskId = t.id;
                newCandidateTaskSlug = t.slug;
              }
            }
          }
        }
      }
    }

    // 3순위: fieldsOfStudy 폴백
    if (!newCandidateTaskId) {
      const paperRow = await db.select({ fieldsOfStudy: papers.fieldsOfStudy }).from(papers).where(eq(papers.id, payload.paperId));
      if (paperRow.length > 0 && (paperRow[0].fieldsOfStudy as string[]).length > 0) {
        const fos = (paperRow[0].fieldsOfStudy as string[]).join(" ").toLowerCase();
        const areaSlug = seedRuleArea(fos, "");
        const areaRows = await db.select().from(myAreas).where(eq(myAreas.slug, areaSlug));
        if (areaRows.length > 0) {
          const tid = await bestTaskForArea(db, areaRows[0].id);
          if (tid) newCandidateTaskId = tid;
        }
      }
    }

    // payload 갱신
    const newPayload = {
      ...payload,
      candidateTaskId: newCandidateTaskId,
      candidateTaskSlug: newCandidateTaskSlug,
    };
    await db
      .update(classifyInbox)
      .set({ payload: newPayload })
      .where(eq(classifyInbox.id, row.id));
    updated++;

    if (sample.length < 3) {
      // 태스크명 해소
      let candidateName: string | null = null;
      if (newCandidateTaskId) {
        const tRow = await db.select({ name: tasks.name }).from(tasks).where(eq(tasks.id, newCandidateTaskId));
        candidateName = tRow[0]?.name ?? null;
      }
      sample.push({ title: payload.title ?? null, candidateTaskId: candidateName });
    }
  }

  return { updated, sample };
}
