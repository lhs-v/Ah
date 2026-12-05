/**
 * 이력 읽기 계층(Pass D 프런트 Task 1) — 절 인라인 출처·접이식 이력·잠긴 절 갱신 후보·내부 피드의
 * 단일 원천. 소비처는 개념·분야 페이지의 절 블록(entity-sections-view)과 `/status` 내부 피드다.
 *
 * 같은 이력 테이블을 읽으면서 계약 셋이 **서로 다른 필터**를 쓴다 — 이 파일이 따로 있는 이유다:
 *   - 인라인 출처·history: no_change **제외**(설계 §11 — "화면 인라인 출처에는 마지막 실제 변경만".
 *     no_change 행의 sourcePaperId가 "이 논문 때문에 갱신"으로 오독되는 것을 막고, 이력을 커밋처럼
 *     읽는 설계에서 "봤고 안 바꿈" 행은 잡음이다).
 *   - 갱신 후보 기준선: 그 절의 최신 **actor='llm'** 행, no_change **포함**(검토는 검토다 — 그 회차가
 *     본 논문을 빼면 같은 논문을 매번 새 논문이라고 조르게 된다).
 * 셋을 한 필터로 뭉치면 어느 한쪽이 반드시 틀리므로, 필터마다 테스트가 따로 못박혀 있다
 * (tests/classify/entity-history.test.ts).
 */
import { and, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
import { entityRevisions, paperNotes, papers, SECTION_KEYS } from "@/db/schema";
import type { Db } from "@/db/client";
import {
  loadEntitySections, type EntityKind, type EntitySectionEntry, type SectionKey,
} from "./entity-description";
import { ENTITY_KINDS, ENTITY_KIND_TABLES } from "./entity-kind-tables";
import { loadLibraryPaperIds } from "./review-baseline";
import { cmpStr } from "@/lib/cmp";

/**
 * 같은 회차(트랜잭션 시각 동률)의 **2차 정렬 키** — 절 어휘 순서(`SECTION_KEYS` = 화면 순서)다.
 *
 * 2026-09-20까지는 `asc(section_key)`(사전순)였다. 절이 definition·usage 둘일 때는 사전순이 어휘
 * 순서와 우연히 같아 문제가 없었지만, 4절 위키(개념 층 T8)에서는 갈린다 —
 * 사전순은 definition·history·related·usage, 어휘 순서는 definition·history·usage·related다.
 * 그러면 한 회차의 이력 네 줄이 화면의 절 순서와 다른 차례로 쌓여, 접이식 이력을 위에서 아래로
 * 읽는 사람이 페이지의 절 배치와 대조할 수 없다(피드에서는 limit 경계가 회차를 가르는 자리까지
 * 어휘와 무관해진다). 인덱스를 CASE로 펴는 것은 이 컬럼이 text(enum 유니언)라 DB가 어휘 순서를
 * 모르기 때문이고, 숫자는 우리 상수 배열에서 파생하므로 절이 늘면 이 식도 자동으로 따라온다.
 */
const SECTION_KEY_ORDER = sql`case ${entityRevisions.sectionKey} ${sql.raw(
  SECTION_KEYS.map((k, i) => `when '${k}' then ${i}`).join(" "),
)} else ${sql.raw(String(SECTION_KEYS.length))} end`;

export type SectionProvenance = {
  action: "create" | "update" | "user_edit" | "revert";
  actor: "llm" | "user";
  at: Date;
  sourcePaperId: string | null;
  sourcePaperTitle: string | null;
};
export type UpdateCandidate = { paperId: string; title: string };

/**
 * 변경이 아닌 검토 — 봤고 바꿀 게 없다(no_change) · 처음 쓰는 칸에 쓸 자료를 찾지 못했다(not_found — 2026-12-02). 이력·출처·내부 피드에서
 * 빠지고(커밋 로그처럼 실제 변경만), 최신 검토를 고를 땐 실제 변경 행 뒤로 간다. 기준선(새 논문 판정)에는 둘 다 검토로 든다.
 */
export const REVIEW_ONLY_ACTIONS = ["no_change", "not_found"] as const;
export type HistoryRow = {
  sectionKey: SectionKey;
  /**
   * no_change가 빠진 정밀 유니언(SectionProvenance.action과 같은 어휘) — 스킵의 내로잉이 이미
   * 이 타입을 흘려보내고, 소비처(action→라벨 매핑)가 전수성 검사를 얻는다. FeedRow.action이
   * string인 것과 다른 이유: 그쪽 제외는 SQL 필터라 타입이 좁혀지지 않아 string이 정직하다.
   */
  action: "create" | "update" | "user_edit" | "revert";
  actor: "llm" | "user";
  before: string | null; after: string | null; reason: string | null;
  sourcePaperTitle: string | null; createdAt: Date;
};
export type EntityHistoryView = {
  provenance: Partial<Record<SectionKey, SectionProvenance>>;
  /**
   * 잠긴 절에만 키가 있다(키 존재 = 잠김 — 후보 0이어도 빈 배열 키를 둔다). 열린 절의 새 논문은
   * 게이트가 알아서 돌므로 화면이 조를 이유가 없다.
   */
  updateCandidates: Partial<Record<SectionKey, UpdateCandidate[]>>;
  history: HistoryRow[];
};

export type FeedRow = {
  kind: EntityKind; slug: string; name: string; sectionKey: SectionKey;
  action: string; actor: "llm" | "user"; reason: string | null;
  sourcePaperTitle: string | null; createdAt: Date;
};

// `cmpStr`(@/lib/cmp — UTF-16 코드유닛)은 여기서 동제목 후보의 타이브레이커로만 쓴다(입력이 uuid라
// 로케일 규칙이 낄 자리가 없고, 실행 환경 무관 결정론이 목적).

/**
 * sourcePaperId → 제목. FK가 onDelete set null이라 id가 남아 있으면 논문도 있다 — 못 찾는 경우는
 * 정상 경로에 없고, 제목 컬럼이 nullable일 뿐이다. null 제목엔 자리 문구를 준다: 소비처 계약에서
 * `sourcePaperTitle: null`은 "촉발 논문이 없다"는 뜻이라, 제목 없는 논문까지 null로 내리면 두 사실이
 * 화면에서 구분되지 않는다(문구는 여정 카드·인박스 카드 등 기존 화면과 같은 "(제목 없음)").
 */
async function paperTitles(db: Db, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (ids.length === 0) return out; // 빈 배열 가드 — DB 왕복 절약(entity-description.ts:95와 같은 관례)
  const rows = await db.select({ id: papers.id, title: papers.title }).from(papers)
    .where(inArray(papers.id, ids));
  for (const r of rows) out.set(r.id, r.title ?? "(제목 없음)");
  return out;
}

/**
 * 현재 링크 전량 + 제목. 술어는 **링크 ∧ 노트**(paper_notes innerJoin) — 게이트(enrich-targets.ts
 * linkedEntities)와 같아야 한다. 여기만 링크로 세면 화면 배너가 게이트와 다른 답을 낸다: LLM이 볼 수
 * 없는(발췌 0건) 논문을 "새 논문 N편"으로 조르는데, 게이트는 그 논문으로 회차를 돌리지 않는다.
 */
async function linkedPapers(db: Db, kind: EntityKind, id: string): Promise<UpdateCandidate[]> {
  // 저자·기관의 후보는 개념의 게이트(링크 ∧ 노트)가 아니라 서재 논문 한 벌(review-baseline loadLibraryPaperIds — 기관은 산하를 둔 기관이면 계열)이다.
  //   프로필 검토가 기준선(reviewedPaperIds)으로 남기는 묶음과 같고, 노트 조건 없이 센다(재료가 발췌가 아니라 제목이다). 배너도 같은 묶음을 센다
  //   (2026-12-02 — 전엔 직접 링크 ∧ 노트). 2026-12-06 멈춤 — 호출 종류 설계 §4: 이 묶음으로 고르던 '내 서재에서' 다시 쓰기(검증기 library 회차)는 걷었다.
  if (kind === "author" || kind === "institution") {
    const ids = (await loadLibraryPaperIds(db, kind, [id])).get(id) ?? [];
    if (ids.length === 0) return [];
    const rows = await db.select({ paperId: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, ids));
    return rows
      .map((r) => ({ paperId: r.paperId, title: r.title ?? "(제목 없음)" }))
      .sort((a, b) => cmpStr(a.title, b.title) || cmpStr(a.paperId, b.paperId));
  }
  // 어느 링크 테이블인가는 kind 디스패치 테이블이 답한다(entity-kind-tables.ts — E-Task 1).
  const d = ENTITY_KIND_TABLES[kind];
  const rows = await db.select({ paperId: d.link.paperId, title: papers.title })
    .from(d.link.table)
    .innerJoin(paperNotes, eq(paperNotes.paperId, d.link.paperId))
    .innerJoin(papers, eq(papers.id, d.link.paperId))
    .where(eq(d.link.entityId, id));
  // 제목 코드유닛 순(cmpStr — 감사 B6: 로케일 비교는 src 전역에서 은퇴, 화면 목록도 예외 없음).
  // 동제목(예: "(제목 없음)" 복수)은 paperId 코드유닛으로 결정론을 지킨다.
  return rows
    .map((r) => ({ paperId: r.paperId, title: r.title ?? "(제목 없음)" }))
    .sort((a, b) => cmpStr(a.title, b.title) || cmpStr(a.paperId, b.paperId));
}

/**
 * @param sections 호출자(페이지)가 렌더용으로 **이미 읽은** 절 스냅샷 — 넘기면 내부 로드를 생략한다.
 *   안 넘기면 여기가 같은 로더를 한 번 더 부른다(enrich-targets.ts sections 필드와 같은 판단).
 *   빈 엔티티는 `{}`로 넘긴다(undefined는 "안 읽었다"라 재로드를 뜻한다).
 */
export async function loadEntityHistory(
  db: Db, kind: EntityKind, id: string, sections?: EntitySectionEntry,
): Promise<EntityHistoryView> {
  // 세 읽기는 서로 독립이라 병렬. revisions는 (entityKind, entityId, createdAt) 인덱스가 받는 조회다.
  const [rows, sectionEntry, links] = await Promise.all([
    // 2차 키 sectionKey가 필수다: 인입이 엔티티 단위 한 트랜잭션에서 절마다 insert하고
    // defaultNow()는 트랜잭션 시각이라, 같은 회차의 절 행들(4절 위키에서는 넷)은 **생산 DB에서도**
    // createdAt이 정확히 같다(ingest-enrich.ts:76). job-runs가 2차 키 없이 시드만 고친 것과 출처가
    // 다르다 — 그쪽 동률은 PGlite 밀리초 해상도발 테스트 결함이고, 여기는 트랜잭션 의미론이라 매
    // 회차 생기는 사실이다. 엔티티 간 동률은 트랜잭션이 달라 사실상 없으니 sectionKey면 족하다.
    //
    // 엔티티 한 종의 이력 전량 로드는 지금 규모(922행/461종 = 평균 2행)에서 정당하고 인덱스
    // (entityKind, entityId, createdAt)가 받는다. 단 no_change 행도 before에 절 전문을 실어
    // payload가 회차마다 단조 증가한다 — llmBaselines(enrich-targets.ts)와 같은 축의 비용이다.
    // 바꿔야 하는 조건: 핫 엔티티(softmax급)의 이력이 O(100)행에 닿을 때. 그때는 기준선을
    // `DISTINCT ON (section_key) … WHERE actor='llm' ORDER BY section_key, created_at DESC`
    // 슬림 쿼리로 분리하고, history는 페이지네이션으로 최근 N행만 끌어온다.
    db.select().from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, kind), eq(entityRevisions.entityId, id)))
      .orderBy(desc(entityRevisions.createdAt), SECTION_KEY_ORDER),
    sections ?? loadEntitySections(db, kind, [id]).then((m) => m.get(id)),
    linkedPapers(db, kind, id),
  ]);

  // 논문 제목은 sourcePaperId들을 모아 한 번에(N+1 금지). links의 제목과 별도 조회인 이유:
  // 출처 논문이 지금은 링크가 풀렸을 수도 있다(FK는 set null이라 이력엔 id가 남는다).
  const titleOf = await paperTitles(
    db, [...new Set(rows.map((r) => r.sourcePaperId).filter((x): x is string => x != null))],
  );

  const provenance: EntityHistoryView["provenance"] = {};
  const history: HistoryRow[] = [];
  // ⚠ 병합 이력 그림자(merge-method.ts 머리주석의 수용 비용): mergeMethod가 from의 이력을 전량
  // to로 이관하므로, 충돌로 절이 폐기된 from의 행이 to 행보다 최신이면 아래 provenance 선착과
  // updateCandidates의 절별 기준선에서 그 from발 행이 이긴다(출처 오귀속·후보 가림 가능). 여기서
  // 걸러내지 않는 것이 의도다 — 실제 있었던 검토·편집이고, 다음 실제 변경 회차가 자연 청산한다.
  for (const r of rows) {
    if (r.action === "no_change" || r.action === "not_found") continue; // §11 — 출처·이력에는 마지막 "실제 변경"만(REVIEW_ONLY_ACTIONS)
    provenance[r.sectionKey] ??= {
      action: r.action, actor: r.actor, at: r.createdAt,
      sourcePaperId: r.sourcePaperId,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
    };
    history.push({
      sectionKey: r.sectionKey, action: r.action, actor: r.actor,
      before: r.before, after: r.after, reason: r.reason,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
      createdAt: r.createdAt,
    });
  }

  const updateCandidates: EntityHistoryView["updateCandidates"] = {};
  for (const key of SECTION_KEYS) {
    if (sectionEntry?.[key]?.lockedAt == null) continue; // 잠긴 절만 — 열린 절은 게이트의 몫
    // 기준선은 **절별** 최신 LLM 행이다(게이트의 엔티티 단위 기준선과 다르다 — 사용자가 definition만
    // 만들어 잠갔으면 usage를 검토한 회차가 definition의 알리바이가 될 수 없다). no_change도 검토다.
    // actor='llm' 필터가 이 계산의 핵심: user_edit 행은 reviewedPaperIds가 []라 기준선으로 삼는
    // 순간 링크 전량이 새 논문으로 오판된다(스키마 계약 — reviewedPaperIds는 llm 행에만 의미).
    const baseline = rows.find((r) => r.actor === "llm" && r.sectionKey === key);
    const seen = new Set(baseline?.reviewedPaperIds ?? []);
    updateCandidates[key] = links.filter((p) => !seen.has(p.paperId));
  }

  return { provenance, updateCandidates, history };
}

/** `/status` 내부 피드 — kind 무관 최신 N건(no_change 제외), 엔티티 이름·slug·논문 제목 포함. */
export async function recentEntityRevisions(db: Db, limit: number): Promise<FeedRow[]> {
  // no_change 제외는 limit **앞**(SQL)에서 — 뒤에서 거르면 no_change가 피드 자리를 먹어 N-1건이 된다.
  // 2차 키는 loadEntityHistory와 같은 이유(같은 회차 절 행들의 트랜잭션 동률) — 여기서는 limit
  // 경계가 같은 회차 쌍을 임의로 가르는 것까지 막는다(잘리면 definition이 남는다).
  const rows = await db.select().from(entityRevisions)
    .where(notInArray(entityRevisions.action, [...REVIEW_ONLY_ACTIONS]))
    .orderBy(desc(entityRevisions.createdAt), SECTION_KEY_ORDER)
    .limit(limit);

  const idsOf = (kind: EntityKind) =>
    [...new Set(rows.filter((r) => r.entityKind === kind).map((r) => r.entityId))];
  // kind별 한 번 + 제목 한 번(N+1 금지). 빈 배열 가드는 왕복 절약(paperTitles와 같은 관례).
  // kind 순회는 ENTITY_KINDS·테이블 선택은 디스패치 테이블(entity-kind-tables.ts — E-Task 1:
  // kind 하드코딩 3벌이던 자리. enum에 kind가 늘면 자동 수용된다).
  const [byKind, titleOf] = await Promise.all([
    Promise.all(ENTITY_KINDS.map(async (kind) => {
      const ids = idsOf(kind);
      const d = ENTITY_KIND_TABLES[kind];
      const entityRows = ids.length === 0
        ? []
        : await db.select({ id: d.entity.id, slug: d.entity.slug, name: d.entity.name })
            .from(d.entity.table)
            .where(inArray(d.entity.id, ids));
      return [kind, new Map(entityRows.map((r) => [r.id, r]))] as const;
    })),
    paperTitles(db, [...new Set(rows.map((r) => r.sourcePaperId).filter((x): x is string => x != null))]),
  ]);
  const nameOf = new Map(byKind);

  const out: FeedRow[] = [];
  for (const r of rows) {
    const entity = nameOf.get(r.entityKind)?.get(r.entityId);
    // 엔티티가 안 풀리면 행을 버린다. 생산 경로엔 세 엔티티 모두 hard delete가 없어(병합도
    // status='merged'로 남는다 — benchmarks.status도 동형) 오는 일이 없지만, 다형 테이블이라
    // FK가 못 막아 주는 자리다 — 이름 없는 행을 피드에 세우는 것보다 빼는 쪽이 덜 틀린다.
    if (entity === undefined) continue;
    out.push({
      kind: r.entityKind, slug: entity.slug, name: entity.name, sectionKey: r.sectionKey,
      action: r.action, actor: r.actor, reason: r.reason,
      sourcePaperTitle: r.sourcePaperId != null ? (titleOf.get(r.sourcePaperId) ?? null) : null,
      createdAt: r.createdAt,
    });
  }
  return out;
}

/** recentEntityRevisions와 같은 필터(no_change 제외)의 전체 행 수 — /status "모두 보기 N →"와 /status/feed 머리의 N.
 *  엔티티가 안 풀려 피드에서 빠지는 행(위 continue — 생산 경로엔 오지 않는다)까지 센다: 셈 하나에 조인 다섯을 붙이지 않는다. */
export async function countEntityRevisions(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(entityRevisions)
    .where(notInArray(entityRevisions.action, [...REVIEW_ONLY_ACTIONS]));
  return row?.n ?? 0;
}

export type LatestLlmReview = { createdAt: Date; action: string; reason: string | null };

/**
 * 엔티티 단위 최신 **actor='llm'** 행 1건 — no_change **포함**. 소비처는 저자 페이지 프로필 갱신 상태기의
 * done 단계(저자 스펙 §7 — "변화 없음 · <시각>" 또는 reason의 changes 강조; T7)다. 위 두 필터와 또 다른
 * **넷째 필터**라 이 파일에 산다(머리주석 — 이력·출처는 no_change 제외, 기준선은 절별 llm 최신, 이것은
 * 엔티티 단위 llm 최신). 절 구분이 없는 이유: 갱신 회차는 그 kind가 묻는 절 전량을 한 트랜잭션에 쓰므로 "마지막 갱신"은
 * 절이 아니라 회차의 속성이다.
 *
 * 동률 규칙: 같은 회차의 절 행들은 createdAt이 트랜잭션 시각으로 **정확히 같다**
 * (loadEntityHistory 주석) — 그때 **실제 변경 행 우선**(no_change를 뒤로) → 절 어휘 순서(SECTION_KEY_ORDER). definition이
 * no_change고 usage가 update인 회차를 "변화 없음"으로 읽지 않기 위한 순서다(절 어휘 순서만으로는
 * definition의 no_change가 이긴다).
 */
export async function latestLlmReview(db: Db, kind: EntityKind, id: string): Promise<LatestLlmReview | null> {
  const [row] = await db
    .select({ createdAt: entityRevisions.createdAt, action: entityRevisions.action, reason: entityRevisions.reason })
    .from(entityRevisions)
    .where(and(
      eq(entityRevisions.entityKind, kind),
      eq(entityRevisions.entityId, id),
      eq(entityRevisions.actor, "llm"),
    ))
    .orderBy(
      desc(entityRevisions.createdAt),
      sql`case when ${entityRevisions.action} in ('no_change', 'not_found') then 1 else 0 end`, // REVIEW_ONLY_ACTIONS
      SECTION_KEY_ORDER,
    )
    .limit(1);
  return row ?? null;
}
