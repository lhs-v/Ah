/**
 * 인용의 "누구 차례" 술어 한 벌(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 citation 행 · §7 LLM 검증 잡) — 수·카드 로더·/status·
 * 검증기 선별이 같은 술어를 쓴다.
 *
 *   CITATION_AWAITING_LLM        기계 차례 — status = 'pending' ∧ LLM 판정 없음(signals.identityLlm.verdict) ∧ 사람이 LLM을 뒤집은 적
 *                                없음(identityLlm.overruled) ∧ 시도 < CITATION_LLM_MAX_ATTEMPTS(identityLlm.attempts). verify.citation 검증기
 *                                선별(src/verify/citation/select.ts)과 /status "인용 검증 대기" 수가 같이 쓴다. 발췌가 바뀐 쌍은 재구축이
 *                                identityLlm을 지워(src/citations/build.ts) 다시 여기 든다.
 *   citationAwaitingUser(jobOn)  사람 차례 — 잡이 켜져 있으면 pending ∧ ¬기계 차례(= LLM이 unsure ∨ 시도 소진 ∨ overruled), 꺼져 있으면
 *                                pending 전부(LLM 잡 이전과 같은 동작). 인박스 인용 흐름의 대기 수(src/inbox/counts.ts)와 신원 카드
 *                                (src/inbox/load-citation.ts)가 같이 쓴다 — 켜짐 여부는 loadCitationJobOn(job_policy 유효 enabled) 한 곳.
 *                                잡이 켜져 있을 때 pending = 기계 차례 + 사람 차례(겹치지 않고 빠지지 않는다).
 *   CITATION_IMPORTANCE_OPTIONAL status = 'auto' ∧ signals.needsLlm = true ∧ signals.llmJudged ≠ true — 연결은 확실하나 규칙이
 *                                성격(하중·명목)을 못 정한 쌍(src/citations/tier.ts decideTier의 needsLlm). llmJudged 행은 구 judge
 *                                잡(2026-09-24 은퇴)이 판정을 끝낸 이력이라 빠진다. 인용 흐름 뒤의 "중요도" 선택 카드
 *                                (load-citation.ts)와 /status의 "규칙 미판정 인용" 수(src/ops/status-data.ts)가 같이 쓴다 — 그래서
 *                                두 수가 같다. 거절(rejected)·승인(approved) 행은 status에서 걸러진다(거절해도 signals.needsLlm이
 *                                남는다 — 07-19 리뷰).
 *   CITATION_LLM_DECIDED         LLM이 판정한 쌍 — status ∈ (approved, rejected) ∧ signals.decidedBy = 'llm'. 인박스 `?stream=citation&scope=llm`
 *                                선택 목록(최근 30일 — 대기 수 밖)과 그 링크 줄의 수가 같이 쓴다. 되돌리면 decidedBy가 지워져 빠진다.
 *
 * signals.identityLlm 형상(jsonb — 마이그레이션 없음): { verdict?: same|different|unsure, reason?, at?, excerptHash?, attempts?, overruled? }.
 * 쓰는 곳은 검증기 인입(src/verify/citation/apply.ts — 판정·시도)·되돌리기(src/citations/decide.ts — overruled)·재구축(잇기·지우기).
 *
 * tier.ts와 따로 두는 이유: tier.ts는 클라 컴포넌트(계보 카드·인용 칩)가 값 import하는 순수 모듈이라, drizzle 테이블(값)을 끌어오는
 * 이 술어를 거기 두면 클라 번들에 스키마가 실린다(stage.ts·entity-kind-tables.ts와 같은 분리 규율). 서버 전용.
 */
import { and, eq, inArray, not, sql, type SQL } from "drizzle-orm";
import { citations } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadJobEnabled } from "@/jobs/policy";

/** LLM 인용 확인의 재시도 상한 — 파싱 실패·예외·묶음 안 못 읽은 쌍이 attempts를 올린다(기관 INSTITUTION_VERIFY_MAX_ATTEMPTS와 같은 값). */
export const CITATION_LLM_MAX_ATTEMPTS = 3;

/** 이 술어들의 주인 잡(켜짐 여부가 사람 대기 술어를 가른다). */
export const CITATION_VERIFY_JOB = "verify.citation" as const;

const PENDING = eq(citations.status, "pending");

/** 기계 차례(머리 주석). 네 조건 모두 null이 아닌 불리언이라 NOT이 그대로 여집합이다(사람 차례 = pending ∧ NOT 이것). */
const LLM_UNSEEN = and(
  sql`(${citations.signals} -> 'identityLlm' ->> 'verdict') is null`,
  sql`(${citations.signals} -> 'identityLlm' -> 'overruled') is distinct from 'true'::jsonb`,
  sql`coalesce((${citations.signals} -> 'identityLlm' ->> 'attempts')::int, 0) < ${CITATION_LLM_MAX_ATTEMPTS}`,
)!;

export const CITATION_AWAITING_LLM = and(PENDING, LLM_UNSEEN)!;

/** 사람 차례 — 잡이 켜져 있으면 LLM이 끝내지 못한 pending만, 꺼져 있으면 pending 전부(머리 주석). */
export function citationAwaitingUser(jobOn: boolean): SQL {
  return jobOn ? and(PENDING, not(LLM_UNSEEN))! : PENDING;
}

/** 기계 차례인 수를 셀 때의 술어 — 잡이 꺼져 있으면 아무것도 기계 차례가 아니다(그 쌍들은 사람 차례로 센다 — 두 수가 겹치지 않게). */
export function citationAwaitingLlm(jobOn: boolean): SQL {
  return jobOn ? CITATION_AWAITING_LLM : sql`false`;
}

/** verify.citation 잡이 켜져 있는가 — job_policy 유효 enabled(행 없으면 메타 기본값). 수·카드·/status가 같은 판정을 읽는다. */
export function loadCitationJobOn(db: Db): Promise<boolean> {
  return loadJobEnabled(db, CITATION_VERIFY_JOB);
}

export const CITATION_IMPORTANCE_OPTIONAL = and(
  eq(citations.status, "auto"),
  sql`(${citations.signals} -> 'needsLlm') = 'true'::jsonb`,
  sql`(${citations.signals} -> 'llmJudged') is distinct from 'true'::jsonb`,
);

export const CITATION_LLM_DECIDED = and(
  inArray(citations.status, ["approved", "rejected"]),
  sql`(${citations.signals} ->> 'decidedBy') = 'llm'`,
)!;
