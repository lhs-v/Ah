/**
 * E-3 §1.10 — 내 Area 진화 레이어
 *
 * 시드 룰: 순수 함수 seedRuleArea (name+slug 소문자 매칭, 첫 매치 승).
 * DB 함수: seedMyAreas, paperMyArea, proposeForPaper, approveUnclassifiedPaper, reproposeAllPending.
 * (mapAllTasks·evolutionProposals·proposeTasksForUnclassified는 인박스 여정 사이클 §6.1에서 폐지 —
 *  생산·표시를 함께 끊었다. 표·소비자는 무접촉이고 논문 단건 proposeForPaper는 남는다.)
 *
 * 색 원칙: 새 색 발명 금지 — LANE_HUE 팔레트(6색)를 슬러그별 재매핑 + misc=회색.
 */

import { eq, inArray, and, sql, notInArray, desc } from "drizzle-orm";
import { myAreas, taskAreaMap, classifyInbox, tasks, paperTasks, papers, methods, paperMethods } from "@/db/schema";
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

// LANE_HUE 팔레트(위 HUE와 동기화 — 새 색 발명 금지).
// export 이유(G-1): "Area 색과 충돌 금지" 계약 테스트가 MY_AREA_SEED와 함께 이 배열도 순회해야 한다
// (한쪽만 검사하면 다른 쪽이 고명도 슬롯을 얻을 때 구멍).
// 분화 실행기는 폐지됐고 이 배열은 색 충돌 계약 테스트의 재료로 남는다(인박스 여정 §6.1 · D-T4-2 —
// 구 거처 classify/evolution.ts가 사라지며 팔레트 소유자인 이 파일로 선언만 옮겼다. 값은 무변).
export const AREA_PALETTE = [
  "#6f9dff", // lm (G-2b: --link 충돌 해소 — 위 HUE와 동기화)
  "#5ecb8a", // vision
  "#f2994a", // generative
  "#b07cff", // rl-agents
  "#e07aa8", // multimodal·audio
  "#8a9bb5", // foundations
] as const;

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
 * 단건 논문에 대해 unclassified_paper 인박스 제안 (업로드 파이프라인 cwc 스텝 · 여정 분류 카드).
 * 전체 스캔 없이 해당 논문만 처리한다(구 코퍼스 일괄판 proposeTasksForUnclassified는 §6.1에서 폐지 —
 * 남은 것은 이 단건판뿐이다).
 * 멱등: 동일 paperId가 이미 인박스에 있으면 no-op(status 무관 — 거절해 둔 후보를 되살리지 않는다).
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
