/**
 * GET /api/palette — ⌘K 커맨드 팔레트 소스(1회 fetch 세션 캐시).
 *   논문(id·제목·저자·기관·앵커, 최근 추가 먼저)·태스크·개념(/concepts 목록과 같은 conceptList)·벤치마크·기관(흡수 제외)·정적 페이지.
 *   논문의 기관은 지도·서재·논문 머리와 같은 한 규칙(institutions/display.ts — paper_institutions를 상위로 접은 이름, 기관 스펙 §15).
 *   매칭은 클라가 matchNodes(singularity) 재사용 — 각 항목을 MatchableNode 필드로 평탄화해 전달.
 * GET /api/palette?q= — 저자 검색(감사 B5 A111): 저자는 규모가 커서 위 소스에 싣지 않고 질의마다 서버에서 찾는다
 *   (authors.ts — 이름·별칭 ILIKE, 상위 N). 이 모드는 저자 항목만 돌려준다.
 * GET /api/palette?q=&scope=anchor — /anchors 후보 검색: 개념·태스크만(entityId 포함 · 이미 앵커 제외 — anchor-candidates.ts).
 */
import { NextResponse } from "next/server";
import { eq, count, desc, asc } from "drizzle-orm";
import { db } from "@/db/client";
import {
  papers,
  paperAuthors,
  authors,
  paperTasks,
  tasks,
  benchmarks,
  paperBenchmarks,
} from "@/db/schema";
import { conceptList } from "@/classify/lens-queries";
import { nodeAlias } from "@/graph/node-alias";
import { t } from "@/app/terms";
import { inboxHref } from "@/inbox/streams";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { loadPaperOrgs, orgLine, orgSearchLine } from "@/institutions/display";
import { institutionPaletteItems } from "./institutions";
import { authorPaletteItems } from "./authors";
import { anchorCandidatePaletteItems } from "./anchor-candidates";

export const dynamic = "force-dynamic";

// 팔레트 항목: 이동 대상(href)+표시(label/sub)+matchNodes용 매칭 필드(제목·별칭·org·태스크·Area·메서드).
export type PaletteItem = {
  id: string;
  type: "paper" | "task" | "concept" | "benchmark" | "institution" | "author" | "page";
  label: string; // 표시 제목
  sub: string | null; // 보조 라인(저자·편수·설명)
  href: string;
  // MatchableNode 평탄 필드 — 클라 matchNodes가 이 셋으로 질의.
  title: string;
  alias: string;
  org?: string | null; // 논문: 접기 전 기관 이름 한 줄(검색 재료 — display.ts orgSearchLine). 표시는 sub
  orgs?: string[]; // 논문: 기관 한 줄 표시 이름(상위로 접음 — 지도 노드 orgs와 같은 값)
  primaryTaskSlug?: string | null;
  anchorName?: string | null; // 논문의 앵커 이름(잔여 null) — matchNodes의 anchorName 필드
  methodSlugs?: string[];
  entityId?: string; // 개념·태스크 uuid — 앵커 후보 검색(scope=anchor)만 싣는다(/anchors 미리보기·올리기 인자)
};

export async function GET(req?: Request) {
  const sp = req ? new URL(req.url).searchParams : null;
  const q = sp?.get("q") ?? null;
  if (q != null && sp?.get("scope") === "anchor") return NextResponse.json({ items: await anchorCandidatePaletteItems(db, q) });
  if (q != null) return NextResponse.json({ items: await authorPaletteItems(db, q) });

  const items: PaletteItem[] = [];

  // ── 논문: 제목·1저자·기관·주 태스크·앵커 — 최근 추가 먼저(빈 질의 "최근 논문"이 이 순서를 쓴다, audit A27) ──
  const paperRows = await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .orderBy(desc(papers.createdAt), asc(papers.id));
  // 1저자명(position 0) 맵.
  const firstAuthorRows = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const firstOf = new Map(firstAuthorRows.map((a) => [a.paperId, a]));
  // 논문 → 기관 이름(display.ts 로더 1회 — 지도·서재·논문 머리와 같은 규칙. 구 "papers.org → 1저자 소속" 사슬은 지웠다).
  const orgsOf = await loadPaperOrgs(db);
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
    const orgs = orgsOf.get(p.id);
    const org = orgLine(orgs); // 보조 줄의 기관 = 첫 이름(상위로 접음)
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
      // 1저자명도 별칭에 싣는다(감사 B5 A111 — "Vaswani"로 그 논문이 나오게). 표시는 sub가 이미 한다.
      alias: fa?.name ? `${nodeAlias(title)} ${fa.name}` : nodeAlias(title),
      // 기관 검색 — 접은 이름(orgs)과 접기 전 이름(org)을 함께 싣는다("Alibaba"로도 "Qwen"으로도 그 논문이 나오게).
      org: orgSearchLine(orgs),
      orgs: orgs?.names ?? [],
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
      sub: "태스크",
      href: `/tasks/${t.slug}`,
      title: t.name,
      alias: t.slug,
      primaryTaskSlug: t.slug,
    });
  }

  // ── 개념: /concepts 목록과 같은 원천(conceptList — 1편 이상 · active만, audit A26) → 개념 렌즈 딥링크 ──
  for (const m of await conceptList(db)) {
    items.push({
      id: `concept:${m.slug}`,
      type: "concept",
      label: m.name,
      sub: `개념 · ${m.count}편`,
      href: `/concepts/${m.slug}`,
      title: m.name,
      alias: m.slug,
      methodSlugs: [m.slug],
    });
  }

  // ── 벤치마크: 이름·slug·별칭 → /benchmarks/<slug> (벤치마크 플랜 Task 6 Step 1b ③). 포함 근거:
  //    사용자가 "AIME"처럼 벤치마크명으로 찾는 것이 자연스럽다(⌘K가 전역 점프의 정면 진입로).
  //    편수 하한(0편 포함)이 없는 이유: benchmarks 테이블 자체가 이미 실체화된 소수 카탈로그다(시드·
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
    { label: t("graph"), href: "/graph", keywords: "graph map 지도 연구 그래프 특이점" }, // "연구 그래프"는 옛 이름 — 검색 별칭으로만 남긴다
    // 관측 일지(2026-10-21) — 지도 모드 줄 "일지" 링크 말고도 ⌘K에서 바로. 백링크는 폴백 /graph.
    { label: t("journal"), href: "/graph/journal", keywords: "journal 관측 일지 세션 질문 언제 다시 본 별 계보 두루마리" },
    { label: t("fields"), href: "/tasks", keywords: "tasks area 태스크 분야 렌즈 탐색 explore fields" },
    { label: t("concepts"), href: "/concepts", keywords: "concepts method 개념 렌즈" },
    // Task 6 리뷰 minor 1: 목록 페이지 진입로 — 없으면 /benchmarks가 백링크로만 닿는다.
    { label: t("benchmarks"), href: "/benchmarks", keywords: "benchmarks benchmark 벤치마크 평가" },
    { label: t("venues"), href: "/venues", keywords: "venues venue 출처 학회 저널 렌즈" },
    // 인용 빈틈 — 2026-10-21 추천 2묶음 C부터 /recommend "원천별 보기 — 빈틈" 절(옛 /gaps는 redirect). 검색 낱말은 그대로 통한다.
    { label: t("gaps"), href: "/recommend#src-gap", keywords: "gaps 빈틈 인용 빈틈 수집 후보" },
    // 추천(2026-10-21 추천 스펙 §4) — 이번 주 밖의 논문 5편·지난 묶음·요인·[새로 뽑기]. 홈 읽기 블록 "모두 보기"말고도 ⌘K에서 바로.
    { label: t("recommend"), href: "/recommend", keywords: "recommend 추천 이번 주 밖의 논문 묶음 새로 뽑기 수집 관심 없음" },
    { label: t("authors"), href: "/authors", keywords: "authors 저자" },
    { label: t("institutions"), href: "/institutions", keywords: "institutions 기관 organization 소속" },
    // 판단 화면은 인박스 한 곳(2026-10-04 인박스 스펙 H1) — 흐름 항목은 그 흐름의 인박스로 간다(inboxHref).
    //   옛 경로 이름(reconcile·confirm·proposals)은 검색 별칭으로만 남긴다.
    { label: t("citationReview"), href: inboxHref("citation"), keywords: "reconcile 대사 대조 재검토 인용 확인" },
    // W1-A1: 운영 덱 2면(분류 인박스·게재처 확정)이 ⌘K에서 빠져 있던 것 보강.
    { label: t("inbox"), href: inboxHref(), keywords: "inbox 인박스 분류 트리아지 판단 대기" },
    { label: t("venueConfirm"), href: inboxHref("venue"), keywords: "venues confirm 출처 확정 게재처 정본" },
    { label: t("status"), href: "/status", keywords: "status 상태 운영 상태 자동화 작업 신선도 스케줄 job 러너" },
    // audit A96: 잡 관리(켜기·상한·[지금 실행])는 /status 안 링크로만 닿았다.
    { label: t("jobs"), href: "/status/jobs", keywords: "jobs job 잡 관리 데몬 상한 지금 실행 curate llm 정책" },
    // 큐레이터 제안 전용 화면(2026-10 — 잡 관리에서 이사). "큐레이터 제안" 옛 이름도 검색 별칭으로 남긴다.
    { label: t("conceptProposals"), href: inboxHref("concept"), keywords: "concept proposals 개념 제안 큐레이터 제안 curate 병합 폐기 분리 개명" },
    // /review(기억 회수)는 2026-10-20 은퇴 — 하이라이트 회수는 홈 스포트라이트 "하이라이트 회수" 카드·논문 페이지 하이라이트 탭.
    // 앵커 공간: 앵커 관리(순서·색·승격 미리보기) — 레일·지도 범례 링크 말고도 ⌘K에서 바로.
    { label: t("anchors"), href: "/anchors", keywords: "anchors anchor 앵커 관리 축 순서 색 승격 미리보기" },
    // 스포트라이트 점수 내역(2026-10-02 홈 재설계 §7) — 홈 카드 ⋯ "왜 이 카드인가"·목록 "모두 보기" 말고도 ⌘K에서 바로.
    { label: t("spotlight"), href: "/spotlight", keywords: "spotlight 스포트라이트 서재 소식 카드 점수 내역 조절 숨긴 카드 초기화" },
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
