/**
 * E-3 §1.10 — 내 Area 진화 레이어
 *
 * 시드 룰: 순수 함수 seedRuleArea (name+slug 소문자 매칭, 첫 매치 승).
 * DB 함수: seedMyAreas, paperMyArea.
 * (mapAllTasks·evolutionProposals·proposeTasksForUnclassified는 인박스 여정 사이클 §6.1에서 폐지.
 *  남아 있던 후보 추정 일습(단건 제안·다수결·재계산·승인 헬퍼)도 2026-09-20 사용자 결정으로 폐지 —
 *  주 태스크는 CWC → 노트 연결 제안의 첫 태스크로 **자동 결정**되고, 메서드 다수결·fieldsOfStudy
 *  추정은 쓰지 않는다. classify_inbox의 kind 값은 과거 행을 위해 존치한다.)
 *
 * 색 원칙: 새 색 발명 금지 — LANE_HUE 팔레트(6색)를 슬러그별 재매핑 + misc=회색.
 */

import { eq, and } from "drizzle-orm";
import { myAreas, taskAreaMap, paperTasks } from "@/db/schema";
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
