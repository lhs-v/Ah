// 소개 글의 화면 말(기관 스펙 §17.1 규칙 3) 핀의 공용 재료 — 저자·기관 프로필 프롬프트 테스트(author-prompt · institution-prompt)가 같은 아홉 말 · 같은 줄 ·
// 같은 문단 가르기를 쓴다. 2026-12-06 멈춤(호출 종류 설계 §4)이 '내 서재에서' 글 규율 줄(LIBRARY_PROSE_RULE_LINES)을 지우며 "다음 말은 화면에 쓰지 않는다" 줄까지
// 함께 잃었다 — 그 줄은 소개(definition)를 쓰는 프로필 회차도 다스리던 프롬프트의 유일한 규칙이었다(소개도 모델이 쓰는 읽는 글이다).
// 아홉 말과 줄은 일부러 src 상수(SCREEN_WORDS_RULE_LINE)를 가져오지 않고 글자 그대로 적는다 — src를 고칠 때 이 핀이 같이 움직이면 아무것도 못 지킨다.

/** 화면에 쓰지 않는 말 — 기관 스펙 §17.1이 걷은 말과 프롬프트 재료 표의 머리 이름. */
export const SCREEN_AVOID = ["로컬", "궤적", "유입", "유출", "잔여", "영역 분류", "첫 쪽", "바이라인", "결정론"];

/** 프로필 프롬프트 규율에 서야 하는 줄 그대로. */
export const SCREEN_WORDS_RULE = "- 다음 말은 화면에 쓰지 않는다: 로컬 · 궤적 · 유입 · 유출 · 잔여 · 영역 분류 · 첫 쪽 · 바이라인 · 결정론 — 아래 재료 표의 머리 이름을 글에 옮기지 마라.";

/** 프롬프트 문단(빈 줄로 갈린다) 중 규율 문단(`## 규율`) — 모델에게 하는 말이라 금지어를 이름으로 부를 수 있다. */
export const rulesOf = (prompt: string): string => prompt.split("\n\n").find((x) => x.startsWith("## 규율")) ?? "";

/** 규율 문단 밖(머리 · 재료 이름표 · 재료 줄 · 현재 절) — 모델이 글에 옮길 수 있는 재료. 여기에는 아홉 말이 하나도 없어야 한다. */
export const outsideRules = (prompt: string): string => prompt.split("\n\n").filter((x) => !x.startsWith("## 규율")).join("\n\n");
