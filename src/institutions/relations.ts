/**
 * 날짜 있는 관계(entity_relations — 기관 스펙 §16)의 **유일한 쓰기 자리**이자, 그 표에서 나오는 캐시 둘의 유일한 쓰기 자리.
 *   - 저자 소속 관찰(subject author · kind affiliated_with · object_raw = 적힌 표기 그대로 — 접은 기관 id를 적지 않는다: 표기 → 기관은 별칭
 *     원장 하나의 결정이다). 출처 넷: paper_version(v2 이후 판 첫 쪽에만 적힌 이름) · now_at(첫 쪽 "Now at X" 각주) · author_verify(저자
 *     검증기의 현 소속) · user(사람 — 되돌리기). 캐시 **authors.current_affiliation = 그 저자의 서 있는 author_verify|user 관찰 중 최신**
 *     (valid_from 내림 → 적은 시각 내림). 논문 출처 관찰(앞의 둘)은 캐시에 닿지 않는다 — "이후 소속"을 보일 재료일 뿐 현 소속 판정이 아니다.
 *   - 기관 관계(subject institution · 목적어 기관 id) — part_of·merged_into(주어마다 지금 서 있는 관계 하나 — 캐시 institutions.parent_id·
 *     merged_into_id) · renamed_to·spun_out_of(기록만). 출처 셋: seed(씨앗표 — 한 번만) · llm(기관 승격) · user(별칭 재지정 API의 새 기관).
 * 쓰기마다 캐시를 **같은 트랜잭션에서** 다시 맞춘다(호출자가 트랜잭션 안이면 savepoint로 접힌다). 다시 맞추는 칸은 쓴 관계의 칸 하나뿐이다 —
 * 관계 행이 아직 없는 옛 캐시 값(이행 백필 전)을 다른 종류의 쓰기가 null로 지우지 않게.
 * 같은 관찰은 한 번: 표의 유일 제약(entity_relations_same_uq — 서 있는 행끼리, null끼리도 같다) + ON CONFLICT DO NOTHING. 겹치면 서 있던 행의
 * id를 돌려준다. "최신"이 같은 트랜잭션 안에서도 쓴 순서를 따르도록 created_at은 단조 증가 시계(writeClock)로 적는다(now()는 트랜잭션 시작 시각이다).
 * 끝난 사실은 valid_to로 닫고(prior "end"), 틀렸던 기록은 대체한다(superseded_by — prior "supersede", 기본). 사람이 되돌려 대체할 값이 없는
 * 관찰은 superseded_by = 자기 id(철회).
 * 깊이·순환 가드는 여기가 아니라 호출자(hierarchy-guards resolveHierarchy — 승격 apply·별칭 API)의 몫이다 — 이 모듈은 정한 것을 적는다.
 * 읽기(나중 화면 — "이후 소속"·기관 연혁)는 loadAuthorObservations·loadInstitutionRelations 두 함수로만 한다.
 * 관찰 근거(evidence)의 칸 하나는 이 모듈이 뜻을 정한다 — samePage(뒤 판 관찰: 그 쪽에 그 저자로 적힌 논문 당시 이름 전부, 첫 항목 = 그 쪽의
 * 주 소속 · observationSamePage). 이동 한 규칙(movement.ts)의 "함께 적힘"이 이 칸을 읽는다. 쓰기 둘: 소속 읽기 잡의 새 관찰(printed.ts
 * paperObservations — 다시 읽을 때 서 있는 같은 관찰의 근거도 새 값으로 맞춘다) · 옛 관찰의 근거 백필(extendObservationEvidence).
 * 현 소속 관찰(author_verify·user)의 **출처** 칸도 이 모듈이 뜻을 정한다(2026-11-16 — 저자 스펙 §16): { url, quote, asOf, fetchedAt } — 그 소속을
 * 적은 페이지 · 그 페이지의 문장 그대로 · 그 페이지가 밝힌 날짜(없으면 null) · 받아서 문장을 확인한 시각. 넷 중 url·quote가 있어야 출처가 있는
 * 관찰이다(observationAffiliationSource). 쓰는 자리는 저자 검증기 apply와 인박스 "출처 넣기"(둘 다 페이지를 받아 문장을 확인한 뒤에만).
 * 출처 없는 author_verify 관찰(11-16 이전 검증기가 정체성 사유만 근거로 적은 값)은 새 회차가 거둔다(settleCurrentAffiliation).
 * 저자 사이 관계(2026-11-18 — 저자 스펙 §17.2): merged_into(같은 사람 — 주어 행이 목적어 정본으로 합쳐졌다 · 캐시 authors.merged_into_id) ·
 * distinct_from(사람이 다른 사람이라고 판단 — 주어 = 두 id 중 코드유닛 순 앞). 출처 auto(결정론 규칙)·user(사람). 되돌리기는 철회(자기 id)이고
 * 근거에 retracted({ at, by })를 보탠다. 합치기·되돌리기가 저자 소속 관찰을 옮기는 일(moveAuthorObservations·returnAuthorObservations)도
 * 이 모듈이 한다 — 관찰의 주어를 바꾸는 쓰기이기 때문이다. 순서를 짜는 곳은 src/authors/merge.ts(논문 행 옮기기와 같은 트랜잭션).
 */
import { and, asc, eq, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import {
  AUTHOR_PERSON_RELATION_KINDS, authors, entityRelations, institutions,
  type AuthorObservationSource, type AuthorPersonRelationKind, type AuthorPersonRelationSource,
  type InstitutionRelationKind, type InstitutionRelationSource,
} from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";

/** 현 소속 캐시가 보는 출처 — 사람·검증기가 "지금 여기"라고 말한 것. */
export const CURRENT_AFFILIATION_SOURCES = ["author_verify", "user"] as const satisfies readonly AuthorObservationSource[];
/** 논문에서 읽은 관찰 — 소속 읽기 잡이 논문마다 통째로 맞춘다(replacePaperObservations). */
export const PAPER_OBSERVATION_SOURCES = ["paper_version", "now_at"] as const satisfies readonly AuthorObservationSource[];
/** 캐시 칸이 있는 기관 관계 — 주어마다 지금 서 있는 관계가 하나다. */
const CACHED_KINDS = ["part_of", "merged_into"] as const satisfies readonly InstitutionRelationKind[];
type CachedKind = (typeof CACHED_KINDS)[number];
const isCachedKind = (k: InstitutionRelationKind): k is CachedKind => (CACHED_KINDS as readonly string[]).includes(k);

export type AuthorObservationInput = {
  authorId: string;
  /** 적힌 표기 그대로(trim만 — 별칭 원장 raw와 같은 키 규칙). */
  raw: string;
  /** YYYY-MM-DD · null = 모름. */
  validFrom: string | null;
  source: AuthorObservationSource;
  /** 논문 출처(paper_version·now_at)만 — 그 밖의 출처는 null. */
  paperId?: string | null;
  /** "v9" — 스탬프 없는 쪽이면 null. */
  paperVersion?: string | null;
  evidence?: Record<string, unknown> | null;
};

export type AuthorObservation = {
  id: string; authorId: string; raw: string; validFrom: string | null; validTo: string | null; source: AuthorObservationSource;
  paperId: string | null; paperVersion: string | null; evidence: Record<string, unknown> | null; supersededBy: string | null; createdAt: Date;
};

export type InstitutionRelationInput = {
  subjectId: string; kind: InstitutionRelationKind; objectId: string;
  validFrom?: string | null; validTo?: string | null;
  source: InstitutionRelationSource; evidence?: Record<string, unknown> | null;
};

export type InstitutionRelation = {
  id: string; subjectId: string; kind: InstitutionRelationKind; objectId: string;
  validFrom: string | null; validTo: string | null; source: InstitutionRelationSource;
  evidence: Record<string, unknown> | null; supersededBy: string | null; createdAt: Date;
  /** 지금 서 있나 — valid_to null ∧ 대체되지 않음. */
  current: boolean;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 날짜 칸 값(YYYY-MM-DD, UTC) — 검증 시각 같은 timestamp를 관계의 날짜로 적을 때. DB timestamp 칸이 UTC 벽시계라 `::date`와 같은 날이 된다. */
export function dateOf(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function checkDate(v: string | null | undefined, what: string): string | null {
  if (v == null) return null;
  if (!DATE_RE.test(v)) throw new Error(`entity_relations ${what}가 YYYY-MM-DD가 아님: ${v}`);
  return v;
}

const eqOrNull = <T extends string>(col: Parameters<typeof eq>[0], v: T | null): SQL => (v == null ? isNull(col) : eq(col, v));

type RowValues = typeof entityRelations.$inferInsert;

/** 적은 시각 — 프로세스 안에서 늘 앞 값보다 1ms 이상 늦다(같은 트랜잭션·같은 밀리초에 적은 두 관찰도 "나중에 적은 것"이 가려진다 —
 *  now()는 트랜잭션 시작 시각이고, clock_timestamp()는 PGlite에서 밀리초 안의 두 행을 가르지 못했다). */
let lastWriteMs = 0;
function writeClock(): Date {
  lastWriteMs = Math.max(Date.now(), lastWriteMs + 1);
  return new Date(lastWriteMs);
}

/** 행 하나 넣기 — 서 있는 같은 행이 있으면 넣지 않고 그 id. created_at = writeClock()(머리주석). */
async function insertOnce(tx: Db, v: RowValues): Promise<{ id: string; inserted: boolean }> {
  const [row] = await tx.insert(entityRelations)
    .values({ ...v, createdAt: writeClock() })
    .onConflictDoNothing()
    .returning({ id: entityRelations.id });
  if (row) return { id: row.id, inserted: true };
  const [same] = await tx.select({ id: entityRelations.id }).from(entityRelations).where(and(
    eq(entityRelations.subjectKind, v.subjectKind), eq(entityRelations.subjectId, v.subjectId), eq(entityRelations.kind, v.kind),
    eqOrNull(entityRelations.objectInstitutionId, v.objectInstitutionId ?? null), eqOrNull(entityRelations.objectAuthorId, v.objectAuthorId ?? null),
    eqOrNull(entityRelations.objectRaw, v.objectRaw ?? null),
    eqOrNull(entityRelations.validFrom, v.validFrom ?? null), eq(entityRelations.source, v.source),
    eqOrNull(entityRelations.paperId, v.paperId ?? null), eqOrNull(entityRelations.paperVersion, v.paperVersion ?? null),
    isNull(entityRelations.supersededBy),
  )).limit(1);
  if (!same) throw new Error("entity_relations 삽입이 겹쳤는데 서 있는 같은 행이 없다(유일 제약 밖의 충돌)");
  return { id: same.id, inserted: false };
}

function authorValues(o: AuthorObservationInput): RowValues {
  const raw = o.raw.trim();
  if (raw === "") throw new Error("저자 관찰 raw가 비었다");
  const fromPaper = (PAPER_OBSERVATION_SOURCES as readonly string[]).includes(o.source);
  if (fromPaper !== (o.paperId != null)) throw new Error(`저자 관찰 ${o.source}: 논문 출처만 paperId를 든다`);
  return {
    subjectKind: "author", subjectId: o.authorId, kind: "affiliated_with", objectRaw: raw, objectInstitutionId: null,
    validFrom: checkDate(o.validFrom, "valid_from"), source: o.source,
    paperId: o.paperId ?? null, paperVersion: o.paperVersion ?? null, evidence: o.evidence ?? null,
  };
}

/** 관찰 키(같은 관찰 판정 — 유일 제약과 같은 칸, superseded_by 제외). */
const observationKey = (v: Pick<RowValues, "subjectId" | "objectRaw" | "validFrom" | "source" | "paperId" | "paperVersion">): string =>
  JSON.stringify([v.subjectId, v.objectRaw ?? null, v.validFrom ?? null, v.source, v.paperId ?? null, v.paperVersion ?? null]);

// ── 관찰 근거(evidence) ─────────────────────────────────────────────────────────────────────

/** 근거 칸 이름 — 뒤 판 관찰(paper_version)의 "같은 쪽에 그 저자로 적힌 논문 당시 이름 전부"(머리주석). */
export const SAME_PAGE_KEY = "samePage";

/**
 * 뒤 판 관찰의 samePage — 그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부(printed-shape paperTimeNamesByPosition 순서: 종류 우선 → 읽기 순 ·
 * 첫 항목 = 그 쪽의 주 소속). 칸이 없거나 형식이 아니면 null(근거 백필 전의 옛 관찰 — 그 쪽의 주 소속을 모른다). 빈 배열도 null이다(관찰한
 * 이름 자신이 늘 그 안에 있어야 한다).
 */
export function observationSamePage(evidence: Record<string, unknown> | null | undefined): string[] | null {
  const v = evidence?.[SAME_PAGE_KEY];
  if (!Array.isArray(v) || v.length === 0) return null;
  if (!v.every((x): x is string => typeof x === "string" && x.trim() !== "")) return null;
  return v.map((x) => x.trim());
}

/** 현 소속 관찰의 출처(머리주석) — url·quote는 필수, asOf(YYYY-MM-DD·YYYY-MM·YYYY)·fetchedAt(ISO)은 없을 수 있다. */
export type AffiliationSourceEvidence = { url: string; quote: string; asOf: string | null; fetchedAt: string | null };

/** 관찰 근거에서 출처를 읽는다 — url·quote가 비지 않은 문자열이면 출처가 있는 관찰, 아니면 null(11-16 이전 검증기 관찰·되돌리기 user 관찰). */
export function observationAffiliationSource(evidence: Record<string, unknown> | null | undefined): AffiliationSourceEvidence | null {
  const s = (k: string): string | null => {
    const v = evidence?.[k];
    return typeof v === "string" && v.trim() !== "" ? v : null;
  };
  const url = s("url");
  const quote = s("quote");
  if (url == null || quote == null) return null;
  return { url, quote, asOf: s("asOf"), fetchedAt: s("fetchedAt") };
}

/** 키 순서와 무관한 JSON(jsonb는 키 순서를 바꿔 돌려준다 — 같은 근거를 "다르다"고 보지 않게). */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v != null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

/**
 * 서 있는 논문 출처 관찰(paper_version·now_at)의 근거에 칸을 **보탠다**(jsonb || — 있던 칸은 그대로, 같은 이름의 칸은 새 값). 관찰 키·날짜·
 * 대체 여부는 건드리지 않는다. 대체된(철회된) 행·다른 출처 행은 건너뛴다. 옛 관찰의 근거 백필(scripts/backfill-observation-evidence.ts)이
 * 부른다. updated = 실제로 바뀐 행 수.
 */
export async function extendObservationEvidence(
  db: Db, patches: readonly { id: string; evidence: Record<string, unknown> }[],
): Promise<{ updated: number }> {
  if (patches.length === 0) return { updated: 0 };
  return db.transaction(async (tx) => {
    let updated = 0;
    for (const p of patches) {
      const rows = await tx.update(entityRelations)
        .set({ evidence: sql`coalesce(${entityRelations.evidence}, '{}'::jsonb) || ${JSON.stringify(p.evidence)}::jsonb` })
        .where(and(
          eq(entityRelations.id, p.id), eq(entityRelations.subjectKind, "author"),
          inArray(entityRelations.source, [...PAPER_OBSERVATION_SOURCES]), isNull(entityRelations.supersededBy),
        ))
        .returning({ id: entityRelations.id });
      updated += rows.length;
    }
    return { updated };
  });
}

// ── 캐시 ────────────────────────────────────────────────────────────────────────────────────

/** authors.current_affiliation을 관찰에서 다시 맞춘다 — 서 있는 author_verify|user 관찰 중 최신, 없으면 null. 이 칸의 유일한 쓰기다. */
export async function refreshAuthorAffiliationCache(db: Db, authorIds: readonly string[]): Promise<void> {
  const ids = [...new Set(authorIds)];
  if (ids.length === 0) return;
  const latest = db
    .select({ raw: entityRelations.objectRaw })
    .from(entityRelations)
    .where(and(
      eq(entityRelations.subjectKind, "author"), sql`${entityRelations.subjectId} = ${authors.id}`, eq(entityRelations.kind, "affiliated_with"),
      inArray(entityRelations.source, [...CURRENT_AFFILIATION_SOURCES]), isNull(entityRelations.supersededBy),
    ))
    .orderBy(sql`${entityRelations.validFrom} desc nulls last`, sql`${entityRelations.createdAt} desc`, sql`${entityRelations.id} desc`)
    .limit(1);
  await db.update(authors).set({ currentAffiliation: sql`(${latest})` }).where(inArray(authors.id, ids));
}

/** institutions.parent_id(part_of) 또는 merged_into_id(merged_into)를 관계에서 다시 맞춘다 — 지금 서 있는 관계 중 최신, 없으면 null.
 *  두 칸의 유일한 쓰기다. 칸은 kind 하나만 — 머리주석. */
export async function refreshInstitutionCache(db: Db, institutionIds: readonly string[], kind: CachedKind): Promise<void> {
  const ids = [...new Set(institutionIds)];
  if (ids.length === 0) return;
  const latest = db
    .select({ id: entityRelations.objectInstitutionId })
    .from(entityRelations)
    .where(and(
      eq(entityRelations.subjectKind, "institution"), sql`${entityRelations.subjectId} = ${institutions.id}`, eq(entityRelations.kind, kind),
      isNull(entityRelations.validTo), isNull(entityRelations.supersededBy),
    ))
    .orderBy(sql`${entityRelations.validFrom} desc nulls last`, sql`${entityRelations.createdAt} desc`, sql`${entityRelations.id} desc`)
    .limit(1);
  const value = sql`(${latest})`;
  await db.update(institutions).set(kind === "part_of" ? { parentId: value } : { mergedIntoId: value }).where(inArray(institutions.id, ids));
}

// ── 저자 관찰 ────────────────────────────────────────────────────────────────────────────────

/**
 * 관찰 여럿을 넣는다(같은 관찰은 건너뛴다) — 현 소속 출처가 하나라도 있으면 그 저자들의 캐시를 다시 맞춘다. inserted = 새로 선 행 수.
 * 논문 출처 관찰을 논문 몫으로 통째로 맞추는 쪽은 replacePaperObservations다(이 함수는 더하기만 한다 — 이행 백필).
 */
export async function addAuthorObservations(db: Db, inputs: readonly AuthorObservationInput[]): Promise<{ inserted: number; ids: string[] }> {
  if (inputs.length === 0) return { inserted: 0, ids: [] };
  const values = inputs.map(authorValues);
  return db.transaction(async (tx) => {
    let inserted = 0;
    const ids: string[] = [];
    for (const v of values) {
      const r = await insertOnce(tx, v);
      if (r.inserted) inserted++;
      ids.push(r.id);
    }
    const cached = values.filter((v) => (CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(v.source)).map((v) => v.subjectId);
    await refreshAuthorAffiliationCache(tx, cached);
    return { inserted, ids };
  });
}

/** 관찰 하나(더하기만 — 옛 관찰을 거두지 않는다). 돌려주는 currentAffiliation = 다시 맞춘 캐시 값. 저자 검증기 apply·인박스 "출처 넣기"는
 *  출처 기준으로 맞추는 settleCurrentAffiliation을 쓴다(2026-11-16 — 저자 스펙 §16). */
export async function observeAuthorAffiliation(
  db: Db, input: AuthorObservationInput,
): Promise<{ id: string; inserted: boolean; currentAffiliation: string | null }> {
  return db.transaction(async (tx) => {
    const { inserted, ids } = await addAuthorObservations(tx, [input]);
    const [a] = await tx.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, input.authorId)).limit(1);
    return { id: ids[0], inserted: inserted > 0, currentAffiliation: a?.v ?? null };
  });
}

/**
 * 현 소속을 출처 기준으로 맞춘다(머리주석 · 저자 스펙 §16) — 저자 검증기 apply(initial confirmed·refresh)와 인박스 "출처 넣기"가 부른다.
 *   ① 그 저자의 서 있는 author_verify 관찰 중 근거에 출처(url·quote)가 없는 것을 전부 거둔다(먼저 자기 id로 — 같은 표기·같은 날의 새 관찰이
 *      유일 제약에 걸려 옛 행을 돌려받지 않게).
 *   ② observation이 있으면 세운다(같은 관찰이 서 있으면 그 행) — 출처가 있어야 하고(근거 url·quote) 현 소속 출처(author_verify·user)여야 한다
 *      (아니면 던진다: 출처 없는 값을 새로 세우는 길이 아니다). 그러면 ①에서 거둔 행은 그 관찰로 대체된 것으로 고쳐 적는다.
 *   ③ 캐시를 다시 맞춘다.
 * user 관찰(사람의 결정)과 출처 있는 관찰은 거두지 않는다. retracted = 거둔 관찰(id·표기 — 적은 순).
 */
export async function settleCurrentAffiliation(
  db: Db, p: { authorId: string; observation: AuthorObservationInput | null },
): Promise<{ id: string | null; inserted: boolean; retracted: { id: string; raw: string }[]; currentAffiliation: string | null }> {
  const value = p.observation == null ? null : authorValues(p.observation);
  if (p.observation != null && value != null) {
    if (value.subjectId !== p.authorId) throw new Error("settleCurrentAffiliation: 다른 저자의 관찰");
    if (!(CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(value.source)) throw new Error(`settleCurrentAffiliation: 현 소속 출처가 아님(${value.source})`);
    if (observationAffiliationSource(p.observation.evidence) == null) throw new Error("settleCurrentAffiliation: 출처(url·quote) 없는 관찰");
  }
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: entityRelations.id, raw: entityRelations.objectRaw, evidence: entityRelations.evidence })
      .from(entityRelations)
      .where(and(
        eq(entityRelations.subjectKind, "author"), eq(entityRelations.subjectId, p.authorId), eq(entityRelations.kind, "affiliated_with"),
        eq(entityRelations.source, "author_verify"), isNull(entityRelations.supersededBy),
      ))
      .orderBy(asc(entityRelations.createdAt), asc(entityRelations.id));
    const retracted = rows.filter((r) => observationAffiliationSource(r.evidence) == null).map((r) => ({ id: r.id, raw: r.raw ?? "" }));
    for (const r of retracted) await tx.update(entityRelations).set({ supersededBy: r.id }).where(eq(entityRelations.id, r.id));
    let id: string | null = null;
    let inserted = false;
    if (value != null) {
      ({ id, inserted } = await insertOnce(tx, value));
      if (retracted.length > 0) {
        await tx.update(entityRelations).set({ supersededBy: id }).where(inArray(entityRelations.id, retracted.map((r) => r.id)));
      }
    }
    await refreshAuthorAffiliationCache(tx, [p.authorId]);
    const [a] = await tx.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, p.authorId)).limit(1);
    return { id, inserted, retracted, currentAffiliation: a?.v ?? null };
  });
}

/**
 * 한 논문의 논문 출처 관찰(paper_version·now_at)을 inputs로 통째로 맞춘다 — 소속 읽기 잡이 읽기를 적용할 때(같은 트랜잭션). 읽기에서 다시
 * 나오는 값이라 지난 읽기의 관찰(저자 목록이 바뀌어 다시 읽은 논문 등)은 지우고 새로 나온 것만 넣는다. 대체된(사람이 철회한) 관찰과 같은
 * 키는 다시 세우지 않는다. 서 있는 같은 키의 관찰은 그대로 두되 근거가 달라졌으면 새 근거로 맞춘다(refreshed — 근거 칸 samePage가 생기기
 * 전에 적힌 관찰을 다시 읽을 때 채운다). inputs는 전부 그 논문의 논문 출처여야 한다(아니면 던진다 — 호출자 실수). 캐시에는 닿지 않는다.
 */
export async function replacePaperObservations(
  db: Db, paperId: string, inputs: readonly AuthorObservationInput[],
): Promise<{ inserted: number; removed: number; refreshed: number; bySource: Partial<Record<AuthorObservationSource, number>> }> {
  const values = inputs.map(authorValues);
  for (const v of values) {
    if (v.paperId !== paperId) throw new Error(`replacePaperObservations: 다른 논문의 관찰(${v.paperId ?? "null"})`);
  }
  return db.transaction(async (tx) => {
    const rows = await tx
      .select({
        id: entityRelations.id, subjectId: entityRelations.subjectId, objectRaw: entityRelations.objectRaw, validFrom: entityRelations.validFrom,
        source: entityRelations.source, paperId: entityRelations.paperId, paperVersion: entityRelations.paperVersion, supersededBy: entityRelations.supersededBy,
        evidence: entityRelations.evidence,
      })
      .from(entityRelations)
      .where(and(
        eq(entityRelations.paperId, paperId), eq(entityRelations.subjectKind, "author"),
        inArray(entityRelations.source, [...PAPER_OBSERVATION_SOURCES]),
      ));
    const wanted = new Set(values.map(observationKey));
    const known = new Set(rows.map(observationKey));
    const standing = new Map(rows.filter((r) => r.supersededBy == null).map((r) => [observationKey(r), r] as const));
    const stale = rows.filter((r) => r.supersededBy == null && !wanted.has(observationKey(r))).map((r) => r.id);
    if (stale.length > 0) await tx.delete(entityRelations).where(inArray(entityRelations.id, stale));
    let inserted = 0;
    let refreshed = 0;
    const bySource: Partial<Record<AuthorObservationSource, number>> = {};
    const seen = new Set<string>();
    for (const v of values) {
      const key = observationKey(v);
      if (seen.has(key)) continue;
      seen.add(key);
      if (known.has(key)) {
        // 서 있는 같은 관찰 — 근거만 새 읽기에 맞춘다(철회된 같은 키는 그대로 둔다 — 되살리지 않는다).
        const row = standing.get(key);
        if (row && v.evidence != null && stableJson(row.evidence) !== stableJson(v.evidence)) {
          await tx.update(entityRelations).set({ evidence: v.evidence }).where(eq(entityRelations.id, row.id));
          refreshed++;
        }
        continue;
      }
      if ((await insertOnce(tx, v)).inserted) {
        inserted++;
        const source = v.source as AuthorObservationSource;
        bySource[source] = (bySource[source] ?? 0) + 1;
      }
    }
    return { inserted, removed: stale.length, refreshed, bySource };
  });
}

/**
 * 사람의 정체성 되돌리기(POST /api/authors/[id]/identity-revert)가 현 소속을 restored로 되돌린다 — 그 원장 행(revisionId)이 세운 관찰
 * (evidence.revisionId)을 철회하고, restored가 있으면 user 관찰로 다시 세운다(valid_from = 되돌린 날). 철회 행의 superseded_by =
 * 그 user 관찰, restored가 null이면 자기 id. 그 원장 행이 관찰을 세우지 않았고 현 소속도 이미 restored면 아무것도 쓰지 않는다
 * (교정 correct 되돌리기 — 소속 칸은 그대로다). 끝에 캐시를 다시 맞춘다.
 */
export async function revertAuthorAffiliation(
  db: Db, p: { authorId: string; revisionId: string; restored: string | null; at: Date },
): Promise<{ currentAffiliation: string | null; retracted: number; observed: boolean }> {
  return db.transaction(async (tx) => {
    const retract = await tx.select({ id: entityRelations.id }).from(entityRelations).where(and(
      eq(entityRelations.subjectKind, "author"), eq(entityRelations.subjectId, p.authorId), eq(entityRelations.kind, "affiliated_with"),
      inArray(entityRelations.source, [...CURRENT_AFFILIATION_SOURCES]), isNull(entityRelations.supersededBy),
      sql`${entityRelations.evidence} ->> 'revisionId' = ${p.revisionId}`,
    ));
    const [cur] = await tx.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, p.authorId)).limit(1);
    const restored = p.restored?.trim() ? p.restored.trim() : null;
    if (retract.length === 0 && (cur?.v ?? null) === restored) return { currentAffiliation: restored, retracted: 0, observed: false };
    let by: string | null = null;
    if (restored != null) {
      by = (await insertOnce(tx, authorValues({
        authorId: p.authorId, raw: restored, validFrom: dateOf(p.at), source: "user", evidence: { revertOf: p.revisionId },
      }))).id;
    }
    for (const r of retract) {
      await tx.update(entityRelations).set({ supersededBy: by ?? r.id }).where(eq(entityRelations.id, r.id));
    }
    await refreshAuthorAffiliationCache(tx, [p.authorId]);
    const [after] = await tx.select({ v: authors.currentAffiliation }).from(authors).where(eq(authors.id, p.authorId)).limit(1);
    return { currentAffiliation: after?.v ?? null, retracted: retract.length, observed: by != null };
  });
}

// ── 기관 관계 ────────────────────────────────────────────────────────────────────────────────

/**
 * 기관 관계 하나를 적는다. part_of·merged_into(주어마다 서 있는 관계 하나)는 같은 목적어의 서 있는 관계가 이미 있으면 그 행을 돌려주고
 * (출처만 다른 같은 사실을 두 줄로 세우지 않는다), 다른 목적어의 서 있는 관계는 prior에 따라 닫는다 — "supersede"(기본 — 틀린 기록을
 * 대체) · "end"(그 사실이 끝났다 — valid_to = 새 관계의 valid_from, 날짜가 없으면 던진다). 끝에 그 칸의 캐시를 다시 맞춘다.
 * ifAbsent(씨앗 — 한 번만 넣기): 그 주어에 이 종류의 관계 행이 하나라도 있었거나(누가 이미 정했다 — 닫히거나 대체된 것도), 캐시 칸에
 * 다른 값이 이미 있으면(관계 행이 생기기 전의 옛 결정) 아무것도 쓰지 않는다 — skipped.
 */
export async function recordInstitutionRelation(
  db: Db, input: InstitutionRelationInput, opts: { ifAbsent?: boolean; prior?: "supersede" | "end" } = {},
): Promise<{ id: string | null; inserted: boolean; skipped: boolean }> {
  if (input.subjectId === input.objectId) throw new Error("기관 관계의 주어와 목적어가 같다");
  const validFrom = checkDate(input.validFrom, "valid_from");
  const validTo = checkDate(input.validTo, "valid_to");
  return db.transaction(async (tx) => {
    const ofSubject = and(
      eq(entityRelations.subjectKind, "institution"), eq(entityRelations.subjectId, input.subjectId), eq(entityRelations.kind, input.kind),
    );
    if (opts.ifAbsent) {
      const [any] = await tx.select({ id: entityRelations.id }).from(entityRelations).where(ofSubject).limit(1);
      if (any) return { id: null, inserted: false, skipped: true };
      if (isCachedKind(input.kind)) {
        const [row] = await tx.select({ parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
          .from(institutions).where(eq(institutions.id, input.subjectId)).limit(1);
        const cached = input.kind === "part_of" ? row?.parentId : row?.mergedIntoId;
        if (cached != null && cached !== input.objectId) return { id: null, inserted: false, skipped: true };
      }
    }
    let priorIds: string[] = [];
    if (isCachedKind(input.kind)) {
      const standing = await tx.select({ id: entityRelations.id, objectId: entityRelations.objectInstitutionId, validFrom: entityRelations.validFrom })
        .from(entityRelations)
        .where(and(ofSubject, isNull(entityRelations.validTo), isNull(entityRelations.supersededBy)));
      const same = standing.find((s) => s.objectId === input.objectId);
      if (same && validTo == null) {
        await refreshInstitutionCache(tx, [input.subjectId], input.kind);
        return { id: same.id, inserted: false, skipped: false };
      }
      if (validTo == null) {
        priorIds = standing.filter((s) => s.objectId !== input.objectId).map((s) => s.id);
        if (opts.prior === "end" && priorIds.length > 0) {
          if (validFrom == null) throw new Error("prior end에는 새 관계의 valid_from이 있어야 한다");
          const late = standing.find((s) => priorIds.includes(s.id) && s.validFrom != null && s.validFrom > validFrom);
          if (late) throw new Error(`닫을 관계가 새 관계보다 늦게 시작했다(${late.validFrom} > ${validFrom})`);
        }
      }
    }
    const r = await insertOnce(tx, {
      subjectKind: "institution", subjectId: input.subjectId, kind: input.kind, objectInstitutionId: input.objectId, objectRaw: null,
      validFrom, validTo, source: input.source, paperId: null, paperVersion: null, evidence: input.evidence ?? null,
    });
    if (priorIds.length > 0) {
      await tx.update(entityRelations)
        .set(opts.prior === "end" ? { validTo: validFrom } : { supersededBy: r.id })
        .where(and(inArray(entityRelations.id, priorIds), ne(entityRelations.id, r.id)));
    }
    if (isCachedKind(input.kind)) await refreshInstitutionCache(tx, [input.subjectId], input.kind);
    return { id: r.id, inserted: r.inserted, skipped: false };
  });
}

/**
 * 새 기관 행 + 그 상위·흡수 관계 — 기관 승격 apply(source llm)·별칭 재지정 API의 새 기관(source user)이 같은 길로 만든다. parent_id·
 * merged_into_id는 행에 직접 적지 않고 관계를 적은 뒤 캐시로 선다(칸의 쓰기는 이 모듈 하나). 깊이·순환은 호출자가 이미 판정한 값이다.
 */
export async function createInstitution(
  db: Db,
  p: { slug: string; name: string; parentId: string | null; mergedIntoId: string | null; source: InstitutionRelationSource; evidence?: Record<string, unknown> | null },
): Promise<{ id: string }> {
  return db.transaction(async (tx) => {
    const [ins] = await tx.insert(institutions).values({ slug: p.slug, name: p.name }).returning({ id: institutions.id });
    if (p.parentId != null) await recordInstitutionRelation(tx, { subjectId: ins.id, kind: "part_of", objectId: p.parentId, source: p.source, evidence: p.evidence });
    if (p.mergedIntoId != null) await recordInstitutionRelation(tx, { subjectId: ins.id, kind: "merged_into", objectId: p.mergedIntoId, source: p.source, evidence: p.evidence });
    return { id: ins.id };
  });
}

/** 기관 행을 지우기 직전에 그 기관이 주어인 관계를 지운다(별칭 되돌리기의 빈 새 기관 삭제 — 목적어 쪽은 FK cascade가 지운다). */
export async function deleteInstitutionRelations(db: Db, institutionId: string): Promise<number> {
  const gone = await db.delete(entityRelations)
    .where(and(eq(entityRelations.subjectKind, "institution"), eq(entityRelations.subjectId, institutionId)))
    .returning({ id: entityRelations.id });
  return gone.length;
}

// ── 읽기 ────────────────────────────────────────────────────────────────────────────────────

/** 저자들의 소속 관찰 — valid_from 오름(모름 먼저) → 적은 순. 기본은 서 있는 관찰만(includeSuperseded면 대체·철회된 것도). */
export async function loadAuthorObservations(
  db: Db, authorIds: readonly string[], opts: { includeSuperseded?: boolean } = {},
): Promise<AuthorObservation[]> {
  const ids = [...new Set(authorIds)];
  if (ids.length === 0) return [];
  const rows = await db.select().from(entityRelations).where(and(
    eq(entityRelations.subjectKind, "author"), inArray(entityRelations.subjectId, ids), eq(entityRelations.kind, "affiliated_with"),
    opts.includeSuperseded ? undefined : isNull(entityRelations.supersededBy),
  )).orderBy(sql`${entityRelations.validFrom} asc nulls first`, asc(entityRelations.createdAt), asc(entityRelations.id));
  return rows.map((r) => ({
    id: r.id, authorId: r.subjectId, raw: r.objectRaw ?? "", validFrom: r.validFrom, validTo: r.validTo,
    source: r.source as AuthorObservationSource, paperId: r.paperId, paperVersion: r.paperVersion,
    evidence: r.evidence ?? null, supersededBy: r.supersededBy, createdAt: r.createdAt,
  }));
}

/** 기관 관계 전부(날짜 포함 · 끝난 관계도) — 주어가 지워진 기관인 행은 뺀다(다형이라 FK가 없다). 기본은 대체되지 않은 행만.
 *  institutionIds를 주면 그 기관이 주어나 목적어인 행만. 순서: 주어 → 종류 → valid_from 오름(모름 먼저) → 적은 순. */
export async function loadInstitutionRelations(
  db: Db, opts: { includeSuperseded?: boolean; institutionIds?: readonly string[] } = {},
): Promise<InstitutionRelation[]> {
  const only = opts.institutionIds ? [...new Set(opts.institutionIds)] : null;
  if (only != null && only.length === 0) return [];
  const rows = await db.select({ r: entityRelations }).from(entityRelations)
    .innerJoin(institutions, eq(institutions.id, entityRelations.subjectId))
    .where(and(
      eq(entityRelations.subjectKind, "institution"),
      opts.includeSuperseded ? undefined : isNull(entityRelations.supersededBy),
      only ? or(inArray(entityRelations.subjectId, only), inArray(entityRelations.objectInstitutionId, only)) : undefined,
    ))
    .orderBy(asc(entityRelations.subjectId), asc(entityRelations.kind), sql`${entityRelations.validFrom} asc nulls first`,
      asc(entityRelations.createdAt), asc(entityRelations.id));
  return rows.map(({ r }) => ({
    id: r.id, subjectId: r.subjectId, kind: r.kind as InstitutionRelationKind, objectId: r.objectInstitutionId ?? "",
    validFrom: r.validFrom, validTo: r.validTo, source: r.source as InstitutionRelationSource,
    evidence: r.evidence ?? null, supersededBy: r.supersededBy, createdAt: r.createdAt,
    current: r.validTo == null && r.supersededBy == null,
  }));
}

// ── 저자 사이 관계(저자 스펙 §17.2 — 2026-11-18) ─────────────────────────────────────────────────

export type AuthorPersonRelation = {
  id: string; subjectId: string; kind: AuthorPersonRelationKind; objectId: string; source: AuthorPersonRelationSource;
  evidence: Record<string, unknown> | null; supersededBy: string | null; createdAt: Date;
  /** 지금 서 있나 — 철회되지 않음 */
  current: boolean;
};

const PERSON_KINDS = [...AUTHOR_PERSON_RELATION_KINDS];

/** authors.merged_into_id를 관계에서 다시 맞춘다 — 서 있는 merged_into 중 최신, 없으면 null. 이 칸의 유일한 쓰기다. */
export async function refreshAuthorMergeCache(db: Db, authorIds: readonly string[]): Promise<void> {
  const ids = [...new Set(authorIds)];
  if (ids.length === 0) return;
  const latest = db
    .select({ id: entityRelations.objectAuthorId })
    .from(entityRelations)
    .where(and(
      eq(entityRelations.subjectKind, "author"), sql`${entityRelations.subjectId} = ${authors.id}`, eq(entityRelations.kind, "merged_into"),
      isNull(entityRelations.validTo), isNull(entityRelations.supersededBy),
    ))
    .orderBy(sql`${entityRelations.createdAt} desc`, sql`${entityRelations.id} desc`)
    .limit(1);
  await db.update(authors).set({ mergedIntoId: sql`(${latest})` }).where(inArray(authors.id, ids));
}

const personValues = (
  kind: AuthorPersonRelationKind, subjectId: string, objectId: string, source: AuthorPersonRelationSource, evidence: Record<string, unknown> | null,
): RowValues => ({
  subjectKind: "author", subjectId, kind, objectAuthorId: objectId, objectInstitutionId: null, objectRaw: null,
  validFrom: null, validTo: null, source, paperId: null, paperVersion: null, evidence,
});

/**
 * 합치기 — absorbed merged_into canonical. 날짜는 적지 않는다(같은 사람이라는 사실에는 기간이 없다). 서 있는 같은 관계가 있으면 그 행 ·
 * 주어에 다른 정본으로의 서 있는 관계가 있으면 던진다(한 행은 한 정본으로만 — 먼저 되돌린다). 끝에 캐시를 맞춘다.
 */
export async function recordAuthorMerge(
  db: Db, p: { absorbedId: string; canonicalId: string; source: AuthorPersonRelationSource; evidence: Record<string, unknown> },
): Promise<{ id: string; inserted: boolean }> {
  if (p.absorbedId === p.canonicalId) throw new Error("저자 합치기의 두 행이 같다");
  return db.transaction(async (tx) => {
    const standing = await tx.select({ id: entityRelations.id, objectId: entityRelations.objectAuthorId }).from(entityRelations).where(and(
      eq(entityRelations.subjectKind, "author"), eq(entityRelations.subjectId, p.absorbedId), eq(entityRelations.kind, "merged_into"),
      isNull(entityRelations.supersededBy),
    ));
    const same = standing.find((r) => r.objectId === p.canonicalId);
    if (same) {
      await refreshAuthorMergeCache(tx, [p.absorbedId]);
      return { id: same.id, inserted: false };
    }
    if (standing.length > 0) throw new Error("이미 다른 저자로 합쳐진 행이다 — 그 합치기를 먼저 되돌린다");
    const r = await insertOnce(tx, personValues("merged_into", p.absorbedId, p.canonicalId, p.source, p.evidence));
    await refreshAuthorMergeCache(tx, [p.absorbedId]);
    return r;
  });
}

/** "다른 사람" — 두 저자 사이의 판단 하나(주어 = 코드유닛 순 앞). 서 있는 같은 판단이 있으면 그 행. */
export async function recordAuthorDistinct(
  db: Db, p: { a: string; b: string; source: AuthorPersonRelationSource; evidence: Record<string, unknown> | null },
): Promise<{ id: string; inserted: boolean }> {
  if (p.a === p.b) throw new Error("다른 사람 판단의 두 행이 같다");
  const [subjectId, objectId] = cmpStr(p.a, p.b) <= 0 ? [p.a, p.b] : [p.b, p.a];
  return insertOnce(db, personValues("distinct_from", subjectId, objectId, p.source, p.evidence));
}

/** 저자 사이 관계 하나를 철회한다(되돌리기 — superseded_by = 자기 id · 근거에 retracted { at, by }). 서 있지 않으면 retracted false.
 *  merged_into면 합쳐진 행의 캐시를 맞춘다. */
export async function retractAuthorPersonRelation(
  db: Db, p: { id: string; by: AuthorPersonRelationSource; at: Date },
): Promise<{ retracted: boolean; subjectId: string | null; kind: AuthorPersonRelationKind | null }> {
  return db.transaction(async (tx) => {
    const note = JSON.stringify({ retracted: { at: p.at.toISOString(), by: p.by } });
    const rows = await tx.update(entityRelations)
      .set({ supersededBy: p.id, evidence: sql`coalesce(${entityRelations.evidence}, '{}'::jsonb) || ${note}::jsonb` })
      .where(and(
        eq(entityRelations.id, p.id), eq(entityRelations.subjectKind, "author"), inArray(entityRelations.kind, PERSON_KINDS),
        isNull(entityRelations.supersededBy),
      ))
      .returning({ subjectId: entityRelations.subjectId, kind: entityRelations.kind });
    if (rows.length === 0) return { retracted: false, subjectId: null, kind: null };
    const kind = rows[0].kind as AuthorPersonRelationKind;
    if (kind === "merged_into") await refreshAuthorMergeCache(tx, [rows[0].subjectId]);
    return { retracted: true, subjectId: rows[0].subjectId, kind };
  });
}

/** 저자 사이 관계 읽기 — authorIds를 주면 그 저자가 주어나 목적어인 것만. 기본은 서 있는 것만. 순서: 적은 순. */
export async function loadAuthorPersonRelations(
  db: Db, opts: { authorIds?: readonly string[]; includeSuperseded?: boolean } = {},
): Promise<AuthorPersonRelation[]> {
  const only = opts.authorIds ? [...new Set(opts.authorIds)] : null;
  if (only != null && only.length === 0) return [];
  const rows = await db.select().from(entityRelations).where(and(
    eq(entityRelations.subjectKind, "author"), inArray(entityRelations.kind, PERSON_KINDS),
    opts.includeSuperseded ? undefined : isNull(entityRelations.supersededBy),
    only ? or(inArray(entityRelations.subjectId, only), inArray(entityRelations.objectAuthorId, only)) : undefined,
  )).orderBy(asc(entityRelations.createdAt), asc(entityRelations.id));
  return rows.map((r) => ({
    id: r.id, subjectId: r.subjectId, kind: r.kind as AuthorPersonRelationKind, objectId: r.objectAuthorId ?? "",
    source: r.source as AuthorPersonRelationSource, evidence: r.evidence ?? null, supersededBy: r.supersededBy, createdAt: r.createdAt,
    current: r.supersededBy == null,
  }));
}

/** 서 있는 소속 관찰들을 toId로 — 받는 쪽에 같은 관찰(표기·날짜·출처·논문·판)이 이미 서 있으면 옮기지 않고 그 행으로 대체한다(collapsed — 같은
 *  사실 두 줄을 세우지 않는다). 나머지는 주어만 바꾼다(moved). */
async function reassignObservations(
  tx: Db, rows: readonly (typeof entityRelations.$inferSelect)[], toId: string,
): Promise<{ moved: string[]; collapsed: { id: string; into: string }[] }> {
  const moved: string[] = [];
  const collapsed: { id: string; into: string }[] = [];
  for (const r of rows) {
    const [twin] = await tx.select({ id: entityRelations.id }).from(entityRelations).where(and(
      eq(entityRelations.subjectKind, "author"), eq(entityRelations.subjectId, toId), eq(entityRelations.kind, "affiliated_with"),
      eqOrNull(entityRelations.objectRaw, r.objectRaw), eqOrNull(entityRelations.validFrom, r.validFrom), eq(entityRelations.source, r.source),
      eqOrNull(entityRelations.paperId, r.paperId), eqOrNull(entityRelations.paperVersion, r.paperVersion), isNull(entityRelations.supersededBy),
    )).limit(1);
    if (twin) {
      await tx.update(entityRelations).set({ supersededBy: twin.id }).where(eq(entityRelations.id, r.id));
      collapsed.push({ id: r.id, into: twin.id });
    } else {
      await tx.update(entityRelations).set({ subjectId: toId }).where(eq(entityRelations.id, r.id));
      moved.push(r.id);
    }
  }
  return { moved, collapsed };
}

const standingObservationsOf = (tx: Db, authorId: string, extra?: SQL) => tx.select().from(entityRelations).where(and(
  eq(entityRelations.subjectKind, "author"), eq(entityRelations.subjectId, authorId), eq(entityRelations.kind, "affiliated_with"),
  isNull(entityRelations.supersededBy), extra,
)).orderBy(asc(entityRelations.createdAt), asc(entityRelations.id));

/**
 * 합치기(src/authors/merge.ts) — fromId(합쳐질 행)의 서 있는 소속 관찰을 전부 toId(정본)로 옮긴다(reassignObservations). 대체·철회된 행은
 * 흡수된 행의 이력으로 둔다. 두 저자의 현 소속 캐시를 다시 맞춘다. 되돌리기는 returnAuthorObservations.
 */
export async function moveAuthorObservations(
  db: Db, fromId: string, toId: string,
): Promise<{ moved: string[]; collapsed: { id: string; into: string }[] }> {
  return db.transaction(async (tx) => {
    const r = await reassignObservations(tx, await standingObservationsOf(tx, fromId), toId);
    await refreshAuthorAffiliationCache(tx, [fromId, toId]);
    return r;
  });
}

/**
 * 합치기 되돌리기 — moveAuthorObservations의 반대. 옮겼던 행 중 아직 toId에 서 있는 것 + 옮겨 갔던 논문(paperIds)에서 toId로 선 논문 출처 관찰
 * (합친 뒤 소속 읽기 잡이 그 논문을 다시 읽어 세운 것 — 그 논문의 저자는 이제 다시 fromId다)을 fromId로 돌려보낸다. collapsed 행은 대체를 걷는다
 * (그사이 fromId에 같은 관찰이 다시 섰으면 그대로 둔다). 두 저자의 캐시를 다시 맞춘다.
 */
export async function returnAuthorObservations(
  db: Db, p: { fromId: string; toId: string; moved: readonly string[]; collapsed: readonly { id: string; into: string }[]; paperIds: readonly string[] },
): Promise<{ returned: number; restored: number }> {
  return db.transaction(async (tx) => {
    const movedIds = [...new Set(p.moved)];
    const paperIds = [...new Set(p.paperIds)];
    const back = await standingObservationsOf(tx, p.toId, or(
      movedIds.length > 0 ? inArray(entityRelations.id, movedIds) : sql`false`,
      paperIds.length > 0
        ? and(inArray(entityRelations.paperId, paperIds), inArray(entityRelations.source, [...PAPER_OBSERVATION_SOURCES]))
        : sql`false`,
    ));
    const r = await reassignObservations(tx, back, p.fromId);
    let restored = 0;
    for (const c of p.collapsed) {
      const [row] = await tx.select().from(entityRelations).where(and(eq(entityRelations.id, c.id), eq(entityRelations.supersededBy, c.into))).limit(1);
      if (!row) continue;
      const [twin] = await standingObservationsOf(tx, p.fromId, and(
        eqOrNull(entityRelations.objectRaw, row.objectRaw), eqOrNull(entityRelations.validFrom, row.validFrom), eq(entityRelations.source, row.source),
        eqOrNull(entityRelations.paperId, row.paperId), eqOrNull(entityRelations.paperVersion, row.paperVersion),
      ));
      if (twin) continue;
      await tx.update(entityRelations).set({ supersededBy: null }).where(eq(entityRelations.id, c.id));
      restored++;
    }
    await refreshAuthorAffiliationCache(tx, [p.fromId, p.toId]);
    return { returned: r.moved.length + r.collapsed.length, restored };
  });
}
