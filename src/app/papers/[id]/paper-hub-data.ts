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
} from "@/db/schema";
import type { Db } from "@/db/client";

// 허브 헤더·개요 자원 블록 데이터 (E-3 §3). 논문 1편 스코프라 단순 select — N+1 없이 편당 소수 쿼리.
// 색은 내 Area(myAreas.hue) — 새 색 발명 금지. 미매핑 태스크는 회색 폴백(칩 목록엔 매핑된 것만 노출).

const MISC_HUE = "#6b7280"; // 미매핑 태스크 색점(library MISC_AREA와 동일)

export type PaperTaskChip = {
  taskId: string;
  slug: string;
  name: string;
  isPrimary: boolean;
  hue: string; // 매핑된 내 Area hue, 없으면 회색
};

export type PaperConceptChip = { methodId: string; slug: string; name: string };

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
  conceptChips: PaperConceptChip[];
  officialRepos: PaperRepoRow[];
  communityRepos: PaperRepoRow[];
  artifacts: PaperArtifactRow[];
};

/** 논문 1편의 허브 헤더·개요 자원 데이터 일괄 조회. */
export async function loadPaperHubData(db: Db, paperId: string): Promise<PaperHubData> {
  // ── 태스크 칩: paperTasks → tasks(이름·slug) + taskAreaMap → myAreas(색). isPrimary 우선 정렬. ──
  const ptRows = await db
    .select({
      taskId: paperTasks.taskId,
      isPrimary: paperTasks.isPrimary,
      slug: tasks.slug,
      name: tasks.name,
      hue: myAreas.hue,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .leftJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .leftJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .where(eq(paperTasks.paperId, paperId))
    // isPrimary 첫 번째, 그다음 이름 순 — 결정론
    .orderBy(desc(paperTasks.isPrimary), asc(tasks.name));
  const taskChips: PaperTaskChip[] = ptRows.map((r) => ({
    taskId: r.taskId,
    slug: r.slug,
    name: r.name,
    isPrimary: r.isPrimary,
    hue: r.hue ?? MISC_HUE,
  }));

  // ── 개념 칩: paperMethods → methods. 이름 순(알파벳) 결정론, 최대 3개 표시. ──
  const pmRows = await db
    .select({ methodId: methods.id, slug: methods.slug, name: methods.name })
    .from(paperMethods)
    .innerJoin(methods, eq(methods.id, paperMethods.methodId))
    .where(eq(paperMethods.paperId, paperId))
    .orderBy(asc(methods.name))
    .limit(3);
  const conceptChips: PaperConceptChip[] = pmRows.map((r) => ({
    methodId: r.methodId,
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
    conceptChips,
    officialRepos,
    communityRepos,
    artifacts: artifactRows,
  };
}
