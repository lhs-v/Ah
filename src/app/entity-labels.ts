// 절·action 화면 라벨 단일 원천 — 절 블록(entity-sections-view)과 /status 내부 피드(entity-feed)가
// 같은 라벨을 쓴다. format-time.ts와 같은 판단의 추출(복사 금지 — 라벨이 두 벌이면 같은 행위가 화면마다
// 다르게 읽힌다). entity-sections-view에서 export하는 대신 중립 모듈로 뺀 이유: 그쪽은 클라 에디터
// (SectionEditor)·마크다운 렌더러까지 무는 무거운 렌더 모듈이라, 라벨 상수 두 개를 위해 /status가
// 그 그래프를 통째로 임포트하는 것은 결합 방향이 틀리다. 서버·클라 공용 순수 모듈(react 미의존).
//
// "잠금 해제됨"이 여기 없는 것은 누락이 아니라 계약이다 — 해제는 이력 무기록(section-edit.ts
// unlockSection: 본문이 안 바뀌었으므로 행 자체를 안 남긴다)이라 라벨이 설 자리가 없다.

import type { SectionKey } from "@/classify/entity-description";
import type { HistoryRow } from "@/classify/entity-history";

/** 절 화면 라벨. prompts.ts의 PASS_D_SECTION_LABEL은 스스로 "화면 라벨이 아니라 프롬프트용 문구"라
 *  밝힌 질문 형태라 재사용하지 않는다 — 화면은 짧은 이름이 맞고, 그 단일 원천이 여기다. */
export const SECTION_LABEL: Record<SectionKey, string> = { definition: "정의", usage: "내 서재에서" };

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
