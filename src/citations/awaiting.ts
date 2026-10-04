/**
 * 인용의 "사람 차례" 술어 한 벌(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 citation 행) — 수와 카드 로더가 같은 상수를 쓴다.
 *
 *   CITATION_AWAITING_USER       status = 'pending' — 규칙이 신원을 확정하지 못한 매칭. 인박스 인용 흐름의 대기 수
 *                                (src/inbox/counts.ts)와 신원 카드(src/inbox/load-citation.ts)가 같이 쓴다.
 *   CITATION_IMPORTANCE_OPTIONAL status = 'auto' ∧ signals.needsLlm = true ∧ signals.llmJudged ≠ true — 연결은 확실하나 규칙이
 *                                성격(하중·명목)을 못 정한 쌍(src/citations/tier.ts decideTier의 needsLlm). llmJudged 행은 구 judge
 *                                잡(2026-09-24 은퇴)이 판정을 끝낸 이력이라 빠진다. 인용 흐름 뒤의 "중요도" 선택 카드
 *                                (load-citation.ts)와 /status의 "규칙 미판정 인용" 수(src/ops/status-data.ts)가 같이 쓴다 — 그래서
 *                                두 수가 같다. 거절(rejected)·승인(approved) 행은 status에서 걸러진다(거절해도 signals.needsLlm이
 *                                남는다 — 07-19 리뷰).
 *
 * tier.ts와 따로 두는 이유: tier.ts는 클라 컴포넌트(계보 카드·인용 칩)가 값 import하는 순수 모듈이라, drizzle 테이블(값)을 끌어오는
 * 이 술어를 거기 두면 클라 번들에 스키마가 실린다(stage.ts·entity-kind-tables.ts와 같은 분리 규율). 서버 전용.
 */
import { and, eq, sql } from "drizzle-orm";
import { citations } from "@/db/schema";

export const CITATION_AWAITING_USER = eq(citations.status, "pending");

export const CITATION_IMPORTANCE_OPTIONAL = and(
  eq(citations.status, "auto"),
  sql`(${citations.signals} -> 'needsLlm') = 'true'::jsonb`,
  sql`(${citations.signals} -> 'llmJudged') is distinct from 'true'::jsonb`,
);
