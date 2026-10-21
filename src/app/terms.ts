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
  // 감사 B5(A100·A102, 사용자 판정 2026-09-25): 메뉴·본문 모두 "지도" · task는 "태스크" 하나로(구 "연구 그래프"·"Fields(분야)").
  //   키 이름(graph·fields)은 코드 식별자라 그대로 둔다(LensKey·nav-back KEY가 소비).
  graph: { en: "Graph", ko: "지도" },
  // 관측 일지(2026-10-21 일지 스펙) — /graph/journal h1·백링크(nav-back)·⌘K. 지도 모드 줄의 링크 글자는 모드명과 같은 한국어 "일지".
  journal: { en: "Journal", ko: "관측 일지" },
  explore: { en: "Explore", ko: "탐색" },
  fields: { en: "Tasks", ko: "태스크" },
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
  // /status 드릴다운(2026-10-19 한 화면) — /status/events·/status/feed h1·백링크(nav-back). /status 절 제목과 같은 낱말.
  events: { en: "Events", ko: "변경 소식" },
  pageUpdates: { en: "Page Updates", ko: "페이지 갱신" },
  gaps: { en: "Citation Gaps", ko: "인용 빈틈" },
  // 추천(2026-10-21 추천 스펙 §4) — /recommend h1·백링크(nav-back)·⌘K.
  recommend: { en: "Recommend", ko: "추천" },
  citationReview: { en: "Citation Review", ko: "인용 확인" },
  triage: { en: "Triage", ko: "정리" }, // 인박스 여정 §6.3 — 홈 오른쪽 열 정리 칩·블록 라벨(TriageChip·TriageBlock).
  readingQueue: { en: "Reading Queue", ko: "읽기 큐" },
  queuePinned: { en: "Pinned", ko: "주력" },
  queueLater: { en: "Later", ko: "나중에" },
  // 확정 목록 외 추가분(스펙 "+필요 시 추가"): 백링크 "/papers"용 · ⌘K 출처 확정 항목(인박스 venue 흐름)용.
  paper: { en: "Paper", ko: "논문" },
  venueConfirm: { en: "Venue Confirm", ko: "출처 확정" }, // 감사 B5 A98: 출처/게재처/venue → "출처" 하나(판정)
  // G-3 3라운드: 홈 우측 추천 블록명(구 관측 일지 "다음 읽기" 행의 승격형).
  nextRead: { en: "Next Read", ko: "다음 읽기" },
  anchors: { en: "Anchors", ko: "앵커" }, // 앵커 공간 — /anchors h1·백링크(nav-back)·⌘K 페이지 항목
  // 큐레이터 제안 — ⌘K 항목·/status/jobs curate 절의 인박스 링크(2026-10-04: 처리는 인박스 concept 흐름, 구 전용 화면은 redirect).
  conceptProposals: { en: "Concept Proposals", ko: "개념 제안" },
  // 스포트라이트(2026-10-02 홈 재설계 §5·§7) — /spotlight h1·백링크(nav-back)·⌘K, 홈 왼쪽 목록 제목("서재 소식").
  spotlight: { en: "Spotlight", ko: "서재 소식" },
  // 홈 오른쪽 "판단 대기" 블록 제목(스펙 §5 요소 12) — 인박스 여섯 흐름의 수(src/inbox/streams.ts). nav 뱃지 툴팁도 이 낱말.
  pending: { en: "Pending", ko: "판단 대기" },
} as const;

export type TermKey = keyof typeof TERM;

/**
 * 동작 문구 표(감사 B5 A99) — 같은 동작을 화면마다 다른 말로 부르던 링크 라벨의 단일 원천. 한국어만(본문 어휘).
 *   openPaper: 논문 페이지로 가는 링크 — 구 "허브 열기 →"(지도 카드)·"논문 보기"(인용 팝오버)·"본문에서 보기 →"(구 기억 회수 — 2026-10-20 은퇴)·
 *              "보기 →"(수집 버튼)·"방금 올린 논문 →"(구 서재 업로드 폼)를 하나로.
 *   autoHandled: 사람이 CLI를 돌릴 필요가 없는 백그라운드 처리 안내(구: 화면에 `npm run notes:run`류 명령을 노출 — A104).
 */
export const ACTION = {
  openPaper: "논문 열기 →",
  autoHandled: "자동으로 처리됩니다",
} as const;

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
