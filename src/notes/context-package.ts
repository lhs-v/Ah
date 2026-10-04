// 컨텍스트 패키지(H-1 §1) — 분리 기준 "사실은 A로, 체계는 B로"(§0 2패스).
// FactPackage(Pass A): 서재 인용 이웃(결정론 사실 — citations 직읽기, §6b 방향: citing이 cites).
// SystemPackage(Pass B): Task slug·개념 slug(현행 원천: methods — 아래 buildSystemPackage
//   주석 참조. 07-24까지 이 머리말이 "현행 원천: 동결 wikiPages concept"이라 적혀 있었는데, 그 원천이
//   0행이라 dedup이 무력화돼 기존 개념을 '신규'로 오제안한 실사고가 났다. 코드는 07-24에 methods로
//   고쳤지만 이 줄이 남아 옛 원천을 가리키고 있었다 — 08-04 정정)·거절 피드(§5d — 해당 논문 note_* rejected).
// 분야 층(구 내 Area) 주입은 인박스 여정 T6(§5)에서 폐지됐고 그 표는 앵커 묶음 0054로 사라졌다 — 앵커 주입은 앵커 묶음 스펙 A11 이월(프롬프트 버전 게이트 판단 별도).
// 전량 로드 금지 — 컬럼 투영·상한. 예산: 이웃 ≤12·거절 ≤10.
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { papers, citations, tasks, methods, benchmarks, classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { NOTE_CHANNELS, NOTE_INBOX_KINDS, linkedEntitySlugs } from "./note-channels";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";

const NEIGHBOR_CAP = 12;

export type FactPackage = { neighbors: Array<{ title: string; year: string | null; relation: "cites" | "cited_by" }> };
export type SystemPackage = {
  taskSlugs: string[];
  conceptSlugs: string[];
  rejectedRecent: Array<{ kind: string; slug: string }>;
  // A-2(§1) — 이 논문에 이미 연결된 task/concept. 프롬프트에 "재제안 금지"로 주입(2차 방어 —
  // 1차는 ingestSuggestions의 결정론 드롭). 결정론 드롭이 최종 보루라 이건 LLM 안내용일 뿐이다.
  linkedTaskSlugs: string[];
  linkedConceptSlugs: string[];
  // 벤치마크 채널(벤치마크 엔티티 Task 4·h1-6): active 벤치마크 어휘. 개념(conceptSlugs)과 달리 name도
  // 싣는 이유 — 노트는 원 표기("AIME 2024")로 언급하는데 slug(aime-2024)만 주면 LLM이 같은 것임을
  // 못 접고 isNew 발명으로 낸다(dedup이 뒤에서 접긴 하지만 어휘 재사용이 1차다). linked는 재제안 금지 줄 합류.
  benchmarks: Array<{ slug: string; name: string }>;
  linkedBenchmarkSlugs: string[];
};

export async function buildFactPackage(db: Db, paperId: string): Promise<FactPackage> {
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId })
    .from(citations)
    .where(and(or(eq(citations.citingId, paperId), eq(citations.citedId, paperId)), inArray(citations.status, CONFIRMED_CITATION_STATUSES)));
  const ids = [...new Set(rows.map((r) => (r.citingId === paperId ? r.citedId : r.citingId)))].slice(0, NEIGHBOR_CAP);
  if (ids.length === 0) return { neighbors: [] };
  const metas = await db
    .select({ id: papers.id, title: papers.title, year: papers.publicationDate })
    .from(papers)
    .where(inArray(papers.id, ids));
  const metaOf = new Map(metas.map((m) => [m.id, m]));
  const neighbors = rows
    .map((r) => {
      const otherId = r.citingId === paperId ? r.citedId : r.citingId;
      const m = metaOf.get(otherId);
      if (!m) return null;
      return { title: m.title ?? "(무제)", year: m.year, relation: r.citingId === paperId ? ("cites" as const) : ("cited_by" as const) };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .slice(0, NEIGHBOR_CAP);
  return { neighbors };
}

export async function buildSystemPackage(db: Db, paperId: string): Promise<SystemPackage> {
  // linked 3종은 채널 순회(E-Task 2 — 구 동형 조인 3쌍의 공통 1벌·linkedEntitySlugs). 순서는
  // NOTE_CHANNELS 계약(task → concept → benchmark — note-channels.ts 머리주석)이라 아래 구조 분해가
  // 그 순서에 기댄다. SystemPackage 키 배선(linkedTaskSlugs류)은 프롬프트 계약이라 여전히 수동이다.
  const [taskRows, conceptRows, rejectedRows, benchmarkRows, [linkedTaskRows, linkedConceptRows, linkedBenchmarkRows]] = await Promise.all([
    db.select({ slug: tasks.slug }).from(tasks),
    // 개념 목록 원천 = methods(실제 개념 엔티티·active) — 중복 개념 제안 방지 대조 목록(§1).
    // 07-24 수정: 구 원천은 동결·비어있는 wiki_pages(type concept)라 dedup이 무력화돼 기존 개념도
    // '신규'로 오제안했다(실사고 — multi-latent-attention 중복 등). methods가 현행 개념 slug 공간이다
    // (허브 개념 칩·/concepts 렌즈가 methods). H-3 개념층은 이 methods 위 조립 뷰이므로 slug 공간 동일.
    db.select({ slug: methods.slug }).from(methods).where(eq(methods.status, "active")),
    db
      .select({ kind: classifyInbox.kind, payload: classifyInbox.payload })
      .from(classifyInbox)
      // 논문 필터를 **limit 앞**(SQL)에 건다. 구 코드는 전 논문의 rejected 50행을 뜬 뒤 JS로 걸러
      // 이 논문 몫을 골랐는데, 개념 층 §2.1의 자동 거절(논문 이름 갈래)이 논문마다 rejected 행을
      // 꾸준히 쌓는 순간 그 50칸이 남의 논문 거절로 가득 차 **이 논문의 거절 기억이 프롬프트에서
      // 통째로 사라진다**(§5d 2차 방어 무력화 — 같은 제안이 회차마다 재상정된다).
      .where(and(
        eq(classifyInbox.status, "rejected"),
        inArray(classifyInbox.kind, [...NOTE_INBOX_KINDS]),
        sql`${classifyInbox.payload}->>'paperId' = ${paperId}`,
        // slug_taken 거절은 "죽은 점유자 때문에 못 쓴 이름"이지 나쁜 제안이 아니다 — 모델에게 거절로
        // 학습시키지 않고, 10칸도 paper_name 거절과 나눠 쓰지 않는다(최종 물결 재리뷰 #4).
        sql`coalesce(${classifyInbox.payload}->>'rejectReason', '') <> 'slug_taken'`,
      ))
      .orderBy(desc(classifyInbox.createdAt))
      .limit(50),
    // 벤치마크 어휘(h1-6) — active만(merged는 죽은 slug: conceptSlugs의 pending 제외와 같은 원칙).
    db.select({ slug: benchmarks.slug, name: benchmarks.name }).from(benchmarks).where(eq(benchmarks.status, "active")),
    // A-2(§1) — 이 논문에 이미 연결된 엔티티(재제안 금지 안내용, 2차 방어) — 채널 전 종 순회.
    Promise.all(NOTE_CHANNELS.map((ch) => linkedEntitySlugs(db, ch, paperId))),
  ]);
  const rejectedRecent = rejectedRows
    .filter((r) => (r.payload as { paperId?: string })?.paperId === paperId)
    .slice(0, 10)
    .map((r) => ({ kind: r.kind, slug: ((r.payload as { slug?: string })?.slug ?? "") }));
  return {
    taskSlugs: taskRows.map((t) => t.slug ?? "").filter(Boolean),
    conceptSlugs: conceptRows.map((c) => c.slug).filter(Boolean),
    rejectedRecent,
    linkedTaskSlugs: linkedTaskRows.filter(Boolean),
    linkedConceptSlugs: linkedConceptRows.filter(Boolean),
    benchmarks: benchmarkRows,
    linkedBenchmarkSlugs: linkedBenchmarkRows.filter(Boolean),
  };
}
