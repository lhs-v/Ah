/**
 * Pass B 채널 디스크립터 — task·concept·benchmark 링크 채널의 단일 원천(E-Task 2 · 스펙 §3).
 *
 * 계약: **채널 +1 = 기술자 1개 + 그 채널의 계약 테스트.** 소비처 세 곳 — 인입 루프(ingest-note.ts
 * ingestSuggestions)·승인(approve-suggestion.ts approveNoteLink)·컨텍스트 linked 조회(context-package.ts) —
 * 은 전부 NOTE_CHANNELS 순회/조회라, 기술자를 하나 더 놓으면 그 세 자리는 코드 무변으로 수용한다.
 * 전에는 채널 +1 = 동형 루프·함수 복붙 +150줄이었다(위험 대장 R6 — 벤치마크판 주석이 "완전 동형" 자인).
 * 전수성은 tsc가 강제한다: NOTE_INBOX_KINDS에 kind가 늘면 NoteChannelKey가 늘고, 아래
 * _noteChannelExhaustive 트립와이어·NOTE_CHANNEL_BY_INBOX_KIND satisfies가 빨개진다.
 *
 * **채널 간 차이는 전부 기술자 필드로 표면화한다(숨은 if 금지 — 스펙 §8).** 세 채널이 실제로 다른 것:
 *   - dedup 게이트: concept=resolveNewConcepts(prefix 접기 켬) · benchmark=resolveNewBenchmarks
 *     (prefix 접기 끔 — -hard/-verified는 별개 벤치마크) · **task=null(게이트 자체가 없다)**.
 *     ⚠ 스펙 §3 예시 문언은 "task/concept=resolveNewConcepts"라 적었지만 **실코드 실측은 task 무게이트**다
 *     (구 ingestSuggestions는 out.taskLinks를 그대로 썼고 구 approveNoteTaskLink에 dedup 재통과가 없었다).
 *     순수 리팩터 계약(동작 바이트 불변)이 우선이므로 게이트를 새로 켜지 않고 null로 정직하게 적는다.
 *   - 승인 신규 생성 정책: task=origin "approved"·status 없음 / concept·benchmark=origin "promoted"·
 *     status "active"(§5e 승격 어휘). cwcId 컬럼은 benchmarks에만 없다.
 *   - 승인 링크 정책: task=source "manual"·isPrimary 계산·재승인 시 source 승격 / concept·benchmark=
 *     source "note"·source 불변(quotes만 coalesce).
 *   - statusCol: tasks엔 status 컬럼 자체가 없다(null) — 전 행이 조회·링크 대상. merged 가드
 *     (dead-pointer 차단)는 statusCol 있는 채널에서만 성립한다.
 *
 * 컴파일 실험 실측(E-Task 2 Step 4 — 임시 4번째 채널 "note_author_link" 스텁, E5 체크리스트 재료):
 * tsc가 강제한 자리 = 여기 트립와이어·BY_INBOX_KIND 2곳 + schema classify_inbox kind enum 소비 4곳
 * (ingest-note §5d inArray·적립 insert / context-package 거절 피드 / status-data nav 뱃지 /
 * corpus/delete-paper 청소). 스텁+schema enum만 넣으면 인입 루프·승인 골격·라우트 디스패치·linked
 * 순회는 **코드 무변으로 수용**. 수동 잔류(tsc 무신호 — 전수 목록이어야 E5가 정직하다):
 *   ① SystemPackage 키(context-package linkedTaskSlugs류)·프롬프트 어휘.
 *   ② EntityKind 축 — 스텁도 entityKind는 기존 3종을 빌려야 했다(새 엔티티 kind는 E-Task 1 축 확장 선행).
 *   ③ **화면 표시 배선** — src/journey/card-data.ts의
 *      kind별 묶음(groups) 배선(구 app/inbox/inbox-data.ts의 kind별 필터→명명 필드 배선을 인박스 여정
 *      사이클에서 흡수). 비교식이 enum
 *      **부분집합** 리터럴이라 kind가 늘어도 어떤 식도 빨개지지 않는다 — 채널 +1을 여기서 빠뜨리면
 *      카드는 적립되는데 여정 큐·허브 탭 어디에도 안 뜨고, nav 뱃지(ops/status-data.ts
 *      loadOpsQueueCounts — note_area_suggest만 제외하는 notInArray)는 그 보이지 않는 카드를 세는
 *      왜곡(W2-2 금지 패턴)이 재현된다. 그 로더의 **로드 inArray는 NOTE_CHANNELS 파생으로 전환**해
 *      (리뷰 라운드 — 서버 로더라 값 import 무해) 로드까지는 자동 수용이나, 파생은 로드까지만이고
 *      표시 배선은 여전히 수동이다(그 자리 주석이 못박는다 — 화면 구조 재설계는 E 도메인 몫).
 *
 * 축 구분: 채널 kind 어휘(note_task_link류 — classify_inbox.kind)와 EntityKind(entity_sections 다형
 * 축 — E-Task 1)는 **별개 축**이다. concept 채널의 엔티티 kind가 "method"인 데서 보이듯 1:1 대응이
 * 어긋나 있어, 채널→EntityKind는 entityKind **매핑 필드**로 명시한다. 테이블·컬럼 좌표는 그 매핑으로
 * ENTITY_KIND_TABLES(E-Task 1)를 재사용한다 — 같은 실물을 두 벌 선언하지 않는다.
 *
 * 서버 전용: drizzle 테이블 실물(값)을 든다 — entity-kind-tables.ts와 같은 분리 규율(클라 금지).
 */
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { and, eq, sql } from "drizzle-orm";
import { tasks, methods, benchmarks, paperTasks, paperMethods, paperBenchmarks } from "@/db/schema";
import type { Db } from "@/db/client";
import { ENTITY_KIND_TABLES } from "@/classify/entity-kind-tables";
import type { EntityKind } from "@/classify/entity-description";
import { resolveNewConcepts, resolveNewBenchmarks } from "./concept-dedup";
import type { ExistingConcept } from "./similar-concepts";
import type { NoteProposal, SuggestOutput } from "./types";

/** 활성 개념 어휘(active methods, slug 순) — **한 벌**이다. 인입 dedup 게이트(conceptChannel.dedup)와
 *  자동 fold 대조(auto-approve.ts)가 같은 함수를 부른다: 두 층이 다른 어휘를 보면 "dedup이 놓친 것을
 *  fold가 잡는다"는 3단 방어의 층위가 흐려지고, 필터 하나가 어긋나도 아무 테스트가 안 빨개진다.
 *  집이 이 모듈인 이유는 순환 import다 — auto-approve.ts가 이 파일을 import하므로 반대는 못 둔다
 *  (auto-approve는 이 심벌을 재수출해 소비처의 입구를 하나로 유지한다). */
export async function loadActiveConcepts(db: Db): Promise<ExistingConcept[]> {
  const rows = await db
    .select({ slug: methods.slug, name: methods.name, aliases: methods.aliases })
    .from(methods)
    .where(eq(methods.status, "active"))
    .orderBy(methods.slug);
  return rows.map((m) => ({ slug: m.slug, name: m.name, aliases: m.aliases ?? [] }));
}

/** note_* 인박스 kind 4종 — 단일 원천(SSOT). 적립은 ingestSuggestions, 노출은 H-2a부터 갈린다:
 *  classify GET(4섹션)은 전량 제외 · status-data(nav 뱃지)는 note_area_suggest만 제외(link 3종은 포함)
 *  · journey/card-data.ts는 link 3종을 묶음(groups)으로 노출(area_suggest는 §5e에 따라 제외).
 *  (E-Task 2에서 ingest-note.ts → 여기로 이사 — 채널 축의 집이 이 모듈이다. ingest-note가 재수출한다.)
 *
 *  ⚠ 인박스 여정 T6(§5)에서 `note_area_suggest`의 **생산이 끊겼다**(ingestSuggestions의 적립 경로 삭제·프롬프트
 *  area 제안 출력 제거). 그런데 kind는 이 목록에 **남는다**: 이 배열의 남은 쓰임이 "논문 삭제 청소 집합"
 *  (corpus/delete-paper.ts)과 "거절 피드 조회 집합"(context-package.ts)이라, 여기서 빼면 삭제 논문의 area
 *  카드가 고아 행으로 남고 과거 거절 기억이 프롬프트 피드에서 사라진다. (구 /inbox의 표시 제외 집합
 *  용도는 여정 큐 전환에서 그 화면과 함께 없어졌다.) 표·enum·표시 경로 정리는
 *  사이클 2 몫이다(스펙 §0·§13 — "생산·표시만 끊고 표·소비자 무접촉"). */
export const NOTE_INBOX_KINDS = ["note_area_suggest", "note_task_link", "note_concept_link", "note_benchmark_link"] as const;

/** kind별 이름 접근자 — 값의 단일 원천은 NOTE_INBOX_KINDS. 승인분 백필(corpus/backfill-link-quotes.ts)이
 *  같은 문자열을 재타이핑하지 않도록 여기서 export한다(어긋나면 백필이 조용히 0건이 된다). */
export const KIND_OF = { area: NOTE_INBOX_KINDS[0], task: NOTE_INBOX_KINDS[1], concept: NOTE_INBOX_KINDS[2], benchmark: NOTE_INBOX_KINDS[3] } as const;

/** 채널 축 키 — KIND_OF에서 파생하되 area는 제외한다(area_suggest는 링크 채널이 아니다: 카드 적립만
 *  있고 엔티티·링크 테이블·개별 승인이 없다 — §5e). KIND_OF에 키가 늘면 여기가 늘고, 아래
 *  전수성 트립와이어가 새 기술자를 강제한다. */
export type NoteChannelKey = Exclude<keyof typeof KIND_OF, "area">;
export type NoteLinkInboxKind = (typeof KIND_OF)[NoteChannelKey];

export type NoteEntityRow = { id: string; slug: string; name: string };
/** 링크 한 건의 채널 무관 재료 — quotes는 이미 정규화된 값([]→null: []를 저장하면 coalesce가
 *  non-null로 보고 이후 재충전을 막는다 — 정규화는 호출부(ingestSuggestions·quotesOf)의 몫). */
export type NoteLinkValues = { paperId: string; entityId: string; quotes: string[] | null };

/**
 * 채널 하나 몫의 계약. K가 key·inboxKind 짝을 타입으로 묶는다(task 기술자에 concept kind를 꽂으면 빨강).
 * 쓰기(insert*)가 데이터가 아니라 **클로저**인 이유: drizzle insert의 values() 키가 테이블별 TS 프로퍼티
 * (taskId/methodId/benchmarkId)라 공통 코드로는 타입이 안 선다 — 대신 채널별 차이 값(origin·source·
 * isPrimary·coalesce set)이 기술자 리터럴 안에 그대로 보이므로 표면화 원칙은 지켜진다. 읽기는 전부
 * ENTITY_KIND_TABLES 좌표를 쓰는 공통 헬퍼(아래 findLinkableEntity류)다.
 */
export type NoteChannel<K extends NoteChannelKey = NoteChannelKey> = {
  key: K;
  /** 인박스 카드 kind(classify_inbox.kind 어휘 — payload 형상은 3채널 동형: {paperId, slug, reason, quotes, isNew}). */
  inboxKind: (typeof KIND_OF)[K];
  /** 채널→EntityKind 매핑(별개 축 — 머리주석). 테이블·컬럼 좌표는 ENTITY_KIND_TABLES[entityKind]. */
  entityKind: EntityKind;
  /** Pass B 출력에서 이 채널의 제안 배열(payload 키 표면화 — taskLinks/conceptLinks/benchmarkLinks). */
  proposalsOf: (out: SuggestOutput) => NoteProposal[];
  /** 엔티티 활성 상태 컬럼. **null = 그 테이블엔 status 컬럼이 없다**(tasks — 전 행이 조회·링크 대상).
   *  non-null이면 조회·자동 링크·승인 실존 검증 전부 status='active'만 대상(merged = dead pointer). */
  statusCol: AnyPgColumn | null;
  /** dedup 게이트(§5f #1·#3b) — 인입·승인 양쪽이 같은 게이트를 태운다. **null = 게이트가 없다**(task —
   *  머리주석의 실측 근거). 대조 어휘 로드까지 클로저가 품는다(인입·승인의 어휘 쿼리가 원래 동일했다). */
  dedup: ((db: Db, proposals: NoteProposal[]) => Promise<NoteProposal[]>) | null;
  /** 새 제안(isNew=true)을 사람 대기 없이 자동 승인하는 채널인가(개념 층 §2.1 · K2). true면 인입
   *  루프가 pending 카드 적립 대신 autoApproveConcept 3갈래(거절·fold·생성)를 태운다.
   *  **개념만 true**다 — 태스크는 CWC 고정 어휘라 발명이 애초에 드물고(게이트조차 없다), 벤치마크는
   *  검증기(verify)가 따로 판정하는 채널이다(스펙 §2.1 "벤치마크·태스크 채널은 무변").
   *  함수가 아니라 불리언인 이유는 순환 import다: auto-approve.ts가 이 파일의 findLinkableEntity·
   *  insertAutoLink를 빌려 쓰므로 반대 방향 import를 두면 고리가 생긴다. */
  autoApproveNew: boolean;
  /** 승인 실존 검증 실패 메시지 — kind별 명사 명시 항목(ENTITY_NOT_FOUND와 같은 이유: 조사·표기가
   *  한 틀로 안 접힌다). */
  notFoundError: string;
  createFailedError: string;
  /** 승인 신규 생성(§5e 승격) — origin 어휘·status·cwcId 유무가 채널 차이의 본체. onConflictDoNothing
   *  + returning 관례(동시 승인 레이스는 호출부가 findLinkableEntity 재조회로 수습 — 멱등). */
  insertEntity: (db: Db, values: { slug: string; name: string }) => Promise<NoteEntityRow | undefined>;
  /** 자동 적용 링크(§5f #1) — source "note_auto"·coalesce upsert(quotes만 — 기존 행 불변). task만
   *  isPrimary를 다룬다: 새 행은 false로 넣되 **그 논문에 primary가 하나도 없으면** 그 행을 주 태스크로
   *  올린다(2026-09-20 자동 분류 — 구 §5f #5 "primary는 CWC·사람 소관"을 primary 0일 때만 푼다).
   *  `excluded`는 drizzle에 헬퍼가 없어 sql 템플릿 원문(Postgres ON CONFLICT의 새 행 별칭)이고,
   *  컬럼명 "quotes"는 스키마 jsonb("quotes")와 같은 원천. */
  insertAutoLink: (db: Db, link: NoteLinkValues) => Promise<void>;
  /** 승인 링크 — task는 source "manual"·isPrimary 계산·재승인 시 source 승격(G provenance·§6b primary
   *  보존), concept·benchmark는 source "note"·기존 행 source 불변(quotes만 coalesce). */
  insertApprovedLink: (db: Db, link: NoteLinkValues) => Promise<void>;
  /** 자동 링크 해제(§4.D "자동 연결됨" 절의 [해제]) — **source='note_auto' 행만** 지운다. 사람 승인
   *  (manual·note)·재수확(cwc) 링크는 해제 대상이 아니다: 카드가 보여 준 것이 자동 링크뿐이므로
   *  그 밖의 행을 지우면 사람이 안 본 것을 지우는 셈이다. 반환 true = 실제로 지운 행이 있었다
   *  (false는 오류가 아니라 "이미 없다" — 두 번 눌러도 안전하다). 삭제 행 수 판정에 rowCount 대신
   *  returning을 쓰는 이유: 드라이버(postgres.js·PGlite)마다 rowCount 표면이 달라 returning이 정직하다. */
  unlinkAuto: (db: Db, ref: { paperId: string; entityId: string }) => Promise<boolean>;
};

const taskChannel = {
  key: "task",
  inboxKind: KIND_OF.task,
  entityKind: "task",
  proposalsOf: (out) => out.taskLinks,
  // tasks엔 status 컬럼이 없다 — 전 행이 링크 대상(구 taskBySlug가 무필터 전량이던 그대로).
  statusCol: null,
  // 게이트 없음 — 머리주석의 실측 근거(순수 리팩터: 없던 게이트를 켜지 않는다).
  dedup: null,
  autoApproveNew: false,
  notFoundError: "태스크 없음(isNew 아님)",
  createFailedError: "태스크 생성 실패",
  insertEntity: async (db, { slug, name }) => {
    // 어휘 출처 origin="approved"(§5e — 사용자 인박스 승인 확장·재수확은 cwc행만 교체).
    const inserted = await db.insert(tasks)
      .values({ cwcId: null, name, slug, origin: "approved" })
      .onConflictDoNothing()
      .returning({ id: tasks.id, slug: tasks.slug, name: tasks.name });
    return inserted[0];
  },
  insertAutoLink: async (db, { paperId, entityId, quotes }) => {
    await db.insert(paperTasks)
      .values({ paperId, taskId: entityId, isPrimary: false, source: "note_auto", quotes })
      .onConflictDoUpdate({
        target: [paperTasks.paperId, paperTasks.taskId],
        set: { quotes: sql`coalesce(${paperTasks.quotes}, excluded.quotes)` }, // quotes만 — source·isPrimary 불변
      });
    // 자동 주 태스크(2026-09-20 사용자 결정) — **primary가 하나도 없을 때만** 방금 붙인 행을 올린다.
    // 구 §5f #5("primary는 CWC·사람 소관")의 후속: CWC가 아무 태스크도 못 붙인 논문은 그 규칙 아래
    // 영영 primary가 없어 지도 Area가 비었고, 그 빈자리를 사람에게 묻는 것이 구 분류 카드였다.
    // 카드를 없앤 대신 "CWC → (노트 뒤) 연결 제안의 첫 태스크"가 자동으로 그 자리를 맡는다.
    // 읽고-판단-쓰기가 아니라 **한 UPDATE의 NOT EXISTS**인 이유: 그 사이에 사람이 고른 primary를
    // 덮을 창을 두지 않기 위해서다(채널 루프가 같은 논문의 링크를 잇따라 넣는 자리이기도 하다 —
    // 두 번째 제안은 이미 primary가 있으므로 저절로 올라가지 않는다 = "첫 태스크").
    await db.update(paperTasks)
      .set({ isPrimary: true })
      .where(and(
        eq(paperTasks.paperId, paperId),
        eq(paperTasks.taskId, entityId),
        sql`not exists (select 1 from ${paperTasks} pt where pt.paper_id = ${paperId} and pt.is_primary)`,
      ));
  },
  insertApprovedLink: async (db, { paperId, entityId, quotes }) => {
    const existingPrimary = await db.select().from(paperTasks)
      .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.isPrimary, true)));
    await db.insert(paperTasks)
      .values({ paperId, taskId: entityId, isPrimary: existingPrimary.length === 0, source: "manual", quotes })
      // 기존 cwc 링크에 승인이 겹치면 source만 manual로 승격(provenance 기록, G) — isPrimary는
      // set에서 제외해 기존 값 보존(§6b: 승인이 기존 primary 배치를 흔들지 않음). quotes는 coalesce —
      // 기존 note_auto 링크의 빈 자리만 카드 payload로 채우고, 이미 있는 quotes는 안 덮는다.
      .onConflictDoUpdate({
        target: [paperTasks.paperId, paperTasks.taskId],
        set: { source: "manual", quotes: sql`coalesce(${paperTasks.quotes}, excluded.quotes)` },
      });
  },
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperTasks)
      .where(and(eq(paperTasks.paperId, paperId), eq(paperTasks.taskId, entityId), eq(paperTasks.source, "note_auto")))
      .returning({ paperId: paperTasks.paperId });
    return deleted.length > 0;
  },
} satisfies NoteChannel<"task">;

const conceptChannel = {
  key: "concept",
  inboxKind: KIND_OF.concept,
  // 채널 이름은 concept, 엔티티 kind는 method — 두 축이 어긋나는 실례(머리주석의 매핑 필드 근거).
  entityKind: "method",
  proposalsOf: (out) => out.conceptLinks,
  statusCol: methods.status,
  // 개념 dedup 게이트(§5f): 신규 제안을 기존 methods(active)와 보수적 대조해 false-new를 기존 링크로
  // 강등. prefix 접기 켬(개념 접미는 대개 표기 변형 — chain-of-thought-cot류. 근거는 concept-dedup.ts).
  dedup: async (db, proposals) => resolveNewConcepts(proposals, await loadActiveConcepts(db)),
  autoApproveNew: true, // 개념 층 §2.1 — 이 채널만 3갈래 자동 승인
  notFoundError: "개념 없음(isNew 아님)",
  createFailedError: "개념 생성 실패",
  insertEntity: async (db, { slug, name }) => {
    // 신규 개념 = promoted method(§5e — mentions 승격과 동형). 페이지는 조립식 뷰(H-3)라 엔티티+링크만.
    const inserted = await db.insert(methods)
      // created_by는 "사람이 만들었다"의 단일 표지(userTouched ⓪·0049 백필과 같은 불변식 — origin만으로는 cwc_pair·userTouched 어느 게이트에도 안 걸린다).
      .values({ cwcId: null, name, slug, origin: "promoted", status: "active", createdBy: "user" })
      .onConflictDoNothing()
      .returning({ id: methods.id, slug: methods.slug, name: methods.name });
    return inserted[0];
  },
  insertAutoLink: async (db, { paperId, entityId, quotes }) => {
    await db.insert(paperMethods)
      .values({ paperId, methodId: entityId, source: "note_auto", quotes })
      .onConflictDoUpdate({
        target: [paperMethods.paperId, paperMethods.methodId],
        set: { quotes: sql`coalesce(${paperMethods.quotes}, excluded.quotes)` }, // quotes만 — source 불변
      });
  },
  insertApprovedLink: async (db, { paperId, entityId, quotes }) => {
    // set이 quotes뿐이라 기존 행의 source는 그대로다(구 onConflictDoNothing과 동일 — task 쪽과 달리
    // 개념 승인은 source를 승격하지 않는 기존 동작 유지).
    await db.insert(paperMethods)
      .values({ paperId, methodId: entityId, source: "note", quotes })
      .onConflictDoUpdate({
        target: [paperMethods.paperId, paperMethods.methodId],
        set: { quotes: sql`coalesce(${paperMethods.quotes}, excluded.quotes)` },
      });
  },
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperMethods)
      .where(and(eq(paperMethods.paperId, paperId), eq(paperMethods.methodId, entityId), eq(paperMethods.source, "note_auto")))
      .returning({ paperId: paperMethods.paperId });
    return deleted.length > 0;
  },
} satisfies NoteChannel<"concept">;

const benchmarkChannel = {
  key: "benchmark",
  inboxKind: KIND_OF.benchmark,
  entityKind: "benchmark",
  proposalsOf: (out) => out.benchmarkLinks,
  statusCol: benchmarks.status,
  // 벤치마크 dedup 게이트(h1-6) — 개념과 같은 카탈로그 해소 계열이되 **벤치마크판**(prefix 접기 없음):
  // -hard/-verified 접미는 표기 변형이 아니라 별개 벤치마크의 이름이다(근거는 concept-dedup.ts 벤치마크판
  // 주석 — 리뷰 실측 5쌍). 같은 벤치마크의 진짜 표기 변형(AIME24)은 aliases가 exact 히트로 접는다.
  dedup: async (db, proposals) => {
    const vocab = await db.select({ slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
      .from(benchmarks).where(eq(benchmarks.status, "active")).orderBy(benchmarks.slug);
    return resolveNewBenchmarks(proposals, vocab);
  },
  autoApproveNew: false,
  notFoundError: "벤치마크 없음(isNew 아님)",
  createFailedError: "벤치마크 생성 실패",
  insertEntity: async (db, { slug, name }) => {
    // 신규 벤치마크 = promoted(§5e — 개념 승격과 동형). benchmarks엔 cwcId 컬럼이 없다.
    const inserted = await db.insert(benchmarks)
      .values({ name, slug, origin: "promoted", status: "active" })
      .onConflictDoNothing()
      .returning({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name });
    return inserted[0];
  },
  insertAutoLink: async (db, { paperId, entityId, quotes }) => {
    await db.insert(paperBenchmarks)
      .values({ paperId, benchmarkId: entityId, source: "note_auto", quotes })
      .onConflictDoUpdate({
        target: [paperBenchmarks.paperId, paperBenchmarks.benchmarkId],
        set: { quotes: sql`coalesce(${paperBenchmarks.quotes}, excluded.quotes)` }, // quotes만 — source 불변
      });
  },
  insertApprovedLink: async (db, { paperId, entityId, quotes }) => {
    // 개념 승인과 동형 — source 승격 없음(기존 행 source 불변·quotes만 coalesce).
    await db.insert(paperBenchmarks)
      .values({ paperId, benchmarkId: entityId, source: "note", quotes })
      .onConflictDoUpdate({
        target: [paperBenchmarks.paperId, paperBenchmarks.benchmarkId],
        set: { quotes: sql`coalesce(${paperBenchmarks.quotes}, excluded.quotes)` },
      });
  },
  unlinkAuto: async (db, { paperId, entityId }) => {
    const deleted = await db.delete(paperBenchmarks)
      .where(and(eq(paperBenchmarks.paperId, paperId), eq(paperBenchmarks.benchmarkId, entityId), eq(paperBenchmarks.source, "note_auto")))
      .returning({ paperId: paperBenchmarks.paperId });
    return deleted.length > 0;
  },
} satisfies NoteChannel<"benchmark">;

/**
 * 채널 목록 — **순서도 계약이다**: 인입 루프의 처리·인박스 적립 순서(task → concept → benchmark,
 * 구 3벌 루프의 배치 순서 그대로 — 적립 순서는 createdAt으로 남아 거절 피드 정렬의 재료가 된다)와
 * context-package linked 순회 순서가 이 배열을 따른다.
 */
export const NOTE_CHANNELS = [taskChannel, conceptChannel, benchmarkChannel] as const;

/** 전수성 트립와이어 — NoteChannelKey(=KIND_OF 파생)가 늘었는데 NOTE_CHANNELS에 그 채널 기술자가
 *  없으면 여기서 빨갛다(entity-kind-tables.ts enum 동기 트립와이어와 같은 기법). */
type MutuallyEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _noteChannelExhaustive: MutuallyEqual<(typeof NOTE_CHANNELS)[number]["key"], NoteChannelKey> = true;
void _noteChannelExhaustive;

/** 라우트 디스패치(api/classify) 재료 — link kind 전수는 satisfies가 강제한다(구 kind 3분기 삼항의 대체). */
export const NOTE_CHANNEL_BY_INBOX_KIND = {
  [KIND_OF.task]: taskChannel,
  [KIND_OF.concept]: conceptChannel,
  [KIND_OF.benchmark]: benchmarkChannel,
} as const satisfies Record<NoteLinkInboxKind, NoteChannel>;

/** 임의 인박스 kind 문자열 → 채널(비채널 kind는 null) — 라우트가 8종 kind를 들고 오는 자리용. */
export function noteChannelOfInboxKind(kind: string): NoteChannel | null {
  return (NOTE_CHANNEL_BY_INBOX_KIND as Record<string, NoteChannel | undefined>)[kind] ?? null;
}

// ── 공통 읽기 헬퍼 — 테이블·컬럼 좌표는 ENTITY_KIND_TABLES(E-Task 1)·활성 필터는 statusCol ──────────

/** slug로 링크 가능 엔티티 1행(id·slug·name). statusCol 있으면 active만(merged = dead pointer 제외 —
 *  승인 실존 검증·dedup 강등 재조회·생성 레이스 재조회가 전부 이 필터를 지난다). */
export async function findLinkableEntity(db: Db, ch: NoteChannel, slug: string): Promise<NoteEntityRow | undefined> {
  const t = ENTITY_KIND_TABLES[ch.entityKind];
  const bySlug = eq(t.entity.slug, slug);
  const rows = await db
    .select({ id: t.entity.id, slug: t.entity.slug, name: t.entity.name })
    .from(t.entity.table)
    .where(ch.statusCol ? and(bySlug, eq(ch.statusCol, "active")) : bySlug);
  return rows[0];
}

/** 이 논문에 이미 연결된 엔티티 slug 목록 — 재제안 방지(A-2·§1)·프롬프트 "재제안 금지" 줄의 재료.
 *  status 무관(구 linkedTasks/linkedConcepts/linkedBenchmarks 대조가 전부 무필터 조인이던 그대로 —
 *  non-active 링크도 "이미 연결됨"이다). */
export async function linkedEntitySlugs(db: Db, ch: NoteChannel, paperId: string): Promise<string[]> {
  const t = ENTITY_KIND_TABLES[ch.entityKind];
  const rows = await db
    .select({ slug: t.entity.slug })
    .from(t.link.table)
    .innerJoin(t.entity.table, eq(t.entity.id, t.link.entityId))
    .where(eq(t.link.paperId, paperId));
  return rows.map((r) => r.slug);
}

/** 자동 적용(§5f #1) 대상 slug→id 맵 — statusCol 있으면 active만(merged는 자동 링크 대상 아님),
 *  없으면 전량(tasks — 구 taskBySlug 무필터 그대로). */
export async function linkTargetIdBySlug(db: Db, ch: NoteChannel): Promise<Map<string, string>> {
  const t = ENTITY_KIND_TABLES[ch.entityKind];
  const q = db.select({ id: t.entity.id, slug: t.entity.slug }).from(t.entity.table);
  const rows = ch.statusCol ? await q.where(eq(ch.statusCol, "active")) : await q;
  return new Map(rows.map((r) => [r.slug, r.id] as const));
}
