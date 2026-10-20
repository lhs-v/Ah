import { eq, ne, isNull, and, isNotNull, inArray, max, sql as dsql } from "drizzle-orm";
import {
  papers, areas, tasks, methods, paperTasks, paperMethods, paperRepos, paperArtifacts, activityLog,
  benchmarks, paperBenchmarks, paperRankHistory,
} from "@/db/schema";
import { dueForPoint } from "./history-gap";
import type { Db } from "@/db/client";
import type { CwcArea, CwcTask, CwcMethod, CwcPaper, BenchEval } from "./cwc";
import { emitPaperEvent } from "@/events/paper-events";
import { pickFreeConceptSlug } from "@/notes/reserved-concept-slugs";

/** CWC 원천 설명의 변경 판정 입력 — 우리 층(entity_sections)은 여기 끼어들지 않는다. */
export type DescriptionChange = { before: string | null; after: string | null };

/**
 * upstream이 실제로 고친 설명 수. **첫 수확(이전 null)은 변경이 아니다** —
 * paper-events의 노이즈 게이트("신규 업로드의 첫 라벨은 뉴스가 아니다")와 같은 사상.
 * upstream이 설명을 지운 경우(after null)는 변경으로 센다.
 */
export function countDescriptionChanges(items: DescriptionChange[]): number {
  return items.filter((x) => x.before != null && x.before !== x.after).length;
}

/**
 * 재수확이 바꾼 원천 설명 수를 activity_log에 한 줄로 남긴다(새 테이블 없음).
 * 0건이면 남기지 않는다 — cwc 잡이 회차마다 "0건"을 쌓으면 로그가 소음이 된다.
 */
export async function logCwcDescriptionChanges(
  db: Db,
  counts: { methods: number; tasks: number },
): Promise<void> {
  const total = counts.methods + counts.tasks;
  if (total === 0) return;
  await db.insert(activityLog).values({
    action: "cwc_update",
    detail: `CWC 설명 변경 ${total}건(methods ${counts.methods}·tasks ${counts.tasks})`,
  });
}

/** cwcId→현재 description 맵. upsert 전에 찍어야 '이전 값'이 된다. */
async function priorTaskDescriptions(db: Db, cwcIds: string[]): Promise<Map<string, string | null>> {
  if (cwcIds.length === 0) return new Map();
  const rows = await db
    .select({ cwcId: tasks.cwcId, description: tasks.description })
    .from(tasks)
    .where(inArray(tasks.cwcId, cwcIds));
  return new Map(rows.filter((r) => r.cwcId != null).map((r) => [r.cwcId as string, r.description]));
}

async function priorMethodDescriptions(db: Db, cwcIds: string[]): Promise<Map<string, string | null>> {
  if (cwcIds.length === 0) return new Map();
  const rows = await db
    .select({ cwcId: methods.cwcId, description: methods.description })
    .from(methods)
    .where(inArray(methods.cwcId, cwcIds));
  return new Map(rows.filter((r) => r.cwcId != null).map((r) => [r.cwcId as string, r.description]));
}

/** Area>Task 스냅샷 동기화 — cwcId 기준 upsert, 삭제는 하지 않는다(참조 안정).
 * descriptionChanges = upstream이 고친 원천 설명 수(첫 수확 제외). */
export async function syncCwcTaxonomy(
  db: Db,
  fetchTaxonomy: () => Promise<{ areas: CwcArea[]; tasks: CwcTask[] }>,
): Promise<{ areas: number; tasks: number; descriptionChanges: number }> {
  const { areas: as, tasks: ts } = await fetchTaxonomy();
  const prior = await priorTaskDescriptions(db, ts.map((t) => t.cwcId));
  for (const a of as) {
    await db.insert(areas).values(a).onConflictDoUpdate({
      target: areas.cwcId,
      set: { name: a.name, description: a.description },
    });
  }
  for (const t of ts) {
    // 이 파일은 **entity_sections에 절대 쓰지 않는다** — 그게 우리 층이고, 재수확(cwc 잡)이
    // 우리가 쓴 설명을 조용히 지우는 것을 막는 것이 층 분리의 이유다. description은 CWC 원천의
    // 사본이라 덮어써도 된다(2026-08-04 층 분리 → 08-05 컬럼→절 이관).
    // 계약: tests/ingest/harvest-cwc.test.ts "재수확 불가침 계약 — entity_sections(우리 층)".
    await db.insert(tasks).values(t).onConflictDoUpdate({
      target: tasks.cwcId,
      set: {
        name: t.name, slug: t.slug, description: t.description, areaCwcId: t.areaCwcId,
        parentCwcId: t.parentCwcId, level: t.level, cwcPaperCount: t.cwcPaperCount,
      },
    });
  }
  const descriptionChanges = countDescriptionChanges(
    ts.map((t) => ({ before: prior.get(t.cwcId) ?? null, after: t.description })),
  );
  return { areas: as.length, tasks: ts.length, descriptionChanges };
}

/** CWC 메서드 214종 시드 — cwcId 기준 upsert(promoted는 cwcId null이라 불가침).
 * methods=총 upsert 수, descriptionChanges=upstream이 고친 원천 설명 수(첫 수확 제외). */
/** CWC 메서드 한 건의 lazy upsert — id를 돌려준다. 충돌 두 갈래를 가른다(2026-10-20 실사고: 노트가 자동으로 만든 개념 "Test Time Training"
 *  (slug test-time-training, cwc_id 없음)이 있는 상태에서 CWC가 같은 slug의 메서드를 내자 `on conflict (cwc_id)`가 slug 유니크 위반을 못 받아
 *  cwc 단계가 3회 실패했다):
 *   ① cwc_id가 같은 행 → 이름만 갱신.
 *   ② slug가 같은데 cwc_id가 **없는** 행(노트·사람이 만든 같은 개념) → 그 행을 **입양**(cwc_id를 붙인다 — slug 같음 = 정규화 이름 같음 = 같은 개념.
 *      이름·origin·절은 그대로 둔다 — 사람·노트가 쓴 것을 CWC가 덮지 않는다).
 *   ③ slug가 같은데 다른 cwc_id의 행 → 새 행을 `<slug>-cwc-<cwc_id>`로(결정적 — 재실행에 같은 값).
 *  시드(seedCwcMethods)와 논문 수확(harvestCwcPaper)이 같은 함수를 쓴다. */
export async function upsertCwcMethod(db: Db, m: { cwcId: string; name: string; slug: string }): Promise<string> {
  const slug = pickFreeConceptSlug(m.slug);
  const [byCwc] = await db.select({ id: methods.id }).from(methods).where(eq(methods.cwcId, m.cwcId));
  if (byCwc) {
    await db.update(methods).set({ name: m.name }).where(eq(methods.id, byCwc.id));
    return byCwc.id;
  }
  const [bySlug] = await db.select({ id: methods.id, cwcId: methods.cwcId }).from(methods).where(eq(methods.slug, slug));
  if (bySlug && bySlug.cwcId == null) {
    await db.update(methods).set({ cwcId: m.cwcId }).where(eq(methods.id, bySlug.id));
    return bySlug.id;
  }
  const finalSlug = bySlug ? `${slug}-cwc-${m.cwcId}` : slug;
  const [row] = await db.insert(methods)
    .values({ cwcId: m.cwcId, name: m.name, slug: finalSlug, origin: "cwc", status: "active" })
    .returning({ id: methods.id });
  return row.id;
}

export async function seedCwcMethods(
  db: Db,
  fetchPage: (page: number) => Promise<{ methods: CwcMethod[]; nextPage: number | null }>,
): Promise<{ methods: number; descriptionChanges: number }> {
  let page: number | null = 1;
  let total = 0;
  let descriptionChanges = 0;
  while (page != null) {
    const { methods: ms, nextPage } = await fetchPage(page);
    const prior = await priorMethodDescriptions(db, ms.map((m) => m.cwcId));
    descriptionChanges += countDescriptionChanges(
      ms.map((m) => ({ before: prior.get(m.cwcId) ?? null, after: m.description })),
    );
    for (const m of ms) {
      // upstream slug가 개념 예약어(/concepts/proposals 등 정적 경로)면 충돌 사다리로 비켜 둔다(reserved-concept-slugs.ts —
      // 결정적이라 재실행·논문 수확의 lazy upsert와 같은 값).
      // 위 syncCwcTaxonomy와 같은 계약 — 이 경로도 entity_sections를 건드리지 않는다.
      // 행 확보(cwc_id 일치 → 갱신 · slug 충돌은 입양/접미 — upsertCwcMethod) 뒤 CWC 서술 칸을 채운다(이름·slug는 upsertCwcMethod 몫).
      const id = await upsertCwcMethod(db, { cwcId: m.cwcId, name: m.name, slug: m.slug });
      await db.update(methods).set({
        fullName: m.fullName, description: m.description,
        areaCwcId: m.areaCwcId, introducedYear: m.introducedYear,
        sourcePaperArxivId: m.sourcePaperArxivId, codeSnippetUrl: m.codeSnippetUrl,
        imageUrl: m.imageUrl,
      }).where(eq(methods.id, id));
      total++;
    }
    page = nextPage;
  }
  return { methods: total, descriptionChanges };
}

/** benchmark_dataset 표기 → slug(소문자·비영숫자→대시·연속 대시 접기·앞뒤 대시 제거).
 * 지역 함수를 두는 근거: 이 저장소의 slugify는 모듈마다 자기 규칙의 지역 함수다 —
 * wiki/slug.ts의 것은 위키 전용(한글 등 유니코드 문자 보존·머리주석이 타 모듈 재사용을 금함).
 * 섞으면 슬러그 드리프트가 조용히 생긴다(wiki/slug.ts:3-6 주석). 여기 규칙은 개념 slug 관례(schema §benchmarks 주석). */
function benchmarkSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** papers.benchmark_dataset(리더보드 수확이 실어온 문자열)을 벤치마크 엔티티+링크로 승격 —
 * 결정론 시드(§6b — CWC는 외부 사실, seedCwcMethods 동형). slug conflict는 DoNothing:
 * 먼저 온 표기(name)·origin이 이기고, 특히 이미 promoted(사람 승인 출신)인 행을 cwc가 덮지
 * 않는다(seedCwcMethods의 "promoted는 cwcId null이라 불가침"과 같은 정신 — 여기선 slug가 열쇠).
 * 반환은 이번 실행이 보장한 총량(벤치마크 종수·링크 행수) — 멱등 재실행에도 같다. */
export async function seedCwcBenchmarks(db: Db): Promise<{ benchmarks: number; links: number }> {
  const rows = await db
    .select({ id: papers.id, dataset: papers.benchmarkDataset })
    .from(papers)
    .where(isNotNull(papers.benchmarkDataset));
  const idBySlug = new Map<string, string>();
  let links = 0;
  for (const r of rows) {
    const name = r.dataset?.trim();
    if (!name) continue; // 빈 문자열·공백뿐 — 데이터 없음
    const slug = benchmarkSlug(name);
    if (!slug) continue; // 특수문자뿐인 이름 — slug가 비면 unique 열쇠가 못 된다
    let benchmarkId = idBySlug.get(slug);
    if (benchmarkId == null) {
      await db.insert(benchmarks).values({ name, slug, origin: "cwc" }).onConflictDoNothing();
      const [b] = await db.select({ id: benchmarks.id }).from(benchmarks).where(eq(benchmarks.slug, slug));
      benchmarkId = b.id;
      idBySlug.set(slug, benchmarkId);
    }
    await db.insert(paperBenchmarks)
      .values({ paperId: r.id, benchmarkId, source: "cwc", quotes: null })
      .onConflictDoNothing();
    links++;
  }
  return { benchmarks: idBySlug.size, links };
}

export type CwcHarvestDeps = {
  paper: (arxivId: string) => Promise<CwcPaper | null>;
  /** 벤치 성적(07-17, 선택 — 미주입이면 벤치 수확 생략): 논문 evaluations + (dataset,task) 리더보드 총수. */
  evalsByPaper?: (cwcId: string) => Promise<BenchEval[]>;
  leaderboardCount?: (datasetId: string, taskId: string) => Promise<number | null>;
};
export type CwcHarvestReport = {
  done: number; skipped: number; failed: { id: string; error: string }[]; remaining: number;
};

/** 한 논문의 CWC 전량 재수확 — 멱등(전량 교체). 404=미등록 확정(완료로 기록).
 * cwcFetchedAt은 연결 저장까지 전부 성공한 뒤에만(S2 수확과 동일 원칙).
 * now = 순위 이력 점의 시각(테스트 주입용 — 생략하면 지금).
 * totals = (dataset|task) → 리더보드 총수 메모. 생략하면 이 호출 안에서만 유효한 새 메모다(인입 단건 경로). 배치(harvestCwcBatch)는
 *   회차 하나의 메모를 넘긴다 — 같은 (dataset, task)를 여러 논문이 갖는다(10-05 실측: 저장된 쌍 508개 중 고유 207개). */
export async function harvestCwcPaper(
  db: Db, deps: CwcHarvestDeps, paperId: string, now: Date = new Date(),
  totals: Map<string, number | null> = new Map(),
): Promise<void> {
  const [p] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!p?.arxivId) throw new Error("no arxivId");
  const meta = await deps.paper(p.arxivId);
  if (!meta) {
    // CWC에 없는 논문 — 정상 상태. cwc 연결을 비우고 완료로 기록해 재수확 큐에서 뺀다.
    // 수동 승인 행(source='manual')은 CWC 탈락과 무관하게 보존한다.
    await db.transaction(async (tx) => {
      await tx.delete(paperTasks).where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.source, "cwc")));
      await tx.delete(paperMethods).where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.source, "cwc")));
      await tx.delete(paperRepos).where(eq(paperRepos.paperId, paperId));
      await tx.delete(paperArtifacts).where(eq(paperArtifacts.paperId, paperId));
      await tx.update(papers).set({
        cwcId: null, thumbnailUrl: null, trendingScore: null,
        bestRank: null, bestMetric: null, benchmarkDataset: null,
        organizations: null, leaderboardRanks: null, benchEvals: null,
        cwcPredecessors: null, cwcSuccessors: null,
        cwcFetchedAt: new Date(),
      }).where(eq(papers.id, paperId));
    });
    return;
  }
  // 벤치 성적 수확(07-17, deps 선택): 논문 evaluations 전량 + (dataset,task)별 리더보드 총수 1콜씩.
  //   실패는 벤치만 포기(null 유지 — 다음 재수확이 채움), 본 수확은 계속.
  let benchEvals: BenchEval[] | null = null;
  if (deps.evalsByPaper) {
    try {
      const rows = await deps.evalsByPaper(meta.cwcId);
      if (deps.leaderboardCount) {
        // 메모는 호출자가 준 것(회차 범위) 또는 이 호출의 것 — 요청이 던지면 메모에 남지 않아 다음 논문이 다시 묻는다.
        for (const r of rows) {
          if (r.datasetId == null || r.taskId == null) continue;
          const key = `${r.datasetId}|${r.taskId}`;
          if (!totals.has(key)) totals.set(key, await deps.leaderboardCount(r.datasetId, r.taskId));
        }
        for (const r of rows) r.total = r.datasetId != null && r.taskId != null ? totals.get(`${r.datasetId}|${r.taskId}`) ?? null : null;
      }
      benchEvals = rows;
    } catch { benchEvals = null; }
  }
  await db.update(papers).set({
    cwcId: meta.cwcId, thumbnailUrl: meta.thumbnailUrl, trendingScore: meta.trendingScore,
    bestRank: meta.bestRank, bestMetric: meta.bestMetric, benchmarkDataset: meta.benchmarkDataset,
    organizations: meta.organizations as any, leaderboardRanks: meta.leaderboardRanks as any,
    ...(benchEvals != null ? { benchEvals: benchEvals as any } : {}),
    cwcPredecessors: meta.predecessors as any, cwcSuccessors: meta.successors as any,
  }).where(eq(papers.id, paperId));
  // 순위 관측 이력(0061, 10-03): 마지막 점이 없거나 24시간 이상 지났으면 한 점. benchEvals는 **이번 회차에
  //   실제로 받은 값**이다 — 위 papers 갱신의 "실패면 기존값 유지"와 달리 점에는 지난 값을 옮겨 적지 않는다
  //   (null = 그 회차에 벤치를 못 받았거나 수확 생략). 미발견 분기(위 return)는 점을 남기지 않는다.
  const [lastPoint] = await db
    .select({ last: max(paperRankHistory.observedAt) })
    .from(paperRankHistory)
    .where(eq(paperRankHistory.paperId, paperId));
  if (dueForPoint(lastPoint?.last, now)) {
    await db.insert(paperRankHistory).values({
      paperId, observedAt: now,
      bestRank: meta.bestRank, benchmarkDataset: meta.benchmarkDataset, benchEvals,
    }).onConflictDoNothing();
  }
  // 순위 개선 소식(§9 소비자, 07-18): 기존 순위가 있고 좋아진 경우만(첫 진입은 백필 소음 — 비방출).
  if (p.bestRank != null && meta.bestRank != null && meta.bestRank < p.bestRank) {
    await emitPaperEvent(db, {
      paperId,
      kind: "rank_change",
      title: `${p.title ?? "논문"} — ${meta.benchmarkDataset ?? "리더보드"} #${p.bestRank}→#${meta.bestRank}`,
      detail: { from: p.bestRank, to: meta.bestRank, dataset: meta.benchmarkDataset },
    });
  }
  // 태스크·메서드 lazy upsert(동기화 선행이 전제지만 신규 항목 방어) 후 id 확보
  const taskIds: string[] = [];
  for (const t of meta.tasks) {
    const [row] = await db.insert(tasks)
      .values({ cwcId: t.cwcId, name: t.name, slug: t.slug })
      .onConflictDoUpdate({ target: tasks.cwcId, set: { name: t.name } })
      .returning({ id: tasks.id });
    taskIds.push(row.id);
  }
  const methodIds: string[] = [];
  for (const m of meta.methods) methodIds.push(await upsertCwcMethod(db, m));
  await db.transaction(async (tx) => {
    // cwc 행만 교체 — 수동 승인 행(source='manual')은 보존한다.
    await tx.delete(paperTasks).where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.source, "cwc")));
    // primary 원천 우선순위(2026-09-20 자동 분류 리뷰 1): **manual > cwc > note_auto**.
    // 사람이 고른 배치(manual)는 재수확이 건드리지 않고, 노트가 자동으로 세운 배치(note_auto)는
    // CWC 수확이 이긴다 — 수확은 그 논문의 정본 태스크 목록을 들고 오기 때문이다.
    // ⚠ 남은 primary 행을 **먼저 내려야** 한다: 아래 insert는 onConflictDoNothing이라 기존 note_auto
    // 행의 isPrimary를 바꾸지 못하고, 그대로 두면 CWC 0번과 함께 primary가 두 행이 된다(Area 파생이
    // 어느 쪽을 읽을지 비결정). 위에서 source='cwc' 행은 이미 지웠으므로 여기 걸리는 것은
    // manual 아니면 note_auto다.
    const primaryRows = await tx.select({ taskId: paperTasks.taskId, source: paperTasks.source })
      .from(paperTasks)
      .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
    const hasManualPrimary = primaryRows.some((r) => r.source === "manual");
    // manual이 아닌 primary는 **전부** 내린다(일괄 UPDATE) — 과거 결함이 남긴 다중 primary도 여기서 수렴한다.
    if (primaryRows.length > 0 && !hasManualPrimary && taskIds.length > 0) {
      await tx.update(paperTasks)
        .set({ isPrimary: false })
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true), ne(paperTasks.source, "manual")));
    }
    for (const [i, tid] of taskIds.entries()) {
      await tx.insert(paperTasks).values({
        paperId, taskId: tid, isPrimary: i === 0 && !hasManualPrimary, source: "cwc",
      }).onConflictDoNothing();
    }
    // primary 정합(감사 결함 수정): CWC 0번 task 행이 이미 다른 source(note_auto 등)로 존재하면 위
    // onConflictDoNothing이 그 행을 건드리지 않아 isPrimary=true 행이 하나도 안 남을 수 있다(Area 유실).
    // 수동 primary도 없고 이 논문에 primary 행이 하나도 없으면, CWC 0번 task 행을 승격한다(source는 보존
    // — note_auto/manual provenance는 CWC 재수확 삭제 스코프가 source='cwc'뿐이라 그대로 유지돼야 한다).
    if (!hasManualPrimary && taskIds.length > 0) {
      const anyPrimary = await tx.select({ taskId: paperTasks.taskId })
        .from(paperTasks)
        .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
      if (anyPrimary.length === 0) {
        await tx.update(paperTasks)
          .set({ isPrimary: true })
          .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, taskIds[0])));
      }
    }
    await tx.delete(paperMethods).where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.source, "cwc")));
    for (const mid of methodIds) {
      await tx.insert(paperMethods).values({ paperId, methodId: mid, source: "cwc" })
        .onConflictDoNothing();
    }
    await tx.delete(paperRepos).where(eq(paperRepos.paperId, paperId));
    if (meta.repos.length) {
      await tx.insert(paperRepos).values(meta.repos.map((r) => ({ ...r, paperId })));
    }
    await tx.delete(paperArtifacts).where(eq(paperArtifacts.paperId, paperId));
    if (meta.artifacts.length) {
      await tx.insert(paperArtifacts).values(meta.artifacts.map((a) => ({ ...a, paperId })));
    }
    await tx.update(papers).set({ cwcFetchedAt: new Date() }).where(eq(papers.id, paperId));
  });
}

/** cwcFetchedAt 오래된(null 우선) 순 — arxivId 보유 논문만 대상. 재호출 수렴.
 * S-Task B3(위험 R4): remaining만 isNotNull(arxivId)이던 비대칭을 수리 — 대상 선정에도 같은
 * 필터를 건다. 종전엔 비-arXiv 논문이 cwcFetchedAt null(=nulls first 머리)로 매 호출 limit을
 * 스킵으로 소모했다(S2 harvestBatch와 대칭 규약). */
export async function harvestCwcBatch(db: Db, deps: CwcHarvestDeps, limit: number): Promise<CwcHarvestReport> {
  const targets = await db
    .select({ id: papers.id, arxivId: papers.arxivId })
    .from(papers)
    .where(isNotNull(papers.arxivId))
    .orderBy(dsql`${papers.cwcFetchedAt} asc nulls first`)
    .limit(limit);
  const report: CwcHarvestReport = { done: 0, skipped: 0, failed: [], remaining: 0 };
  // 리더보드 총수 메모는 회차 범위다 — 논문마다 새로 만들면 같은 (dataset, task)를 회차 안에서 여러 번 묻는다.
  const totals = new Map<string, number | null>();
  for (const t of targets) {
    // where가 걸러 평시 0 — where 회귀(무력화) 대비 이중 방어 + 빈 문자열 등 falsy 식별자
    // 방어(리포트 skipped 계약 유지). select 후 경합 소실은 여기 아닌 harvestCwcPaper throw→failed로 간다.
    if (!t.arxivId) { report.skipped++; continue; }
    try {
      await harvestCwcPaper(db, deps, t.id, new Date(), totals);
      report.done++;
    } catch (e) {
      report.failed.push({ id: t.id, error: String(e).slice(0, 200) });
    }
  }
  const [{ n }] = await db
    .select({ n: dsql<number>`count(*)::int` })
    .from(papers)
    .where(and(isNull(papers.cwcFetchedAt), isNotNull(papers.arxivId)));
  report.remaining = n;
  return report;
}
