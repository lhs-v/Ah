/**
 * GET /api/palette — ⌘K 커맨드 팔레트 소스(1회 fetch 세션 캐시).
 *   논문(id·제목·저자·org·myArea)·태스크·개념(메서드 2편+)·정적 페이지.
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
  taskAreaMap,
  myAreas,
  tasks,
  methods,
  paperMethods,
} from "@/db/schema";
import { nodeAlias } from "@/graph/node-alias";

// 팔레트 항목: 이동 대상(href)+표시(label/sub)+matchNodes용 매칭 필드(제목·별칭·org·태스크·Area·메서드).
export type PaletteItem = {
  id: string;
  type: "paper" | "task" | "concept" | "page";
  label: string; // 표시 제목
  sub: string | null; // 보조 라인(저자·편수·설명)
  href: string;
  // MatchableNode 평탄 필드 — 클라 matchNodes가 이 셋으로 질의.
  title: string;
  alias: string;
  org?: string | null;
  orgs?: string[];
  primaryTaskSlug?: string | null;
  myAreaName?: string | null;
  methodSlugs?: string[];
};

// 개념(메서드) 자동 실체화 임계 — 서재 2편+ (스펙 §4).
const CONCEPT_MIN_PAPERS = 2;

export async function GET() {
  const items: PaletteItem[] = [];

  // ── 논문: 제목·1저자·org·myArea ──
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
  // 논문 → 내 Area명(primary task→taskAreaMap→myAreas).
  const areaRows = await db
    .select({ paperId: paperTasks.paperId, name: myAreas.name, taskSlug: tasks.slug })
    .from(paperTasks)
    .innerJoin(taskAreaMap, eq(taskAreaMap.taskId, paperTasks.taskId))
    .innerJoin(myAreas, eq(myAreas.id, taskAreaMap.myAreaId))
    .innerJoin(tasks, eq(tasks.id, paperTasks.taskId))
    .where(eq(paperTasks.isPrimary, true));
  const areaOf = new Map(areaRows.map((r) => [r.paperId, { name: r.name, taskSlug: r.taskSlug }]));

  for (const p of paperRows) {
    const title = p.title ?? "(제목 인식 중)";
    const fa = firstOf.get(p.id);
    const org = p.org ?? fa?.affiliation ?? null;
    const area = areaOf.get(p.id);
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
      primaryTaskSlug: area?.taskSlug ?? null,
      myAreaName: area?.name ?? null,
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

  // ── 정적 페이지 ──
  const pages: { label: string; href: string; keywords: string }[] = [
    { label: "홈", href: "/", keywords: "home 관제탑" },
    { label: "서재", href: "/library", keywords: "library 라이브러리 논문" },
    { label: "지도", href: "/graph", keywords: "graph map 특이점" },
    { label: "분야", href: "/tasks", keywords: "tasks area 분야 렌즈" },
    { label: "개념", href: "/concepts", keywords: "concepts method 개념 렌즈" },
    { label: "출처", href: "/venues", keywords: "venues venue 출처 학회 저널 렌즈" },
    { label: "빈틈", href: "/gaps", keywords: "gaps 수집 후보" },
    { label: "저자", href: "/authors", keywords: "authors 저자" },
    { label: "인용 확인", href: "/reconcile", keywords: "reconcile 대사 대조 재검토 인용 확인" },
    // W1-A1: 운영 덱 2면(분류 인박스·게재처 확정)이 ⌘K에서 빠져 있던 것 보강.
    { label: "분류 인박스", href: "/inbox", keywords: "inbox 인박스 분류 트리아지" },
    { label: "게재처 확정", href: "/venues/confirm", keywords: "venues confirm 게재처 확정 정본" },
    { label: "운영 상태", href: "/status", keywords: "status 상태 운영 자동화 작업 신선도 스케줄 job 러너" },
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
