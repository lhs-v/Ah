/**
 * 출처의 "누구 차례" 술어 한 벌(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 venue 행 · §7 verify.venue 열) — 인용의
 * src/citations/awaiting.ts와 평행한 자리다. 수(src/inbox/counts.ts)·카드 로더(src/inbox/load-venue.ts — 덱 src/ops/venue-confirm.ts
 * loadVenueGap)·검증기 선별(src/verify/venue/select.ts)·/status "출처 검증 대기"(src/ops/status-data.ts)가 같은 함수를 쓴다.
 *
 * 출처 미연결 집합 자체(isVenueCandidate — 원문 문자열 판정)가 JS 술어라 여기도 **행 단위 순수 함수**다(SQL 상수가 아니다):
 *   venueLlmTurn(section, 행, now)  기계 차례 — 사람이 LLM 지정을 뒤집지 않음(venue_check.overruled) ∧ 판정 못 한 시도 < 3
 *                                    (venue_verify_attempts — 답을 못 읽음·근거 URL 확인 실패만 센다, 호출 실패는 세지 않는다) ∧
 *                                    { unlinked(출처 미연결 후보): 아직 안 봄(venue_checked_at null) 또는 **원문 출처 문자열이 판정 때와
 *                                      다름**(venue_check.venueText ≠ 지금 papers.venue — 기록이 없는 옛 답은 비교하지 않는다) ·
 *                                      unpublished(출처가 없는 논문): 안 봤거나 본 지 VENUE_RECHECK_DAYS일 지남(나중에 게재될 수 있다) }.
 *                                    잡이 꺼져 있는지는 보지 않는다(인용 CITATION_AWAITING_LLM과 같은 규율 — 데몬이 꺼진 잡을 돌리지 않는다).
 *   venueAwaitingUser(행, jobOn)     사람 차례(출처 미연결 후보 행만 묻는다) — 잡이 켜져 있으면 ¬기계 차례(= LLM이 답함(unsure·
 *                                    게재처 없음 — 원문 문자열과 어긋난 답도 사람이 본다) ∨ 시도 소진 ∨ 사람이 뒤집음), 꺼져 있으면 전부
 *                                    (LLM 잡 이전과 같은 동작). 잡이 켜져 있을 때 미연결 후보 = 기계 차례 + 사람 차례(겹치지 않고 빠지지 않는다).
 *   VENUE_LLM_ASSIGNED               LLM이 지정한 출처(venue_source = 'llm') — 인박스 `?scope=llm` 선택 목록(최근 30일 — load-venue.ts).
 *   loadVenueJobOn(db)               verify.venue의 유효 켜짐(job_policy — 행 없으면 메타 기본값). policy.ts loadJobEnabled 재사용.
 * 출처가 없는 논문(unpublished)은 사람 대기가 아니다(H6 — 선택 목록). LLM이 게재처 없음으로 본 논문은 그 목록이 날짜를 적는다.
 *
 * papers.venue_check 형상은 schema.ts VenueCheck. 쓰는 곳: 검증기 인입(src/verify/venue/apply.ts)·해제(src/ingest/venues.ts — overruled).
 * 서버 전용(policy.ts가 drizzle 테이블을 끌어온다). 순수 부분(venueLlmTurn·venueAwaitingUser)은 DB 없이 테스트한다.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, type VenueCheck } from "@/db/schema";
import { loadJobEnabled } from "@/jobs/policy";

/** 판정 못 한 시도(답을 못 읽음·근거 URL 확인 실패)의 상한 — 인용 CITATION_LLM_MAX_ATTEMPTS·기관 INSTITUTION_VERIFY_MAX_ATTEMPTS와 같은 값.
 *  상한에 닿으면: 미연결 후보는 사람 대기, 출처가 없는 논문은 "못 정함" 답으로 남아 VENUE_RECHECK_DAYS일 뒤 다시 본다(src/verify/venue/apply.ts). */
export const VENUE_LLM_MAX_ATTEMPTS = 3;
/** 출처가 없는 논문을 다시 보는 간격(스펙 §7 — 나중에 게재될 수 있다). */
export const VENUE_RECHECK_DAYS = 90;
/** 이 술어들의 주인 잡(켜짐 여부가 사람 대기 술어를 가른다). */
export const VENUE_VERIFY_JOB = "verify.venue" as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 출처 미연결 집합의 두 갈래(src/ops/venue-confirm.ts loadVenueGap) — unlinked = 출처 미연결 후보(대기) · unpublished = 출처가 없는 논문(선택). */
export type VenueGapSection = "unlinked" | "unpublished";

/** LLM 확인 상태 세 칸(papers.venue_checked_at·venue_check·venue_verify_attempts) + 지금의 원문 출처 문자열(papers.venue — 판정 때의
 *  원문 venue_check.venueText와 비교한다). */
export type VenueCheckState = {
  venueCheckedAt: Date | null;
  venueCheck: VenueCheck | null;
  venueVerifyAttempts: number;
  venue: string | null;
};

/** 원문 출처 문자열의 비교 형태(앞뒤 공백 무시) — 인입이 venue_check.venueText에 같은 형태로 남긴다. */
export const venueTextOf = (venue: string | null | undefined): string => (venue ?? "").trim();

/** 기계 차례(머리 주석). */
export function venueLlmTurn(section: VenueGapSection, s: VenueCheckState, now: Date = new Date()): boolean {
  if (s.venueCheck?.overruled === true) return false;
  if (s.venueVerifyAttempts >= VENUE_LLM_MAX_ATTEMPTS) return false;
  if (s.venueCheckedAt == null) return true;
  if (section === "unlinked") {
    const seen = s.venueCheck?.venueText;
    return seen !== undefined && seen !== venueTextOf(s.venue); // 원문이 바뀌었다 — 다시 본다
  }
  return now.getTime() - s.venueCheckedAt.getTime() >= VENUE_RECHECK_DAYS * DAY_MS;
}

/** 사람 차례 — 출처 미연결 후보 행에 대해(머리 주석). unlinked는 시각과 무관하다(본 적이 있으면 원문이 바뀌기 전엔 다시 보지 않는다). */
export function venueAwaitingUser(s: VenueCheckState, jobOn: boolean): boolean {
  return !jobOn || !venueLlmTurn("unlinked", s);
}

/** LLM이 지정한 출처(지금도 llm 원천인 논문) — 인박스 `?stream=venue&scope=llm` 선택 목록과 그 링크 줄의 수가 같이 쓴다(인용
 *  CITATION_LLM_DECIDED와 평행). 사람이 풀면(unassign) 원천이 지워져 빠지고, 학회 수확·사람이 덮으면 원천이 바뀌어 빠진다. */
export const VENUE_LLM_ASSIGNED = eq(papers.venueSource, "llm");

/** verify.venue 잡이 켜져 있는가 — job_policy 유효 enabled(행 없으면 메타 기본값). 수·카드·/status가 같은 판정을 읽는다. */
export function loadVenueJobOn(db: Db): Promise<boolean> {
  return loadJobEnabled(db, VENUE_VERIFY_JOB);
}
