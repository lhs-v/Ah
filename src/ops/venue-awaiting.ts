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
 *                                      unpublished(출처가 없는 논문): 첫 확인은 전부 한 번(발표 연도 무관 — 수확이 놓친 게재를 찾는다) ·
 *                                      재확인(두 번째부터)은 본 지 VENUE_RECHECK_DAYS일 지남 ∧ 발표 VENUE_RECHECK_MAX_AGE_YEARS년 이내 ∧
 *                                      "출처 없음" 답이 VENUE_RECHECK_STOP_STREAK회 연속이 아닐 때만(venueRecheckStop — 게재가 생기면 S2
 *                                      수확·학회 라벨 잡이 LLM 없이 잡는다. 10-04 감사: 옛 논문을 영영 다시 보지 않는다) ·
 *                                      yearless(출처는 있는데 실린 해가 없는 논문 — isYearlessVenueTarget, 2026-11-19): 그 출처에 대해 아직 답이
 *                                      없음(venue_check.yearFor ≠ 지금 papers.venue_id) — 시각과 무관, 답했으면 같은 출처는 다시 묻지 않는다 }.
 *                                    잡이 꺼져 있는지는 보지 않는다(인용 CITATION_AWAITING_LLM과 같은 규율 — 데몬이 꺼진 잡을 돌리지 않는다).
 *   venueAwaitingUser(행, jobOn, 갈래) 사람 차례 — 미연결 후보(기본): 잡이 켜져 있으면 ¬기계 차례(= LLM이 답함(unsure·
 *                                    게재처 없음 — 원문 문자열과 어긋난 답도 사람이 본다) ∨ 시도 소진 ∨ 사람이 뒤집음), 꺼져 있으면 전부
 *                                    (LLM 잡 이전과 같은 동작). 잡이 켜져 있을 때 미연결 후보 = 기계 차례 + 사람 차례(겹치지 않고 빠지지 않는다).
 *                                    실린 해 없는 논문(yearless): 잡이 켜져 있고 ¬기계 차례(그 출처에 답함(못 정함) ∨ 시도 소진 ∨ 사람이 뒤집음)일 때만 —
 *                                    잡이 꺼져 있으면 기다린다(사람 대기로 쏟지 않는다: 지도·서재에는 출처가 이미 서 있고, 해는 S2 재수확의 DBLP 키가
 *                                    LLM 없이도 채운다). 실린 해 물음의 차례는 미연결 후보 ① → 출처가 없는 논문의 첫 확인 → yearless → 출처가 없는 논문의
 *                                    재확인 순(src/ops/venue-confirm.ts loadVenueGap — 새로 든 논문이 밀린 해 물음 뒤에 서지 않게).
 *   VENUE_LLM_ASSIGNED               LLM이 지정한 출처(venue_source = 'llm') — 인박스 `?scope=llm` 선택 목록(최근 30일 — load-venue.ts).
 *   loadVenueJobOn(db)               verify.venue의 유효 켜짐(job_policy — 행 없으면 메타 기본값). policy.ts loadJobEnabled 재사용.
 *   venueRecheckStop(행, now)        출처가 없는 논문 중 이미 한 번 본 논문이 더는 재확인 대상이 아닌 이유("streak" 연속 출처 없음 · "age"
 *                                    발표 연도 경과 · null 계속 본다). venueRecheckNote = 그 화면 한 마디(중단 사유 또는 다음 재확인 날짜).
 *   venueGasState(행)                출처가 없는 논문의 확인 결과 한 낱말(지도 가스 — 출처 없음 · 못 정함 · 아직 찾아보지 않음).
 * 출처가 없는 논문(unpublished)은 사람 대기가 아니다(H6 — 선택 목록). LLM이 게재처 없음으로 본 논문은 그 목록이 날짜와 재확인 여부를 적는다.
 *
 * papers.venue_check 형상은 schema.ts VenueCheck. 쓰는 곳: 검증기 인입(src/verify/venue/apply.ts)·해제(src/ingest/venues.ts — overruled).
 * 서버 전용(policy.ts가 drizzle 테이블을 끌어온다). 순수 부분(venueLlmTurn·venueAwaitingUser·venueRecheckStop·venueRecheckNote)은 DB 없이 테스트한다.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, type VenueCheck } from "@/db/schema";
import { loadJobEnabled } from "@/jobs/policy";
import { fmtYmd } from "@/app/format-time";
import { VENUE_SOURCE_PRIORITY, type VenueSource } from "@/ingest/venues";

/** 판정 못 한 시도(답을 못 읽음·근거 URL 확인 실패)의 상한 — 인용 CITATION_LLM_MAX_ATTEMPTS·기관 INSTITUTION_VERIFY_MAX_ATTEMPTS와 같은 값.
 *  상한에 닿으면: 미연결 후보는 사람 대기, 출처가 없는 논문은 "못 정함" 답으로 남아 재확인 규칙(venueRecheckStop)을 따른다(src/verify/venue/apply.ts). */
export const VENUE_LLM_MAX_ATTEMPTS = 3;
/** 출처가 없는 논문을 다시 보는 간격(스펙 §7 — 나중에 게재될 수 있다). */
export const VENUE_RECHECK_DAYS = 90;
/** 재확인(두 번째부터)은 발표 이 햇수 이내 논문만 — 발표 연도 < 올해 − 이 값이면 다시 보지 않는다(첫 확인은 나이와 무관). */
export const VENUE_RECHECK_MAX_AGE_YEARS = 3;
/** "출처 없음" 답이 이 횟수만큼 연속이면 재확인을 멈춘다. */
export const VENUE_RECHECK_STOP_STREAK = 2;
/** 이 술어들의 주인 잡(켜짐 여부가 사람 대기 술어를 가른다). */
export const VENUE_VERIFY_JOB = "verify.venue" as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** 출처 확인의 세 갈래(src/ops/venue-confirm.ts loadVenueGap) — unlinked = 출처 미연결 후보(대기) · unpublished = 출처가 없는 논문(선택) ·
 *  yearless = 출처는 있는데 실린 해가 없는 논문(2026-11-19 — LLM이 해를 찾고, 못 정하면 대기). */
export type VenueGapSection = "unlinked" | "unpublished" | "yearless";

/** LLM 확인 상태 세 칸(papers.venue_checked_at·venue_check·venue_verify_attempts) + 지금의 원문 출처 문자열(papers.venue — 판정 때의
 *  원문 venue_check.venueText와 비교한다) + 발표일(papers.publication_date — text 열, 재확인의 나이 판정) + 지금 이어진 출처(papers.venue_id —
 *  yearless 갈래만: 실린 해 물음의 답 venue_check.yearFor와 견준다. 미연결 갈래는 없음·null). */
export type VenueCheckState = {
  venueCheckedAt: Date | null;
  venueCheck: VenueCheck | null;
  venueVerifyAttempts: number;
  venue: string | null;
  publicationDate: string | null;
  venueId?: string | null;
};

/** 출처는 있는데 실린 해가 없는 논문(yearless)인가 — 출처가 이어졌고 실린 해가 비었고, 그 출처를 쓴 원천을 LLM이 덮을 수 있다(우선순위 llm
 *  이하 — seed·s2·llm, 모르는 값·null은 0). 사람(user)이 해 없이 정한 출처와 학회 목록(conferences — 늘 해가 있다)은 묻지 않는다: LLM의 쓰기가
 *  우선순위 게이트에 막힌다(src/ingest/venues.ts applyVenue). 순수. */
export function isYearlessVenueTarget(venueId: string | null, venueYear: number | null, venueSource: string | null): boolean {
  if (venueId == null || venueYear != null) return false;
  const rank = VENUE_SOURCE_PRIORITY[venueSource as VenueSource] ?? 0;
  return rank <= VENUE_SOURCE_PRIORITY.llm;
}

/** 원문 출처 문자열의 비교 형태(앞뒤 공백 무시) — 인입이 venue_check.venueText에 같은 형태로 남긴다. */
export const venueTextOf = (venue: string | null | undefined): string => (venue ?? "").trim();

/** 기록의 연속 "출처 없음" 횟수 — unpublished 답이 아니면 0, streak이 없는 옛 unpublished 기록은 1. 인입(apply.ts)이 여기에 1을 더해 적는다. */
export function venueUnpublishedStreak(check: VenueCheck | null | undefined): number {
  if (check?.verdict !== "unpublished") return 0;
  return check.unpublishedStreak ?? 1;
}

/** 발표 연도 — publicationDate 앞 4자리 숫자(없거나 못 읽으면 null). */
function pubYearOf(publicationDate: string | null): number | null {
  const m = /^\d{4}/.exec(publicationDate ?? "");
  return m ? Number(m[0]) : null;
}

/** 출처가 없는 논문 중 **이미 한 번 본 논문**이 더는 재확인 대상이 아닌 이유(머리 주석) — 안 본 논문·계속 보는 논문은 null.
 *  둘 다면 "streak" 먼저. 발표 연도를 못 읽으면 나이로는 멈추지 않는다. */
export function venueRecheckStop(s: VenueCheckState, now: Date = new Date()): "streak" | "age" | null {
  if (s.venueCheckedAt == null) return null;
  if (venueUnpublishedStreak(s.venueCheck) >= VENUE_RECHECK_STOP_STREAK) return "streak";
  const year = pubYearOf(s.publicationDate);
  if (year != null && year < now.getFullYear() - VENUE_RECHECK_MAX_AGE_YEARS) return "age";
  return null;
}

/** 출처가 없는 논문의 재확인 한 마디(인박스 선택 카드 — 왜 더는 안 보는지 또는 언제 다시 보는지). 안 본 논문·사람이 LLM 지정을
 *  되돌린 논문(LLM이 다시 묻지 않는다)은 null. 날짜는 로컬(fmtYmd). */
export function venueRecheckNote(s: VenueCheckState, now: Date = new Date()): string | null {
  if (s.venueCheckedAt == null || s.venueCheck?.overruled === true) return null;
  const stop = venueRecheckStop(s, now);
  if (stop === "streak") return `재확인 중단 — ${VENUE_RECHECK_STOP_STREAK}회 연속 출처 없음`;
  if (stop === "age") return `재확인 안 함 — 발표 ${VENUE_RECHECK_MAX_AGE_YEARS}년 경과`;
  return `다음 재확인 ${fmtYmd(new Date(s.venueCheckedAt.getTime() + VENUE_RECHECK_DAYS * DAY_MS))}쯤`;
}

/** 출처가 없는 논문(지도의 가스)의 확인 결과 — "none" 찾아봤지만 출처 없음(LLM unpublished 답) · "unsure" 출처 못 정함(그 밖의 답 — 못 정함 ·
 *  사람이 LLM 지정을 되돌림 · 출처를 붙였다가 걷힘: "출처 없음"이라고 말할 근거가 없다) · "unchecked" 아직 찾아보지 않음. 순수. */
export function venueGasState(s: Pick<VenueCheckState, "venueCheckedAt" | "venueCheck">): "none" | "unsure" | "unchecked" {
  if (s.venueCheckedAt == null && s.venueCheck == null) return "unchecked";
  return s.venueCheck?.verdict === "unpublished" && s.venueCheck.overruled !== true ? "none" : "unsure";
}

/** 기계 차례(머리 주석). */
export function venueLlmTurn(section: VenueGapSection, s: VenueCheckState, now: Date = new Date()): boolean {
  if (s.venueCheck?.overruled === true) return false;
  if (s.venueVerifyAttempts >= VENUE_LLM_MAX_ATTEMPTS) return false;
  // 실린 해 물음 — 그 출처에 대해 아직 답이 없을 때만(답의 시각과 무관 — 같은 출처는 다시 묻지 않는다, 출처가 바뀌면 다시 묻는다).
  if (section === "yearless") return s.venueId != null && s.venueCheck?.yearFor !== s.venueId;
  if (s.venueCheckedAt == null) return true;
  if (section === "unlinked") {
    const seen = s.venueCheck?.venueText;
    return seen !== undefined && seen !== venueTextOf(s.venue); // 원문이 바뀌었다 — 다시 본다
  }
  // 재확인(두 번째부터) — 멈춘 논문(연속 출처 없음·발표 연도 경과)은 다시 보지 않는다.
  if (venueRecheckStop(s, now) != null) return false;
  return now.getTime() - s.venueCheckedAt.getTime() >= VENUE_RECHECK_DAYS * DAY_MS;
}

/** 사람 차례(머리 주석) — 미연결 후보(기본)와 실린 해 없는 논문(yearless) 행에 대해. 둘 다 시각과 무관하다(본 적이 있으면 원문·출처가 바뀌기
 *  전엔 다시 보지 않는다). 출처가 없는 논문은 사람 대기가 아니다(H6). */
export function venueAwaitingUser(s: VenueCheckState, jobOn: boolean, section: Exclude<VenueGapSection, "unpublished"> = "unlinked"): boolean {
  if (section === "yearless") return jobOn && !venueLlmTurn("yearless", s);
  return !jobOn || !venueLlmTurn("unlinked", s);
}

/** LLM이 지정한 출처(지금도 llm 원천인 논문) — 인박스 `?stream=venue&scope=llm` 선택 목록과 그 링크 줄의 수가 같이 쓴다(인용
 *  CITATION_LLM_DECIDED와 평행). 사람이 풀면(unassign) 원천이 지워져 빠지고, 학회 수확·사람이 덮으면 원천이 바뀌어 빠진다. */
export const VENUE_LLM_ASSIGNED = eq(papers.venueSource, "llm");

/** verify.venue 잡이 켜져 있는가 — job_policy 유효 enabled(행 없으면 메타 기본값). 수·카드·/status가 같은 판정을 읽는다. */
export function loadVenueJobOn(db: Db): Promise<boolean> {
  return loadJobEnabled(db, VENUE_VERIFY_JOB);
}
