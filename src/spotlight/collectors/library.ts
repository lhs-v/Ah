/**
 * 수집기 — 서재가 바뀜 갈래(홈 스포트라이트 스펙 §3 library 7행). 원천은 큐레이터·검증기·절 보강이 남긴 원장이다:
 *   concept_merge·concept_rename  method_revisions(applied ∧ reverted_by null) — 한 질의, 수집기 하나
 *   concept_new                   methods.created_by='auto' ∧ 생성 시각 > 첫 논문 적재 + 24시간
 *   definition_change             entity_revisions(개념·태스크 definition 절 · update/user_edit) — 대상·하루로 묶어 비율 ≥ 0.3
 *   author_corrected              author_identity_revisions action=correct ∧ reverted_by_id null
 *   institution_change            institution_alias_revisions promote·reassign ∧ before_id 있음 ∧ ≠ after_id ∧ reverted_by_id null
 *                                 — 이후 기관·하루로 묶음(R45)
 *   citation_verified             citations CITATION_LLM_DECIDED(LLM 인용 검증의 승인·거절) — decided_at 로컬 날짜 하루로 묶음
 *   captured_from_chat            paper_captures(최근 30일 ∧ 논문 있음 ∧ undone_at null) — 논문당 한 장(./capture.ts, 2026-10-19)
 *
 * 일괄 적재 규칙(스펙 §3 "처음 채움은 변화가 아니다"): 09-18~19 일괄 적재로 개념·절·별칭이 한꺼번에 생겼다. 개념은
 * "첫 논문과 함께 생겼나"(+24시간), 정의는 create를 빼고 update만, 기관은 **첫 결정(before_id null)을 통째로** 뺀다 —
 * 실 DB 실측에서 승격 47건이 전부 적재분의 밀린 첫 결정이었다(R45). 기관 카드는 결정이 **바뀐** 것(재지정)뿐이다.
 * 개념 병합·개명과 저자 교정은 적재 뒤 큐레이터·검증기가 한 실제 변경이라 시간 문턱을 걸지 않는다.
 *
 * 사람이 손댄 날(definition_change·institution_change의 하루 묶음): 사람이 마지막으로 손댄 시점까지의 변화는 사람이
 * 이미 안다 — 그 **뒤**에 LLM이 다시 바꾼 행들만 소식이다(afterLastHuman). 사람이 그날의 마지막이면 묶음을 actor
 * "user"로 실어 filters가 뺀다.
 *
 * 확인 가치(verify, 1.0~1.2)는 원장 evidence에 **실제로 기록된 것만** 읽는다. 개념 병합 evidence는 옮긴 것의 좌표
 * ({paperIds, sectionKeys, aliasesAdded})뿐이고 개명은 {}라 유사도·확신 재료가 없다 → 1.0 고정(CONCEPT_VERIFY).
 */
import { and, asc, eq, gte, inArray, isNotNull, isNull, ne, type SQL } from "drizzle-orm";
import {
  authorIdentityRevisions, authors, citations, entityRevisions, institutionAliasRevisions,
  institutions, methodRevisions, methods, papers, tasks,
} from "@/db/schema";
import type { CardDraft } from "@/spotlight/types";
import { citationVerifiedCardKey } from "@/spotlight/kinds";
import { resolveMerged } from "@/institutions/rebuild";
import { CITATION_LLM_DECIDED } from "@/citations/awaiting";
import { CITATION_LLM_HREF } from "@/inbox/load-citation";
import { cmpStr } from "@/lib/cmp";
import {
  DAY_MS, anchorKeyOf, hrefOf, linkedPaperIds, localDayKey, lookbackStart, round2, str, type Collector,
} from "./ctx";
import { capturedFromChat } from "./capture";

/** 뒤늦게 생긴 개념의 문턱 — 첫 논문 적재 뒤 이만큼 지나서 생긴 자동 개념만(스펙 §3 concept_new). */
export const CONCEPT_NEW_LATE_MS = DAY_MS;
/** 정의가 크게 바뀜의 문턱 — 그날 바뀐 낱말 비율(changedRatio)이 이 값 이상(스펙 §3 definition_change "30%"). */
export const DEFINITION_CHANGE_MIN_RATIO = 0.3;
/** 개념 병합·개명의 확인 가치 — 원장에 유사도·확신이 없어 중립(머리주석). */
export const CONCEPT_VERIFY = 1.0;
/** 표기만 다른 병합(isCosmeticRename)의 낮춤 배수 — 표기 정리는 개명(기본값 0.7)보다 아래에 둔다(1.0 × 0.6). 새 개념이
 *  합쳐진 병합이 첫 장이어야 한다. */
export const COSMETIC_MERGE_DEMOTE = 0.6;
/** LLM 인용 판정(citation_verified)의 확인 가치 — 원장에 확신 재료는 없지만 틀릴 수 있는 자동 판정이라 사람이 한 번 훑어볼 가치를
 *  둔다(기관 재지정의 안전장치 흔적과 같은 1.1). */
export const CITATION_VERIFIED_VERIFY = 1.1;

const UNKNOWN = "(알 수 없음)"; // curate/history.ts 라벨 폴백과 같은 말

/**
 * 바뀐 낱말 비율 = 1 − LCS(낱말 열) / 긴 쪽 낱말 수. 0 = 같음, 1 = 전부 바뀜. 양쪽이 다 비면 0, 한쪽만 비면 1.
 * 왜 LCS인가: 공통 접두·접미만 세던 식은 앞뒤 끝이 함께 바뀌면(강조를 앞에 붙이고 끝에 절을 덧붙이기) 가운데가 그대로여도
 * 1에 가깝게 쟀다. 비용: 공통 접두·접미 낱말을 먼저 잘라 낸 뒤 가운데만 O(n·m) DP를 돈다 — 정의 한 절은 낱말 150개
 * 안팎이라 최악도 2만여 칸(글자 단위 편집 거리라면 수십만 칸)이고, 회차가 재는 묶음은 되돌아볼 창 안의 수백 개다.
 * 낱말 = 공백으로 나눈 조각에서 글자·숫자만 남기고 소문자로 접은 것(words). 접는 이유: 마크다운 강조(**…**)·끝 구두점·
 * 대소문자만 다른 낱말을 다른 낱말로 세면 같은 낱말이 앞뒤에서 사라진 것으로 잡혀 작은 수정이 크게 잰다
 * ("Attention … weights." → "Self-attention … weights"가 1/3) — 여기서 묻는 것은 정의의 말이 바뀌었나다.
 */
export function changedRatio(before: string, after: string): number {
  const a = words(before);
  const b = words(after);
  const longer = Math.max(a.length, b.length);
  if (longer === 0) return 0;
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0; // 접두가 먹은 자리를 다시 세지 않는다
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const middle = lcsLength(a.slice(head, a.length - tail), b.slice(head, b.length - tail));
  return 1 - (head + tail + middle) / longer;
}

/** changedRatio의 낱말 열 — 공백 조각 → 글자(\p{L}·\p{M})·숫자만 → 소문자. 비는 조각(구두점·기호뿐)은 버린다. */
function words(s: string): string[] {
  const out: string[] = [];
  for (const piece of s.split(/\s+/)) {
    const w = piece.replace(/[^\p{L}\p{M}\p{N}]/gu, "").toLowerCase();
    if (w.length > 0) out.push(w);
  }
  return out;
}

/** 최장 공통 부분열 길이 — 두 줄짜리 DP(메모리 O(m)). */
function lcsLength(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  let cur = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], cur[j - 1]);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

/**
 * 하루 묶음(시간순)에서 사람이 마지막으로 손댄 뒤의 행들. touched = 마지막 사람 행(없으면 null), after = 그 뒤 행들
 * (사람 행이 마지막이면 빈 배열, 사람 행이 없으면 묶음 전부). 소비처는 after가 비면 묶음을 actor "user"로 싣는다.
 */
function afterLastHuman<T>(rows: readonly T[], isHuman: (r: T) => boolean): { touched: T | null; after: T[] } {
  for (let i = rows.length - 1; i >= 0; i--) if (isHuman(rows[i])) return { touched: rows[i], after: rows.slice(i + 1) };
  return { touched: null, after: [...rows] };
}

/** 같은 키로 묶기(삽입 순서 유지 — 행이 시간순으로 오면 묶음 안도 시간순이다). */
function groupBy<T>(rows: readonly T[], keyOf: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const k = keyOf(r);
    const arr = out.get(k) ?? [];
    arr.push(r);
    out.set(k, arr);
  }
  return out;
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

/** verify/institution/apply.ts가 묶음 안 같은 이름의 신규 기관을 두 번 만들지 않을 때 남기는 메모(리터럴 그대로). */
const INSTITUTION_REUSE_NOTE = "같은 묶음의 신규 기관 재사용";

/**
 * 기관 재지정의 확인 가치. R45 뒤 이 함수가 읽는 행은 두 갈래다: ① LLM 재승격(사용자 repromote가 별칭을 pending으로
 * 되돌리되 institution_id는 남겨, apply.ts가 그것을 before_id로 적는다) — evidence {batchId, decision, demoted}
 * ② 사용자 reassign — evidence {prev, created?} | null(옛 행)(demoted 없음 → 1.0, 어차피 filters가 뺀다).
 * demoted 메모 중 **계층 강등**(parent·mergedInto 미지 slug·깊이·순환)과 **흡수 해소**("…에 흡수 — 흡수처로 해소")는
 * 안전장치가 LLM 판정을 고친 흔적이라 1.1이다. "같은 묶음의 신규 기관 재사용"은 판정을 고친 것이 아니라 한 묶음 안의
 * 중복 생성을 접은 정리라 세지 않는다.
 */
export function institutionVerify(evidence: unknown): number {
  const notes = (evidence as { demoted?: unknown } | null)?.demoted;
  if (!Array.isArray(notes)) return 1.0;
  return notes.some((n) => n !== INSTITUTION_REUSE_NOTE) ? 1.1 : 1.0;
}

/**
 * 표기만 바뀐 개명인가 — 두 이름에서 글자·숫자(\p{L}\p{M}\p{N})만 남기고 소문자로 접은 값이 같으면 true.
 * 왜: 실 서재의 개명 대부분이 "Self Attention → Self-Attention", "Flash Attention → FlashAttention", "ElMo → ELMo",
 * "… Trpo → … (TRPO)"처럼 띄어쓰기·하이픈·대소문자·괄호만 바뀐 것이었다 — 찾던 이름이 달라진 것이 아니라서 소식이
 * 못 된다. 병합은 이것으로 거르지 않는다(다른 개념이 흡수됐다는 사실 자체가 소식) — 낮추기만 한다(COSMETIC_MERGE_DEMOTE). 접힌 값이 비면(기호뿐·빈 이름) 같다고 말할
 * 근거가 없어 false — 비교는 두 이름이 모두 글자를 가질 때만 한다.
 */
export function isCosmeticRename(from: string, to: string): boolean {
  const a = foldName(from);
  return a.length > 0 && a === foldName(to);
}

function foldName(s: string): string {
  return s.replace(/[^\p{L}\p{M}\p{N}]/gu, "").toLowerCase();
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

    const columns = { id: methods.id, name: methods.name, slug: methods.slug, status: methods.status, mergedIntoId: methods.mergedIntoId };
    type MethodRow = { id: string; name: string; slug: string; status: string; mergedIntoId: string | null };
    const byId = new Map<string, MethodRow>();
    const load = async (ids: Iterable<string>) => {
      const want = [...new Set(ids)].filter((id) => !byId.has(id));
      if (want.length === 0) return;
      for (const m of await db.select(columns).from(methods).where(inArray(methods.id, want))) byId.set(m.id, m);
    };
    const afterTo = (r: (typeof rows)[number]) => str((r.after as { to?: unknown } | null)?.to);
    await load(rows.flatMap((r) => [r.methodId, ...(r.action === "merge" && afterTo(r) != null ? [afterTo(r)!] : [])]));
    // 병합의 대상은 **살아남은 쪽**이다 — 원장의 method_id(from)는 merged로 리다이렉트되는 페이지라 목적지가 못 된다.
    // 흡수처 사다리는 curate/revert.ts loadRevisionOwner와 같다: 원장 정본 after.to(R8) → 없으면(옛 행·손수 심은 행)
    // from 개념의 merged_into_id. 둘 다 없으면 목적지를 지어내지 않고 건너뛴다.
    const subjectOf = (r: (typeof rows)[number]): string | null =>
      r.action === "merge" ? afterTo(r) ?? byId.get(r.methodId)?.mergedIntoId ?? null : r.methodId;
    const subjects = rows.map(subjectOf);
    await load(subjects.filter((s): s is string => s != null)); // 폴백으로 처음 알게 된 흡수처
    const links = await linkedPaperIds(db, "method", subjects.filter((s): s is string => s != null));

    const out: CardDraft[] = [];
    for (const [i, r] of rows.entries()) {
      const subjectId = subjects[i];
      if (subjectId == null) continue;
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
        const fromName = str(before.fromName) ?? byId.get(r.methodId)?.name ?? null;
        // 대상 이름은 **현재** 이름 — 병합 뒤 흡수처가 개명되면 이력의 after.toName은 옛 이름이다. 이력은 폴백.
        const toName = subject?.name ?? str(after.toName) ?? null;
        out.push({
          ...common, key: `concept_merge:${subjectId}:${r.id}`, kind: "concept_merge",
          payload: { fromName: fromName ?? UNKNOWN, toName: toName ?? UNKNOWN, papers: papersMoved },
          magnitudeRaw: papersMoved,
          // 표기만 다른 병합은 거르지 않고(흡수 사실 자체가 소식) 낮춘다 — 이름을 모르면 가를 근거가 없어 그대로.
          ...(fromName != null && toName != null && isCosmeticRename(fromName, toName) ? { demote: COSMETIC_MERGE_DEMOTE } : {}),
        });
      } else {
        const fromName = str(before.name);
        const toName = subject?.name ?? str(after.name); // 현재 이름 — 여러 번 개명됐으면 이 행의 after가 아니라 지금 부르는 이름
        // 표기만 바뀐 개명은 소식이 아니다(isCosmeticRename). 현재 이름과 비교해 중간에 여러 번 개명된 경우도 거른다.
        if (fromName != null && toName != null && isCosmeticRename(fromName, toName)) continue;
        out.push({
          ...common, key: `concept_rename:${subjectId}:${r.id}`, kind: "concept_rename",
          payload: { fromName: fromName ?? UNKNOWN, toName: toName ?? UNKNOWN, papers: paperIds.length },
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
 * definition_change가 카드로 읽는 절 이력 행 — 개념·태스크의 definition 절 ∧ update·user_edit. 수집기와 잡의 탐침
 * (run.ts spotlightHasWork)이 **이 한 벌**을 쓴다: 탐침이 더 넓으면(다른 절·다른 개체) enrich·verify가 단위 하나를 끝낼
 * 때마다 회차가 헛돌고, 더 좁으면 정의가 바뀌어도 24시간을 기다린다. 질의마다 새 조각을 만든다(조각 객체를 나눠 쓰지 않게).
 */
export function definitionRevisionRows(): SQL {
  return and(
    inArray(entityRevisions.entityKind, ["method", "task"]),
    eq(entityRevisions.sectionKey, "definition"),
    inArray(entityRevisions.action, ["update", "user_edit"]),
  )!;
}

/**
 * definition_change — 개념·태스크의 definition 절. (대상, 로컬 날짜)로 묶어 그날의 처음 → 마지막이 얼마나 바뀌었나를 잰다
 * (하루에 여러 번 고쳐 써도 카드 한 장 — 스펙 §3 "개념당 하루 1장"). create는 처음 채움이라 뺀다.
 * user_edit도 읽는 이유: 사람이 그날 정의를 직접 고쳤다면 그때까지의 변화는 이미 아는 일이다. 그 뒤에 LLM이 다시 고쳤으면
 * 사람 편집의 after → 마지막 after만 재서 actor "llm"으로, 사람 편집이 그날의 마지막이면 그날 전체를 actor "user"로
 * 싣는다(filters가 뺀다).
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
      definitionRevisionRows(),
      since ? gte(entityRevisions.createdAt, since) : undefined,
    )).orderBy(asc(entityRevisions.createdAt), asc(entityRevisions.id)); // 2차 키 id — 같은 시각 두 행의 순서를 고정

    const groups = groupBy(rows, (r) => `${r.entityKind}:${r.entityId}:${localDayKey(r.createdAt)}`);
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
      const last = g[g.length - 1]; // news는 g의 꼬리라 어느 쪽이든 마지막 행은 같다
      const { touched, after: news } = afterLastHuman(g, (r) => r.actor === "user" || r.action === "user_edit");
      const human = news.length === 0;
      const from = touched != null && !human ? touched.after : first.before;
      const ratio = changedRatio(from ?? "", last.after ?? "");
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
        actor: human ? "user" : "llm",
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
 * institution_change — 별칭 원장에서 **결정이 바뀐** 행만(R45): before_id가 있고 after_id와 다르다. 첫 결정(before_id
 * null — 적재분의 밀린 승격)과 같은 기관을 다시 고른 재승격은 변화가 아니다. skip(기관 아님)은 목적지가 없어(after_id
 * null), revert는 사람이 결정을 되감은 것이라 읽지 않는다. (이후 기관, 로컬 날짜)로 묶어 같은 날 같은 기관으로 간 raw
 * 여럿을 한 장으로 접는다 — occurredAt = 마지막 행, 이전 기관은 첫 행의 것(fromName) + 그 밖의 수(fromOthers).
 * 이후 기관이 그 뒤 흡수됐으면 **흡수처**가 대상이다(이름·slug·subjectId·키 — 연쇄 병합이면 끝까지, 10-04). 종전엔 목적지가
 * 없는 것으로 보고 뺐다 — 기관 페이지가 흡수처로 리다이렉트하게 되면서 흡수처가 목적지가 된다.
 */
const institutionChange: Collector = {
  name: "institution_change",
  kinds: ["institution_change"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("institution_change", now);
    const rows = await db.select({
      id: institutionAliasRevisions.id,
      beforeId: institutionAliasRevisions.beforeId, afterId: institutionAliasRevisions.afterId,
      actor: institutionAliasRevisions.actor, evidence: institutionAliasRevisions.evidence,
      createdAt: institutionAliasRevisions.createdAt,
    }).from(institutionAliasRevisions)
      .where(and(
        inArray(institutionAliasRevisions.action, ["promote", "reassign"]),
        isNull(institutionAliasRevisions.revertedById),
        isNotNull(institutionAliasRevisions.beforeId),
        isNotNull(institutionAliasRevisions.afterId),
        ne(institutionAliasRevisions.beforeId, institutionAliasRevisions.afterId),
        since ? gte(institutionAliasRevisions.createdAt, since) : undefined,
      )).orderBy(asc(institutionAliasRevisions.createdAt), asc(institutionAliasRevisions.id));
    if (rows.length === 0) return [];
    type Row = (typeof rows)[number] & { beforeId: string; afterId: string }; // 질의가 둘 다 not null만 집는다
    type InstRow = { id: string; name: string; slug: string; mergedIntoId: string | null };
    const instById = new Map<string, InstRow>();
    const load = async (want: string[]) => {
      if (want.length === 0) return;
      for (const i of await db.select({
        id: institutions.id, name: institutions.name, slug: institutions.slug, mergedIntoId: institutions.mergedIntoId,
      }).from(institutions).where(inArray(institutions.id, want))) instById.set(i.id, i);
    };
    await load([...new Set(rows.flatMap((r) => [r.afterId!, r.beforeId!]))]);
    // 흡수처 사다리 — 그 뒤 흡수된 기관으로 간 재지정은 흡수처의 소식이다(기관 페이지도 흡수처로 리다이렉트한다).
    // 연쇄 병합이면 끝까지 읽는다(처음 알게 된 흡수처만 더 읽고, 순환은 resolveMerged가 멈춘다). 이미 요청한 id는 다시 묻지
    // 않는다 — 행이 없는 흡수처(지워진 행)는 instById에 끝내 안 들어와, 그것만 보면 같은 id를 영영 다시 묻는다.
    const asked = new Set(instById.keys());
    for (const r of rows as Row[]) { asked.add(r.afterId); asked.add(r.beforeId); }
    for (;;) {
      const next = [...new Set([...instById.values()].map((i) => i.mergedIntoId).filter((id): id is string => id != null && !asked.has(id)))];
      if (next.length === 0) break;
      for (const id of next) asked.add(id);
      await load(next);
    }
    const mergedInto = new Map([...instById.values()].map((i) => [i.id, i.mergedIntoId] as const));
    const targetOf = (r: Row) => resolveMerged(r.afterId, mergedInto);
    // 이전·이후 기관을 둘 다 흡수처로 풀어 같으면 변화가 아니다 — 결정이 제자리로 접힌 것이다(A → B, 뒤에 B가 A에 흡수 ·
    // A·B가 둘 다 C에 흡수 · 이전 기관이 이후 기관에 흡수). 지금 기준으로 같은 기관 안에서 옮긴 별칭을 "옮김"이라 하지 않는다.
    const kept = (rows as Row[]).filter((r) => targetOf(r) !== resolveMerged(r.beforeId, mergedInto));
    // 키 규칙은 그대로(이후 기관 + 로컬 날짜) — 이후 기관이 흡수처라, 같은 흡수처로 모이는 재지정은 한 장이 된다.
    const groups = groupBy(kept, (r) => `${targetOf(r)}:${localDayKey(r.createdAt)}`);
    const links = await linkedPaperIds(db, "institution", kept.map(targetOf));

    const out: CardDraft[] = [];
    for (const g of groups.values()) {
      // 사람이 손댄 뒤의 행들만 소식이다(머리주석) — 사람이 그날의 마지막이면 묶음 전체를 actor user로 싣는다.
      const { after: news } = afterLastHuman(g, (r) => r.actor === "user");
      const span = news.length > 0 ? news : g;
      const first = span[0];
      const last = span[span.length - 1];
      const afterId = targetOf(first);
      const inst = instById.get(afterId);
      const paperIds = links.get(afterId) ?? [];
      const name = inst?.name ?? UNKNOWN;
      const others = new Set(span.map((r) => r.beforeId)).size - 1;
      out.push({
        key: `institution_change:${afterId}:${localDayKey(first.createdAt)}`, kind: "institution_change",
        subjectKind: "institution", subjectId: afterId,
        payload: { name, fromName: instById.get(first.beforeId)?.name ?? UNKNOWN, fromOthers: others, papers: paperIds.length },
        href: hrefOf.institution(inst?.slug ?? ""), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: last.createdAt,
        magnitudeRaw: paperIds.length, // 크기 = 연결 논문 수
        verify: Math.max(...span.map((r) => institutionVerify(r.evidence))), // 묶음 중 하나라도 안전장치가 손댔으면
        paperIds,
        // news에는 사람 행이 없다. rule은 생산자 0(schema 주석) — 사람도 LLM도 아니다
        actor: news.length === 0 ? "user" : news.some((r) => r.actor === "llm") ? "llm" : "system",
        subjectAlive: inst != null && inst.mergedIntoId == null, // 흡수처로 옮겼으니 평시 참 — 거짓은 행 없음·병합 순환뿐
      });
    }
    return out;
  },
};

/**
 * citation_verified — LLM 인용 검증(verify.citation)이 판정한 쌍을 **로컬 날짜 하루 = 한 장**으로(인박스 스펙 §7 알림 행 — 틀릴 수 있는
 * 자동 판정을 조용히 바꾸지 않고 알린다). 원천 = CITATION_LLM_DECIDED(approved·rejected ∧ signals.decidedBy='llm' — 인박스
 * `?scope=llm` 선택 목록과 같은 술어) ∧ decided_at이 되돌아볼 창 안. 사람이 되돌린 쌍은 status가 pending으로 돌아가고 decidedBy가
 * 지워져 자연히 빠진다(그날 판정이 모두 되돌려지면 카드도 다음 회차에 닫힌다).
 * 대상이 논문 하나가 아니라 그날의 판정 묶음이고 목적지는 인박스 선택 목록이다 — 상세 페이지가 없는 대상이라 external·subjectId null
 * (gap과 같은 길: 덱은 카드 키를 대상으로 보고, 방문은 세지 않는다). 키 = 날짜라 하루가 한 장이다.
 * 재료는 판정 수(확인·아님)와 근거 조각의 대표 피인용 논문(그날 판정이 가장 많은 논문 — 동률은 제목 → id) · 그날의 피인용 논문 수.
 */
const citationVerified: Collector = {
  name: "citation_verified",
  kinds: ["citation_verified"],
  async collect({ db, now, anchors }) {
    const since = lookbackStart("citation_verified", now);
    const rows = await db.select({ citedId: citations.citedId, status: citations.status, decidedAt: citations.decidedAt })
      .from(citations)
      .where(and(
        CITATION_LLM_DECIDED,
        isNotNull(citations.decidedAt), // 판정 함수가 늘 찍는다 — 시각 없는 행은 날짜를 지어내지 않고 뺀다
        since ? gte(citations.decidedAt, since) : undefined,
      )).orderBy(asc(citations.decidedAt), asc(citations.citingId), asc(citations.citedId));
    if (rows.length === 0) return [];
    type Row = (typeof rows)[number] & { decidedAt: Date };
    const groups = groupBy(rows as Row[], (r) => localDayKey(r.decidedAt));

    // 대표 제목 후보 = 날마다 판정이 가장 많은 피인용 논문들 — 동률 전부의 제목을 한 질의로 읽고 제목 → id로 가른다.
    const perDay = [...groups.entries()].map(([day, g]) => {
      const counts = new Map<string, number>();
      for (const r of g) counts.set(r.citedId, (counts.get(r.citedId) ?? 0) + 1);
      const top = Math.max(...counts.values());
      return { day, g, counts, tied: [...counts].filter(([, n]) => n === top).map(([id]) => id) };
    });
    const titleIds = [...new Set(perDay.flatMap((d) => d.tied))];
    const titleById = new Map((await db.select({ id: papers.id, title: papers.title }).from(papers)
      .where(inArray(papers.id, titleIds))).map((p) => [p.id, p.title]));

    return perDay.map(({ day, g, counts, tied }): CardDraft => {
      const confirmed = g.filter((r) => r.status === "approved").length;
      const rejected = g.length - confirmed; // 술어가 approved·rejected만 집는다
      const paperIds = [...counts.keys()].sort(cmpStr);
      const named = tied.flatMap((id) => {
        const t = titleById.get(id)?.trim();
        return t ? [{ id, title: t }] : [];
      }).sort((a, b) => cmpStr(a.title, b.title) || cmpStr(a.id, b.id));
      return {
        key: citationVerifiedCardKey(day), kind: "citation_verified", // 되돌리기(citations/decide.ts)가 같은 키로 닫는다
        subjectKind: "external", subjectId: null,
        payload: { confirmed, rejected, sampleTitle: named[0]?.title ?? null, citedPapers: paperIds.length },
        href: CITATION_LLM_HREF, anchorKey: anchorKeyOf(anchors, paperIds),
        occurredAt: g[g.length - 1].decidedAt, // 그날 마지막 판정(시간순 질의)
        magnitudeRaw: g.length, // 크기 = 그날 판정 수(확인 + 아님)
        verify: CITATION_VERIFIED_VERIFY, paperIds,
        actor: "llm", // decidedBy='llm' — 사람 판정은 이 술어에 들지 않는다
        subjectAlive: true, // 목적지는 인박스 선택 목록 — 늘 있다
      };
    });
  },
};

// 대화 포착(captured_from_chat)은 원천이 C의 포착 원장이라 제 파일(./capture.ts)에 살고, 갈래 목록에는 여기서 끝에 붙는다(종류 표 순서).
export const LIBRARY_COLLECTORS: Collector[] = [
  conceptLedger, conceptNew, definitionChange, authorCorrected, institutionChange, citationVerified, capturedFromChat,
];
