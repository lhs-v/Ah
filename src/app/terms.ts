/**
 * 용어 단일 원천(G-3 IA 재구성, 2026-07-22 사용자 확정) — 영어 Base + 한국어 부가.
 *   목적지·기능 명명은 이 표 하나에서만 나온다: nav 탭·페이지 h1·백링크 라벨(nav-back)·
 *   읽기 큐 섹션명·큐 버튼([Pinned]/[Later])·⌘K pages 라벨. 본문 설명문·안내문은 한국어 유지.
 *   S2 공식 신호 용어(Highly Influential 등)는 원래 영어 — 이 표 밖. 지도 모드명(계보·군집·
 *   기관·저자(entity 모드 하나)·개념·출처)은 지도 안 콘텐츠 어휘(은유·컨셉 자산)라 이번 범위에서 영어화하지 않는다.
 *
 * 사용: t(key)=en("Library"), tFull(key)="En(한글)"("Library(서재)").
 *   h1처럼 첫 대면 자리는 tFull(한국어 부가), 반복 노출 자리(nav·백링크·버튼)는 t.
 */

export const TERM = {
  home: { en: "Home", ko: "홈" },
  library: { en: "Library", ko: "서재" },
  graph: { en: "Graph", ko: "연구 그래프" },
  explore: { en: "Explore", ko: "탐색" },
  fields: { en: "Fields", ko: "분야" },
  concepts: { en: "Concepts", ko: "개념" },
  // 벤치마크 엔티티 Task 6: /benchmarks h1·백링크(nav-back)·허브 칩 레인 라벨.
  benchmarks: { en: "Benchmarks", ko: "벤치마크" },
  venues: { en: "Venues", ko: "출처" },
  authors: { en: "Authors", ko: "저자" },
  institutions: { en: "Institutions", ko: "기관" }, // 기관 사이클 §8 — /institutions h1·백링크(nav-back). 삽입 T1·커밋 코디네이터.
  // 인박스 여정(2026-09-19) 뒤로 /inbox는 분류만 담지 않는다 — 복구·서지 확인(2단계 — 분류·정리
  // 단계는 09-19·09-20 폐지)이 한 줄로 선다. "분류 인박스"는 그 이전의 이름이라 화면이 실제와 어긋났다(최종 리뷰 M-2).
  inbox: { en: "Inbox", ko: "인박스" },
  status: { en: "Status", ko: "운영 상태" },
  jobs: { en: "Jobs", ko: "잡 관리" }, // audit A96·A102 — /status/jobs ⌘K 항목·h1(전엔 h1 하드코딩, ⌘K에 없었다).
  gaps: { en: "Citation Gaps", ko: "인용 빈틈" },
  citationReview: { en: "Citation Review", ko: "인용 확인" },
  triage: { en: "Triage", ko: "정리" }, // 인박스 여정 §6.3 — 홈 '오늘의 관측' 왼쪽 정리 블록 라벨.
  readingQueue: { en: "Reading Queue", ko: "읽기 큐" },
  queuePinned: { en: "Pinned", ko: "주력" },
  queueLater: { en: "Later", ko: "나중에" },
  // 확정 목록 외 추가분(스펙 "+필요 시 추가"): 백링크 "/papers"용 · 운영 덱 게재처 확정용.
  paper: { en: "Paper", ko: "논문" },
  venueConfirm: { en: "Venue Confirm", ko: "게재처 확정" },
  // G-3 3라운드: 홈 우측 추천 블록명(구 관측 일지 "다음 읽기" 행의 승격형).
  nextRead: { en: "Next Read", ko: "다음 읽기" },
  review: { en: "Review", ko: "기억 회수" },
} as const;

export type TermKey = keyof typeof TERM;

/** 영어 Base — nav 탭·백링크·버튼 등 반복 노출 자리. */
export function t(key: TermKey): string {
  return TERM[key].en;
}

/** "En(한글)" — 페이지 h1 등 첫 대면 자리(한국어 부가로 학습 비용 완충). */
export function tFull(key: TermKey): string {
  const { en, ko } = TERM[key];
  return `${en}(${ko})`;
}

/** 한국어만 — 레인 라벨 등 한국어 단독 노출 자리(예: 허브 칩 레인 좌측 라벨). */
export function tKo(key: TermKey): string {
  return TERM[key].ko;
}
