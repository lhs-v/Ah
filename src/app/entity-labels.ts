// 절·action 화면 라벨 단일 원천 — 절 블록(entity-sections-view)과 /status 내부 피드(entity-feed)가
// 같은 라벨을 쓴다. format-time.ts와 같은 판단의 추출(복사 금지 — 라벨이 두 벌이면 같은 행위가 화면마다
// 다르게 읽힌다). entity-sections-view에서 export하는 대신 중립 모듈로 뺀 이유: 그쪽은 클라 에디터
// (SectionEditor)·마크다운 렌더러까지 무는 무거운 렌더 모듈이라, 라벨 상수 두 개를 위해 /status가
// 그 그래프를 통째로 임포트하는 것은 결합 방향이 틀리다. 서버·클라 공용 순수 모듈(react 미의존).
//
// "잠금 해제됨"이 여기 없는 것은 누락이 아니라 계약이다 — 해제는 이력 무기록(section-edit.ts
// unlockSection: 본문이 안 바뀌었으므로 행 자체를 안 남긴다)이라 라벨이 설 자리가 없다.

import type { EntityKind, SectionKey } from "@/classify/entity-description";
import type { HistoryRow } from "@/classify/entity-history";

/** method·task·benchmark가 공유하는 절 화면 라벨 한 벌 — 개념 페이지 4절 위키(개념 층 §4)의 짧은 이름.
 *  2026-09-20에 definition "정의"→"정의·핵심 아이디어" · usage "내 서재에서"→"서재에서의 쓰임"으로
 *  바뀌고 history·related가 붙었다(절이 넷이 되면 "정의"만으로는 history와 구분이 안 선다).
 *  prompts.ts의 ENRICH_SECTION_LABEL(S)은 "화면 라벨이 아니라 프롬프트용 문구"라 재사용하지 않는다. */
const COMMON_SECTION_LABEL: Record<SectionKey, string> = {
  definition: "정의·핵심 아이디어", history: "역사와 변형", usage: "서재에서의 쓰임", related: "관련 개념과 차이",
};

/** kind → 절 화면 라벨(저자 사이클 §9 ④). 저자 페이지의 두 절은 "정의·핵심 아이디어/서재에서의 쓰임"이 아니라
 *  "누구인가/내 서재에서"라 라벨이 kind로 갈린다. Record<EntityKind>라 새 kind가 오면 여기가 tsc에서 빨개진다
 *  — E 사이클 체크리스트에 없던 **수동 자리였던 것을 tsc 강제 자리로 전환**(ARCH §2 체크리스트의 "정의 10자리" 참조). 소비처:
 *  entity-sections-view(historyRow·usage h2 — kind 인자)·status/entity-feed(FeedRow.kind). */
/** 소개 칸의 머리 낱말 — 지도 기관·저자 카드와 저자·기관 페이지 머리 끝 소개 칸(app/entity-leads.tsx)이 같은 말을 읽는다(2026-11-27 — 글자를 따로 적던 것을 한 자리로).
 *  관리 안 절 목록의 이름표(SECTION_LABEL_BY_KIND — 저자 "누구인가")와는 자리가 다르다: 이것은 읽는 화면의 칸 머리다. */
export const INTRO_HEAD = "소개";

export const SECTION_LABEL_BY_KIND: Record<EntityKind, Record<SectionKey, string>> = {
  method: COMMON_SECTION_LABEL,
  task: COMMON_SECTION_LABEL,
  benchmark: COMMON_SECTION_LABEL,
  // author·institution의 history·related는 **라벨만 둔다**(Record 전수성이 답을 요구한다). 그 kind의
  // 프롬프트는 소개(definition) 한 절만 요구하므로(PROMPT_SECTION_KEYS → PROFILE_SECTION_KEYS) 나머지 절은 새로 쓰이지 않고, 빈 절은 렌더되지 않는다 —
  // 사용자가 ✎로 직접 쓰면 그때 이 라벨이 화면에 선다(이미 저장된 usage 글도 같은 자리에 남는다 — 설계 §4.4).
  // usage "내 서재에서"(2026-11-27 — 사용자 "해당 저자에서는 내 서재에서가 어울리는 거 아닌가?" → "추천대로 1번으로 해줘"). 옛 "서재 논문 요약"(11-18)은
  // "궤적" 금지어(§17.1 규칙 3)를 피한 이름이었고, 그때 산문을 관리 안으로 뺀 까닭은 "구조 블록과 겹치고 수가 다르다"였다.
  // 2026-12-06 멈춤 — 호출 종류 설계 §4: 이 절은 더 쓰지 않아 머리에 서지 않는다 — 관리 안 절 이름으로만 쓴다(호출 종류 설계 §4.4).
  author: { definition: "누구인가", history: "이력의 변화", usage: "내 서재에서", related: "가까운 연구자·그룹" },
  // 기관(기관 사이클 §9) — 화면용 짧은 형. 프롬프트용 긴 형은 prompts.ts INSTITUTION_SECTION_LABEL이 따로 든다
  // (층 분리 = 저자 AUTHOR_SECTION_LABEL 관례, prompts.ts:235 도크 · 결정 D15). usage 문구는 저자와 글자가 같지만
  // 객체는 별개다 — 저자 문구를 바꿔도 기관이 따라가지 않게(Step 17 ③의 not.toBe가 그걸 핀한다).
  // usage "내 서재에서"(2026-11-27 — 저자와 같은 때 같은 까닭. 옛 "서재 논문 요약"(11-16)은 "궤적"이 막대·산문·목록 세 뜻이던 것을 푼 이름 — §17.1 규칙 3).
  // 2026-12-06 멈춤 — 호출 종류 설계 §4: 저자와 같이 더 쓰지 않아 머리에 서지 않는다 — 관리 안 절 이름으로만 쓴다(호출 종류 설계 §4.4).
  institution: { definition: "어떤 곳인가", history: "연혁", usage: "내 서재에서", related: "가까운 기관" },
};

/** action → 화면 라벨. HistoryRow.action이 no_change 빠진 정밀 유니언이라 Record가 전수성을 강제한다 —
 *  action 값이 늘면 여기가 컴파일에서 깨진다(폴백 문자열로 새 값이 조용히 새는 것을 막는다). */
export const ACTION_LABEL: Record<HistoryRow["action"], string> = {
  create: "생성", update: "갱신", user_edit: "직접 수정", revert: "되돌림",
};

/** 넓은 타입(string) 소비처용 폴백 조회 — FeedRow.action은 no_change 제외가 SQL 필터라 타입이 안
 *  좁혀져 string이다(entity-history.ts FeedRow 도크). Record 직접 인덱싱은 정밀 유니언 소비처
 *  (entity-sections-view historyRow)의 전수성 장치로 남겨 두고, 여기는 미지의 action이 와도 죽지 않고
 *  원문 그대로 세우는 게 맞다. */
export function actionLabel(action: string): string {
  return (ACTION_LABEL as Record<string, string>)[action] ?? action;
}

/** 개념을 만든 주체(§2.2) → 화면 문구. 값 어휘는 methods.created_by(cwc|auto|user). */
export const CREATED_BY_LABEL: Record<"cwc" | "auto" | "user", string> = {
  cwc: "CWC 시드", auto: "자동(LLM 연결 제안)", user: "사람",
};
/** 넓은 타입(string) 소비처용 — loadConceptLineage가 createdBy를 string으로 내린다(actionLabel 관례). */
export function createdByLabel(v: string): string {
  return (CREATED_BY_LABEL as Record<string, string>)[v] ?? v;
}
