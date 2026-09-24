/**
 * GET /api/palette — ⌘K 커맨드 팔레트 소스(1회 fetch 세션 캐시).
 *   논문(id·제목·저자·org·앵커)·태스크·개념(메서드 2편+)·벤치마크·기관(흡수 제외)·정적 페이지.
 *   매칭은 클라가 matchNodes(singularity) 재사용 — 각 항목을 MatchableNode 필드로 평탄화해 전달.
 */
import { NextResponse } from "next/server";
import { eq, count } from "drizzle-orm";
import { db } from "@/db/client";
import {
  papers,
  paperAuthors,
  authors,
  paperTasks,
  tasks,
  methods,
  paperMethods,
  benchmarks,
  paperBenchmarks,
} from "@/db/schema";
import { nodeAlias } from "@/graph/node-alias";
import { t } from "@/app/terms";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { institutionPaletteItems } from "./institutions";

// 팔레트 항목: 이동 대상(href)+표시(label/sub)+matchNodes용 매칭 필드(제목·별칭·org·태스크·Area·메서드).
export type PaletteItem = {
  id: string;
  type: "paper" | "task" | "concept" | "benchmark" | "institution" | "page";
  label: string; // 표시 제목
  sub: string | null; // 보조 라인(저자·편수·설명)
  href: string;
  // MatchableNode 평탄 필드 — 클라 matchNodes가 이 셋으로 질의.
  title: string;
  alias: string;
  org?: string | null;
  orgs?: string[];
  primaryTaskSlug?: string | null;
  anchorName?: string | null; // 논문의 앵커 이름(잔여 null) — matchNodes의 anchorName 필드
  methodSlugs?: string[];
};

// 개념(메서드) 자동 실체화 임계 — 서재 2편+ (스펙 §4).
const CONCEPT_MIN_PAPERS = 2;

export async function GET() {
  const items: PaletteItem[] = [];

  // ── 논문: 제목·1저자·org·주 태스크·앵커 ──
  const paperRows = await db
    .select({ id: papers.id, title: papers.title, org: papers.org })
    .from(papers);
  // 1저자명(position 0) 맵.
  const firstAuthorRows = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name, affiliation: paperAuthors.affiliation })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const firstOf = new Map(firstAuthorRows.map((a) => [a.paperId, a]));
  // 논문 → 주 태스크 slug(primaryTaskSlug 매칭 — 구 조인은 내 Area 매핑된 주 태스크만 실었다; 이제 주 태스크 전부).
  const primaryRows = await db
    .select({ paperId: paperTasks.paperId, taskSlug: tasks.slug })
    .from(paperTasks)
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .where(eq(paperTasks.isPrimary, true));
  const primaryOf = new Map(primaryRows.map((r) => [r.paperId, r.taskSlug]));
  // 논문 → 앵커 이름(로더 1회 — 잔여는 null).
  const anchorView = await loadPaperAnchors(db);

  for (const p of paperRows) {
    const title = p.title ?? "(제목 인식 중)";
    const fa = firstOf.get(p.id);
    const org = p.org ?? fa?.affiliation ?? null;
    const subParts: string[] = [];
    if (fa?.name) subParts.push(fa.name);
    if (org) subParts.push(org);
    items.push({
      id: p.id,
      type: "paper",
      label: title,
      sub: subParts.length ? subParts.join(" · ") : null,
      href: `/papers/${p.id}`,
      title,
      alias: nodeAlias(title),
      org,
      primaryTaskSlug: primaryOf.get(p.id) ?? null,
      anchorName: paperAnchorOf(anchorView, p.id).name,
    });
  }

  // ── 태스크: 이름·slug → 분야 렌즈 딥링크(렌즈는 T8) ──
  const taskRows = await db.select({ slug: tasks.slug, name: tasks.name }).from(tasks);
  for (const t of taskRows) {
    items.push({
      id: `task:${t.slug}`,
      type: "task",
      label: t.name,
      sub: "분야",
      href: `/tasks/${t.slug}`,
      title: t.name,
      alias: t.slug,
      primaryTaskSlug: t.slug,
    });
  }

  // ── 개념(메서드 2편+): 이름·slug → 개념 렌즈 딥링크(렌즈는 T9) ──
  const methodCountRows = await db
    .select({ methodId: paperMethods.methodId, n: count() })
    .from(paperMethods)
    .groupBy(paperMethods.methodId);
  const eligibleMethodIds = new Set(
    methodCountRows.filter((r) => Number(r.n) >= CONCEPT_MIN_PAPERS).map((r) => r.methodId),
  );
  const countByMethod = new Map(methodCountRows.map((r) => [r.methodId, Number(r.n)]));
  const methodRows = await db
    .select({ id: methods.id, slug: methods.slug, name: methods.name })
    .from(methods);
  for (const m of methodRows) {
    if (!eligibleMethodIds.has(m.id)) continue;
    const n = countByMethod.get(m.id) ?? 0;
    items.push({
      id: `concept:${m.slug}`,
      type: "concept",
      label: m.name,
      sub: `개념 · ${n}편`,
      href: `/concepts/${m.slug}`,
      title: m.name,
      alias: m.slug,
      methodSlugs: [m.slug],
    });
  }

  // ── 벤치마크: 이름·slug·별칭 → /benchmarks/<slug> (벤치마크 플랜 Task 6 Step 1b ③). 포함 근거:
  //    사용자가 "AIME"처럼 벤치마크명으로 찾는 것이 자연스럽다(⌘K가 전역 점프의 정면 진입로).
  //    개념의 2편+ 임계가 없는 이유: benchmarks 테이블 자체가 이미 실체화된 소수 카탈로그다(시드·
  //    승인만 행을 만든다 — benchmarkList와 같은 판단). merged 잔존 행만 제외. aliases는 alias
  //    필드에 합쳐 "aime24"류 표기 변형 질의도 맞는다(matchNodes는 소문자 contains). ──
  const benchmarkCountRows = await db
    .select({ benchmarkId: paperBenchmarks.benchmarkId, n: count() })
    .from(paperBenchmarks)
    .groupBy(paperBenchmarks.benchmarkId);
  const countByBenchmark = new Map(benchmarkCountRows.map((r) => [r.benchmarkId, Number(r.n)]));
  const benchmarkRows = await db
    .select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
    .from(benchmarks)
    .where(eq(benchmarks.status, "active"));
  for (const b of benchmarkRows) {
    const n = countByBenchmark.get(b.id) ?? 0;
    items.push({
      id: `benchmark:${b.slug}`,
      type: "benchmark",
      label: b.name,
      sub: `벤치마크 · ${n}편`,
      href: `/benchmarks/${b.slug}`,
      title: b.name,
      alias: [b.slug, ...b.aliases].join(" "),
    });
  }

  // ── 기관(기관 후속 ②): 이름·slug·별칭 원장 raw → /institutions/<slug>. 흡수된 기관 제외. ──
  items.push(...(await institutionPaletteItems(db)));

  // ── 정적 페이지 — 라벨은 terms.ts(t) 소비(G-3 E), 한국어 명은 keywords로 옮겨 검색은 그대로 통한다. ──
  const pages: { label: string; href: string; keywords: string }[] = [
    { label: t("home"), href: "/", keywords: "home 홈 관제탑" },
    { label: t("library"), href: "/library", keywords: "library 서재 라이브러리 논문" },
    { label: t("graph"), href: "/graph", keywords: "graph map 지도 연구 그래프 특이점" },
    { label: t("fields"), href: "/tasks", keywords: "tasks area 분야 렌즈 탐색 explore" },
    { label: t("concepts"), href: "/concepts", keywords: "concepts method 개념 렌즈" },
    // Task 6 리뷰 minor 1: 목록 페이지 진입로 — 없으면 /benchmarks가 백링크로만 닿는다.
    { label: t("benchmarks"), href: "/benchmarks", keywords: "benchmarks benchmark 벤치마크 평가" },
    { label: t("venues"), href: "/venues", keywords: "venues venue 출처 학회 저널 렌즈" },
    { label: t("gaps"), href: "/gaps", keywords: "gaps 빈틈 인용 빈틈 수집 후보" },
    { label: t("authors"), href: "/authors", keywords: "authors 저자" },
    { label: t("institutions"), href: "/institutions", keywords: "institutions 기관 organization 소속" },
    { label: t("citationReview"), href: "/reconcile", keywords: "reconcile 대사 대조 재검토 인용 확인" },
    // W1-A1: 운영 덱 2면(분류 인박스·게재처 확정)이 ⌘K에서 빠져 있던 것 보강.
    { label: t("inbox"), href: "/inbox", keywords: "inbox 인박스 분류 트리아지" },
    { label: t("venueConfirm"), href: "/venues/confirm", keywords: "venues confirm 게재처 확정 정본" },
    { label: t("status"), href: "/status", keywords: "status 상태 운영 상태 자동화 작업 신선도 스케줄 job 러너" },
    { label: t("review"), href: "/review", keywords: "review 리뷰 기억 회수 하이라이트 메모 복습" },
  ];
  for (const pg of pages) {
    items.push({
      id: `page:${pg.href}`,
      type: "page",
      label: pg.label,
      sub: "페이지",
      href: pg.href,
      title: pg.label,
      alias: pg.keywords,
    });
  }

  return NextResponse.json({ items });
}
