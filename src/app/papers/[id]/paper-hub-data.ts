import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  paperTasks,
  tasks,
  paperMethods,
  methods,
  paperRepos,
  paperArtifacts,
  paperBenchmarks,
  benchmarks,
  paperAuthors,
  papers,
  PAPER_TIME_KINDS,
  type PrintedAffiliations,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { PRINTED_MIN_FIRST_PAGE, readOf } from "@/institutions/printed-shape";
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

/**
 * 논문에 적힌 소속을 읽은 상태(papers.printed_affiliations — 기관 스펙 §15.1) — 저자 블록(자리 줄 · §17.4)의 까닭 한 줄과 저자 목록 어긋남 줄의
 * 재료(말은 institutions/position-words.ts READING_STATE_TEXT · mismatchText — §17.1).
 * read = 논문 당시 소속을 하나라도 읽음 · noInfo = 읽었는데 첫 쪽에 논문 당시 소속이 없다(now_at 각주만이어도) · failed = 읽기 실패 기록 ·
 * 아직 안 읽음(null)은 셋으로 가른다 — noFirstPage = 첫 쪽 글이 없거나 PRINTED_MIN_FIRST_PAGE보다 짧다(소속 읽기 잡이 읽지 않는다) ·
 * rereading = 저자 행에 소속이 남아 있다(저자 목록이 바뀌어 읽기 원본이 비워졌고 저자 줄은 지난 값 — 잡이 다시 읽는다) · unread = 그 밖.
 * unassigned = 첫 쪽에 이름은 있는데 소속을 못 찾은 저자 수.
 * authorListMatches = 첫 쪽 저자와 서재 저자 목록이 같은 사람들인가(null = 읽지 않음·실패·첫 쪽에 저자 이름 없음).
 * s2Pending = S2를 다시 받기로 해 두었다(s2_id가 있고 s2_fetched_at이 비었다 — 어긋남을 읽은 잡이 비운다, §15.3).
 */
export type PaperPrinted = {
  state: "unread" | "read" | "noInfo" | "failed" | "noFirstPage" | "rereading";
  unassigned: number;
  authorListMatches: boolean | null;
  s2Pending: boolean;
};

/** 읽기 원본 + 그 논문의 사실 셋 → 상태(순수). 원본이 있으면 첫 쪽 길이와 무관하게 그 원본을 말한다. 첫 쪽이 없는데 저자 행에 소속이
 *  남은 드문 경우는 noFirstPage — 잡이 읽지 않으니 "다시 읽는 중"이라 말하지 않는다. */
export function printedState(
  v: PrintedAffiliations | null,
  facts: { firstPageLength: number | null; authorsWithAffiliations: number; s2Pending: boolean },
): PaperPrinted {
  const base = { unassigned: 0, authorListMatches: null, s2Pending: facts.s2Pending };
  const read = readOf(v);
  if (read) {
    const hasPaperTime = read.hasInfo && read.institutions.some((i) => PAPER_TIME_KINDS.includes(i.kind));
    return { ...base, state: hasPaperTime ? "read" : "noInfo", unassigned: new Set(read.unassigned).size, authorListMatches: read.authorListMatches };
  }
  if (v != null) return { ...base, state: "failed" };
  if ((facts.firstPageLength ?? 0) < PRINTED_MIN_FIRST_PAGE) return { ...base, state: "noFirstPage" };
  return { ...base, state: facts.authorsWithAffiliations > 0 ? "rereading" : "unread" };
}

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
  printed: PaperPrinted; // 기관 스펙 §15 — 논문에 적힌 소속을 읽은 상태(저자 블록의 까닭 한 줄 — institutions/position-view.ts)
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

  // ── 논문에 적힌 소속을 읽은 상태(기관 스펙 §15.1) — 저자 블록(자리 줄 — institutions/position-view.ts)이 소속을 못 보일 때의 까닭 한 줄과
  //    저자 목록 어긋남 줄의 재료. 저자·기관 짝은 자리 한 벌이 세운다(§16.6 — 여기서 저자 칸을 다시 접지 않는다). 첫 쪽 글은 길이만
  //    (소속 읽기 잡의 대상 술어와 같은 length — 글 자체는 싣지 않는다).
  const [printedRow] = await db
    .select({ v: papers.printedAffiliations, firstPageLength: sql<number | null>`length(${papers.firstPage})`, s2Id: papers.s2Id, s2FetchedAt: papers.s2FetchedAt })
    .from(papers)
    .where(eq(papers.id, paperId));
  const printedRaw = printedRow?.v ?? null;
  // 안 읽은 논문만: 저자 행에 소속이 남았나(저자 목록이 바뀌어 읽기 원본이 비워진 뒤의 지난 첫 쪽 값 — rereading).
  const [leftover] = printedRaw == null
    ? await db.select({ n: sql<number>`count(*)::int` }).from(paperAuthors)
      .where(and(eq(paperAuthors.paperId, paperId), sql`jsonb_array_length(${paperAuthors.affiliations}) > 0`))
    : [];
  const printed = printedState(printedRaw, {
    firstPageLength: printedRow?.firstPageLength == null ? null : Number(printedRow.firstPageLength),
    authorsWithAffiliations: Number(leftover?.n ?? 0),
    s2Pending: printedRow?.s2Id != null && printedRow.s2FetchedAt == null,
  });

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
    printed,
    officialRepos,
    communityRepos,
    artifacts: artifactRows,
  };
}
