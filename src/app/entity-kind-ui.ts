/**
 * kind 화면 재료 테이블 — **클라 안전**(문자열·컴포넌트만) kind 분기 재료의 단일 원천(E-Task 1 · 스펙 §2).
 * 이 모듈이 드는 것은 **href 빌더·렌더러 선택 두 표뿐**이다 — 화면의 kind **명사**는 여기가 아니라
 * terms.ts가 소유한다(G-3 사용자 확정 단일 원천 — 허브 칩 레인 라벨까지 그쪽 명시 영토라, 여기
 * 명사 표를 세우면 화면 명명의 두 번째 원천이 된다. E-Task 1 리뷰 확정).
 *
 * 계약: **새 entityKind가 오면 이 파일이 tsc를 빨갛다.** `EntityKind`가 schema enum에서 파생되므로
 * 아래 `Record<EntityKind, …>` 전수성이 컴파일에서 깨진다 — 삼항 사슬 시절의 이분 폴백이 새 kind를
 * 마지막 분기로 무성 폴스루시키던 것(실사고: benchmark 갈래 누락이 /tasks/<slug> 404로 흘렸다 —
 * entity-feed 렌더 테스트가 그 href 계약을 못박고 있다)의 컴파일 강제판이다. 서버판 계약은
 * classify/entity-kind-tables.ts 머리주석.
 *
 * ⚠ 분리 규율(스펙 §2): 이 모듈은 **서버 테이블 모듈·schema 값을 import하지 않는다** — EntityKind는
 * type-only import뿐이다(컴파일에서 지워진다). 클라 번들 규율(클라 컴포넌트는 schema **값** import
 * 금지 — 기존 type-only 관례)이 이 경계의 근거고, drizzle 테이블·쿼리 조각·메시지가 필요한 서버
 * 분기 재료는 entity-kind-tables.ts로 간다. 여기 실을 수 있는 것은 문자열과 컴포넌트뿐이다.
 */
import type { ReactElement } from "react";
import type { EntityKind } from "@/classify/entity-description";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";
import { ENTITY_HREF } from "@/lib/entity-href";

/**
 * kind → 엔티티 페이지 href 빌더(/concepts·/tasks·/benchmarks). 소비처: 절 블록의 backPath
 * (entity-sections-view — ?from 복귀 좌표)·/status 내부 피드의 엔티티 링크(entity-feed).
 * 함수 형태인 이유: 경로 조립(`/concepts/${slug}`)을 소비처마다 복제하면 접두만 테이블화한 보람이
 * 없다 — href 문법 전체가 여기 한 곳이다.
 */
// 경로 문법 자체는 순수 모듈 src/lib/entity-href.ts 한 벌(렌더러를 끌고 오지 않는 서버 로더·데몬도 같은 문법을 쓴다).
// 여기는 Record<EntityKind, …>로 kind 전수를 컴파일에서 강제하는 표다.
export const ENTITY_PAGE_HREF: Record<EntityKind, (slug: string) => string> = {
  method: ENTITY_HREF.method,
  task: ENTITY_HREF.task,
  benchmark: ENTITY_HREF.benchmark,
  author: ENTITY_HREF.author, // 저자 사이클 §9 — /authors/[slug](T7 신설).
  institution: ENTITY_HREF.institution, // 기관 사이클 §8 — /institutions/[slug](T6 신설).
};

/**
 * kind → 절·설명 마크다운 렌더러. 분야만 CWC 내부 링크(/task/…) 재작성이 필요하고(TaskMarkdown),
 * 개념·벤치마크는 ConceptMarkdown(KaTeX)이다. benchmark가 개념 쪽인 근거(벤치마크 플랜 Task 6
 * Step 1b ②): 벤치마크 절에는 수식·지표(정확도 식·pass@k류)가 오고, CWC 문서 원천 자체가 없어
 * (schema 주석 — benchmarks엔 description 컬럼이 없다) 재작성할 내부 링크가 애초에 없다.
 */
export const ENTITY_MARKDOWN: Record<EntityKind, (props: { content: string }) => ReactElement> = {
  method: ConceptMarkdown,
  task: TaskMarkdown,
  benchmark: ConceptMarkdown,
  // 저자 절은 CWC 원천이 없어 재작성할 내부 링크가 없고(benchmark와 같은 근거) 수식도 없다 — ConceptMarkdown.
  author: ConceptMarkdown,
  // 기관 절도 CWC 원천이 없어 재작성할 내부 링크가 없고 수식도 없다 — author와 같은 근거로 ConceptMarkdown.
  institution: ConceptMarkdown,
};
