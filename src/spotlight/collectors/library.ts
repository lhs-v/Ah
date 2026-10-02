/**
 * 수집기 — 서재가 바뀜 갈래(홈 스포트라이트 스펙 §3 library 6행). 원천은 큐레이터·검증기·절 보강이 남긴 원장이다:
 *   concept_merge·concept_rename  method_revisions(applied ∧ reverted_by null) — 한 질의, 수집기 하나
 *   concept_new                   methods.created_by='auto' ∧ 생성 시각 > 첫 논문 적재 + 24시간
 *   definition_change             entity_revisions(개념·태스크 definition 절 · update/user_edit) — 대상·하루로 묶어 비율 ≥ 0.3
 *   author_corrected              author_identity_revisions action=correct ∧ reverted_by_id null
 *   institution_change            institution_alias_revisions promote(표기가 들어온 지 하루 뒤)·reassign ∧ reverted_by_id null
 *
 * 일괄 적재 규칙(스펙 §3 "처음 채움은 변화가 아니다"): 09-18~19 일괄 적재로 개념·절·별칭이 한꺼번에 생겼다. 개념은
 * "첫 논문과 함께 생겼나"(+24시간), 정의는 create를 빼고 update만, 기관 승격은 "그 표기가 들어온 날의 첫 결정인가"(+24시간)로
 * 가른다. 개념 병합·개명과 저자 교정은 적재 뒤 큐레이터·검증기가 한 실제 변경이라 시간 문턱을 걸지 않는다.
 *
 * 확인 가치(verify, 1.0~1.2)는 원장 evidence에 **실제로 기록된 것만** 읽는다. 개념 병합 evidence는 옮긴 것의 좌표
 * ({paperIds, sectionKeys, aliasesAdded})뿐이고 개명은 {}라 유사도·확신 재료가 없다 → 1.0 고정(CONCEPT_VERIFY).
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import {
  authorIdentityRevisions, authors, entityRevisions, institutionAliasRevisions, institutionAliases,
  institutions, methodRevisions, methods, papers, tasks,
} from "@/db/schema";
import type { CardDraft } from "@/spotlight/types";
import {
  DAY_MS, anchorKeyOf, hrefOf, linkedPaperIds, localDayKey, lookbackStart, round2, str, type Collector,
} from "./ctx";

/** 뒤늦게 생긴 개념의 문턱 — 첫 논문 적재 뒤 이만큼 지나서 생긴 자동 개념만(스펙 §3 concept_new). */
export const CONCEPT_NEW_LATE_MS = DAY_MS;
/** 정의가 크게 바뀜의 문턱 — 그날 바뀐 글자 비율(changedRatio)이 이 값 이상(스펙 §3 definition_change "30%"). */
export const DEFINITION_CHANGE_MIN_RATIO = 0.3;
/** 기관 승격의 처음 채움 — 원문 표기가 원장에 들어온 뒤 이 시간 안의 승격은 그 논문 적재의 일부다. */
export const INSTITUTION_FIRST_FILL_MS = DAY_MS;
/** 개념 병합·개명의 확인 가치 — 원장에 유사도·확신이 없어 중립(머리주석). */
export const CONCEPT_VERIFY = 1.0;

const UNKNOWN = "(알 수 없음)"; // curate/history.ts 라벨 폴백과 같은 말

/**
 * 바뀐 글자 비율 = 1 − (공통 접두 + 공통 접미) / 긴 쪽 길이. 0 = 같음, 1 = 전부 바뀜.
 * 편집 거리(O(n·m))가 아니라 이 식인 이유: 하루 수백 행을 회차마다 다시 재는데 정의 절은 수백~천 자다 — 접두·접미는
 * O(n)이고, LLM 갱신의 실제 모양(앞을 살리고 뒤를 고쳐 쓰거나 통째로 다시 쓰기)을 충분히 가른다. 접미는 접두가 먹은
 * 자리를 다시 세지 않는다("aa" → "aaa"가 0이 되지 않게). 코드 포인트 단위(Array.from)로 센다.
 */
export function changedRatio(before: string, after: string): number {
  const a = Array.from(before);
  const b = Array.from(after);
  const longer = Math.max(a.length, b.length);
  if (longer === 0) return 0;
  const limit = Math.min(a.length, b.length);
  let prefix = 0;
  while (prefix < limit && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  return 1 - (prefix + suffix) / longer;
}

/**
 * 저자 교정의 확인 가치 — V 저자 검증기 evidence.overlap {k, n, undecidable}(verify/author/apply.ts). 교정 통과 조건이
 * "스냅숏 있음 ∧ ¬(절단 ∧ k=0)"이라, k=0으로 통과했거나 판정 불가인 교정은 **안전장치 문턱 근처**다(1.2).
 * 서재 논문의 절반 미만만 겹치면 1.1, 그 밖 1.0. 겹침 재료가 없으면(사용자 setS2 등) 문턱 근처로 본다.
 */
export function authorCorrectionVerify(evidence: unknown): number {
  const o = authorOverlap(evidence);
  if (o == null || o.k === 0) return 1.2;
  return o.k / o.n < 0.5 ? 1.1 : 1.0;
}

/** 저자 교정 evidence.overlap에서 판정에 쓸 수 있는 k/n — 판정 불가(undecidable)·형상이 깨짐·n ≤ 0이면 null.
 *  확인 가치(authorCorrectionVerify)와 근거 조각(payload.overlapK/N — "겹친 논문 k/n편으로 확인")이 같은 자리를 읽는다. */
export function authorOverlap(evidence: unknown): { k: number; n: number } | null {
  const o = (evidence as { overlap?: { k?: unknown; n?: unknown; undecidable?: unknown } | null } | null)?.overlap;
  if (o == null || o.undecidable === true || typeof o.k !== "number" || typeof o.n !== "number" || o.n <= 0) return null;
  return { k: o.k, n: o.n };
}

/** 기관 승격의 확인 가치 — evidence.demoted(계층 강등·흡수 해소·묶음 재사용 사유 줄)가 실린 결정은 안전장치가 손댄 것(1.1). */
export function institutionVerify(evidence: unknown): number {
  const notes = (evidence as { demoted?: unknown } | null)?.demoted;
  return Array.isArray(notes) && notes.length > 0 ? 1.1 : 1.0;
}

/** concept_merge·concept_rename — 같은 원장 질의 하나(수집기 하나 = 실패 격리 단위). */
const conceptLedger: Collector = {
  name: "concept_ledger",
  kinds: ["concept_merge", "concept_rename"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("concept_merge", now);
    const rows = await db.select().from(methodRevisions).where(and(
      inArray(methodRevisions.action, ["merge", "rename"]),
      eq(methodRevisions.status, "applied"), // proposed·dismissed = 판단 대기 블록 몫 · reverted = 되돌려짐
      isNull(methodRevisions.revertedBy),
      since ? gte(methodRevisions.createdAt, since) : undefined, // null = 반감기 없음 → 창 없음(lookbackStart 도크)
    )).orderBy(asc(methodRevisions.createdAt), asc(methodRevisions.id)); // 결정론 — 같은 DB면 같은 순서로 낸다(힙 순서에 기대지 않는다)
    if (rows.length === 0) return [];
    // 병합의 대상은 **살아남은 쪽(after.to)**이다 — 원장의 method_id(from)는 merged로 리다이렉트되는 페이지라 목적지가 못 된다.
    const subjectOf = (r: (typeof rows)[number]): string | null =>
      r.action === "merge" ? str((r.after as { to?: unknown } | null)?.to) : r.methodId;
    const ids = new Set<string>();
    for (const r of rows) {
      ids.add(r.methodId);
      const s = subjectOf(r);
      if (s != null) ids.add(s);
    }
    const byId = new Map((await db.select({ id: methods.id, name: methods.name, slug: methods.slug, status: methods.status })
      .from(methods).where(inArray(methods.id, [...ids]))).map((m) => [m.id, m]));
    const links = await linkedPaperIds(db, "method", rows.map(subjectOf).filter((s): s is string => s != null));

    const out: CardDraft[] = [];
    for (const r of rows) {
      const subjectId = subjectOf(r);
      if (subjectId == null) continue; // 형상이 깨진 병합 행(after.to 없음) — 목적지를 지어내지 않는다
      const subject = byId.get(subjectId);
      const paperIds = links.get(subjectId) ?? [];
      const before = (r.before ?? {}) as Record<string, unknown>;
      const after = (r.after ?? {}) as Record<string, unknown>;
      const common = {
        subjectKind: "method" as const, subjectId,
        href: hrefOf.method(subject?.slug ?? ""),
        anchorKey: anchorKeyOf(anchors, paperIds),
        occurredAt: r.createdAt, verify: CONCEPT_VERIFY, paperIds,
        actor: r.actor, // 사람이 /status에서 적용한 제안은 같은 행이 actor=user로 바뀐다 — 실어 보내고 filters가 뺀다
        subjectAlive: subject?.status === "active",
      };
      if (r.action === "merge") {
        const moved = (r.evidence as { paperIds?: unknown } | null)?.paperIds;
        const papersMoved = Array.isArray(moved) ? moved.length : 0; // 크기 = 이관된 논문 수(스펙 §3)
        out.push({
          ...common, key: `concept_merge:${subjectId}:${r.id}`, kind: "concept_merge",
          payload: {
            fromName: str(before.fromName) ?? byId.get(r.methodId)?.name ?? UNKNOWN,
            toName: str(after.toName) ?? subject?.name ?? UNKNOWN,
            papers: papersMoved,
          },
          magnitudeRaw: papersMoved,
        });
      } else {
        out.push({
          ...common, key: `concept_rename:${subjectId}:${r.id}`, kind: "concept_rename",
          payload: { fromName: str(before.name) ?? UNKNOWN, toName: str(after.name) ?? subject?.name ?? UNKNOWN, papers: paperIds.length },
          magnitudeRaw: paperIds.length, // 크기 = 연결 논문 수
        });
      }
    }
    return out;
  },
};

/** concept_new — 자동 승인으로 **첫 논문 적재 하루 뒤에** 생긴 개념. 첫 논문을 모르면(first_paper_id null) 가를 수 없어 뺀다. */
const conceptNew: Collector = {
  name: "concept_new",
  kinds: ["concept_new"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("concept_new", now);
    const rows = await db.select({
      id: methods.id, name: methods.name, slug: methods.slug, status: methods.status, createdAt: methods.createdAt,
      paperCreatedAt: papers.createdAt, paperTitle: papers.title,
    }).from(methods)
      .innerJoin(papers, eq(papers.id, methods.firstPaperId)) // null(모름)은 조인에서 빠진다
      .where(and(eq(methods.createdBy, "auto"), since ? gte(methods.createdAt, since) : undefined))
      .orderBy(asc(methods.createdAt), asc(methods.id));
    const late = rows.filter((r) => r.createdAt.getTime() > r.paperCreatedAt.getTime() + CONCEPT_NEW_LATE_MS);
    const links = await linkedPaperIds(db, "method", late.map((r) => r.id));
    return late.map((r): CardDraft => {
      const paperIds = links.get(r.id) ?? [];
      return {
        key: `concept_new:${r.id}`, kind: "concept_new", subjectKind: "method", subjectId: r.id,
        payload: { name: r.name, papers: paperIds.length, firstPaperTitle: r.paperTitle },
        href: hrefOf.method(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, verify: 1.0, paperIds,
        actor: "llm", // created_by=auto = 노트 연결 제안의 자동 승인(LLM 제안)
        subjectAlive: r.status === "active",
      };
    });
  },
};

/**
 * definition_change — 개념·태스크의 definition 절. (대상, 로컬 날짜)로 묶어 그날 첫 행의 before → 마지막 행의 after가
 * 얼마나 바뀌었나를 잰다(하루에 여러 번 고쳐 써도 카드 한 장 — 스펙 §3 "개념당 하루 1장"). create는 처음 채움이라 뺀다.
 * user_edit도 읽는 이유: 그날 사람이 직접 정의를 고쳤다면 그날의 변화는 이미 아는 일이다 — actor "user"로 실어 filters가 뺀다.
 */
const definitionChange: Collector = {
  name: "definition_change",
  kinds: ["definition_change"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("definition_change", now);
    const rows = await db.select({
      id: entityRevisions.id, entityKind: entityRevisions.entityKind, entityId: entityRevisions.entityId,
      action: entityRevisions.action, actor: entityRevisions.actor,
      before: entityRevisions.before, after: entityRevisions.after, createdAt: entityRevisions.createdAt,
    }).from(entityRevisions).where(and(
      inArray(entityRevisions.entityKind, ["method", "task"]),
      eq(entityRevisions.sectionKey, "definition"),
      inArray(entityRevisions.action, ["update", "user_edit"]),
      since ? gte(entityRevisions.createdAt, since) : undefined,
    )).orderBy(asc(entityRevisions.createdAt), asc(entityRevisions.id)); // 2차 키 id — 같은 시각 두 행의 순서를 고정

    type Row = (typeof rows)[number];
    const groups = new Map<string, Row[]>();
    for (const r of rows) {
      const g = `${r.entityKind}:${r.entityId}:${localDayKey(r.createdAt)}`;
      const arr = groups.get(g) ?? [];
      arr.push(r);
      groups.set(g, arr);
    }
    if (groups.size === 0) return [];

    const methodIds = rows.filter((r) => r.entityKind === "method").map((r) => r.entityId);
    const taskIds = rows.filter((r) => r.entityKind === "task").map((r) => r.entityId);
    const methodById = new Map(methodIds.length === 0 ? [] : (await db.select({ id: methods.id, name: methods.name, slug: methods.slug, status: methods.status })
      .from(methods).where(inArray(methods.id, [...new Set(methodIds)]))).map((m) => [m.id, m]));
    const taskById = new Map(taskIds.length === 0 ? [] : (await db.select({ id: tasks.id, name: tasks.name, slug: tasks.slug })
      .from(tasks).where(inArray(tasks.id, [...new Set(taskIds)]))).map((t) => [t.id, t]));
    const methodLinks = await linkedPaperIds(db, "method", methodIds);
    const taskLinks = await linkedPaperIds(db, "task", taskIds);

    const out: CardDraft[] = [];
    for (const g of groups.values()) {
      const first = g[0];
      const last = g[g.length - 1];
      const ratio = changedRatio(first.before ?? "", last.after ?? "");
      if (ratio < DEFINITION_CHANGE_MIN_RATIO) continue;
      const kind = first.entityKind as "method" | "task"; // 질의가 두 값만 집는다
      const id = first.entityId;
      const ent = kind === "method" ? methodById.get(id) : taskById.get(id);
      const paperIds = (kind === "method" ? methodLinks : taskLinks).get(id) ?? [];
      out.push({
        key: `definition_change:${id}:${localDayKey(first.createdAt)}`, kind: "definition_change",
        subjectKind: kind, subjectId: id,
        payload: { name: ent?.name ?? UNKNOWN, ratio: round2(ratio), papers: paperIds.length }, // papers = 근거 조각(R40)
        href: kind === "method" ? hrefOf.method(ent?.slug ?? "") : hrefOf.task(ent?.slug ?? ""),
        anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: last.createdAt,
        magnitudeRaw: ratio * 100, verify: 1.0, paperIds, // 크기 원값은 퍼센트(R5 — payload.ratio는 0~1 그대로)
        actor: g.some((r) => r.actor === "user" || r.action === "user_edit") ? "user" : "llm",
        // 개념은 active여야 페이지가 선다(merged는 리다이렉트·discarded는 404). 태스크는 행이 있으면 산다.
        subjectAlive: kind === "method" ? (ent as { status?: string } | undefined)?.status === "active" : ent != null,
      });
    }
    return out;
  },
};

/** author_corrected — V 저자 검증기의 신원 교정(action=correct). 되돌려진 교정은 원 행에 reverted_by_id가 선다. */
const authorCorrected: Collector = {
  name: "author_corrected",
  kinds: ["author_corrected"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("author_corrected", now);
    const rows = await db.select({
      id: authorIdentityRevisions.id, authorId: authorIdentityRevisions.authorId,
      evidence: authorIdentityRevisions.evidence, actor: authorIdentityRevisions.actor, createdAt: authorIdentityRevisions.createdAt,
      name: authors.name, slug: authors.slug,
    }).from(authorIdentityRevisions)
      .innerJoin(authors, eq(authors.id, authorIdentityRevisions.authorId))
      .where(and(
        eq(authorIdentityRevisions.action, "correct"),
        isNull(authorIdentityRevisions.revertedById),
        since ? gte(authorIdentityRevisions.createdAt, since) : undefined,
      )).orderBy(asc(authorIdentityRevisions.createdAt), asc(authorIdentityRevisions.id));
    const links = await linkedPaperIds(db, "author", rows.map((r) => r.authorId));
    return rows.map((r): CardDraft => {
      const paperIds = links.get(r.authorId) ?? [];
      const overlap = authorOverlap(r.evidence); // 근거 조각 재료(R40) — 없으면 null(지어내지 않는다)
      return {
        key: `author_corrected:${r.authorId}:${r.id}`, kind: "author_corrected", subjectKind: "author", subjectId: r.authorId,
        // 이름은 지금 행(교정 뒤 정규화된 이름)
        payload: { name: r.name, papers: paperIds.length, overlapK: overlap?.k ?? null, overlapN: overlap?.n ?? null },
        href: hrefOf.author(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, // 크기 = 서재 편수
        verify: authorCorrectionVerify(r.evidence), paperIds,
        actor: r.actor, // 사용자 setS2도 action=correct·actor=user를 남긴다
        subjectAlive: true, // 저자 행은 지워지지 않는다(원장 FK cascade — 행이 있으면 저자도 있다)
      };
    });
  },
};

/**
 * institution_change — 별칭 원장의 승격(LLM promote)·재지정(사용자 reassign). 승격은 **원문 표기가 들어온 지 하루 뒤**의
 * 결정만 카드다: 표기는 s2 수확이 논문과 함께 들이고(institution_aliases.created_at) 승격은 곧바로 따라오므로, 그 안의
 * 승격은 논문 적재의 처음 채움이다. skip(기관 아님)·revert는 목적지가 없어 읽지 않는다(after_id null).
 */
const institutionChange: Collector = {
  name: "institution_change",
  kinds: ["institution_change"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("institution_change", now);
    const rows = await db.select({
      id: institutionAliasRevisions.id, action: institutionAliasRevisions.action,
      beforeId: institutionAliasRevisions.beforeId, afterId: institutionAliasRevisions.afterId,
      actor: institutionAliasRevisions.actor, evidence: institutionAliasRevisions.evidence,
      createdAt: institutionAliasRevisions.createdAt, aliasCreatedAt: institutionAliases.createdAt,
    }).from(institutionAliasRevisions)
      .innerJoin(institutionAliases, eq(institutionAliases.raw, institutionAliasRevisions.raw))
      .where(and(
        inArray(institutionAliasRevisions.action, ["promote", "reassign"]),
        isNull(institutionAliasRevisions.revertedById),
        isNotNull(institutionAliasRevisions.afterId),
        since ? gte(institutionAliasRevisions.createdAt, since) : undefined,
      )).orderBy(asc(institutionAliasRevisions.createdAt), asc(institutionAliasRevisions.id));
    const fresh = rows.filter((r) =>
      r.action !== "promote" || r.createdAt.getTime() > r.aliasCreatedAt.getTime() + INSTITUTION_FIRST_FILL_MS);
    if (fresh.length === 0) return [];
    const ids = [...new Set(fresh.flatMap((r) => [r.afterId!, ...(r.beforeId != null ? [r.beforeId] : [])]))];
    const instById = new Map((await db.select({
      id: institutions.id, name: institutions.name, slug: institutions.slug, mergedIntoId: institutions.mergedIntoId,
    }).from(institutions).where(inArray(institutions.id, ids))).map((i) => [i.id, i]));
    const links = await linkedPaperIds(db, "institution", fresh.map((r) => r.afterId!));

    return fresh.map((r): CardDraft => {
      const afterId = r.afterId!; // 질의가 not null만 집는다
      const inst = instById.get(afterId);
      const paperIds = links.get(afterId) ?? [];
      const name = inst?.name ?? UNKNOWN;
      const reassigned = r.beforeId != null && r.beforeId !== afterId;
      return {
        key: `institution_change:${afterId}:${r.id}`, kind: "institution_change", subjectKind: "institution", subjectId: afterId,
        payload: {
          name,
          detail: reassigned ? `재지정: ${instById.get(r.beforeId!)?.name ?? UNKNOWN} → ${name}` : "승격",
          papers: paperIds.length,
        },
        href: hrefOf.institution(inst?.slug ?? ""), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: r.createdAt,
        magnitudeRaw: paperIds.length, // 크기 = 연결 논문 수
        verify: institutionVerify(r.evidence), paperIds,
        actor: r.actor === "user" ? "user" : r.actor === "llm" ? "llm" : "system", // rule은 생산자 0(schema 주석) — 사람도 LLM도 아니다
        subjectAlive: inst != null && inst.mergedIntoId == null, // 흡수된 기관은 흡수처로 접혀 페이지가 목적지가 못 된다
      };
    });
  },
};

export const LIBRARY_COLLECTORS: Collector[] = [conceptLedger, conceptNew, definitionChange, authorCorrected, institutionChange];
