import { asc, desc, eq, sql } from "drizzle-orm";
import {
  paperTasks,
  tasks,
  paperMethods,
  methods,
  paperRepos,
  paperArtifacts,
  paperBenchmarks,
  benchmarks,
  paperInstitutions,
  institutions,
  paperAuthors,
  authors,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadInstitutionContext, type InstitutionRow } from "@/institutions/rebuild";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { RESIDUAL_HUE } from "@/anchors/palette";
import type { AnchorKind } from "@/anchors/vocab";

// 허브 헤더·개요 자원 블록 데이터 (E-3 §3). 논문 1편 스코프라 단순 select — N+1 없이 편당 소수 쿼리 + 앵커 로더 1회.
// 색은 앵커 position 팔레트 — 새 색 발명 금지. 논문 칩 = 그 논문의 앵커(잔여면 칩 없음 — A3). 태스크 칩 색 = 그 태스크가
// **앵커 자신**일 때만 앵커 색(교차 표지 재료), 아니면 잔여 회색(RESIDUAL_HUE).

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
  hue: string; // 이 태스크가 앵커 자신이면 그 앵커 색, 아니면 잔여 회색
  anchorId: string | null; // 이 태스크가 앵커 자신일 때 그 앵커 id(교차 판별 — R17 키) — 아니면 null
  anchorName: string | null;
};

export type PaperArea = { anchorId: string; kind: AnchorKind; name: string; slug: string; hue: string };

export type PaperConceptChip = { methodId: string; slug: string; name: string };

export type PaperBenchmarkChip = { benchmarkId: string; slug: string; name: string };

/** 칩을 눌러 펼치는 저자 한 줄 — 무엇이 이 칩을 세웠는지(note = 출처 원문)와, 다르면 지금 소속(now = 저자 검증이 찾은 현 소속). */
export type PaperInstitutionAuthor = {
  id: string; slug: string; name: string; source: "s2_profile" | "printed"; note: string; now: string | null;
  /** 근거가 논문 첫 쪽일 때, S2 프로필 소속이 다른 기관이면 그 원문(어긋남을 숨기지 않는다). */
  profile?: string | null;
};

/** 펼친 칸의 "지금" 줄 — 저자 검증이 찾은 현 소속과 그 확인 달. S2 프로필 값은 날짜가 없어 "지금"이라 부르지 않는다. */
export function nowLine(current: string, checkedAt: Date | null): string {
  const ym = checkedAt ? `${checkedAt.getFullYear()}-${String(checkedAt.getMonth() + 1).padStart(2, "0")}` : null;
  return ym ? `지금 ${current} · ${ym} 확인` : `지금 ${current}`;
}

/** 기관 칩(기관 후속 ①) — key = institutionId. title은 여기서 조립한다. authors = 이 논문에서 그 기관으로 접힌 저자(재구축 ①과 같은 규칙). */
export type PaperInstitutionChip = {
  key: string; slug: string; name: string; title: string; authorCount: number; authors: PaperInstitutionAuthor[];
  /** 펼친 칸에 저자 줄이 없을 때 그 까닭 한 마디(서재에 적어 둔 기관 값 · 저자별 표시 없는 소속). */
  emptyNote?: string | null;
};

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
  // 논문 1편당 앵커 1개(서재·지도와 같은 로더 — 벡터 유사도 1순위). 잔여(문턱 미달·벡터 없음)면 null.
  paperArea: PaperArea | null;
  conceptChips: PaperConceptChip[];
  benchmarkChips: PaperBenchmarkChip[]; // 벤치마크 플랜 Task 6 — 개념 칩과 동형(레인만 추가)
  institutions: PaperInstitutionChip[]; // 기관 후속 ① — 4번째 레인(props 한 벌)
  officialRepos: PaperRepoRow[];
  communityRepos: PaperRepoRow[];
  artifacts: PaperArtifactRow[];
};

/** 논문 1편의 허브 헤더·개요 자원 데이터 일괄 조회. */
export async function loadPaperHubData(db: Db, paperId: string): Promise<PaperHubData> {
  // ── 태스크 칩: paperTasks → tasks(이름·slug). isPrimary 우선, 그다음 출처(cwc→…→note_auto), 그다음 이름 — 결정론. ──
  const ptRows = await db
    .select({
      taskId: paperTasks.taskId,
      isPrimary: paperTasks.isPrimary,
      source: paperTasks.source,
      slug: tasks.slug,
      name: tasks.name,
    })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .where(eq(paperTasks.paperId, paperId))
    .orderBy(desc(paperTasks.isPrimary), SOURCE_RANK_SQL(paperTasks.source), asc(tasks.name));
  // 앵커(로더 1회). 태스크 앵커는 tasks.slug가 유일하므로 kind='task' 안에서 slug로 짝짓는다(AnchorStat엔 entityId가 없다).
  const view = await loadPaperAnchors(db);
  const taskAnchorBySlug = new Map(view.anchors.filter((a) => a.kind === "task").map((a) => [a.slug, a] as const));
  const taskChips: PaperTaskChip[] = ptRows.map((r) => {
    const a = taskAnchorBySlug.get(r.slug);
    return {
      taskId: r.taskId,
      slug: r.slug,
      name: r.name,
      isPrimary: r.isPrimary,
      source: r.source,
      hue: a?.hue ?? RESIDUAL_HUE,
      anchorId: a?.id ?? null,
      anchorName: a?.name ?? null,
    };
  });
  // 논문 앵커(primary task와 무관 — 소속은 벡터 유사도). 잔여면 null(칩을 달지 않는다).
  const pa = paperAnchorOf(view, paperId);
  const stat = pa.anchorId ? view.anchors.find((a) => a.id === pa.anchorId) : undefined;
  const paperArea: PaperArea | null = stat
    ? { anchorId: stat.id, kind: stat.kind, name: stat.name, slug: stat.slug, hue: stat.hue }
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

  // ── 기관 칩: paperInstitutions → institutions. 흡수된 기관은 재구축(rebuild.ts)이 이미 흡수처로 적는다 —
  //    병합을 만드는 유일한 경로(승격 apply)가 같은 트랜잭션에서 재구축하므로 여기선 그대로 읽는다.
  //    via paper_org 링크도 포함(authorCount 0 — title은 "소속 저자 0명" 대신 링크 근거 "논문 소속(org)", 코디네이터 판정).
  //    소속 저자 수 내림 → 이름 오름 결정론. ──
  const piRows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
    .from(paperInstitutions)
    .innerJoin(institutions, eq(institutions.id, paperInstitutions.institutionId))
    .where(eq(paperInstitutions.paperId, paperId))
    .orderBy(desc(paperInstitutions.authorCount), asc(institutions.name));
  // 칩마다 그 기관으로 접힌 저자 — 재구축 ①과 같은 규칙(행 = 논문·저자, 같은 저자의 같은 기관은 표기가 여럿이어도 1회).
  //   note = 그 기관을 세운 S2 원문. 사용자 11-15 "호버의 소속 저자 n명보다 그 저자가 누구인지 눌렀을 때".
  const { insts, aliasMap } = piRows.length ? await loadInstitutionContext(db) : { insts: new Map<string, InstitutionRow>(), aliasMap: new Map<string, string>() };
  const topOf = (id: string): string => insts.get(id)?.parentId ?? id;
  const paRows = piRows.length
    ? await db
      .select({ id: authors.id, slug: authors.slug, name: authors.name, affiliations: paperAuthors.affiliations, currentAffiliation: authors.currentAffiliation, checkedAt: authors.identityCheckedAt })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(asc(paperAuthors.position))
    : [];
  const authorsByInst = new Map<string, PaperInstitutionAuthor[]>();
  for (const r of paRows) {
    const curId = r.currentAffiliation ? aliasMap.get(aliasKey(r.currentAffiliation)) : undefined;
    const seen = new Set<string>();
    for (const raw of r.affiliations) {
      const instId = aliasMap.get(aliasKey(raw));
      if (!instId || seen.has(instId)) continue;
      seen.add(instId);
      // 현 소속이 같은 기관(모기업 수준)으로 접히면 말하지 않는다 — 다를 때만 "지금".
      const now = r.currentAffiliation && !(curId && topOf(curId) === topOf(instId)) ? nowLine(r.currentAffiliation, r.checkedAt) : null;
      const list = authorsByInst.get(instId) ?? [];
      list.push({ id: r.id, slug: r.slug, name: r.name, source: "s2_profile", note: raw, now });
      authorsByInst.set(instId, list);
    }
  }
  const institutionChips: PaperInstitutionChip[] = piRows.map((r) => ({
    key: r.id,
    slug: r.slug,
    name: r.name,
    title: r.via === "paper_org" ? `${r.name} · 논문 소속(org)` : `${r.name} · 소속 저자 ${r.authorCount}명`,
    authorCount: r.authorCount,
    authors: authorsByInst.get(r.id) ?? [],
    emptyNote: r.via === "paper_org" ? "저자 줄이 아니라 서재에 적어 둔 기관 값으로 붙었습니다" : null,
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
    institutions: institutionChips,
    officialRepos,
    communityRepos,
    artifacts: artifactRows,
  };
}
