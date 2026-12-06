/**
 * kind 디스패치 테이블 — **서버 측** kind 분기 재료의 단일 원천(E-Task 1 · 스펙 §2).
 *
 * 계약: **새 entityKind가 오면 이 파일부터 tsc가 빨갛다.** `EntityKind`는 schema의 entityKind enum에서
 * 파생되므로(entity-description.ts), enum에 값이 늘면 아래 모든 `Record<EntityKind, …>`·`satisfies`가
 * 전수성 검사에 걸려 컴파일이 깨진다. 이것이 이 모듈의 존재 이유다 — 삼항 사슬 시절에는 새 kind가
 * 마지막 분기(벤치마크)로 **무성 폴스루**했고(위험 대장 R5 — 20자리/13파일 grep 규율), 특히
 * selectEnrichTargets의 kind 하드코딩은 빠뜨리면 새 kind가 영영 미보강인데 아무 신호가 없었다.
 * 지금은 `ENTITY_KINDS` 순회라 자동 수용이고, kind별 **차이**(어느 테이블·어느 컬럼·없는 컬럼)는
 * 아래 테이블 필드로 표면화된다(숨은 분기 금지 — 스펙 §8).
 *
 * 서버/클라 분리(스펙 §2 분리 규율): 여기는 drizzle 테이블 객체·컬럼 **실물(값)** 을 들므로 서버
 * 전용이다. 화면 몫(href·렌더러)은 src/app/entity-kind-ui.ts — 클라 번들 규율(클라 컴포넌트는
 * schema 값 import 금지, type-only)이 두 모듈을 가르는 경계고, 공통 원천은 schema의 enum뿐이다.
 * 두 모듈을 합치면 화면이 이 값 그래프를 물게 되므로 합치지 않는다.
 */
import type { AnyPgColumn, PgTable } from "drizzle-orm/pg-core";
import {
  authors, benchmarks, entityRevisions, entitySections, institutions, methods, paperAuthors, paperBenchmarks,
  paperInstitutions, paperMethods, paperTasks, SECTION_KEYS, tasks,
} from "@/db/schema";
import type { EntityKind, SectionKey } from "./entity-description";

/**
 * EntityKind 전수 배열 — schema enum(값)에서 파생한다(SECTION_KEYS 관례: 값·타입·DDL이 한 원천).
 * 소비처는 "세 kind를 하드코딩하는 대신 이 배열을 돈다"가 필요한 자리다: selectEnrichTargets의
 * kind 순회(하드코딩 제거 — 무신호 누락의 주범이었다)·/api/entity-sections의 kind 화이트리스트.
 * 순서도 계약이다 — enum 선언 순(method → task → benchmark → author → institution)이 순회 순서가 되고, 그 순서가
 * selectEnrichTargets의 후보 합류 순서(기존 하드코딩과 동일)를 보존한다.
 */
export const ENTITY_KINDS = entitySections.entityKind.enumValues;

/** 두 다형 테이블(entity_sections·entity_revisions)의 entityKind enum 동기 트립와이어 —
 *  EntityKind는 entity_sections 쪽에서만 파생하므로, revisions 쪽 enum만 늘리거나 빠뜨리면
 *  여기서 빨갛다(schema.ts entitySections 컬럼 주석 "아래 entity_revisions와 같이 움직인다"의 강제판). */
type MutuallyEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const _entityKindEnumSync: MutuallyEqual<
  EntityKind, (typeof entityRevisions.entityKind.enumValues)[number]
> = true;
void _entityKindEnumSync;

/**
 * kind 하나 몫의 서버 분기 재료. 컬럼 타입을 `AnyPgColumn`으로 느슨하게 두고 `satisfies`로만 검사하는
 * 이유: 선언 타입으로 못박으면 아래 상수의 **정밀 컬럼 타입**(각 컬럼의 data 타입)이 지워져 소비처
 * 쿼리의 결과 타입이 전부 unknown이 된다 — satisfies는 전수성만 검사하고 추론 타입은 보존한다.
 */
type EntityKindTableShape = {
  /** 엔티티 실물 테이블 + 공용 4열 중 읽기 좌표(id·slug·name — 세 테이블 공통 관례). */
  entity: { table: PgTable; id: AnyPgColumn; slug: AnyPgColumn; name: AnyPgColumn };
  /** paper_* 링크 테이블 + 좌표 컬럼. quotes는 발췌 수집(loadLinkQuotes)의 근거 인용 좌표다 — **null =
   *  그 링크 테이블엔 quotes 컬럼이 없다**(author: paper_authors는 서지 축이라 "노트에서 찍은 인용"이라는
   *  발췌 좌표 계약을 거짓 상속하지 않도록 컬럼을 두지 않았다, 저자 사이클 §3.4). 소비처는 null이면
   *  조회 없이 빈 맵으로 즉답한다(task의 aliases null과 같은 "컬럼이 없다"의 표면화). */
  link: { table: PgTable; paperId: AnyPgColumn; entityId: AnyPgColumn; quotes: AnyPgColumn | null };
  /**
   * CWC 원천 설명 컬럼(재수확이 덮어쓰는 층). **null = 그 kind에는 이 층 자체가 없다** —
   * 소비처(loadCwcDescription·linkedEntities)는 null이면 조회 없이 null로 즉답/고정한다:
   * 없는 컬럼을 물을 테이블이 없고, "가려진 원문이 존재하지 않는다"를 null로 답하는 것이 정직하다.
   */
  cwcDescription: AnyPgColumn | null;
  /** 표기 변형·병합 흡수 slug 컬럼. **null = 컬럼이 없다** — 소비처는 빈 배열로 정규화한다
   *  ("그 kind엔 별칭 개념이 없다"를 빈 집합으로 표현 — EnrichTarget.aliases 도크). */
  aliases: AnyPgColumn | null;
};

/**
 * kind → 테이블·컬럼 선택. 삼항 사슬로 각 소비처에 흩어져 있던 "어느 테이블의 어느 컬럼인가"를
 * 여기 모았다 — 소비처: linkedEntities·llmBaselines류 게이트(enrich-targets.ts)·loadLinkQuotes
 * (enrich-excerpts.ts)·linkedPapers·recentEntityRevisions(entity-history.ts)·entityExists
 * (section-edit.ts)·loadCwcDescription(entity-description.ts).
 */
export const ENTITY_KIND_TABLES = {
  method: {
    entity: { table: methods, id: methods.id, slug: methods.slug, name: methods.name },
    link: {
      table: paperMethods, paperId: paperMethods.paperId,
      entityId: paperMethods.methodId, quotes: paperMethods.quotes,
    },
    cwcDescription: methods.description,
    aliases: methods.aliases,
  },
  task: {
    entity: { table: tasks, id: tasks.id, slug: tasks.slug, name: tasks.name },
    link: {
      table: paperTasks, paperId: paperTasks.paperId,
      entityId: paperTasks.taskId, quotes: paperTasks.quotes,
    },
    cwcDescription: tasks.description,
    // tasks엔 aliases 컬럼이 없다 — 분야는 항상 빈 배열로 정규화된다(EnrichTarget.aliases 도크:
    // 없는 값을 만들어 채우는 게 아니라 "분야엔 별칭 개념이 없다"를 빈 집합으로 표현).
    aliases: null,
  },
  benchmark: {
    entity: { table: benchmarks, id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name },
    link: {
      table: paperBenchmarks, paperId: paperBenchmarks.paperId,
      entityId: paperBenchmarks.benchmarkId, quotes: paperBenchmarks.quotes,
    },
    // 벤치마크엔 CWC 원천 설명 층이 없다 — benchmarks에 description 컬럼 자체가 없다. 게이트
    // (enrich-targets)의 cwcDescription null 고정과 loadCwcDescription의 조회 없는 즉답이 이 값
    // 하나에서 나온다. 시드 직후 전부 빈 페이지라 빈 페이지 우선 정렬이 이들을 앞세우는 것이
    // **의도된 동작**이다(신생 개념과 동형 — 벤치마크 플랜 Self-Review).
    cwcDescription: null,
    aliases: benchmarks.aliases, // methods.aliases 동형 — 그대로 싣는다
  },
  author: {
    entity: { table: authors, id: authors.id, slug: authors.slug, name: authors.name },
    link: {
      table: paperAuthors, paperId: paperAuthors.paperId,
      entityId: paperAuthors.authorId,
      // paper_authors엔 quotes가 없다(shape 도크) — 발췌는 이름 재매칭 폴백만 탄다. 실제로는 도달하지
      // 않는 경로다: author는 ENRICH_SCHEDULE on_demand라 Pass D 발췌 수집 자체가 호출되지 않는다.
      quotes: null,
    },
    // 저자엔 CWC 원천 층이 없다(benchmark 동형). 페이지 "누구인가"는 definition 절(V 저자 검증기)뿐.
    cwcDescription: null,
    aliases: authors.aliases, // 표기 변형 흡수(resolveAuthor 축적) — methods.aliases 동형
  },
  institution: {
    entity: { table: institutions, id: institutions.id, slug: institutions.slug, name: institutions.name },
    link: {
      table: paperInstitutions, paperId: paperInstitutions.paperId,
      entityId: paperInstitutions.institutionId,
      // paper_institutions엔 quotes가 없다(파생 링크 — 기관 사이클 §3.4). author와 같은 근거로 도달하지 않는
      // 경로다: institution은 ENRICH_SCHEDULE on_demand라 Pass D 발췌 수집 자체가 호출되지 않는다.
      quotes: null,
    },
    // 기관엔 CWC 원천 층이 없다(papers.org는 논문 단위 씨앗이지 기관 설명이 아니다). "어떤 곳인가"는 definition 절뿐.
    cwcDescription: null,
    // 별칭은 컬럼이 아니라 **원장 테이블**(institution_aliases — 규칙·LLM·사용자 결정의 단일 원장, §3.2)이다.
    // EnrichTarget.aliases의 "표기 변형 slug 배열" 계약과 형상이 달라 컬럼 좌표로 싣지 않는다 — task와 같은 null
    // ("그 kind엔 별칭 **컬럼**이 없다"의 표면화. 별칭 개념이 없다는 뜻이 아니다 — 그 차이는 이 주석이 말한다).
    aliases: null,
  },
} as const satisfies Record<EntityKind, EntityKindTableShape>;

/**
 * kind → 엔티티 부재 메시지(/api/entity-sections 경로 — section-edit.ts가 소비).
 * kind별 명사를 명시 항목으로 둔다(템플릿 문자열이 아니라) — 조사(이/가)가 받침에 갈려 한 틀로
 * 못 접는다(구 NOT_FOUND 삼항의 근거 그대로).
 */
export const ENTITY_NOT_FOUND: Record<EntityKind, string> = {
  method: "해당 개념이 없습니다",
  task: "해당 태스크가 없습니다", // 감사 B5 A100
  benchmark: "해당 벤치마크가 없습니다",
  author: "해당 저자가 없습니다",
  institution: "해당 기관이 없습니다",
};

/**
 * kind별 Pass D 도구 정책(벤치마크 엔티티 Task 5) — benchmark 종만 WebSearch를 허용한다:
 * links·hfId 수집이 그 프롬프트의 요구다(buildEnrichPrompt 벤치마크 변형). 개념·분야는 undefined =
 * `--allowedTools` 플래그 자체가 안 붙는다(buildClaudeArgs 계약 — 기존 호출과 바이트 동일).
 * 벤치마크도 **채울 것이 남았을 때만** 이 도구를 싣는다(10-04 — links·hfId가 둘 다 찬 벤치마크는 그 지시도 도구도 없이 절만
 * 묻는다: run-enrich.ts benchmarkNeedsLinkSearch). 이 표는 "그 kind가 쓸 수 있는 도구"이고, 회차별 판단은 그쪽이다.
 * undefined도 **명시 항목**이다 — 새 kind가 오면 "도구를 줄 것인가"를 여기서 반드시 답하게 된다.
 * 소비 판단 함수는 run-enrich.ts의 enrichAllowedTools(테스트가 닿는 층 — 그쪽 도크가 배치 근거).
 */
export const ENRICH_ALLOWED_TOOLS: Record<EntityKind, readonly string[] | undefined> = {
  method: undefined,
  task: undefined,
  benchmark: ["WebSearch"],
  // on_demand(아래 ENRICH_SCHEDULE) — Pass D가 저자에 **도달하지 않는다**. 저자 LLM 경로의 도구 정책은
  // 호출 종류 author-identity·author-affiliation의 선언(call-kinds.ts allowedToolsFor — 웹 검색)이 자기 자리에서 답한다.
  // 명시 undefined는 "여기서 답했다"의 기록이다(주석 없는 누락과 구별).
  author: undefined,
  // on_demand — Pass D가 기관에 도달하지 않는다. 도구 정책은 호출 종류 institution-promote·institution-profile의 선언
  // (call-kinds.ts allowedToolsFor — 프로필·승격 둘 다 웹 검색, 기관 사이클 §5.1)이 자기 자리에서 답한다. 명시 undefined = "여기서 답했다"의 기록.
  institution: undefined,
};

/**
 * kind별 보강 스케줄(저자 사이클 §6). enrich 게이트(enrich-targets.ts selectEnrichTargetsWithStats)가
 * `ENTITY_KINDS`를 전수 순회하므로, enum에 kind를 넣는 순간 그 kind는 **enrich 잡 대상에 자동 편입**된다.
 * 저자는 결정 5(LLM 프로필 갱신은 버튼만 · 주기 없음)라
 * 그 기본 상태가 곧 위반이다 — 여기서 on_demand로
 * 답하고, `PeriodicKind`가 EnrichTarget.kind를 좁혀 author를 Pass D 경로(buildEnrichPrompt·runEnrich·
 * ingestEnrich·collectEnrichExcerpts)에 넘기는 코드가 **tsc에서** 빨개진다. 새 kind는 여기서 스케줄을
 * 반드시 답한다(체크리스트 tsc 자리 — E 사이클 7 → 9). parseEnrichOutput(raw, kind: EntityKind)만 넓게
 * 남는다(호출 경로 없음 — 부정 단언 테스트 "author는 links null").
 * 뮤턴트: 게이트의 `.filter(isPeriodicKind)`를 지우면 candidatesOfKind(kind: PeriodicKind)가 EntityKind를
 * 못 받아 빨강 + 런타임 계약 테스트(tests/classify/enrich-targets.test.ts "author kind는 Pass D 경로가 없다") 빨강.
 */
export const ENRICH_SCHEDULE = {
  method: "periodic",
  task: "periodic",
  benchmark: "periodic",
  author: "on_demand", // LLM 프로필 = V 저자 검증기(최초 1회 자동 + 버튼 refresh) — D 경로 없음
  institution: "on_demand", // LLM 프로필 = V 기관 검증기(최초 1회 자동 + 버튼 refresh) — D 경로 없음(기관 사이클 §9)
} as const satisfies Record<EntityKind, "periodic" | "on_demand">;

/** Pass D가 주기 보강하는 kind — ENRICH_SCHEDULE(값)에서 파생한다(표를 고치면 타입이 따라온다). */
export type PeriodicKind = {
  [K in EntityKind]: (typeof ENRICH_SCHEDULE)[K] extends "periodic" ? K : never;
}[EntityKind];

export function isPeriodicKind(k: EntityKind): k is PeriodicKind {
  return ENRICH_SCHEDULE[k] === "periodic";
}

/**
 * kind별 **묻는 절**. `SECTION_KEYS`(절 어휘 전량 — schema.ts)와 갈라진 이유는 하나다: 개념 페이지가
 * 4절 위키가 되어도(개념 층 §4) 저자·기관 프롬프트는 소개 한 절만 요구한다. 그 차이를 표로 세우지 않으면
 * 어휘를 늘리는 순간 **모든** 프롬프트·게이트가 따라 넓어진다 — 저자 검증기가 묻지도 않은 history·usage·
 * related를 매 회차 no_change로 적립하고(이력 오염), applySectionProposals의 일곱 칸 합이 깨진다.
 *
 * 소비처(전부 "묻는 절"의 뜻이다): buildEnrichPrompt(notes/prompts.ts) · ingestEnrich의 제안 부분집합 ·
 * allSectionsLocked(enrich-targets.ts) · addEnrichResult(run-enrich.ts) · V 저자·기관 프롬프트·파서 4곳.
 * **소비처가 아닌 곳**: /api/entity-sections 화이트리스트(사용자는 4절 전부 편집할 수 있다) ·
 * isEmptyPage(보여줄 절이 하나라도 있는가 — 어휘 전량이 맞는 질문).
 *
 * 이름이 단계 접두(구 "Pass D" 계열)를 쓰지 않는 이유는 규율이다: tests/notes/stage-names.test.ts의
 * 트립와이어가 그 접두로 시작하는 대문자 상수를 src·scripts·tests 전역에서 0건으로 못박는다(인박스
 * 여정 사이클의 개명 결과). 이 주석도 그래서 금지어를 그대로 적지 않는다 — 스캔이 주석까지 훑는다.
 */
/**
 * 절 보강(개념·분야·벤치마크)이 묻는 절 — **절 어휘 전량**(개념 층 사이클 T8 · 스펙 §4).
 *
 * 2026-09-20까지는 definition·usage 둘이었다. 개념 페이지를 4절 위키(정의·역사·쓰임·관련)로 만드는
 * 것이 이 사이클의 목적이고, 그 확장이 **이 한 줄**이다 — 프롬프트(buildEnrichPrompt의 askKeys)·
 * 인입(ingestEnrich의 SectionProposals 슬라이스)·잠금(allSectionsLocked)·합 검사(addEnrichResult)가
 * 전부 이 배열 하나를 보므로, 네 곳이 같은 회차에 같은 절 집합을 쓴다는 것이 표의 존재 이유다.
 * (갈리면 조용하다: 프롬프트는 4절을 묻는데 인입이 2절만 저장하면 나머지 둘은 매 회차 버려지고,
 *  반대면 묻지도 않은 절에 no_change 이력이 쌓여 unparsed 집계가 거짓으로 오른다.)
 *
 * `SECTION_KEYS`를 그대로 가리키는 것이 계약이다 — 앞으로 절 어휘가 늘면 절 보강은 **자동으로**
 * 그 절을 묻는다. 그래도 "몇 절을 묻는가"의 질문이 사라지지는 않는다: 새 kind는 아래
 * PROMPT_SECTION_KEYS에서 이 배열과 PROFILE_SECTION_KEYS 중 하나를 반드시 고르고, 저자·기관은
 * 소개 한 절만 물어 확장을 따라가지 않는다(tests/classify/entity-kind-tables.test.ts가 두 배열이 서로 다른
 * 객체임을 핀으로 박는다). 새 절이 늘 때 저자·기관에도 물을 것인지는 그때 PROFILE_SECTION_KEYS에서 답한다.
 */
export const ENRICH_SECTION_KEYS: readonly SectionKey[] = SECTION_KEYS;
/** V 검증기(저자·기관) 프로필이 묻는 절 — **소개(definition) 한 절**(개념 층 §4: 그 kind의 프롬프트는 어휘 전량이 아니라 일부 절만 요구한다).
 *  절 어휘가 늘어도 여기는 따라가지 않는다. 묻지 않은 절은 답에 와도 읽지 않고(저자·기관 parse.ts sectionsOf가 이 배열만 읽는다) 빈 절은 렌더되지 않는다.
 *  2026-12-06 멈춤 — 호출 종류 설계 §4(docs/superpowers/specs/2026-12-05-llm-call-kinds-design.md): '내 서재에서'(usage)는 더 묻지 않는다.
 *  이미 저장된 글은 지우지 않는다(설계 §4.4). */
export const PROFILE_SECTION_KEYS: readonly SectionKey[] = ["definition"];

export const PROMPT_SECTION_KEYS = {
  method: ENRICH_SECTION_KEYS,
  task: ENRICH_SECTION_KEYS,
  benchmark: ENRICH_SECTION_KEYS,
  author: PROFILE_SECTION_KEYS,
  institution: PROFILE_SECTION_KEYS,
} as const satisfies Record<EntityKind, readonly SectionKey[]>;
