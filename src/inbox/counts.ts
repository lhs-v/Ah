/**
 * 인박스 남은 수(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §0 H8 · §2 "대기 술어") — 여섯 흐름의 대기 술어 **한 벌**.
 *
 * 내비 뱃지(layout)·홈 판단 대기·/status 대기열·인박스 레일이 이것만 읽는다(구 loadOpsQueueCounts를 대체 — 그것은
 * 인용·여정·출처·개념 넷만 셌고 뱃지는 출처를 뺐으며, 저자·표기는 어디에도 없었다).
 *
 *   repair   loadJourneyQueue.remaining(여정에 남은 **논문 수** — 카드 수가 아니다, §6.1) + 대화 포착 unresolved ref 수
 *            (capture/ledger countUnresolvedCaptures — arXiv ID를 넣거나 무시해야 끝나는 일, 2026-10-19 MCP 커넥터 포착 §4-3). 서재 밖 논문
 *            (S2가 알아봤는데 arXiv 판이 없는 ref — 2026-11-24)은 세지 않는다: 할 일이 아니라 기록이다(같은 술어 UNRESOLVED_CAPTURE가 뺀다 —
 *            수집 복구의 회색 목록만 보인다)
 *   author   신원: authors.identity_verdict = 'ambiguous' ∧ identity_checked_at IS NOT NULL(재검증 대기는 검증기 차례) —
 *            identity-guards AMBIGUOUS_AWAITING_USER 한 벌(카드 로더 load-author.ts와 같은 상수)
 *            + 지금 소속: 검증기가 출처로 확인하지 못해 사람 차례인 저자 — verify/author/affiliation-review AFFILIATION_AWAITING_USER 한 벌
 *            (카드 로더와 같은 상수 · 신원 술어와 겹치지 않는다 — 모호한 저자는 소속 카드가 아니다). 한 방(두 술어의 OR)으로 센다.
 *            + 같은 사람일 수 있는 두 저자: author_merge_candidates 중 사람 차례 — authors/pair-awaiting PAIR_AWAITING_USER 한 벌(카드 로더와
 *            같은 상수 — 저자 스펙 §17.4). 저자 행이 아니라 쌍을 센다(카드 하나 = 쌍 하나).
 *            세 술어 모두 사람에게 물을 만한 저자만 센다(2026-11-24 — 팀 보고서(저자 30명 이상)를 뺀 서재 논문 3편 이상, 쌍은 두 쪽 합 ·
 *            src/authors/worth-asking.ts 한 벌). 빠진 것은 /status 한 줄(status-data)이 센다 — 기계 선별은 그대로다.
 *   alias    institution_aliases: institution_id IS NULL ∧ source = 'pending' ∧ verify_attempts ≥ INSTITUTION_VERIFY_MAX_ATTEMPTS
 *            (자동 처리가 포기한 것만 — 아직 시도 중인 pending은 기계 몫이고 "기관 아님" 판정은 끝난 일이다, H6) —
 *            verify/institution/select aliasesAwaitingUser 한 벌(카드 로더 load-alias.ts와 같은 함수 — 쓰이지 않는 옛 표기 제외)
 *   citation pending 중 사람 차례 — verify.citation 잡이 켜져 있으면 LLM이 끝내지 못한 것(unsure·시도 소진·사람이 LLM을 뒤집음)만,
 *            꺼져 있으면 pending 전부(스펙 §7). "중요도" 선택 카드는 세지 않는다 — citations/awaiting citationAwaitingUser 한 벌
 *            (카드 로더 load-citation.ts와 같은 술어 · 켜짐 판정 loadCitationJobOn)
 *   venue    loadVenueGap(db).awaitingUser — 출처 미연결 후보 중 사람 차례(verify.venue 잡이 켜져 있으면 LLM이 끝내지 못한 것(답함·시도
 *            소진·사람이 LLM 지정을 뒤집음)만, 꺼져 있으면 후보 전부 — 스펙 §7). 출처 확정 덱과 **같은 함수**(mapStatus=active 포함 ·
 *            술어는 ops/venue-awaiting venueAwaitingUser 한 벌). 출처가 없는 논문은 세지 않는다(H6)
 *   concept  listProposals 길이 — 개념 제안 화면과 같은 셈(묵은 제안 여과까지)
 *
 * 비용: count 2방(+ 인용 잡 켜짐 job_policy 1행) + 사람 차례 표기 1방(대기가 있으면 등장 셈 — occurrences.ts) + 여정 큐 1방(요청 단위 cache — 홈의 loadHomeData와 나눠 쓴다) + 정본 미연결·active 행 1방(+ 출처 잡 켜짐 job_policy 1행) + 제안 2방.
 * layout이 매 요청 부르므로 요청당 1회로 묶는다(React cache — 감사 G-3 규율).
 */
import { cache } from "react";
import { count, or } from "drizzle-orm";
import { AMBIGUOUS_AWAITING_USER } from "@/verify/author/identity-guards";
import { AFFILIATION_AWAITING_USER } from "@/verify/author/affiliation-review";
import { PAIR_AWAITING_USER } from "@/authors/pair-awaiting";
import { aliasesAwaitingUser } from "@/verify/institution/select";
import { citationAwaitingUser, loadCitationJobOn } from "@/citations/awaiting";
import type { Db } from "@/db/client";
import { authorMergeCandidates, authors, citations } from "@/db/schema";
import { loadJourneyQueue } from "@/journey/queue";
import { countUnresolvedCaptures } from "@/capture/ledger";
import { loadVenueGap } from "@/ops/venue-confirm";
import { STREAM_KEYS, type StreamKey } from "./streams";

export type InboxCounts = Record<StreamKey, number>;

export const loadInboxCounts = cache(async function loadInboxCounts(db: Db): Promise<InboxCounts> {
  // 여섯 질의는 서로 독립이라 한꺼번에 띄운다(layout이 매 요청 기다리는 시간 = 가장 느린 하나).
  const [journey, captures, [author], [authorPair], [alias], [citation], venueGap, proposals] = await Promise.all([
    loadJourneyQueue(db),
    countUnresolvedCaptures(db),
    db.select({ n: count() }).from(authors).where(or(AMBIGUOUS_AWAITING_USER, AFFILIATION_AWAITING_USER)),
    db.select({ n: count() }).from(authorMergeCandidates).where(PAIR_AWAITING_USER),
    aliasesAwaitingUser(db).then((rows) => [{ n: rows.length }]),
    loadCitationJobOn(db).then((on) => db.select({ n: count() }).from(citations).where(citationAwaitingUser(on))),
    loadVenueGap(db),
    // 동적 import — curate/proposals는 적용 경로(mergeMethod·앵커 이동)까지 싣는다. layout이 매 요청 이 함수를 부르므로
    // 그 그래프를 모든 페이지 모듈 그래프에 얹지 않는다(status-data loadStatusData의 jobs/view 동적 import와 같은 이유).
    import("@/curate/proposals").then(({ listProposals }) => listProposals(db)),
  ]);
  return {
    repair: journey.remaining + captures,
    author: Number(author?.n ?? 0) + Number(authorPair?.n ?? 0),
    alias: Number(alias?.n ?? 0),
    citation: Number(citation?.n ?? 0),
    venue: venueGap.awaitingUser.length,
    concept: proposals.length,
  };
});

/** 여섯 흐름의 합 = 내비 뱃지(스펙 H8 — 흐름을 빼고 더하지 않는다). 순수. */
export function inboxTotal(c: InboxCounts): number {
  return STREAM_KEYS.reduce((sum, k) => sum + c[k], 0);
}
