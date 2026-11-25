/**
 * 논문 한 편의 여정 단계(2026-09-19 인박스 여정 스펙 §3.1) — **새 표 없이** papers 컬럼(status·pdf_path·meta_source·meta_confirmed_at, 2026-11-25부터
 * + no_pdf_reason — 서지만 있는 논문)에서 파생하는 순수 함수.
 *
 * 규칙을 여기 한 벌만 둔다: /inbox 여정 큐·카드 로더·Home 정리 블록은 물론
 * `getPaperNextAction`(src/insights/paper-next-action.ts)도 이 함수를 호출해 repair·confirm_meta를
 * 얻는다(둘이 따로 규칙을 적으면 화면마다 다른 단계를 말한다 — §3.1 말미).
 *
 * 2026-09-20 사용자 결정 — **분류(classify) 단계는 없다**: 주 태스크는 CWC → (노트 뒤) 연결 제안의
 * 첫 태스크로 자동 결정되고, 바꾸거나 빼는 손잡이는 논문 페이지에 있다. 그래서 여기는
 * triage_confirmed_at을 읽지 않는다(컬럼은 역사로 존치 — schema.ts 도크).
 *
 * 2026-09-20 개념 층 §0 K6 — **정리(suggest) 단계도 없다**: 새 개념은 인입에서 전부 자동 승인되고
 * (논문 이름이면 거절·규칙 dedup이 잡으면 접기·나머지는 생성 — §2.1), 벤치마크는 검증기가,
 * 태스크 링크는 자동 링크가 이미 처리한다. 사람이 결정을 기다리는 카드가 없으므로 그 카드를 세던
 * 단계도 사라진다. classify_inbox pending은 이제 **계보 원장**일 뿐이라 단계 재료가 아니다 —
 * 그래서 이 함수의 입력에서 pendingSuggestionCount가 빠졌다(읽는 곳이 한 군데도 없다).
 *
 * ⚠ **클라 번들 규율**: 이 모듈은 클라이언트 컴포넌트(app/papers/[id]/paper-next-action.tsx)의
 * import 그래프에 들어간다. `@/db/schema`에서 가져오는 것은 **타입뿐**이어야 한다 — 값 import는
 * drizzle 테이블 실물을 클라 번들로 끌고 온다(entity-kind-tables.ts와 같은 분리 규율).
 */
import type { MetaSource } from "@/db/schema";
import { isBibliographyOnly, type NoPdfReason } from "@/papers/no-pdf";

export type JourneyStage = "repair" | "confirm_meta" | "done";

export type JourneyStageInput = {
  status: "processing" | "needs_review" | "ready" | "failed";
  pdfPath: string | null;
  /** 공개 PDF를 얻지 못한 까닭(papers.no_pdf_reason — 0079). 있으면 PDF가 없어도 할 일이 아니다(서지만 있는 논문 — src/papers/no-pdf.ts). */
  noPdfReason: NoPdfReason | null;
  metaSource: MetaSource | null;
  metaConfirmedAt: Date | null;
};

// (구 JOURNEY_ACTIVE_STAGES(큐에 서는 단계 목록)는 09-25 감사 B1에서 제거 — 주석과 달리 journey/queue.ts가 읽지 않았다.
//  큐에 서는 단계 = JourneyStage에서 done을 뺀 것(repair·confirm_meta).)

/** 여정 §3.1 표 — 위에서부터 **첫 번째 참인 단계**가 현재 단계다(순서가 곧 우선순위). */
export function getJourneyStage(i: JourneyStageInput): JourneyStage {
  // 1 복구 — 읽을 PDF도 붙일 서지도 없는 상태. status가 실패·검토대기면 pdf 유무와 무관하다.
  if (i.status === "failed" || i.status === "needs_review") return "repair";
  //   PDF가 없는 것은 **받을 곳이 없어서**가 아니면 복구다(2026-11-25 — 서지만 있는 논문). 공개 PDF가 없거나 사이트가 막아 받지 못한 논문은
  //   기계가 끝낸 일이라 사람 할 일이 아니다: 카드도 대기 수도 없다(인박스 H6). PDF를 올리면 본문이 생긴다(논문 페이지 — 원하면 하는 일).
  if (i.pdfPath == null && !isBibliographyOnly(i)) return "repair";
  // 2 도착 확인 — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직접·힌트 경로는 무음 — D3).
  if (i.metaSource === "title_match" && i.metaConfirmedAt == null) return "confirm_meta";
  // 3 완료 — 큐에서 저절로 사라진다(D2 자동 판정).
  return "done";
}

/**
 * 표시 전용 보조 상태(여정 §3.1 말미) — "사람 할 일은 끝났는데 아직 노트가 없다". 큐 아래 회색 절
 * "노트 대기"에만 뜨고 **남은 N에는 안 센다**(사람이 손댈 것이 없는 대기라서).
 *
 * ⚠ **러너의 대상 술어와 같아야 한다**(select-targets.ts candidates()):
 * `status='ready' ∧ full_text 있음 ∧ map_status ≠ 'shelved'`. getJourneyStage가 done을 주는 것만으론
 * 부족하다 — 아직 수집 중(processing)인 논문도 done으로 흐르기 때문이다. 09-20 실측: 그래서
 * 처리 중 97편이 "노트 대기" 절에 통째로 나열됐다.
 *
 * 2026-09-20 개념 층 §5 — 판정 재료에서 **suggest 프롬프트 버전이 빠졌다**. 버전이 낡아 재실행되는
 * 논문은 예전엔 "제안 카드가 곧 온다"는 뜻이라 대기였지만, 이제 그 결과는 전부 자동 승인이라
 * 사람이 기다릴 것이 없다. 남은 뜻은 하나 — **노트 자체가 아직 없다**.
 */
export function isAwaitingNotes(i: {
  stage: JourneyStage;
  status: JourneyStageInput["status"];
  hasFullText: boolean;
  mapStatus: string;
  hasNote: boolean;
}): boolean {
  if (i.stage !== "done") return false;
  if (i.status !== "ready" || !i.hasFullText || i.mapStatus === "shelved") return false;
  return !i.hasNote;
}
