// note 제안 승인(H-2a §5e) — task_link·concept_link·benchmark_link를 기존 매핑 테이블에 착지.
// area_suggest는 §5e에 따라 개별 승인 대상 아님(제외). approveUnclassifiedPaper 패턴 동형
// (실존 검증 → 삽입 → inbox approved).
import { and, eq, sql } from "drizzle-orm";
import { classifyInbox, tasks, paperTasks, methods, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveNewConcepts } from "./concept-dedup";
import { labelFromSlug } from "./label-from-slug";

type ApproveResult = { ok: true } | { ok: false; error: string };
// quotes는 optional — 링크 quotes Task 1 이전에 적립된 구형 카드에는 키 자체가 없다(null 착지).
type NotePayload = { paperId: string; slug: string; isNew?: boolean; quotes?: string[] };

/** payload quotes → 링크 컬럼 값. 빈 배열·부재 모두 null — []를 저장하면 coalesce(기존, 새 값)가
 *  non-null로 보고 이후 재충전(Pass B 재실행·재승인)을 막는다(ingest-note.ts 자동 적용과 같은 규칙). */
function quotesOf(payload: NotePayload): string[] | null {
  return Array.isArray(payload.quotes) && payload.quotes.length > 0 ? payload.quotes : null;
}

type LoadedNoteRow = { error: string } | { payload: NotePayload };

async function loadNoteRow(db: Db, inboxId: string, kind: "note_task_link" | "note_concept_link" | "note_benchmark_link"): Promise<LoadedNoteRow> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { error: "인박스 행 없음" };
  if (row.status !== "pending") return { error: "이미 처리된 행" };
  if (row.kind !== kind) return { error: "kind 불일치" };
  return { payload: row.payload as NotePayload };
}

// E-1: 승인 시점 override — dedup(concept-dedup)이 일부러 놓치는 "의미 유사"를 사람이 승인 시점에
// 교정하는 자리(3단 방어의 빈 칸). slug override는 그 slug로 조회/생성(원 제안 slug 대신) — 조회되면
// 기존 연결(원 제안이 isNew=true였어도 신규 생성 안 함이 교정의 핵심). name override는 신규 생성 시
// 표시명(labelFromSlug 기본값 대체). override는 우회로가 아니다 — 아래 각 함수의 기존 가드
// (status='active' 확인·isNew=false 실존 검증·merged dead-pointer 차단·slug unique 제약)를
// override 유무와 무관하게 동일하게 통과해야 한다(override는 "어떤 slug로 그 가드를 태울지"만 바꾼다).
type ApproveOverride = { slug?: string; name?: string };

export async function approveNoteTaskLink(db: Db, inboxId: string, override?: ApproveOverride): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_task_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, isNew } = loaded.payload;
  const slug = override?.slug ?? loaded.payload.slug;

  let [task] = await db.select({ id: tasks.id, name: tasks.name }).from(tasks).where(eq(tasks.slug, slug));
  if (!task) {
    if (!isNew) return { ok: false, error: "태스크 없음(isNew 아님)" };
    const inserted = await db.insert(tasks)
      // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
      // override.name이 있으면 그것으로 대체(정경 명칭 교정).
      .values({ cwcId: null, name: override?.name ?? labelFromSlug(slug), slug, origin: "approved" })
      .onConflictDoNothing()
      .returning({ id: tasks.id, name: tasks.name });
    // 동시 승인 레이스: 다른 실행이 먼저 만들었으면 returning이 비어 있으니 slug로 재조회(멱등).
    task = inserted[0] ?? (await db.select({ id: tasks.id, name: tasks.name }).from(tasks).where(eq(tasks.slug, slug)))[0];
    if (!task) return { ok: false, error: "태스크 생성 실패" };
  }

  const existingPrimary = await db.select().from(paperTasks)
    .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
  await db.insert(paperTasks)
    .values({ paperId, taskId: task.id, isPrimary: existingPrimary.length === 0, source: "manual", quotes: quotesOf(loaded.payload) })
    // 기존 cwc 링크에 승인이 겹치면 source만 manual로 승격(provenance 기록, G) — isPrimary는
    // set에서 제외해 기존 값 보존(§6b: 승인이 기존 primary 배치를 흔들지 않음).
    // quotes(링크 quotes Task 1)는 coalesce — 기존 note_auto 링크의 빈 자리만 카드 payload로 채우고,
    // 이미 있는 quotes는 안 덮는다. `excluded`는 drizzle에 헬퍼가 없어 sql 템플릿 원문(Postgres
    // ON CONFLICT의 새 행 별칭)이고, 컬럼명 "quotes"는 스키마 jsonb("quotes")와 같은 원천이다.
    .onConflictDoUpdate({
      target: [paperTasks.paperId, paperTasks.taskId],
      set: { source: "manual", quotes: sql`coalesce(${paperTasks.quotes}, excluded.quotes)` },
    });

  // approvedAs(E-1): 실제로 연결/생성된 최종 slug·name을 감사 기록(다음 배치의 "교정 사례" 학습 재료).
  await db.update(classifyInbox)
    .set({ status: "approved", payload: { ...(loaded.payload as object), approvedAs: { slug, name: task.name } } })
    .where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

type RejectResult = { ok: true } | { ok: false; status: number; error: string };

/** 인박스 행 거절(모든 kind 공통) + §5d 선택적 사유를 payload.rejectReason에 병합(다음 배치 거절 피드용). */
export async function rejectSuggestion(db: Db, inboxId: string, reason?: string): Promise<RejectResult> {
  const [row] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, inboxId));
  if (!row) return { ok: false, status: 404, error: "인박스 행 없음" };
  if (row.status !== "pending") return { ok: false, status: 409, error: "이미 처리된 행" };
  const trimmed = typeof reason === "string" ? reason.trim().slice(0, 300) : "";
  const payload = trimmed ? { ...(row.payload as object), rejectReason: trimmed } : row.payload;
  await db.update(classifyInbox).set({ status: "rejected", payload }).where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

export async function approveNoteConceptLink(db: Db, inboxId: string, override?: ApproveOverride): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_concept_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, isNew } = loaded.payload;
  const slug = override?.slug ?? loaded.payload.slug;

  // active만 대상(D — merged 개념은 죽은 포인터라 승인 링크 대상에서 제외). override.slug도 이 필터를
  // 통과해야 링크된다 — merged slug로 override해도 여기선 안 잡히고, 아래 생성 분기도 slug unique
  // 제약(merged 행이 이미 점유)에 막혀 실패한다(override가 merged 가드의 우회로가 되지 않음).
  let [method] = await db.select({ id: methods.id, slug: methods.slug, name: methods.name }).from(methods)
    .where(and(eq(methods.slug, slug), eq(methods.status, "active")));
  if (!method) {
    if (!isNew) return { ok: false, error: "개념 없음(isNew 아님)" };

    // 승인 시에도 dedup 게이트를 통과시킨다(B — pending 대기 중 다른 개념이 먼저 승인/수확돼
    // prefix 확장 관계가 생겼을 수 있음. §6b: 승인이 파편화를 만들지 않게). override.slug도 동일하게 태운다.
    const activeMethods = await db.select({ slug: methods.slug, name: methods.name, aliases: methods.aliases })
      .from(methods).where(eq(methods.status, "active")).orderBy(methods.slug);
    const [resolved] = resolveNewConcepts([{ slug, reason: "", quotes: [], isNew: true }], activeMethods);

    if (resolved.isNew === false) {
      // dedup이 기존 개념을 찾음 — 새로 만들지 않고 그 개념에 링크.
      [method] = await db.select({ id: methods.id, slug: methods.slug, name: methods.name }).from(methods)
        .where(and(eq(methods.slug, resolved.slug), eq(methods.status, "active")));
      if (!method) return { ok: false, error: "개념 생성 실패" };
    } else {
      // 신규 개념 = promoted method(§5e — mentions 승격과 동형). 페이지는 조립식 뷰(H-3)라 여기선 엔티티+링크만.
      const inserted = await db.insert(methods)
        // C-2③: name은 slug 그대로가 아니라 사람이 읽는 표시명(labelFromSlug) — 칩·정렬 품질.
        // override.name이 있으면 그것으로 대체(정경 명칭 교정 — 신규 생성 시에만 의미 있음).
        .values({ cwcId: null, name: override?.name ?? labelFromSlug(slug), slug, origin: "promoted", status: "active" })
        .onConflictDoNothing()
        .returning({ id: methods.id, slug: methods.slug, name: methods.name });
      // 동시 승인 레이스 또는 slug가 이미 non-active(merged 등) 상태로 존재 → returning 비고, active
      // 재조회도 못 찾으면 실패(merged 위로 덮어쓰지 않음 — dead pointer를 override로 되살리지 않는다).
      method = inserted[0] ?? (await db.select({ id: methods.id, slug: methods.slug, name: methods.name }).from(methods)
        .where(and(eq(methods.slug, slug), eq(methods.status, "active"))))[0];
      if (!method) return { ok: false, error: "개념 생성 실패" };
    }
  }

  // quotes(링크 quotes Task 1)는 coalesce upsert — 기존 링크(note_auto 등)의 빈 자리만 카드 payload로
  // 채우고, 이미 있는 quotes는 안 덮는다. set이 quotes뿐이라 기존 행의 source는 그대로다(구
  // onConflictDoNothing과 동일 — task 쪽과 달리 개념 승인은 source를 승격하지 않는 기존 동작 유지).
  await db.insert(paperMethods)
    .values({ paperId, methodId: method.id, source: "note", quotes: quotesOf(loaded.payload) })
    .onConflictDoUpdate({
      target: [paperMethods.paperId, paperMethods.methodId],
      set: { quotes: sql`coalesce(${paperMethods.quotes}, excluded.quotes)` },
    });

  // approvedAs(E-1): 실제로 연결/생성된 최종 slug·name을 감사 기록(다음 배치의 "교정 사례" 학습 재료).
  await db.update(classifyInbox)
    .set({ status: "approved", payload: { ...(loaded.payload as object), approvedAs: { slug: method.slug, name: method.name } } })
    .where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}

/** 벤치마크 카드 승인(벤치마크 엔티티 Task 4·h1-6) — 위 approveNoteConceptLink와 완전 동형.
 *  dedup 게이트는 벤치마크 카탈로그 상대다: resolveNewConcepts가 카탈로그를 인자로 받는 순수 함수라
 *  (ExistingConcept {slug,name,aliases} = benchmarks 행과 동형) 벤치마크판 함수를 따로 만들지 않는다 —
 *  두 벌이 되면 매칭 규칙(토큰집합·prefix·alias)이 드리프트한다(ingestPassB의 벤치마크 게이트와 같은 판단).
 *  merged 가드·override 통과 규칙·approvedAs 기록·coalesce quotes 전부 개념 승인 주석의 계약 그대로. */
export async function approveNoteBenchmarkLink(db: Db, inboxId: string, override?: ApproveOverride): Promise<ApproveResult> {
  const loaded = await loadNoteRow(db, inboxId, "note_benchmark_link");
  if ("error" in loaded) return { ok: false, error: loaded.error };
  const { paperId, isNew } = loaded.payload;
  const slug = override?.slug ?? loaded.payload.slug;

  // active만 대상 — merged 벤치마크는 죽은 포인터(개념 D 가드 동형). override.slug도 동일 필터 통과.
  let [bench] = await db.select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name }).from(benchmarks)
    .where(and(eq(benchmarks.slug, slug), eq(benchmarks.status, "active")));
  if (!bench) {
    if (!isNew) return { ok: false, error: "벤치마크 없음(isNew 아님)" };

    // 승인 시에도 dedup 게이트(B 동형 — pending 대기 중 다른 벤치마크가 먼저 승인/시드돼
    // 표기 변형 관계가 생겼을 수 있음). override.slug도 동일하게 태운다.
    const activeBenchmarks = await db.select({ slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
      .from(benchmarks).where(eq(benchmarks.status, "active")).orderBy(benchmarks.slug);
    const [resolved] = resolveNewConcepts([{ slug, reason: "", quotes: [], isNew: true }], activeBenchmarks);

    if (resolved.isNew === false) {
      // dedup이 기존 벤치마크를 찾음 — 새로 만들지 않고 그 벤치마크에 링크.
      [bench] = await db.select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name }).from(benchmarks)
        .where(and(eq(benchmarks.slug, resolved.slug), eq(benchmarks.status, "active")));
      if (!bench) return { ok: false, error: "벤치마크 생성 실패" };
    } else {
      // 신규 벤치마크 = promoted(§5e — 개념 승격과 동형). name은 labelFromSlug 표시명, override.name 우선.
      const inserted = await db.insert(benchmarks)
        .values({ name: override?.name ?? labelFromSlug(slug), slug, origin: "promoted", status: "active" })
        .onConflictDoNothing()
        .returning({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name });
      // 동시 승인 레이스 또는 slug가 이미 merged로 존재 → returning 비고, active 재조회도 못 찾으면
      // 실패(merged 위로 덮어쓰지 않음 — dead pointer를 override로 되살리지 않는다).
      bench = inserted[0] ?? (await db.select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name }).from(benchmarks)
        .where(and(eq(benchmarks.slug, slug), eq(benchmarks.status, "active"))))[0];
      if (!bench) return { ok: false, error: "벤치마크 생성 실패" };
    }
  }

  // quotes coalesce upsert — 기존 링크(note_auto 등)의 빈 자리만 카드 payload로 채우고 있는 quotes는
  // 안 덮는다. set이 quotes뿐이라 기존 행 source 불변(개념 승인과 동형 — source 승격 없음).
  await db.insert(paperBenchmarks)
    .values({ paperId, benchmarkId: bench.id, source: "note", quotes: quotesOf(loaded.payload) })
    .onConflictDoUpdate({
      target: [paperBenchmarks.paperId, paperBenchmarks.benchmarkId],
      set: { quotes: sql`coalesce(${paperBenchmarks.quotes}, excluded.quotes)` },
    });

  // approvedAs(E-1): 실제로 연결/생성된 최종 slug·name을 감사 기록.
  await db.update(classifyInbox)
    .set({ status: "approved", payload: { ...(loaded.payload as object), approvedAs: { slug: bench.slug, name: bench.name } } })
    .where(eq(classifyInbox.id, inboxId));
  return { ok: true };
}
