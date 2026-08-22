// 파스→검증→저장(H-1 §4) — Pass A는 paper_notes 전량 교체 upsert(트랜잭션),
// Pass B는 인박스 적립만(§0 판단 계층 — 표시·승인은 H-2). 재상정 가드(§5d)는 결정론:
// 같은 (paperId, kind, slug)의 rejected/pending 이 있으면 스킵. LLM 판단이 아니라 대조다.
import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { papers, paperNotes, classifyInbox, methods, tasks, paperTasks, paperMethods, benchmarks, paperBenchmarks } from "@/db/schema";
import type { Db } from "@/db/client";
import { parsePassAOutput, parsePassBOutput, SUMMARY_KEY, type NoteSections } from "./types";
import { verifyAnchors } from "./verify-anchors";
import { PASS_A_VERSION, PASS_B_VERSION } from "./prompts";
import { resolveNewConcepts, resolveNewBenchmarks } from "./concept-dedup";

export function sourceHashOf(fullText: string | null): string {
  return createHash("sha256").update(fullText ?? "").digest("hex").slice(0, 32);
}

export async function ingestPassA(
  db: Db,
  paperId: string,
  raw: string,
  // effort는 model과 같은 필수 인자다(optional로 두면 호출부가 조용히 빠뜨려 provenance가 다시 비는데,
  // 그게 이 컬럼이 생긴 이유다). "안 넘김"을 표현하고 싶으면 model과 같은 'cli-default' 센티널을 쓴다.
  meta: { model: string; effort: string; contextSnapshot: unknown },
): Promise<void> {
  const [paper] = await db.select({ pages: papers.pages, fullText: papers.fullText }).from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);
  const out = parsePassAOutput(raw);
  const sections = {} as NoteSections;
  for (const [key, s] of Object.entries(out.sections))
    (sections as Record<string, unknown>)[key] = { ...s, anchors: verifyAnchors(s.anchors, paper.pages as string[] | null, paper.fullText) };
  // h1-4 A: summary를 sections._summary 특수 키로 저장(마이그레이션 회피). 앵커는 섹션과 동일 검증 파이프.
  //   NOTE_SECTIONS 순회엔 없으므로 그룹·목차·순번에 끼지 않고, note-view가 최상단 리드 블록으로 별도 렌더.
  (sections as Record<string, unknown>)[SUMMARY_KEY] = {
    md: out.summary.md,
    anchors: verifyAnchors(out.summary.anchors, paper.pages as string[] | null, paper.fullText),
  };
  const values = {
    paperId,
    sections,
    signals: out.signals,
    contextSnapshot: meta.contextSnapshot,
    model: meta.model,
    effort: meta.effort,
    promptVersion: PASS_A_VERSION,
    // Pass A가 노트를 새로 쓰면 그 노트를 입력으로 삼았던 Pass B 결과는 낡는다 → null로 리셋해
    // 다음 틱에 B 대상으로 잡히게 한다(set: values로 재사용되므로 upsert 재생성 시에도 리셋된다).
    passBVersion: null,
    sourceHash: sourceHashOf(paper.fullText),
    updatedAt: new Date(), // 재생성 추적(H-2) — set: values로 재사용되어 upsert 시에도 갱신
    // ⚠ createdAt은 **일부러 없다**(insert는 defaultNow, update는 무접촉 = 최초 생성 시각 불변).
    // 기준선 오염 카운터(enrich-targets.ts candidatesOfKind — "노트 생성이 기준선 기록보다 늦은가")가
    // 이 불변에 기댄다: set에 createdAt을 넣거나 delete+insert로 리팩터하면 재생성 전량이 오염
    // 오탐이 된다. 계약: tests/notes/ingest-note.test.ts "재생성 시 updatedAt이…"의 createdAt 단언.
  };
  await db.insert(paperNotes).values(values).onConflictDoUpdate({ target: paperNotes.paperId, set: values });
}

/** note_* 인박스 kind 4종 — 단일 원천(SSOT). 적립은 여기, 노출은 H-2a부터 갈린다:
 *  classify GET(4섹션)은 전량 제외 · status-data(nav 뱃지)는 note_area_suggest만 제외(link 3종은 포함)
 *  · inbox-data는 note_task_link·note_concept_link·note_benchmark_link를 별도 쿼리로 노출(area_suggest는
 *  §5e에 따라 제외). note_benchmark_link는 벤치마크 엔티티 Task 4(h1-6) — 개념 채널과 완전 동형. */
export const NOTE_INBOX_KINDS = ["note_area_suggest", "note_task_link", "note_concept_link", "note_benchmark_link"] as const;

/** kind별 이름 접근자 — 값의 단일 원천은 NOTE_INBOX_KINDS. 승인분 백필(corpus/backfill-link-quotes.ts)이
 *  같은 문자열을 재타이핑하지 않도록 여기서 export한다(어긋나면 백필이 조용히 0건이 된다). */
export const KIND_OF = { area: NOTE_INBOX_KINDS[0], task: NOTE_INBOX_KINDS[1], concept: NOTE_INBOX_KINDS[2], benchmark: NOTE_INBOX_KINDS[3] } as const;

/** Pass B 인입 결과. deposited=인박스 적립 건수(발명·area 제안). autoApplied=기존 어휘 즉시 링크 건수(§5f #1).
 *  skippedUnknown=isNew=false인데 slug 미존재라 드롭된 건수(task+concept+benchmark 합산) — 승인해도 실패하는 무효
 *  제안이라 인박스에 넣지 않지만, 신호가 조용히 사라지지 않게 러너 로그로 가시화한다.
 *  skippedRejected=재상정 가드(§5d)에 걸려 자동 적용을 건너뛴 건수 — 사람이 거절했거나 이미 인박스에
 *  pending으로 대기 중인 (paperId, kind, slug)는 자동 적용도 우회하면 안 된다(거절 기억 우회 차단). */
export type IngestPassBResult = { deposited: number; autoApplied: number; skippedUnknown: number; skippedRejected: number };

/** 인박스 적립 + 기존 어휘 자동 링크(§5f #1). 재상정 가드: (paperId, kind, slug) 기존 rejected/pending 존재 시
 *  스킵 — 이 가드는 인박스 적립뿐 아니라 자동 적용에도 동일하게 적용된다(거절을 자동 적용이 무시하면 안 됨).
 *
 *  성공 시 paper_notes.passBVersion을 현행 PASS_B_VERSION으로 찍는다(= 이 노트는 이 B 버전이 처리했다).
 *  기록을 러너가 아니라 여기서 하는 이유: "B 출력이 인입됐다"와 "그 B 버전을 기록한다"는 같은 사건이라,
 *  둘을 떼면 호출부가 늘 때 조용히 어긋난다(기록 누락 = B 무한 재실행). throw로 빠지면 아무것도 안 찍히고
 *  다음 틱에 다시 대상이 되는 것이 옳은 동작이다. 노트 행이 없는 논문이면 UPDATE 0행 — 무해한 no-op. */
export async function ingestPassB(db: Db, paperId: string, raw: string): Promise<IngestPassBResult> {
  const out = parsePassBOutput(raw);
  // 개념 dedup 게이트(§5f): 신규 개념 제안을 기존 methods와 보수적 대조해 false-new를 기존 링크로 강등.
  const existingMethods = await db.select({ slug: methods.slug, name: methods.name, aliases: methods.aliases }).from(methods).where(eq(methods.status, "active")).orderBy(methods.slug);
  const conceptLinks = resolveNewConcepts(out.conceptLinks, existingMethods.map((m) => ({ slug: m.slug, name: m.name, aliases: m.aliases ?? [] })));
  // 벤치마크 dedup 게이트(h1-6) — 개념과 같은 카탈로그 해소 함수 계열을 쓰되 **벤치마크판**
  // (resolveNewBenchmarks = prefix 접기 없음)이다. 근거는 concept-dedup.ts의 벤치마크판 주석 —
  // -hard/-verified 접미는 표기 변형이 아니라 별개 벤치마크의 이름이라 prefix로 접으면 안 된다.
  const existingBenchmarks = await db.select({ slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases }).from(benchmarks).where(eq(benchmarks.status, "active")).orderBy(benchmarks.slug);
  const benchmarkLinks = resolveNewBenchmarks(out.benchmarkLinks, existingBenchmarks);
  // 이미 연결된 task/concept 재제안 방지(A-2·§1) — 이 논문의 현재 paperTasks/paperMethods와 대조.
  // resolveNewConcepts의 기존-강등 **이후** 적용해, 강등된 slug가 이미 linked면 그것도 재제안하지 않는다.
  // ⚠ 여기서 목록을 미리 걸러내면 안 된다(링크 quotes Task 1): 이 필터의 목적은 **인박스 재적립 방지**지
  // 자동 적용 차단이 아니다. isNew=false 제안은 이미 링크된 slug라도 아래 upsert에 도달해야
  // coalesce가 quotes 없는 구 링크를 채운다(PASS_B_VERSION 재실행 = 복구 경로). 판별은 루프 안에서.
  const linkedTasks = new Set(
    (await db.select({ slug: tasks.slug }).from(paperTasks).innerJoin(tasks, eq(tasks.id, paperTasks.taskId)).where(eq(paperTasks.paperId, paperId))).map((r) => r.slug),
  );
  const linkedConcepts = new Set(
    (await db.select({ slug: methods.slug }).from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(paperMethods.paperId, paperId))).map((r) => r.slug),
  );
  const linkedBenchmarks = new Set(
    (await db.select({ slug: benchmarks.slug }).from(paperBenchmarks).innerJoin(benchmarks, eq(benchmarks.id, paperBenchmarks.benchmarkId)).where(eq(paperBenchmarks.paperId, paperId))).map((r) => r.slug),
  );
  // 재상정 가드(§5d) 대조 집합 — 자동 적용 루프보다 먼저 계산해야 한다. 거절/pending인 (kind,slug)는
  // 인박스 적립뿐 아니라 자동 적용도 건너뛴다(거절 기억 우회 차단·중복 방지).
  const existing = await db
    .select({ kind: classifyInbox.kind, payload: classifyInbox.payload, status: classifyInbox.status })
    .from(classifyInbox)
    .where(and(inArray(classifyInbox.kind, [...NOTE_INBOX_KINDS]), inArray(classifyInbox.status, ["pending", "rejected"])));
  const seen = new Set(
    existing
      .filter((e) => (e.payload as { paperId?: string })?.paperId === paperId)
      .map((e) => `${e.kind}:${(e.payload as { slug?: string })?.slug ?? ""}`),
  );
  // 기존 어휘 링크 자동 적용(§5f #1) — isNew=false이고 실존하는 slug만. 발명(isNew=true)은 인박스 유지.
  // isPrimary는 절대 세우지 않는다(§5f #5 — primary가 Area 파생을 결정하므로 CWC·사람 소관).
  // 미존재 slug(isNew=false)는 승인해도 실패하는 무효 제안이라 드롭.
  const taskBySlug = new Map(
    (await db.select({ id: tasks.id, slug: tasks.slug }).from(tasks)).map((t) => [t.slug, t.id] as const),
  );
  const methodBySlug = new Map(
    (await db.select({ id: methods.id, slug: methods.slug }).from(methods).where(eq(methods.status, "active"))).map((m) => [m.slug, m.id] as const),
  );
  const benchmarkBySlug = new Map(
    (await db.select({ id: benchmarks.id, slug: benchmarks.slug }).from(benchmarks).where(eq(benchmarks.status, "active"))).map((b) => [b.slug, b.id] as const),
  );
  let autoApplied = 0;
  let skippedUnknown = 0;
  let skippedRejected = 0;
  // 링크 quotes(Task 1): 자동 적용은 insert가 아니라 **coalesce upsert**다 — 신규면 quotes를 싣고,
  // 기존 행이면 quotes가 null일 때만 채운다(있는 quotes는 안 덮음). 이 coalesce가 재실행 복구의
  // 메커니즘: PASS_B_VERSION을 올려 재실행하면 quotes 없는 구 note_auto 링크가 채워진다.
  // `excluded`는 drizzle에 헬퍼가 없어 sql 템플릿에 원문으로 쓴다 — Postgres ON CONFLICT의 예약
  // 별칭(제안된 새 행)이고, 컬럼명 "quotes"는 스키마의 jsonb("quotes")와 같은 원천이다.
  // 빈 quotes는 []가 아니라 null로 착지 — []를 저장하면 coalesce가 non-null로 보고 이후 재충전을 막는다.
  const depositTasks: typeof out.taskLinks = [];
  for (const p of out.taskLinks) {
    const alreadyLinked = linkedTasks.has(p.slug);
    if (p.isNew === true) {
      if (!alreadyLinked) depositTasks.push(p); // 이미 연결된 slug는 재제안하지 않는다(A-2·§1)
      continue;
    }
    if (seen.has(`${KIND_OF.task}:${p.slug}`)) { skippedRejected++; continue; } // 거절/pending 제안은 자동 적용 안 함(§5d) — 링크가 이미 있어도 보수적으로 손대지 않는다
    const taskId = taskBySlug.get(p.slug);
    if (!taskId) { skippedUnknown++; continue; } // 무효 제안 드롭·카운트
    await db.insert(paperTasks)
      .values({ paperId, taskId, isPrimary: false, source: "note_auto", quotes: p.quotes.length > 0 ? p.quotes : null })
      .onConflictDoUpdate({
        target: [paperTasks.paperId, paperTasks.taskId],
        set: { quotes: sql`coalesce(${paperTasks.quotes}, excluded.quotes)` }, // quotes만 — source·isPrimary 불변
      });
    if (!alreadyLinked) autoApplied++; // 기존 링크 보강은 "즉시 링크 건수"가 아니다(카운터 의미 보존)
  }
  const depositConcepts: typeof conceptLinks = [];
  for (const p of conceptLinks) {
    const alreadyLinked = linkedConcepts.has(p.slug);
    if (p.isNew === true) {
      if (!alreadyLinked) depositConcepts.push(p); // 이미 연결된 slug는 재제안하지 않는다(A-2·§1)
      continue;
    }
    if (seen.has(`${KIND_OF.concept}:${p.slug}`)) { skippedRejected++; continue; } // 거절/pending 제안은 자동 적용 안 함(§5d) — 링크가 이미 있어도 보수적으로 손대지 않는다
    const methodId = methodBySlug.get(p.slug);
    if (!methodId) { skippedUnknown++; continue; } // 무효 제안 드롭·카운트
    await db.insert(paperMethods)
      .values({ paperId, methodId, source: "note_auto", quotes: p.quotes.length > 0 ? p.quotes : null })
      .onConflictDoUpdate({
        target: [paperMethods.paperId, paperMethods.methodId],
        set: { quotes: sql`coalesce(${paperMethods.quotes}, excluded.quotes)` }, // quotes만 — source 불변
      });
    if (!alreadyLinked) autoApplied++; // 기존 링크 보강은 "즉시 링크 건수"가 아니다(카운터 의미 보존)
  }
  // 벤치마크 루프(h1-6) — 위 개념 루프와 완전 동형: isNew 발명은 인박스, 기존 어휘는 coalesce upsert
  // 자동 링크(quotes는 null일 때만 채움·source 불변), §5d 가드·미존재 드롭·적립 보호 전부 같은 판정.
  const depositBenchmarks: typeof benchmarkLinks = [];
  for (const p of benchmarkLinks) {
    const alreadyLinked = linkedBenchmarks.has(p.slug);
    if (p.isNew === true) {
      if (!alreadyLinked) depositBenchmarks.push(p); // 이미 연결된 slug는 재제안하지 않는다(A-2·§1)
      continue;
    }
    if (seen.has(`${KIND_OF.benchmark}:${p.slug}`)) { skippedRejected++; continue; } // 거절/pending 제안은 자동 적용 안 함(§5d)
    const benchmarkId = benchmarkBySlug.get(p.slug);
    if (!benchmarkId) { skippedUnknown++; continue; } // 무효 제안 드롭·카운트(merged 포함 — active만 링크 대상)
    await db.insert(paperBenchmarks)
      .values({ paperId, benchmarkId, source: "note_auto", quotes: p.quotes.length > 0 ? p.quotes : null })
      .onConflictDoUpdate({
        target: [paperBenchmarks.paperId, paperBenchmarks.benchmarkId],
        set: { quotes: sql`coalesce(${paperBenchmarks.quotes}, excluded.quotes)` }, // quotes만 — source 불변
      });
    if (!alreadyLinked) autoApplied++; // 기존 링크 보강은 "즉시 링크 건수"가 아니다(카운터 의미 보존)
  }
  const candidates = [
    ...(out.areaSuggest ? [{ kind: KIND_OF.area, p: out.areaSuggest }] : []),
    ...depositTasks.map((p) => ({ kind: KIND_OF.task, p })),
    ...depositConcepts.map((p) => ({ kind: KIND_OF.concept, p })),
    ...depositBenchmarks.map((p) => ({ kind: KIND_OF.benchmark, p })),
  ];
  // 후보 0건 조기 반환은 두지 않는다 — 빈 배열 순회는 어차피 no-op이고, 출구가 하나여야
  // 아래 passBVersion 기록이 "제안 0건" 경로에서 빠지지 않는다(0건도 B가 정상 처리한 것이다).
  let n = 0;
  for (const c of candidates) {
    if (seen.has(`${c.kind}:${c.p.slug}`)) continue;
    await db.insert(classifyInbox).values({
      kind: c.kind,
      status: "pending",
      payload: { paperId, slug: c.p.slug, reason: c.p.reason, quotes: c.p.quotes, isNew: c.p.isNew === true },
    });
    seen.add(`${c.kind}:${c.p.slug}`); // 같은 출력 안의 동일 (kind,slug) 반복도 차단 — LLM 출력 불신
    n++;
  }
  await db.update(paperNotes).set({ passBVersion: PASS_B_VERSION }).where(eq(paperNotes.paperId, paperId));
  return { deposited: n, autoApplied, skippedUnknown, skippedRejected };
}
