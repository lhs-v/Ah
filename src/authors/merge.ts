/**
 * 같은 사람 두 저자 행 합치기·되돌리기(저자 스펙 §17.2 · 2026-11-18 사용자 승인 "근거가 있으면 합치기"). 한 트랜잭션에 순서대로:
 *   ① 두 행 잠금(id 순) · 가드 — 둘 다 있고 아직 합쳐지지 않았다 · 같은 논문의 두 저자가 아니다 · 둘 사이에 "다른 사람" 판단이 서 있지 않다.
 *   ② 논문 행 — 합쳐질 행의 paper_authors를 정본으로 옮긴다(논문 행 잠금 먼저 — replacePaperAuthors와 같은 papers → paper_authors 순).
 *      이름(listed_name)이 빈 행은 합쳐질 행의 이름을 받는다(다음 수확이 S2 값으로 바꾼다).
 *   ③ 소속 관찰 — relations.ts moveAuthorObservations(서 있는 관찰을 정본으로 · 같은 관찰은 하나로) — 현 소속 캐시도 그 모듈이 맞춘다.
 *   ④ S2 id — 합쳐질 행의 s2_author_id·s2_id_aliases를 정본의 s2_id_aliases에 보탠다(보탠 것만 근거에 적는다).
 *   ⑤ 관계 — relations.ts recordAuthorMerge(absorbed merged_into canonical · 출처 auto|user · 근거 = 규칙의 근거 + 옮긴 것 전부) → 캐시 merged_into_id.
 *   ⑥ 다른 표기 캐시 — aliases.ts refreshAuthorAliases(합쳐질 행 먼저, 정본 뒤).
 * 합쳐진 행은 지우지 않는다(되돌리기가 그 행으로 돌아온다) — 저자 페이지는 정본으로 가고, resolveAuthor는 그 행의 S2 id로 와도 정본으로 푼다.
 * 되돌리기(undoAuthorMerge)는 근거에 적은 것으로 정확히 되감는다: 옮긴 논문 행(+ 합친 뒤 수확이 합쳐질 행의 S2 id로 정본에 붙인 행)을 돌려보내고,
 * 받은 이름은 그대로면 비우고, 관찰을 돌려보내고(relations.ts returnAuthorObservations), 보탠 S2 id를 빼고, 관계를 철회한다. 정본이 그 뒤 다른
 * 저자로 합쳐졌으면 거절한다(그 합치기를 먼저 — 쌓은 순서의 반대로).
 * "다른 사람" 판단(markAuthorsDistinct)과 그 되돌리기(undoAuthorsDistinct)도 여기서 relations.ts를 부른다.
 */
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { authors, entityRelations, paperAuthors, papers, type AuthorPersonRelationSource } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import {
  moveAuthorObservations, recordAuthorDistinct, recordAuthorMerge, retractAuthorPersonRelation, returnAuthorObservations,
} from "@/institutions/relations";
import { refreshAuthorAliases } from "./aliases";

/** 옮긴 논문 행 하나 — 되돌리기 재료. filled = 이름이 비어 합쳐질 행의 이름(그 값)을 받았다. */
export type MovedPaperRow = { paperId: string; position: number; filled: string | null };

/** 합치기 관계 근거의 옮긴 것(되돌리기가 읽는다). */
export type MergeMoves = {
  papers: MovedPaperRow[];
  observations: { moved: string[]; collapsed: { id: string; into: string }[] };
  addedS2Aliases: string[];
  /** 합쳐질 행의 S2 id 전부(s2_author_id + s2_id_aliases) — 합친 뒤 수확이 이 id로 정본에 붙인 논문 행을 되돌리기가 알아본다. */
  absorbedS2Ids: string[];
};

export type MergeOutcome =
  | { ok: true; relationId: string; inserted: boolean; moves: MergeMoves }
  | { ok: false; reason: "missing" | "same_row" | "already_merged" | "co_authors" | "marked_distinct" };

/** 거절 사유 — 사람 말(인박스 오류 줄·스크립트 출력). */
export const MERGE_REFUSAL_TEXT: Record<Exclude<MergeOutcome, { ok: true }>["reason"], string> = {
  missing: "저자를 찾을 수 없습니다",
  same_row: "같은 저자입니다",
  already_merged: "둘 중 하나가 이미 다른 저자와 합쳐져 있습니다",
  co_authors: "두 저자가 같은 논문에 함께 적혀 있어 같은 사람이 아닙니다",
  marked_distinct: "이 두 저자는 다른 사람으로 판단되어 있습니다 — 먼저 그 판단을 되돌리세요",
};

type Row = { id: string; name: string; s2AuthorId: string | null; s2IdAliases: string[]; mergedIntoId: string | null };

async function lockAuthors(tx: Db, ids: readonly string[]): Promise<Map<string, Row>> {
  const rows = await tx.select({
    id: authors.id, name: authors.name, s2AuthorId: authors.s2AuthorId, s2IdAliases: authors.s2IdAliases, mergedIntoId: authors.mergedIntoId,
  }).from(authors).where(inArray(authors.id, [...ids])).orderBy(asc(authors.id)).for("update");
  return new Map(rows.map((r) => [r.id, r] as const));
}

/** 두 저자가 함께 적힌 논문이 있나. */
export async function shareAPaper(db: Db, a: string, b: string): Promise<boolean> {
  const [row] = await db.select({ paperId: paperAuthors.paperId }).from(paperAuthors)
    .where(inArray(paperAuthors.authorId, [a, b]))
    .groupBy(paperAuthors.paperId)
    .having(sql`count(distinct ${paperAuthors.authorId}) > 1`)
    .limit(1);
  return row != null;
}

/** 둘 사이에 서 있는 "다른 사람" 판단. */
async function standingDistinct(db: Db, a: string, b: string): Promise<string | null> {
  const [row] = await db.select({ id: entityRelations.id }).from(entityRelations).where(and(
    eq(entityRelations.subjectKind, "author"), eq(entityRelations.kind, "distinct_from"), isNull(entityRelations.supersededBy),
    or(
      and(eq(entityRelations.subjectId, a), eq(entityRelations.objectAuthorId, b)),
      and(eq(entityRelations.subjectId, b), eq(entityRelations.objectAuthorId, a)),
    ),
  )).limit(1);
  return row?.id ?? null;
}

/** 논문 행 잠금 — id 순(replacePaperAuthors와 같은 papers → paper_authors 순서). */
async function lockPapers(tx: Db, paperIds: readonly string[]): Promise<void> {
  const ids = [...new Set(paperIds)].sort(cmpStr);
  if (ids.length > 0) await tx.select({ id: papers.id }).from(papers).where(inArray(papers.id, ids)).orderBy(asc(papers.id)).for("update");
}

/** 합치기 한 쌍(머리주석 ①~⑥) — 한 트랜잭션(호출자가 트랜잭션 안이면 savepoint). evidence = 규칙·사람의 근거(관계 근거에 moves와 함께 싣는다). */
export async function mergeAuthors(
  db: Db,
  p: { absorbedId: string; canonicalId: string; source: AuthorPersonRelationSource; evidence: Record<string, unknown> },
  opts: { lockPaperRows?: boolean } = {},
): Promise<MergeOutcome> {
  if (p.absorbedId === p.canonicalId) return { ok: false, reason: "same_row" };
  return db.transaction(async (tx): Promise<MergeOutcome> => {
    // 잠금 순서 = 논문 행 → 저자 행(replacePaperAuthors가 논문 행을 잠근 뒤 저자 행을 고친다 — 같은 순서라 서로 기다릴 뿐 맞물리지 않는다).
    // 규칙 회차(duplicate-run)는 paper_authors·authors 표 잠금을 이미 쥐고 있어 논문 행 잠금을 건너뛴다(lockPaperRows false — 쥐면 그 표를 기다리는
    // 인입과 맞물린다).
    if (opts.lockPaperRows !== false) {
      const pre = await tx.select({ paperId: paperAuthors.paperId }).from(paperAuthors).where(eq(paperAuthors.authorId, p.absorbedId));
      await lockPapers(tx, pre.map((r) => r.paperId));
    }
    const rows = await lockAuthors(tx, [p.absorbedId, p.canonicalId]);
    const absorbed = rows.get(p.absorbedId);
    const canonical = rows.get(p.canonicalId);
    if (!absorbed || !canonical) return { ok: false, reason: "missing" };
    if (absorbed.mergedIntoId != null || canonical.mergedIntoId != null) return { ok: false, reason: "already_merged" };
    if (await shareAPaper(tx, absorbed.id, canonical.id)) return { ok: false, reason: "co_authors" };
    if (await standingDistinct(tx, absorbed.id, canonical.id)) return { ok: false, reason: "marked_distinct" };

    const own = await tx.select({ paperId: paperAuthors.paperId, position: paperAuthors.position, listedName: paperAuthors.listedName })
      .from(paperAuthors).where(eq(paperAuthors.authorId, absorbed.id)).orderBy(asc(paperAuthors.paperId));
    await tx.update(paperAuthors)
      .set({ authorId: canonical.id, listedName: sql`coalesce(${paperAuthors.listedName}, ${absorbed.name})` })
      .where(eq(paperAuthors.authorId, absorbed.id));
    const movedPapers: MovedPaperRow[] = own.map((r) => ({ paperId: r.paperId, position: r.position, filled: r.listedName == null ? absorbed.name : null }));

    const observations = await moveAuthorObservations(tx, absorbed.id, canonical.id);

    const absorbedS2Ids = [...new Set([absorbed.s2AuthorId, ...absorbed.s2IdAliases].filter((x): x is string => x != null && x !== ""))];
    const addedS2Aliases = absorbedS2Ids.filter((x) => x !== canonical.s2AuthorId && !canonical.s2IdAliases.includes(x));
    if (addedS2Aliases.length > 0) {
      await tx.update(authors).set({ s2IdAliases: [...canonical.s2IdAliases, ...addedS2Aliases] }).where(eq(authors.id, canonical.id));
    }

    const moves: MergeMoves = { papers: movedPapers, observations, addedS2Aliases, absorbedS2Ids };
    const rel = await recordAuthorMerge(tx, {
      absorbedId: absorbed.id, canonicalId: canonical.id, source: p.source,
      evidence: { ...p.evidence, names: { absorbed: absorbed.name, canonical: canonical.name }, moves },
    });
    await refreshAuthorAliases(tx, [absorbed.id]);
    await refreshAuthorAliases(tx, [canonical.id]);
    return { ok: true, relationId: rel.id, inserted: rel.inserted, moves };
  });
}

export type UndoOutcome =
  | { ok: true; absorbedId: string; canonicalId: string; papers: number }
  | { ok: false; reason: "not_found" | "canonical_merged" };

const asMoves = (v: unknown): MergeMoves | null => {
  const m = (v as { moves?: MergeMoves } | null)?.moves;
  return m && Array.isArray(m.papers) && m.observations && Array.isArray(m.addedS2Aliases) ? m : null;
};

/** 합치기 되돌리기(머리주석) — 서 있는 merged_into 관계 하나. by = 되돌린 쪽(사람 user — 자동 규칙은 되돌리지 않는다). */
export async function undoAuthorMerge(db: Db, p: { relationId: string; by: AuthorPersonRelationSource; at: Date }): Promise<UndoOutcome> {
  return db.transaction(async (tx): Promise<UndoOutcome> => {
    const [rel] = await tx.select().from(entityRelations).where(and(
      eq(entityRelations.id, p.relationId), eq(entityRelations.subjectKind, "author"), eq(entityRelations.kind, "merged_into"),
      isNull(entityRelations.supersededBy),
    )).limit(1);
    const moves = asMoves(rel?.evidence);
    if (!rel || rel.objectAuthorId == null || !moves) return { ok: false, reason: "not_found" };
    const absorbedId = rel.subjectId;
    const canonicalId = rel.objectAuthorId;
    // 돌려보낼 논문 행 — 옮긴 논문 + 합친 뒤 수확이 합쳐질 행의 S2 id로 정본에 붙인 행. 잠금 순서는 합치기와 같다(논문 행 → 저자 행).
    const movedIds = moves.papers.map((m) => m.paperId);
    const s2Ids = moves.absorbedS2Ids ?? [];
    const backRows = () => tx.select({ paperId: paperAuthors.paperId, listedName: paperAuthors.listedName }).from(paperAuthors).where(and(
      eq(paperAuthors.authorId, canonicalId),
      or(
        movedIds.length > 0 ? inArray(paperAuthors.paperId, movedIds) : sql`false`,
        s2Ids.length > 0 ? inArray(paperAuthors.listedS2AuthorId, s2Ids) : sql`false`,
      ),
    ));
    await lockPapers(tx, (await backRows()).map((r) => r.paperId));
    const rows = await lockAuthors(tx, [absorbedId, canonicalId]);
    const canonical = rows.get(canonicalId);
    if (!canonical || !rows.has(absorbedId)) return { ok: false, reason: "not_found" };
    if (canonical.mergedIntoId != null) return { ok: false, reason: "canonical_merged" };
    const back = await backRows();
    const filled = new Map(moves.papers.filter((m) => m.filled != null).map((m) => [m.paperId, m.filled!] as const));
    for (const r of back) {
      const clear = filled.get(r.paperId) != null && r.listedName === filled.get(r.paperId);
      await tx.update(paperAuthors)
        .set(clear ? { authorId: absorbedId, listedName: null } : { authorId: absorbedId })
        .where(and(eq(paperAuthors.paperId, r.paperId), eq(paperAuthors.authorId, canonicalId)));
    }

    await returnAuthorObservations(tx, {
      fromId: absorbedId, toId: canonicalId, moved: moves.observations.moved, collapsed: moves.observations.collapsed,
      paperIds: back.map((r) => r.paperId),
    });
    if (moves.addedS2Aliases.length > 0) {
      const drop = new Set(moves.addedS2Aliases);
      await tx.update(authors).set({ s2IdAliases: canonical.s2IdAliases.filter((x) => !drop.has(x)) }).where(eq(authors.id, canonicalId));
    }
    await retractAuthorPersonRelation(tx, { id: rel.id, by: p.by, at: p.at });
    await refreshAuthorAliases(tx, [canonicalId]);
    await refreshAuthorAliases(tx, [absorbedId]);
    return { ok: true, absorbedId, canonicalId, papers: back.length };
  });
}

/** "다른 사람" — 사람 판단 하나(relations.ts). 이미 합쳐진 두 행이면 거절(먼저 합치기를 되돌린다). */
export async function markAuthorsDistinct(
  db: Db, p: { a: string; b: string; evidence?: Record<string, unknown> | null },
): Promise<{ ok: true; relationId: string } | { ok: false; reason: "missing" | "same_row" | "already_merged" }> {
  if (p.a === p.b) return { ok: false, reason: "same_row" };
  return db.transaction(async (tx) => {
    const rows = await lockAuthors(tx, [p.a, p.b]);
    const a = rows.get(p.a);
    const b = rows.get(p.b);
    if (!a || !b) return { ok: false as const, reason: "missing" as const };
    if (a.mergedIntoId != null || b.mergedIntoId != null) return { ok: false as const, reason: "already_merged" as const };
    const r = await recordAuthorDistinct(tx, { a: p.a, b: p.b, source: "user", evidence: p.evidence ?? null });
    return { ok: true as const, relationId: r.id };
  });
}

/** "다른 사람" 되돌리기 — 그 판단을 철회한다(카드가 다시 온다). */
export async function undoAuthorsDistinct(db: Db, p: { relationId: string; at: Date }): Promise<{ ok: boolean }> {
  const [rel] = await db.select({ kind: entityRelations.kind }).from(entityRelations).where(eq(entityRelations.id, p.relationId)).limit(1);
  if (!rel || rel.kind !== "distinct_from") return { ok: false };
  const r = await retractAuthorPersonRelation(db, { id: p.relationId, by: "user", at: p.at });
  return { ok: r.retracted };
}

/** 이 저자로 합쳐진 행 하나(서 있는 merged_into — 저자 페이지 `▸ 관리`의 "합친 저자" · 되돌리기는 undoAuthorMerge 그 길). papers = 옮긴 논문 행 수. */
export type AbsorbedAuthor = { relationId: string; authorId: string; slug: string; name: string; papers: number; byUser: boolean; at: Date };

/** 이 저자로 바로 합쳐진 행들(합친 날 오름 → 관계 id). 사슬의 더 앞 행(A → B → 이 저자의 A)은 B의 일이라 싣지 않는다 — 되돌리기는 쌓은 반대 순서다. */
export async function loadAbsorbedAuthors(db: Db, canonicalId: string): Promise<AbsorbedAuthor[]> {
  const rels = await db.select({
    id: entityRelations.id, subjectId: entityRelations.subjectId, source: entityRelations.source, evidence: entityRelations.evidence,
    createdAt: entityRelations.createdAt,
  }).from(entityRelations).where(and(
    eq(entityRelations.subjectKind, "author"), eq(entityRelations.kind, "merged_into"), eq(entityRelations.objectAuthorId, canonicalId),
    isNull(entityRelations.supersededBy),
  )).orderBy(asc(entityRelations.createdAt), asc(entityRelations.id));
  if (rels.length === 0) return [];
  const people = new Map((await db.select({ id: authors.id, slug: authors.slug, name: authors.name }).from(authors)
    .where(inArray(authors.id, rels.map((r) => r.subjectId)))).map((a) => [a.id, a] as const));
  return rels.flatMap((r) => {
    const a = people.get(r.subjectId);
    return a ? [{
      relationId: r.id, authorId: a.id, slug: a.slug, name: a.name, papers: asMoves(r.evidence)?.papers.length ?? 0, byUser: r.source === "user", at: r.createdAt,
    }] : [];
  });
}

/** 합쳐진 행의 정본 — 사슬 끝(합쳐지지 않은 행). 행이 없으면 null · 순환은 멈춘다(관계 쓰기가 막지만 방어). */
export async function resolveMergedAuthor(db: Db, authorId: string): Promise<string | null> {
  let id = authorId;
  for (let hop = 0; hop < 8; hop++) {
    const [row] = await db.select({ into: authors.mergedIntoId }).from(authors).where(eq(authors.id, id)).limit(1);
    if (!row) return null;
    if (row.into == null) return id;
    id = row.into;
  }
  return id;
}

/** 저자 페이지 주소가 합쳐진 행이면 정본의 slug(사슬 끝) — 페이지가 그리로 보낸다. 합쳐지지 않았거나 없으면 null. */
export async function mergedAuthorRedirectSlug(db: Db, slug: string): Promise<string | null> {
  const [row] = await db.select({ id: authors.id, into: authors.mergedIntoId }).from(authors).where(eq(authors.slug, slug)).limit(1);
  if (!row || row.into == null) return null;
  const end = await resolveMergedAuthor(db, row.id);
  if (end == null || end === row.id) return null;
  const [c] = await db.select({ slug: authors.slug }).from(authors).where(eq(authors.id, end)).limit(1);
  return c?.slug ?? null;
}
