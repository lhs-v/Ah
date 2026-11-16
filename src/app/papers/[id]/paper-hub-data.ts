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
  paperInstitutions,
  institutions,
  paperAuthors,
  authors,
  papers,
  PAPER_TIME_KINDS,
  type PrintedAffiliations,
  type PrintedInstitution,
  type PrintedKind,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadInstitutionContext, type InstitutionRow } from "@/institutions/rebuild";
import { institutionFamily } from "@/institutions/family";
import { authorListMismatch, bylineEntries, PRINTED_MIN_FIRST_PAGE, readOf } from "@/institutions/printed-shape";
import { ymText } from "@/institutions/afterwards";
import { dateOf } from "@/institutions/relations";
import { PAPER_INSTITUTION_VIA_LABEL } from "@/app/institutions/institution-labels";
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

/** 칩을 눌러 펼치는 저자 한 줄 — 무엇이 이 칩을 세웠는지(note = 논문 첫 쪽 원문)와, 다르면 지금 소속(now).
 *  source는 늘 printed다(기관 스펙 §15 — 칩의 원천은 첫 쪽에 적힌 소속 하나). s2_profile은 아래 profile 줄의 출처 말로만 쓰인다(institution-lane). */
export type PaperInstitutionAuthor = {
  id: string; slug: string; name: string; source: "s2_profile" | "printed"; note: string; now: string | null;
  /** S2 프로필 소속(authors.s2_affiliations — 날짜 없음)이 이 칩 기관(모기업 수준)으로 접히지 않으면 그 원문(어긋남을 숨기지 않는다). */
  profile: string | null;
};

/** 펼친 칸의 확인 줄 — 저자 검증이 찾은 현 소속과 그 확인 달("2026년 10월 확인 기준 X" — 저자 소속 기록 줄 afterwards.ts와 같은 말).
 *  날짜 없는 "지금"은 쓰지 않는다(사용자 결정 11-16) — 확인 날짜를 모르면 그 사실을 적는다. S2 프로필 값은 날짜가 없어 이 줄에 오지 않는다. */
export function nowLine(current: string, checkedAt: Date | null): string {
  return checkedAt ? `${ymText(dateOf(checkedAt))} 확인 기준 ${current}` : `확인 기준 ${current} · 확인 날짜 없음`;
}

/** 펼친 칸의 각주 줄 — 첫 쪽 "Now at X" 각주는 그 판 날짜의 사실이지 오늘의 사실이 아니다(사용자 11-16: 옛 "각주 · 지금 X"):
 *  "2019년 5월 판 각주에 X"(읽은 쪽의 판 날짜 — 읽기 기록 versionDate). 판 날짜를 모르면(스탬프 없는 쪽 · 판을 적기 전 기록) 그 사실을 적는다. */
export function footnoteLine(names: readonly string[], versionDate: string | null | undefined): string {
  const list = names.join(", ");
  return versionDate && /^\d{4}-\d{2}/.test(versionDate) ? `${ymText(versionDate)} 판 각주에 ${list}` : `첫 쪽 각주에 ${list} · 판 날짜 없음`;
}

/** 근거 원문 앞말 — 저자 칸·소속 각주(affiliation)는 원문 그대로, 나머지는 어떤 표기인지 한 마디(now_at은 "지금" 줄의 재료라 근거로 오지 않는다). */
const KIND_WORD: Partial<Record<PrintedKind, string>> = { email_domain: "메일 주소", team: "팀 이름", work_done_at: "연구한 곳", visiting: "방문" };

/** 인쇄 원문 속 메일 도메인(소문자·첫 등장 순·중복 제거, ", "로 잇는다). 없으면 빈 문자열. */
function mailDomains(printed: string): string {
  const out: string[] = [];
  for (const m of printed.matchAll(/@([\w-]+(?:\.[\w-]+)+)/g)) {
    const d = m[1].toLowerCase();
    if (!out.includes(d)) out.push(d);
  }
  return out.join(", ");
}

/** 펼친 칸의 근거 한 줄(원문이 비면 기관 이름). 메일은 주소 목록 대신 도메인만(개인 주소를 펼친 칸에 늘어놓지 않는다 — 도메인을 못 찾으면 기관 이름). */
function printedNote(i: PrintedInstitution): string {
  const name = i.name.trim();
  const printed = i.printed.trim() || name;
  const text = i.kind === "email_domain" ? (mailDomains(printed) || name) : printed;
  const word = KIND_WORD[i.kind];
  return word ? `${word} ${text}` : text;
}

/** 기관 칩(기관 후속 ①) — key = institutionId. authors = 이 논문에서 그 기관으로 접힌 저자(재구축 ①과 같은 규칙).
 *  (구 title — 툴팁 문구 — 은 뺐다: 칩이 펼침 버튼(institution-lane)이 된 뒤로 그리는 곳이 없고, 링크 근거는 펼친 칸의 emptyNote가 말한다.) */
export type PaperInstitutionChip = {
  key: string; slug: string; name: string; authorCount: number; authors: PaperInstitutionAuthor[];
  /** 펼친 칸에 저자 줄이 없을 때 그 까닭 한 마디 — 기관 페이지 배지와 같은 근거 말(PAPER_INSTITUTION_VIA_LABEL)로 시작한다
   *  (첫 쪽 바이라인 · 저자별 표시 없는 소속 / 논문 단위 기관 · 서재에 적어 둔 기관 값). */
  emptyNote?: string | null;
};

/**
 * 첫 쪽 소속 읽기 상태(papers.printed_affiliations — 기관 스펙 §15.1) — 레인 아래 기준 한 마디(printedBasis)와 저자 목록 어긋남 줄의 재료.
 * read = 논문 당시 소속을 하나라도 읽음 · noInfo = 읽었는데 첫 쪽에 논문 당시 소속이 없다(now_at 각주만이어도) · failed = 읽기 실패 기록 ·
 * 아직 안 읽음(null)은 셋으로 가른다 — noFirstPage = 첫 쪽 글이 없거나 PRINTED_MIN_FIRST_PAGE보다 짧다(소속 읽기 잡이 읽지 않는다) ·
 * rereading = 저자 행에 소속이 남아 있다(저자 목록이 바뀌어 읽기 원본이 비워졌고 칩은 지난 첫 쪽 값 — 잡이 다시 읽는다) · unread = 그 밖.
 * unassigned = 첫 쪽에 이름은 있는데 소속을 못 찾은 저자 수(칩 수가 저자 수보다 적은 까닭).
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

/** 레인 아래 기준 한 마디 — 칩이 어느 원천의 소속인지(첫 쪽 읽기 상태). 못 찾은 저자 수는 읽은 논문에서만 말한다. */
export function printedBasis(p: PaperPrinted): string {
  switch (p.state) {
    case "read":
      return p.unassigned > 0 ? `논문 첫 쪽에 적힌 소속 · 첫 쪽에서 소속을 못 찾은 저자 ${p.unassigned}명` : "논문 첫 쪽에 적힌 소속";
    case "noInfo":
      return "첫 쪽에 소속 표기 없음";
    case "unread":
      return "첫 쪽 소속을 아직 읽지 않았습니다";
    case "failed":
      return "첫 쪽 소속을 읽지 못했습니다";
    case "noFirstPage":
      return "첫 쪽 글이 없어 소속을 읽지 않았습니다";
    case "rereading":
      return "저자 목록이 바뀌어 첫 쪽 소속을 다시 읽는 중 · 지난 첫 쪽 값";
  }
}

/** 저자 목록 어긋남 한 줄(§15.3) — 첫 쪽 저자가 서재 저자 목록과 다르다고 읽혔을 때만(아니면 null). "S2를 다시 받는 중"은 다시 받기로
 *  해 둔 동안(s2Pending)만 말한다 — 이미 다시 받았는데도 다르면 서재 목록 쪽을 의심하는 사실만 적는다. */
export function printedMismatchNote(p: PaperPrinted): string | null {
  if (p.authorListMatches !== false) return null;
  return p.s2Pending
    ? "첫 쪽 저자가 서재 저자 목록과 다릅니다 · S2를 다시 받는 중"
    : "첫 쪽 저자가 서재 저자 목록과 다릅니다 · 서재 저자 목록이 다른 논문의 것일 수 있습니다";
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
  institutions: PaperInstitutionChip[]; // 기관 후속 ① — 4번째 레인(InstitutionLane — 칩을 누르면 저자가 펼쳐진다)
  printed: PaperPrinted; // 기관 스펙 §15 — 첫 쪽 소속 읽기 상태(칩이 없어도 싣는다)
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
  //    링크의 재료는 논문 첫 쪽에 적힌 소속 하나다(기관 스펙 §15.2): via author_affiliation = 저자별(paper_authors.affiliations —
  //    첫 쪽 읽기의 위치별 펼침) · via paper_byline = 저자 표시 없이 적힌 기관(authorCount 0) · via paper_org = 둘 다 없을 때 서재에 적어 둔
  //    기관 값(authorCount 0). 저자 줄이 없는 두 근거는 펼친 칸 한 마디가 기관 페이지 배지와 같은 말(PAPER_INSTITUTION_VIA_LABEL)로 시작한다.
  //    소속 저자 수 내림 → 이름 오름 결정론. ──
  const piRows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
    .from(paperInstitutions)
    .innerJoin(institutions, eq(institutions.id, paperInstitutions.institutionId))
    .where(eq(paperInstitutions.paperId, paperId))
    .orderBy(desc(paperInstitutions.authorCount), asc(institutions.name));
  // 첫 쪽 읽기 원본 — 칩의 근거 원문·각주의 "지금"·바이라인 원문, 그리고 레인 아래 기준 한 마디의 재료. 칩이 없어도 읽는다
  //   (저자 목록 어긋남 줄은 칩과 무관하게 선다 — §15.3). 첫 쪽 글은 길이만(소속 읽기 잡의 대상 술어와 같은 length — 글 자체는 싣지 않는다).
  const [printedRow] = await db
    .select({ v: papers.printedAffiliations, firstPageLength: sql<number | null>`length(${papers.firstPage})`, s2Id: papers.s2Id, s2FetchedAt: papers.s2FetchedAt })
    .from(papers)
    .where(eq(papers.id, paperId));
  const printedRaw = printedRow?.v ?? null;
  const reading = readOf(printedRaw);
  // 저자 목록이 첫 쪽과 다르다고 읽혔으면 위치는 다른 사람을 가리킨다(printed-shape 머리) — 위치로 근거·"지금" 각주를 짝짓지 않는다.
  const mismatch = reading ? authorListMismatch(reading) : false;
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
  // 논문 당시 소속 항목(now_at을 뺀 다섯 종류 — §15.1)과 위치별 now_at 각주 이름(첫 등장 순·중복 제거). 이름은 trim만(별칭 원장 raw 키 규칙).
  const paperTime = (reading?.institutions ?? []).filter((i) => PAPER_TIME_KINDS.includes(i.kind));
  const nowAtByPos = new Map<number, string[]>();
  for (const i of mismatch ? [] : reading?.institutions ?? []) {
    const name = i.name.trim();
    if (i.kind !== "now_at" || !name) continue;
    for (const pos of i.authorPositions) {
      const list = nowAtByPos.get(pos) ?? [];
      if (!list.includes(name)) list.push(name);
      nowAtByPos.set(pos, list);
    }
  }
  // 칩마다 그 기관으로 접힌 저자 — 재구축 ①과 같은 규칙(행 = 논문·저자, 같은 저자의 같은 기관은 표기가 여럿이어도 1회).
  //   사용자 11-15 "호버의 소속 저자 n명보다 그 저자가 누구인지 눌렀을 때".
  const { insts, aliasMap } = piRows.length ? await loadInstitutionContext(db) : { insts: new Map<string, InstitutionRow>(), aliasMap: new Map<string, string>() };
  // "같은 기관(모기업 수준)"의 판정은 계열 한 규칙(family.ts topOf — 흡수처 해소 뒤 상위). 전엔 parent_id 한 칸을 그대로 따랐다.
  const topOf = institutionFamily(insts).topOf;
  const foldOf = (raw: string): string | undefined => aliasMap.get(aliasKey(raw));
  const paRows = piRows.length
    ? await db
      .select({
        id: authors.id, slug: authors.slug, name: authors.name, position: paperAuthors.position, affiliations: paperAuthors.affiliations,
        s2Affiliations: authors.s2Affiliations, currentAffiliation: authors.currentAffiliation, checkedAt: authors.identityCheckedAt,
      })
      .from(paperAuthors)
      .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
      .where(eq(paperAuthors.paperId, paperId))
      .orderBy(asc(paperAuthors.position))
    : [];
  const authorsByInst = new Map<string, PaperInstitutionAuthor[]>();
  for (const r of paRows) {
    const curId = r.currentAffiliation ? foldOf(r.currentAffiliation) : undefined;
    const foot = nowAtByPos.get(r.position);
    const profileTops = r.s2Affiliations.map((a) => foldOf(a)).filter((x): x is string => !!x).map(topOf);
    const seen = new Set<string>();
    for (const raw of r.affiliations) {
      const instId = foldOf(raw);
      if (!instId || seen.has(instId)) continue;
      seen.add(instId);
      // note = 그 칩을 세운 첫 쪽 원문 — 이 저자 위치를 품고 이 기관으로 접히는 논문 당시 항목(읽기 순 첫 것). 읽기가 없거나 어긋나면 소속 이름 그대로.
      const entry = mismatch ? undefined : paperTime.find((i) => i.authorPositions.includes(r.position) && foldOf(i.name) === instId);
      // S2 프로필은 날짜가 없어 근거가 아니다 — 이 기관(모기업 수준)으로 접히지 않을 때만 함께 보인다(어긋남을 숨기지 않는다).
      const profile = r.s2Affiliations.length > 0 && !profileTops.includes(topOf(instId)) ? r.s2Affiliations.join(", ") : null;
      // 뒤 소속 줄 — 논문이 직접 적은 now_at 각주가 먼저(그 판 날짜의 사실 — footnoteLine). 없으면 저자 검증이 찾은 현 소속이 같은 기관(모기업
      //   수준)으로 접히지 않을 때만(그 확인 달 — nowLine).
      const now = foot
        ? footnoteLine(foot, reading?.versionDate)
        : r.currentAffiliation && !(curId && topOf(curId) === topOf(instId)) ? nowLine(r.currentAffiliation, r.checkedAt) : null;
      const list = authorsByInst.get(instId) ?? [];
      list.push({ id: r.id, slug: r.slug, name: r.name, source: "printed", note: entry ? printedNote(entry) : raw, now, profile });
      authorsByInst.set(instId, list);
    }
  }
  // 바이라인 원문 — 재구축 ②와 같은 항목(printed-shape bylineEntries: 저자 위치 없이 적힌 논문 당시 항목 — 팀 바이라인·목록 밖 저자의 소속,
  //   저자 목록이 어긋났으면 논문 당시 항목 전부). 그 술어를 여기서 다시 적지 않는다.
  const byline = reading ? bylineEntries(reading) : [];
  const institutionChips: PaperInstitutionChip[] = piRows.map((r) => {
    if (r.via === "paper_byline") {
      // 저자 표시 없이 적힌 기관이라 펼친 칸에 저자 줄이 없다 — 그 까닭과 인쇄 원문을 말한다(Qwen Team은 실제 표기 그대로, 접기는 사람 보기·지도 몫 — §15.4).
      //   저자 목록이 어긋난 논문은 표시가 있었어도 다른 사람의 위치라 저자별로 묶지 않았다 — 그 사실을 말한다.
      const printedText = byline.find((i) => foldOf(i.name) === r.id)?.printed.trim();
      const why = mismatch ? "첫 쪽 저자가 서재 저자 목록과 달라 저자별로 묶지 않은 소속" : "저자별 표시 없이 적힌 소속";
      return {
        key: r.id, slug: r.slug, name: r.name, authorCount: r.authorCount, authors: [],
        emptyNote: [PAPER_INSTITUTION_VIA_LABEL.paper_byline, why, printedText].filter(Boolean).join(" · "),
      };
    }
    return {
      key: r.id,
      slug: r.slug,
      name: r.name,
      authorCount: r.authorCount,
      authors: authorsByInst.get(r.id) ?? [],
      emptyNote: r.via === "paper_org" ? `${PAPER_INSTITUTION_VIA_LABEL.paper_org} · 저자 줄이 아니라 서재에 적어 둔 기관 값으로 붙었습니다` : null,
    };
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
    institutions: institutionChips,
    printed,
    officialRepos,
    communityRepos,
    artifacts: artifactRows,
  };
}
