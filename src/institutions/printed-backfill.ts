/**
 * 첫 쪽 소속 이행 백필(기관 스펙 §15.5 ⑦ — 한 번) — scripts/backfill-printed-affiliations.ts와 테스트가 같이 쓰는 조각. 입력은 11-15 시험
 * (§14)의 읽기 결과(raw/batch-*.json)와 그때의 DB 저자 목록(raw/authors-at-export.json)이다 — 파일 읽기는 스크립트 몫이고 여기는 값만 받는다.
 * 한 트랜잭션에서 차례로:
 *   ⓐ S2 문자열을 저자에게 옮긴다 — authors.s2_affiliations가 빈 저자에게만, 그 저자의 가장 최근 수확 논문 행(s2_fetched_at 내림 → 논문 id·
 *      위치)의 배열 그대로(저자가 프로필을 고쳤으면 새 값이 이긴다 · 논문 수확이 빈 칸만 채우는 규칙 — ingest/paper-authors.ts와 같다).
 *   ⓑ paper_authors.affiliations/affiliation을 비운다 — 그 칸의 뜻이 "첫 쪽에 그 저자로 적힌 소속"으로 바뀌었다(§15.1). ⓐⓑ 둘 다 읽은 결과가
 *      없는 논문의 행만 본다(ofUnreadPaper — 첫 실행에는 읽기 원본이 전부 null이라 전부와 같다).
 *   ⓒ 시험값을 저자 목록(위치 0~39 — 시험이 실은 범위)이 그때와 같은 논문에만 source dryrun으로 적용한다. 검증은 소속 읽기 잡의 파서
 *      (parsePrintedAnswer), 적용은 잡의 applyPrintedRead 그대로다(규칙 한 벌). 첫 쪽에 소속이 없던 논문·목록이 바뀐 논문·형식이 어긋난
 *      논문은 읽기 원본을 null로 두어 잡이 읽는다. 잡이 이미 읽은 논문(source llm)은 덮지 않는다.
 *   ⓓ 씨앗 적용(applySeedAliases — 새 인쇄 이름을 원장에 들이고 재구축까지).
 *   ⓔ 링크가 바뀐 프로필 기관에 갱신 요청 — 옛 링크(S2 프로필 문자열)로 LLM이 쓴 절("서재에서의 궤적" — Stanford 절이 GNMT를 들었다)과
 *      그 기준선을 기관 검증이 새 링크로 다시 쓰게 한다(POST /api/institutions/[id]/refresh와 같은 칸: 플래그 now · attempts 0).
 * 첫 문장은 읽는 세 표의 잠금(share row exclusive — 계획과 쓰기 사이에 다른 쓰기가 끼지 않게, 읽기는 막지 않는다).
 * 셈만(apply false)도 같은 트랜잭션을 끝까지 돌리고 되감는다 — 씨앗·이후 링크·갱신 요청 수까지 적용과 같은 값이 나오고 쓰기는 0이다.
 * 다시 돌리기: ⓐⓑ는 첫 실행(dryrun 읽기가 아직 없을 때)에만 한다. 그 뒤에는 새 코드의 저자 행 교체가 첫 쪽 값을 옮겨 둔 행이 있어
 * (읽기 원본만 비워진 논문) ⓐ가 첫 쪽 이름을 S2 프로필 칸으로 옮기고 ⓑ가 지우게 된다. ⓒ는 같은 값을 다시 쓰고 ⓓⓔ는 그 결과로 다시 돈다.
 * 옛 데몬·웹(S2 문자열을 저자 행에 다시 쓰는 코드)이 도는 동안에는 적용하지 않는다 — CLI가 acquireBackfillExclusive로 막는다.
 */
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import {
  NOTE_RUNNER_LOCK_KEY, PAPER_INSTITUTION_VIA, authors, institutions, paperAuthors, paperInstitutions, papers,
  type PaperInstitutionVia, type PrintedAffiliations,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { applyPrintedRead, parsePrintedAnswer, printedPositions, type ParsedPrinted } from "./printed";
import { applySeedAliases, type SeedApplyResult } from "./seed";

/** 시험 입력이 실은 저자 위치 상한(authors-at-export.json — 위치 0~39). 지금 목록도 이 범위만 대조한다. */
export const DRYRUN_POSITION_LIMIT = 40;
/** 시험값의 읽은 시각 — 고정이라 다시 돌려도 읽기 원본이 같은 값이 된다. */
export const DRYRUN_READ_AT = new Date("2026-11-15T09:00:00Z");
/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 말고 남은 앱 연결을 셀 때 쓰는 이름 목록과 짝). */
export const BACKFILL_APPLICATION_NAME = "ah-backfill-printed";
/** 이 이름의 연결이 남아 있으면 적용하지 않는다 — 웹 풀(postgres.js 기본 이름)·러너 데몬. psql 같은 사람 세션은 세지 않는다. */
const APP_CONNECTION_NAMES = ["postgres.js", "ah-note-runner"];

/** 저자 한 자리 [위치, 이름] — authors-at-export.json의 형상 그대로(위치순). */
export type AuthorSlot = readonly [position: number, name: string];
/**
 * 시험 읽기 한 편(raw/batch-*.json 한 항목). 내용 칸은 파일에서 온 값이라 형을 믿지 않는다 — 형식은 잡의 파서가 본다(dryrunToParsed).
 * confidence·note는 저장 형상(PrintedAffiliations)에 없는 칸이라 읽지 않는다.
 */
export type DryrunPaper = { paperId: string; hasAffiliationInfo: unknown; institutions: unknown; authorsWithoutAffiliation: unknown };
/** 시험 입력 당시 DB 저자 목록(authors-at-export.json의 papers) — 논문 id → 위치 < DRYRUN_POSITION_LIMIT인 자리(위치순). authorCount는 읽지 않는다. */
export type DryrunAuthorLists = Record<string, { authors: AuthorSlot[] }>;
export type BackfillInput = { papers: DryrunPaper[]; authorsAtExport: DryrunAuthorLists };

export type BackfillCounts = {
  /** ⓐⓑ를 했나 — dryrun 읽기가 아직 없을 때만(헤더 "다시 돌리기"). */
  firstRun: boolean;
  /** ⓐ S2 문자열을 받은 저자 수. */
  movedS2: number;
  /** ⓑ 값이 있다가 비워진 저자 행 수. */
  clearedRows: number;
  /** ⓒ 시험값을 적용한 논문 수(다시 돌리면 같은 값을 다시 쓴다). */
  applied: number;
  /** 저자 목록이 그때와 다른 논문 — 잡이 읽는다. */
  skippedChanged: number;
  /** 첫 쪽에 소속이 없던 논문(hasAffiliationInfo false) — 잡이 읽는다. */
  skippedNoInfo: number;
  /** 형식이 잡의 파서를 못 지난 논문 — 잡이 읽는다. */
  skippedInvalid: number;
  /** 잡이 이미 읽은 논문(source llm) — 덮지 않는다. */
  skippedRead: number;
};
export type LinkCounts = Record<PaperInstitutionVia, number>;
export type BackfillSkipped = { changed: string[]; noInfo: string[]; invalid: { paperId: string; error: string }[]; read: string[] };
export type BackfillReport = BackfillCounts & {
  /** ⓓ 씨앗 적용 결과. */
  seed: SeedApplyResult;
  /** paper_institutions via별 행 수 — 백필 앞·뒤. */
  links: { before: LinkCounts; after: LinkCounts };
  /** ⓔ 갱신을 요청한 프로필 기관(slug 오름). */
  profileRefresh: string[];
  skipped: BackfillSkipped;
};

// ── 순수 ───────────────────────────────────────────────────────────────────────────────────

/** 지금 목록이 그때 목록과 같은가 — 위치와 이름이 순서대로 모두 같아야 한다(빈 번호도 같은 자리여야 한다). 두 목록 다 위치순이다. */
export function sameAuthorList(now: readonly AuthorSlot[], then: readonly AuthorSlot[]): boolean {
  return now.length === then.length && now.every(([position, name], i) => position === then[i][0] && name === then[i][1]);
}

/**
 * 시험 읽기 한 편 → 잡의 읽기 값(authorListMatches null — 시험은 첫 쪽 저자와 DB 목록을 대조하지 않았다 · unassigned =
 * authorsWithoutAffiliation). 잡의 파서를 그대로 지난다(JSON 한 개로 넘긴다): 종류 어휘·이름 길이·칸 형식이 어긋나면 그 편을 버리고, 위치는
 * 그때 목록에 있던 위치만 남는다(printedPositions — 잡이 프롬프트에 실은 목록에 쓰는 규칙과 같다). 형상 밖 칸은 여기서 떨어진다.
 */
export function dryrunToParsed(p: DryrunPaper, listed: readonly AuthorSlot[]): ReturnType<typeof parsePrintedAnswer> {
  const answer = { hasInfo: true, authorListMatches: null, institutions: p.institutions, unassigned: p.authorsWithoutAffiliation };
  return parsePrintedAnswer(JSON.stringify(answer), printedPositions(listed.map(([position, name]) => ({ position, name }))));
}

// ── DB ─────────────────────────────────────────────────────────────────────────────────────

/** 읽은 결과(status read)가 없는 논문의 저자 행 — ⓐⓑ의 대상. 읽은 논문의 행은 이미 첫 쪽 투영이라(applyPrintedRead가 같은 트랜잭션에서
 *  쓴다) 옮기면 첫 쪽 이름이 S2 프로필 칸으로 새고, 비우면 그 논문의 저자별 링크가 사라진다. 첫 실행에는 읽기 원본이 전부 null이라 전부다. */
const ofUnreadPaper = sql`not exists (select 1 from ${papers} where ${papers.id} = ${paperAuthors.paperId} and ${papers.printedAffiliations}->>'status' = 'read')`;
const hasAffiliations = sql`jsonb_array_length(${paperAuthors.affiliations}) > 0`;
/** ⓑ의 대상 — 값이 있는(배열 또는 첫 항목 칸) 읽지 않은 논문의 저자 행. UPDATE가 이 술어 하나를 쓴다. */
const clearable = and(or(hasAffiliations, isNotNull(paperAuthors.affiliation)), ofUnreadPaper);
const emptyS2 = sql`${authors.s2Affiliations} = '[]'::jsonb`;

/** paper_institutions via별 행 수 — 어휘 전부를 0부터 싣는다(출력이 매번 같은 칸). */
export async function countLinksByVia(db: Db): Promise<LinkCounts> {
  const out = Object.fromEntries(PAPER_INSTITUTION_VIA.map((v) => [v, 0])) as LinkCounts;
  const rows = await db
    .select({ via: paperInstitutions.via, n: sql<number>`count(*)::int` })
    .from(paperInstitutions)
    .groupBy(paperInstitutions.via);
  for (const r of rows) out[r.via] = Number(r.n);
  return out;
}

/** postgres-js는 배열, PGlite 드라이버는 { rows }를 돌려준다 — db.execute 결과를 한 자리에서 편다(jobs/view.ts와 같은 관용). */
function rowsOf<T>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  return (res as { rows?: T[] } | null)?.rows ?? [];
}

/** 기관 → 링크된 논문 id들(정렬해 이은 문자열) — ⓔ "링크가 바뀐 기관"의 재료. */
async function paperSetsByInstitution(db: Db): Promise<Map<string, string>> {
  const rows = await db.select({ inst: paperInstitutions.institutionId, paper: paperInstitutions.paperId }).from(paperInstitutions);
  const sets = new Map<string, string[]>();
  for (const r of rows) sets.set(r.inst, [...(sets.get(r.inst) ?? []), r.paper]);
  return new Map([...sets].map(([inst, ids]) => [inst, ids.sort(cmpStr).join(",")]));
}

/**
 * 적용 전 확인(CLI가 --apply 앞에 부른다): 이 연결로 러너 데몬 잠금(advisory NOTE_RUNNER_LOCK_KEY)을 쥐고, 다른 앱 연결이 남았는지 본다.
 * 잠금은 세션에 붙어 연결이 닫힐 때까지 간다 — 그 사이 데몬이 뜨면 잠금을 못 얻고 물러난다(daemon-startup). 둘 중 하나라도 걸리면 이유를 돌려준다.
 */
export async function acquireBackfillExclusive(db: Db): Promise<{ ok: true } | { ok: false; reason: string }> {
  const lock = rowsOf<{ ok: boolean }>(await db.execute(sql`select pg_try_advisory_lock(${sql.raw(String(NOTE_RUNNER_LOCK_KEY))}) as ok`));
  if (!lock[0]?.ok) return { ok: false, reason: `러너 데몬이 잠금(advisory ${NOTE_RUNNER_LOCK_KEY})을 쥐고 있다 — 데몬을 내린 뒤 다시` };
  const others = rowsOf<{ name: string; n: number }>(await db.execute(sql`
    select application_name as name, count(*)::int as n from pg_stat_activity
    where datname = current_database() and pid <> pg_backend_pid() and backend_type = 'client backend'
      and application_name in (${sql.join(APP_CONNECTION_NAMES.map((n) => sql`${n}`), sql`, `)})
    group by application_name order by application_name`));
  if (others.length > 0) {
    return { ok: false, reason: `다른 앱 연결이 남아 있다(${others.map((r) => `${r.name} ${r.n}`).join(" · ")}) — 웹·데몬을 내린 뒤 다시` };
  }
  return { ok: true };
}

type Plan = {
  /** ⓐ 저자 → 옮길 S2 문자열(저자 id 순). */
  moves: { authorId: string; affiliations: string[] }[];
  /** ⓒ 적용할 읽기 값(논문 id 순). */
  reads: { paperId: string; value: ParsedPrinted }[];
  skipped: BackfillSkipped;
};

/** 계획(읽기만) — 트랜잭션 안에서 잠금 뒤에 부른다. ⓐⓑ는 ⓒ보다 먼저 돌지만 저자 목록·읽기 원본을 건드리지 않아 계획이 그대로 맞다. */
async function planBackfill(tx: Db, input: BackfillInput, firstRun: boolean): Promise<Plan> {
  const moves: Plan["moves"] = [];
  if (firstRun) {
    // ⓐ 저자별 가장 최근 수확 논문의 행(수확 시각 내림 → 논문 id·위치 — 같은 입력이면 같은 고름).
    const s2Rows = await tx
      .select({ authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations })
      .from(paperAuthors)
      .innerJoin(papers, eq(papers.id, paperAuthors.paperId))
      .where(and(hasAffiliations, ofUnreadPaper))
      .orderBy(sql`${papers.s2FetchedAt} desc nulls last`, paperAuthors.paperId, paperAuthors.position);
    const latestByAuthor = new Map<string, string[]>();
    for (const r of s2Rows) if (!latestByAuthor.has(r.authorId)) latestByAuthor.set(r.authorId, r.affiliations);
    const emptyIds = new Set((await tx.select({ id: authors.id }).from(authors).where(emptyS2)).map((r) => r.id));
    for (const [authorId, affiliations] of [...latestByAuthor].sort(([a], [b]) => cmpStr(a, b))) {
      if (emptyIds.has(authorId)) moves.push({ authorId, affiliations });
    }
  }

  // ⓒ 지금 목록(위치 < 상한, 위치순)과 지금 읽기 원본.
  const listRows = await tx
    .select({ paperId: paperAuthors.paperId, position: paperAuthors.position, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(lt(paperAuthors.position, DRYRUN_POSITION_LIMIT))
    .orderBy(paperAuthors.paperId, paperAuthors.position);
  const nowLists = new Map<string, AuthorSlot[]>();
  for (const r of listRows) {
    const list = nowLists.get(r.paperId) ?? [];
    list.push([r.position, r.name]);
    nowLists.set(r.paperId, list);
  }
  const printedById = new Map<string, PrintedAffiliations>();
  for (const r of await tx.select({ id: papers.id, v: papers.printedAffiliations }).from(papers).where(isNotNull(papers.printedAffiliations))) {
    if (r.v) printedById.set(r.id, r.v);
  }

  const skipped: BackfillSkipped = { changed: [], noInfo: [], invalid: [], read: [] };
  const reads: Plan["reads"] = [];
  const sorted = [...input.papers].sort((a, b) => cmpStr(a.paperId, b.paperId));
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i];
    // 같은 논문이 두 번이면 어느 값을 쓸지 정할 수 없다 — 입력 파일이 깨진 것이니 아무것도 쓰지 않고 멈춘다.
    if (i > 0 && sorted[i - 1].paperId === p.paperId) throw new Error(`시험값에 같은 논문이 두 번 있다: ${p.paperId}`);
    if (p.hasAffiliationInfo === false) { skipped.noInfo.push(p.paperId); continue; }
    if (p.hasAffiliationInfo !== true) { skipped.invalid.push({ paperId: p.paperId, error: "hasAffiliationInfo가 boolean이 아님" }); continue; }
    const prev = printedById.get(p.paperId);
    if (prev?.status === "read" && prev.source === "llm") { skipped.read.push(p.paperId); continue; }
    const then = input.authorsAtExport[p.paperId]?.authors;
    if (!then || !sameAuthorList(nowLists.get(p.paperId) ?? [], then)) { skipped.changed.push(p.paperId); continue; }
    const parsed = dryrunToParsed(p, then);
    if (!parsed.ok) { skipped.invalid.push({ paperId: p.paperId, error: parsed.error }); continue; }
    reads.push({ paperId: p.paperId, value: parsed.value });
  }
  return { moves, reads, skipped };
}

/** ⓐⓑⓒ 쓰기. 셈은 실제로 바뀐 행 — ⓐ는 빈 칸 술어를 UPDATE에 다시 건다. */
async function writePlan(tx: Db, plan: Plan, firstRun: boolean): Promise<{ movedS2: number; clearedRows: number }> {
  let movedS2 = 0;
  for (const m of plan.moves) {
    const r = await tx
      .update(authors)
      .set({ s2Affiliations: m.affiliations })
      .where(and(eq(authors.id, m.authorId), emptyS2))
      .returning({ id: authors.id });
    movedS2 += r.length;
  }
  const cleared = firstRun
    ? await tx.update(paperAuthors).set({ affiliations: [], affiliation: null }).where(clearable).returning({ paperId: paperAuthors.paperId })
    : [];
  // 논문마다 savepoint 하나(applyPrintedRead가 여는 트랜잭션이 여기서는 중첩된다). 예상 목록(expect)은 넘기지 않는다 — 대조는 계획이 했다.
  for (const r of plan.reads) await applyPrintedRead(tx, r.paperId, r.value, { source: "dryrun", model: null, readAt: DRYRUN_READ_AT });
  return { movedS2, clearedRows: cleared.length };
}

/** ⓔ 링크된 논문 집합이 바뀐 프로필 기관(흡수 안 됨)에 갱신 요청 — refresh API와 같은 두 칸. 돌려주는 값은 slug 오름. */
async function requestProfileRefresh(tx: Db, before: Map<string, string>, after: Map<string, string>, now: Date): Promise<string[]> {
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((id) => before.get(id) !== after.get(id));
  if (changed.length === 0) return [];
  const rows = await tx
    .update(institutions)
    .set({ profileRefreshRequestedAt: now, verifyAttempts: 0 })
    .where(and(inArray(institutions.id, changed), isNotNull(institutions.profileCheckedAt), isNull(institutions.mergedIntoId)))
    .returning({ slug: institutions.slug });
  return rows.map((r) => r.slug).sort(cmpStr);
}

/** 셈만의 되감기 표지 — 트랜잭션을 던져 되감고 보고는 들고 나온다. */
class DryRunRollback extends Error {
  constructor(readonly report: BackfillReport) {
    super("dry run — 되감기");
  }
}

/**
 * 이행 ⓐ~ⓔ 한 트랜잭션. apply false = 셈만 — 같은 트랜잭션을 끝까지 돌리고 되감는다(쓰기 0, 수는 적용과 같다).
 * 실패하면 아무것도 남지 않는다(씨앗 적용까지 한 트랜잭션 — 중간 상태를 옛 웹이 보지 않는다).
 */
export async function runPrintedBackfill(db: Db, input: BackfillInput, opts: { apply: boolean; now?: Date }): Promise<BackfillReport> {
  const now = opts.now ?? new Date();
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`lock table ${papers}, ${paperAuthors}, ${authors} in share row exclusive mode`);
      const before = await countLinksByVia(tx);
      const setsBefore = await paperSetsByInstitution(tx);
      const [{ n: dryrunReads }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(papers)
        .where(sql`${papers.printedAffiliations}->>'source' = 'dryrun'`);
      const firstRun = Number(dryrunReads) === 0;
      const plan = await planBackfill(tx, input, firstRun);
      const written = await writePlan(tx, plan, firstRun);
      const seed = await applySeedAliases(tx);
      const profileRefresh = await requestProfileRefresh(tx, setsBefore, await paperSetsByInstitution(tx), now);
      const report: BackfillReport = {
        firstRun, movedS2: written.movedS2, clearedRows: written.clearedRows, applied: plan.reads.length,
        skippedChanged: plan.skipped.changed.length, skippedNoInfo: plan.skipped.noInfo.length,
        skippedInvalid: plan.skipped.invalid.length, skippedRead: plan.skipped.read.length,
        seed, links: { before, after: await countLinksByVia(tx) }, profileRefresh, skipped: plan.skipped,
      };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report;
    throw e;
  }
}
