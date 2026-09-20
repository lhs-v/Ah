import { asc, desc, eq, sql } from "drizzle-orm";
import {
  paperTasks,
  tasks,
  taskAreaMap,
  myAreas,
  paperMethods,
  methods,
  paperRepos,
  paperArtifacts,
  paperBenchmarks,
  benchmarks,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { MISC_AREA } from "@/classify/my-areas";

// 허브 헤더·개요 자원 블록 데이터 (E-3 §3). 논문 1편 스코프라 단순 select — N+1 없이 편당 소수 쿼리.
// 색은 내 Area(myAreas.hue) — 새 색 발명 금지. 미매핑 태스크는 회색 폴백(칩 목록엔 매핑된 것만 노출).

// S-Task C2: MISC 폴백은 my-areas.ts MISC_AREA(팔레트 소유자)에서 파생 — 구 리터럴 사본
// ("library MISC_AREA와 동일" 주석 동기화) 제거. 색점(MISC_HUE)도 같은 원천의 hue.
const MISC_HUE = MISC_AREA.hue; // 미매핑 태스크 색점

// C-1④: task/concept/benchmark 출처 정렬 — cwc(수확) 우선, note_auto(비승인 자동 링크) 후순위,
// 그 사이(manual/mentions/note)는 동순위. 출처 뒤섞임으로 인한 비결정적 나열 방지.
// (paperBenchmarks.source도 같은 어휘 부분집합이라 같은 case 식이 맞다 — 벤치마크 플랜 Task 6.)
const SOURCE_RANK_SQL = (col: typeof paperTasks.source | typeof paperMethods.source | typeof paperBenchmarks.source) =>
  sql`case ${col} when 'cwc' then 0 when 'note_auto' then 2 else 1 end`;

export type PaperTaskChip = {
  taskId: string;
  slug: string;
  name: string;
  isPrimary: boolean;
  /** 링크 출처(cwc·note_auto·manual·note…) — 배지(primarySourceBadge)와 [빼기] 대상 판정의 재료. */
  source: string;
  hue: string; // 매핑된 내 Area hue, 없으면 회색
  areaName: string | null; // 매핑된 내 Area 이름(교차분야 판별용) — 미매핑이면 null
  areaSlug: string | null;
};

export type PaperArea = { name: string; slug: string; hue: string };

export type PaperConceptChip = { methodId: string; slug: string; name: string };

export type PaperBenchmarkChip = { benchmarkId: string; slug: string; name: string };

export type PaperRepoRow = {
  id: string;
  owner: string | null;
  name: string | null;
  url: string;
  stars: number | null;
  isOfficial: boolean;
};

export type PaperArtifactRow = {
  id: string;
  kind: string | null;
  hfId: string | null;
  url: string | null;
};

export type PaperHubData = {
  taskChips: PaperTaskChip[];
  // 논문 1편당 Area 1개(서재와 동일 원천 — primary task → taskAreaMap → myAreas). primary task
  // 자체가 없으면 null(그 외엔 서재처럼 항상 MISC_AREA로 폴백해 "미분류"를 감추지 않는다).
  paperArea: PaperArea | null;
  conceptChips: PaperConceptChip[];
  benchmarkChips: PaperBenchmarkChip[]; // 벤치마크 플랜 Task 6 — 개념 칩과 동형(레인만 추가)
  officialRepos: PaperRepoRow[];
  communityRepos: PaperRepoRow[];
  artifacts: PaperArtifactRow[];
};

/** 논문 1편의 허브 헤더·개요 자원 데이터 일괄 조회. */
export async function loadPaperHubData(db: Db, paperId: string): Promise<PaperHubData> {
  // ── 태스크 칩: paperTasks → tasks(이름·slug) + taskAreaMap → myAreas(색·이름). isPrimary 우선,
  //    그다음 출처(cwc→…→note_auto), 그다음 이름 — 결정론. areaName/areaSlug는 논문 Area와
  //    같은 조인 결과를 재사용해 파생(Step 아래 — 새 쿼리 추가 없음). ──
  const ptRows = await db
    .select({
      taskId: paperTasks.taskId,
      isPrimary: paperTasks.isPrimary,
      source: paperTasks.source,
      slug: tasks.slug,
      name: tasks.name,
      hue: myAreas.hue,
      areaName: myAreas.name,
      areaSlug: myAreas.slug,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .leftJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .leftJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(eq(paperTasks.paperId, paperId))
    .orderBy(desc(paperTasks.isPrimary), SOURCE_RANK_SQL(paperTasks.source), asc(tasks.name));
  const taskChips: PaperTaskChip[] = ptRows.map((r) => ({
    taskId: r.taskId,
    slug: r.slug,
    name: r.name,
    isPrimary: r.isPrimary,
    source: r.source,
    hue: r.hue ?? MISC_HUE,
    areaName: r.areaName ?? null,
    areaSlug: r.areaSlug ?? null,
  }));
  // 논문 Area = primary task 행의 Area(서재 areaOfPaper와 동일 원천). primary task 행이 아예
  // 없으면 null(paperTasks 없는 논문) — 있는데 미매핑이면 서재와 동형으로 MISC_AREA 폴백.
  const primaryRow = ptRows.find((r) => r.isPrimary);
  const paperArea: PaperArea | null = primaryRow
    ? {
        name: primaryRow.areaName ?? MISC_AREA.name,
        slug: primaryRow.areaSlug ?? MISC_AREA.slug,
        hue: primaryRow.hue ?? MISC_AREA.hue,
      }
    : null;

  // ── 개념 칩: paperMethods → methods. 출처(cwc→…→note_auto) → 이름 순 결정론. C-2: 전량 반환
  //    (limit 폐지 — 레인 구조로 wrap하므로 숨길 필요 없음). ──
  const pmRows = await db
    .select({ methodId: methods.id, slug: methods.slug, name: methods.name })
    .from(paperMethods)
    .innerJoin(methods, eq(methods.id, paperMethods.methodId))
    .where(eq(paperMethods.paperId, paperId))
    .orderBy(SOURCE_RANK_SQL(paperMethods.source), asc(methods.name));
  const conceptChips: PaperConceptChip[] = pmRows.map((r) => ({
    methodId: r.methodId,
    slug: r.slug,
    name: r.name,
  }));

  // ── 벤치마크 칩: paperBenchmarks → benchmarks. 개념 칩과 같은 결정론(출처 cwc→…→note_auto →
  //    이름 오름·전량). 벤치마크 플랜 Task 6 — 논문 허브 칩 레인의 세 번째 줄 재료. ──
  const pbRows = await db
    .select({ benchmarkId: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name })
    .from(paperBenchmarks)
    .innerJoin(benchmarks, eq(benchmarks.id, paperBenchmarks.benchmarkId))
    .where(eq(paperBenchmarks.paperId, paperId))
    .orderBy(SOURCE_RANK_SQL(paperBenchmarks.source), asc(benchmarks.name));
  const benchmarkChips: PaperBenchmarkChip[] = pbRows.map((r) => ({
    benchmarkId: r.benchmarkId,
    slug: r.slug,
    name: r.name,
  }));

  // ── 저장소: 공식(스타 내림) + 커뮤니티(스타 내림). 개요에서 공식 1행 + 커뮤니티 상위 2 접이식. ──
  const repoRows = await db
    .select({
      id: paperRepos.id,
      owner: paperRepos.owner,
      name: paperRepos.name,
      url: paperRepos.url,
      stars: paperRepos.stars,
      isOfficial: paperRepos.isOfficial,
    })
    .from(paperRepos)
    .where(eq(paperRepos.paperId, paperId))
    .orderBy(desc(paperRepos.isOfficial), sql`${paperRepos.stars} DESC NULLS LAST`);
  const officialRepos = repoRows.filter((r) => r.isOfficial);
  const communityRepos = repoRows.filter((r) => !r.isOfficial);

  // ── HF 아티팩트(모델·데이터셋). kind 순 → hfId 순 결정론. ──
  const artifactRows = await db
    .select({
      id: paperArtifacts.id,
      kind: paperArtifacts.kind,
      hfId: paperArtifacts.hfId,
      url: paperArtifacts.url,
    })
    .from(paperArtifacts)
    .where(eq(paperArtifacts.paperId, paperId))
    .orderBy(asc(paperArtifacts.kind), asc(paperArtifacts.hfId));

  return {
    taskChips,
    paperArea,
    conceptChips,
    benchmarkChips,
    officialRepos,
    communityRepos,
    artifacts: artifactRows,
  };
}
