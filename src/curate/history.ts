/**
 * 개념 페이지 "변경 이력"·"계보"의 읽기 계층(스펙 §2.2·§3.3).
 *
 * 왜 따로 있나: 절 이력은 다형 저장소(`entity_revisions` — `loadEntityHistory`)가, 큐레이터 원장은
 * `method_revisions`가 든다. 두 표는 컬럼도 키도 다르지만 **사람에겐 한 줄기**여야 한다(K5) — 그
 * 봉합을 화면(JSX)에서 하면 정렬·라벨 규칙이 테스트 밖으로 나가므로, 여기서 한 형태(TimelineRow)로
 * 접어 내린다. 표 통합(entity_revisions ↔ method_revisions)은 이월(§6)이고, 그때 이 모듈만 바뀐다.
 *
 * 병합 행의 좌표 규칙: 원장의 `method_id`는 병합의 **from**이다. from의 페이지는 `merged_into_id`로
 * 리다이렉트되므로(§3.3), to의 타임라인이 그 행을 싣지 않으면 "무슨 일이 있었나"가 어느 화면에도
 * 없다. 그래서 조회 대상 = 이 개념 ∪ **이 개념으로 접힌 개념들**이다.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { classifyInbox, entityRevisions, methodRevisions, methods, paperMethods, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadEntityHistory, type EntityHistoryView } from "@/classify/entity-history";
import { ACTION_LABEL, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";

export type TimelineRow = {
  at: Date;
  kind: "section" | "curate";
  label: string;
  actor: "llm" | "user";
  reason: string | null;
  /** 원장 행일 때만 채운다 — [되돌리기]가 T6 API에 넘기는 값. */
  revisionId: string | null;
  revertable: boolean;
};

/** 흡수 체인(merged_into_id)을 거슬러 오를 깊이 상한 — auto-approve.ts의 같은 상한과 한 짝(m4). */
const ABSORBED_DEPTH_MAX = 10;

/** 원장 action → 짧은 명사(제안·무시 라벨의 본체). action 값이 늘면 여기가 tsc에서 깨진다. */
const CURATE_ACTION_NOUN: Record<(typeof methodRevisions.$inferSelect)["action"], string> = {
  merge: "병합", rename: "개명", split: "분리", discard: "폐기", revert: "되돌림",
};

/**
 * 원장 before/after가 싣는 것 중 **라벨이 읽는 키만**(D-T9-5 · R8) — `name`(개명 양쪽)·`to`·`toName`
 * (병합 대상). R8이 금지한 `mergedIntoId`는 여기 없고, 그래서 읽히지도 않는다. 나머지 키
 * (`fromName`·`fromSlug`·`aliases`·`into`…)는 라벨이 쓰지 않으므로 타입에도 두지 않는다.
 */
type RevisionJson = { name?: unknown; to?: unknown; toName?: unknown } | null;

/** jsonb에서 빈 문자열·비문자열을 걸러 "있는 이름"만 돌려준다(없으면 null → 폴백 사다리로). */
function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function curateLabel(
  r: typeof methodRevisions.$inferSelect,
  nameOf: (id: string | null | undefined) => string | null,
  mergedIntoOf: (id: string) => string | null,
): string {
  const noun = CURATE_ACTION_NOUN[r.action];
  if (r.status === "proposed") return `제안: ${noun}`;
  if (r.status === "dismissed") return `무시된 제안: ${noun}`;
  // applied·reverted는 같은 문장을 쓰고 reverted에만 꼬리를 단다(같은 사건의 두 상태).
  const tail = r.status === "reverted" ? " (되돌려짐)" : "";
  const before = r.before as RevisionJson;
  const after = r.after as RevisionJson;
  if (r.action === "merge") {
    // from 이름은 jsonb가 아니라 실물에서 읽는다 — 원장 행의 method_id가 곧 from이고, 흡수돼도
    // 행은 status=merged로 남아 이름이 산다(D-T9-5 ①). to 이름은 after.toName → after.to 조회 →
    // 흡수 체인 순으로 푼다(②).
    const from = nameOf(r.methodId) ?? "(알 수 없음)";
    const to = str(after?.toName)
      ?? nameOf(str(after?.to))
      ?? nameOf(mergedIntoOf(r.methodId))
      ?? "(알 수 없음)";
    return `병합됨: ${from} → ${to}${tail}`;
  }
  if (r.action === "rename") {
    const from = str(before?.name) ?? "(알 수 없음)";
    const to = str(after?.name) ?? nameOf(r.methodId) ?? "(알 수 없음)";
    return `개명됨: ${from} → ${to}${tail}`;
  }
  if (r.action === "revert") return `되돌림${tail}`;
  return `${noun}됨${tail}`; // split·discard의 적용분 — "분리됨"·"폐기됨"
}

/**
 * @param view 페이지가 `EntitySectionsView`용으로 **이미 읽은** 절 이력(D-T9-1). 넘기면 내부 로드를
 *   생략한다 — `loadEntityHistory(db, kind, id, sections?)`와 같은 판단(이중 로드 제거).
 */
export async function loadConceptTimeline(
  db: Db, methodId: string, view?: EntityHistoryView,
): Promise<TimelineRow[]> {
  // 이 개념으로 접힌 개념들(병합 from) — 원장 조회 대상 확장분. 머리주석의 좌표 규칙.
  // **한 겹이 아니라 체인**이다(최종 리뷰 m4): A→B 뒤에 B→C면 A의 merged_into_id는 여전히 B를
  // 가리키고 B만 C를 가리킨다. 한 겹만 보면 A의 병합 행은 B의 페이지(리다이렉트로 사라진)에만 있고
  // C의 타임라인에서는 사라져, "이 개념에 무슨 일이 있었나"가 어느 화면에도 없게 된다.
  // 상한·방문 집합은 사고 데이터(순환·긴 사슬)에서도 끝나게 하는 안전장치다 — 자료가 그렇게 깊으면
  // 화면보다 데이터를 고칠 일이다.
  const ledgerIds = [methodId];
  const seenIds = new Set<string>([methodId]);
  let frontier = [methodId];
  for (let depth = 0; depth < ABSORBED_DEPTH_MAX && frontier.length > 0; depth++) {
    const rows = await db.select({ id: methods.id })
      .from(methods).where(inArray(methods.mergedIntoId, frontier));
    frontier = [];
    for (const r of rows) {
      if (seenIds.has(r.id)) continue; // 순환 방어(자기 자신을 가리키는 포인터 등)
      seenIds.add(r.id);
      ledgerIds.push(r.id);
      frontier.push(r.id);
    }
  }

  const [revisions, historyView] = await Promise.all([
    db.select().from(methodRevisions)
      .where(inArray(methodRevisions.methodId, ledgerIds))
      // 2차 키 id: 같은 회차의 두 동작이 트랜잭션 시각을 공유할 수 있다(entity-history.ts와 같은 이유).
      .orderBy(desc(methodRevisions.createdAt), desc(methodRevisions.id)),
    view ?? loadEntityHistory(db, "method", methodId),
  ]);

  // 라벨용 이름 사전 — 행 주체·병합 대상(after.to)·흡수 체인을 한 번에(N+1 금지).
  const wanted = new Set<string>(ledgerIds);
  for (const r of revisions) {
    const to = (r.after as RevisionJson)?.to;
    if (typeof to === "string") wanted.add(to);
  }
  const nameRows = await db.select({ id: methods.id, name: methods.name, mergedIntoId: methods.mergedIntoId })
    .from(methods).where(inArray(methods.id, [...wanted]));
  const byId = new Map(nameRows.map((r) => [r.id, r]));
  const nameOf = (id: string | null | undefined) => (id == null ? null : byId.get(id)?.name ?? null);
  const mergedIntoOf = (id: string) => byId.get(id)?.mergedIntoId ?? null;

  // 되돌릴 수 있는 행: **method_id별** 최신 applied 한 행이 merge|rename일 때 그 행(D-T9-7 · R16).
  // 그룹 키가 T6 `revertMethodRevision`의 `eq(methodRevisions.methodId, row.methodId)`와 같아야
  // 버튼과 API 응답이 일치한다 — 타임라인 전체로 세면 흡수 개념이 둘일 때 한쪽이 가려진다.
  // revisions는 이미 시간 내림차순이라 그룹별 **첫 applied**가 그 그룹의 최신이다. 그것이 revert면
  // 그 그룹은 되돌릴 것이 없다(§3.3 — revert의 revert는 409).
  const revertTargets = new Set<string>();
  const seenApplied = new Set<string>();
  for (const r of revisions) {
    if (r.status !== "applied" || seenApplied.has(r.methodId)) continue;
    seenApplied.add(r.methodId);
    if (r.action === "merge" || r.action === "rename") revertTargets.add(r.id);
  }

  const rows: TimelineRow[] = [];
  for (const r of revisions) {
    rows.push({
      at: r.createdAt,
      kind: "curate",
      label: curateLabel(r, nameOf, mergedIntoOf),
      actor: r.actor,
      reason: r.reason,
      revisionId: r.id,
      revertable: revertTargets.has(r.id),
    });
  }
  for (const h of historyView.history) {
    rows.push({
      at: h.createdAt,
      kind: "section",
      label: `${SECTION_LABEL_BY_KIND.method[h.sectionKey]} ${ACTION_LABEL[h.action]}`,
      actor: h.actor,
      reason: h.reason,
      revisionId: null,
      revertable: false,
    });
  }
  // 시간 내림차순. 동률은 원장 먼저(사건이 절 갱신을 촉발하는 방향) → 라벨 오름(결정론).
  rows.sort((a, b) =>
    b.at.getTime() - a.at.getTime()
    || (a.kind === b.kind ? 0 : a.kind === "curate" ? -1 : 1)
    || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  return rows;
}

export type ConceptLineageInfo = {
  firstPaper: { id: string; title: string | null } | null;
  /** 그 최초 인박스 행의 근거 인용 **전량**. 2개로 자르는 것은 화면의 몫(로더가 자르면 "인용이 2개뿐"이라고 거짓말한다). */
  quotes: string[];
  createdBy: string;
  createdReason: string | null;
  createdAt: Date;
};

/**
 * 계보(§2.2): "이 개념이 처음 나온 논문 + 그때의 근거 인용 + 만든 주체·시각".
 *
 * 원천이 둘인 이유: 자동 승인 경로는 인박스 행을 **계보 원장으로 남기고**(§2.1 — status만 바뀌고
 * reason·quotes·paperId가 보존된다) 그 행이 인용까지 든다. CWC 시드·백필분은 그 행이 없어
 * `methods.first_paper_id`만 있다. 최초 1건을 고르는 키는 (created_at, id) 오름차순이다.
 *
 * payload의 형상은 인입이 정한 3채널 공통형 `{paperId, slug, reason, quotes, isNew}`
 * (note-channels.ts NoteChannel.inboxKind 도크 · ingest-note.ts:144)이라 slug 일치로 찾되, 대조 키는
 * `coalesce(approvedAs.slug, slug)`다(m5) — 사람이 slug를 고쳐 승인한 행(approvedAs)은 payload.slug가
 * 옛 제안 이름이라 원 slug만 보면 그 개념의 계보가 통째로 사라진다.
 * 규칙 fold로 접힌 제안(`foldedInto` 있음)은 **제외**한다 — 그 행의 approvedAs는 접힌 대상을 가리키지만
 * 남의 제안이 이리로 접혀 온 기록이지 이 개념의 탄생 근거가 아니다.
 *
 * ⚠ 인박스 행은 **지금도 그 링크가 살아 있을 때만** 계보가 된다(코디네이터 판정 (b)): [자동 링크
 * 빼기](§5)가 그 논문의 paper_methods 행을 지웠는데도 "처음 나온 논문 + 그때의 인용"을 그대로
 * 세우면, 사람이 방금 "이 논문은 이 개념과 상관없다"고 말한 것을 화면이 계보로 우긴다. 링크가
 * 없으면 인박스 행 자체를 버리고 `methods.first_paper_id` 컬럼만 쓴다(인용은 그 행에만 있으므로 빈다).
 */
export async function loadConceptLineage(db: Db, methodId: string): Promise<ConceptLineageInfo> {
  const [m] = await db.select({
    slug: methods.slug, createdBy: methods.createdBy, createdReason: methods.createdReason,
    createdAt: methods.createdAt, firstPaperId: methods.firstPaperId,
  }).from(methods).where(eq(methods.id, methodId));
  if (!m) throw new Error(`loadConceptLineage: 개념 없음 ${methodId}`); // 호출부(페이지)는 상세 로드 뒤라 도달 불가

  const [inboxRow] = await db.select({ payload: classifyInbox.payload })
    .from(classifyInbox)
    .where(and(
      eq(classifyInbox.kind, "note_concept_link"),
      eq(classifyInbox.status, "approved"),
      // 대조 키는 **착지한 개념의 slug**다(최종 리뷰 m5): 승인 경로는 사람이 slug를 고쳐 승인할 수
      // 있고(approve-suggestion.ts `approvedAs`), 그때 payload.slug는 LLM이 낸 옛 제안 slug로 남는다 —
      // 원 slug만 대조하던 구 코드에서는 그 개념의 계보(논문·근거 인용)가 통째로 안 보였다.
      sql`coalesce(${classifyInbox.payload}->'approvedAs'->>'slug', ${classifyInbox.payload}->>'slug') = ${m.slug}`,
      // 단 **fold 행은 뺀다**: 접힌 제안의 approvedAs는 접힌 대상(이 개념)을 가리키지만 그 행은 남의
      // 제안이 이리로 접혀 온 기록이지 이 개념의 탄생 근거가 아니다(coalesce가 없던 때는 payload.slug가
      // 원 제안 slug라 저절로 빠졌다 — 이제는 명시해야 한다).
      sql`${classifyInbox.payload}->'foldedInto' is null`,
    ))
    .orderBy(asc(classifyInbox.createdAt), asc(classifyInbox.id))
    .limit(1);

  const payload = (inboxRow?.payload ?? null) as { paperId?: string; quotes?: unknown } | null;
  // 인박스 행의 논문이 **지금도** 이 개념에 걸려 있나(판정 (b)). 아니면 그 행은 없는 셈으로 친다.
  const inboxPaperId = typeof payload?.paperId === "string" ? payload.paperId : null;
  const linkAlive = inboxPaperId == null ? false : (await db.select({ paperId: paperMethods.paperId })
    .from(paperMethods)
    .where(and(eq(paperMethods.methodId, methodId), eq(paperMethods.paperId, inboxPaperId)))
    .limit(1)).length > 0;

  const quotes = linkAlive && Array.isArray(payload?.quotes)
    ? payload.quotes.filter((q): q is string => typeof q === "string")
    : [];
  const paperId = (linkAlive ? inboxPaperId : null) ?? m.firstPaperId ?? null;

  let firstPaper: ConceptLineageInfo["firstPaper"] = null;
  if (paperId != null) {
    const [p] = await db.select({ id: papers.id, title: papers.title })
      .from(papers).where(eq(papers.id, paperId));
    firstPaper = p ?? null; // 링크가 끊긴 id(삭제 논문)는 "없음"으로 — 죽은 링크를 세우지 않는다
  }
  return {
    firstPaper, quotes,
    createdBy: m.createdBy, createdReason: m.createdReason, createdAt: m.createdAt,
  };
}
