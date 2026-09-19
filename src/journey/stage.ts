/**
 * 논문 한 편의 여정 단계(2026-09-19 인박스 여정 스펙 §3.1) — **새 표 없이** papers 컬럼 4개 +
 * 그 논문의 classify_inbox pending 수에서 파생하는 순수 함수.
 *
 * 규칙을 여기 한 벌만 둔다: /inbox 여정 큐·카드 로더·Home 정리 블록은 물론
 * `getPaperNextAction`(src/insights/paper-next-action.ts)도 이 함수를 호출해 repair·confirm_meta·
 * classify·suggest를 얻는다(둘이 따로 규칙을 적으면 화면마다 다른 단계를 말한다 — §3.1 말미).
 *
 * ⚠ **클라 번들 규율**: 이 모듈은 클라이언트 컴포넌트(app/papers/[id]/paper-next-action.tsx)의
 * import 그래프에 들어간다. `@/db/schema`에서 가져오는 것은 **타입뿐**이어야 한다 — 값 import는
 * drizzle 테이블 실물을 클라 번들로 끌고 온다(entity-kind-tables.ts와 같은 분리 규율).
 */
import type { MetaSource } from "@/db/schema";

export type JourneyStage = "repair" | "confirm_meta" | "classify" | "suggest" | "done";

export type JourneyStageInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  metaSource: MetaSource | null;
  metaConfirmedAt: Date | null;
  triageConfirmedAt: Date | null;
  /** 그 논문의 classify_inbox pending 중 kind ∈ JOURNEY_SUGGEST_KINDS ∧ payload.paperId 일치 건수. */
  pendingSuggestionCount: number;
};

/** 큐에 서는 단계(= done 제외). 목록 정렬 순서이자 뱃지 집계 대상이다(§6.1). */
export const JOURNEY_ACTIVE_STAGES = ["repair", "confirm_meta", "classify", "suggest"] as const;

/** 스펙 §3.1 표 — 위에서부터 **첫 번째 참인 단계**가 현재 단계다(순서가 곧 우선순위). */
export function getJourneyStage(i: JourneyStageInput): JourneyStage {
  // 1 복구 — 읽을 PDF도 붙일 서지도 없는 상태. status가 실패·검토대기면 pdf 유무와 무관하다.
  if (i.status === "failed" || i.status === "needs_review" || i.pdfPath == null) return "repair";
  // 2 도착 확인 — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직접·힌트 경로는 무음 — D3).
  if (i.metaSource === "title_match" && i.metaConfirmedAt == null) return "confirm_meta";
  // 3 분류 — 수집이 끝난(ready) 논문만. processing 중에 세우면 태스크 칩도 후보도 아직 없다.
  if (i.status === "ready" && i.triageConfirmedAt == null) return "classify";
  // 4 정리 — 노트에서 나온 연결 제안이 결정을 기다린다(체크 해제는 pending 유지라 다음에 또 보인다).
  if (i.pendingSuggestionCount > 0) return "suggest";
  // 5 완료 — 큐에서 저절로 사라진다(D2 자동 판정).
  return "done";
}

/**
 * 표시 전용 보조 상태(§3.1 말미) — "사람 할 일은 끝났는데 아직 노트가 없다". 큐 아래 회색 절
 * "노트 대기"에만 뜨고 **남은 N에는 안 센다**(사람이 손댈 것이 없는 대기라서).
 * suggestVersion은 paper_notes.suggest_version 값이고 currentSuggestVersion은 현행 프롬프트 버전이다.
 *
 * ⚠ **러너의 대상 술어와 같아야 한다**(최종 리뷰 M-1 · select-targets.ts candidates()):
 * `status='ready' ∧ full_text 있음 ∧ map_status ≠ 'shelved'`. getJourneyStage가 done을 주는 것만으론
 * 부족하다 — 아직 수집 중(processing)인 논문은 3번 규칙(ready)을 못 지나 4번·5번으로 흘러 done이
 * 되기 때문이다. 09-20 실측: 그래서 처리 중 97편이 "노트 대기" 절에 통째로 나열됐다. 사람에게
 * "노트를 기다리는 중"이라고 말하려면 러너가 실제로 집을 논문이어야 한다.
 */
export function isAwaitingNotes(i: {
  stage: JourneyStage;
  status: JourneyStageInput["status"];
  hasFullText: boolean;
  mapStatus: string;
  hasNote: boolean;
  suggestVersion: string | null;
  currentSuggestVersion: string;
}): boolean {
  if (i.stage !== "done") return false;
  if (i.status !== "ready" || !i.hasFullText || i.mapStatus === "shelved") return false;
  return !i.hasNote || i.suggestVersion !== i.currentSuggestVersion;
}
