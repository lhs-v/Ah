/**
 * 수집 복구·메타 확인 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 repair 행).
 *
 * 순서·집합은 여정 큐(src/journey/queue.ts loadJourneyQueue — 대기 수 loadInboxCounts.repair와 같은 함수, 요청 안 cache), 카드
 * 재료는 여정 카드 로더(src/journey/card-data.ts loadJourneyCardsData — 논문 페이지·Home 정리 블록과 같은 투영).
 *
 * 앞 REPAIR_CARD_LIMIT장만 읽는다 — 근거: 카드 재료는 논문마다 저자·본문 첫 장·실패 잡을 읽는다. 여러 편 로더가 질의를
 * 묶어(편수와 무관하게 3방) N+1은 없지만, 대량 실패(수집기 장애 한 번에 수십~수백 편)일 때 본문 첫 장 전량을 한 요청에
 * 싣지 않도록 상한을 둔다. 무대는 결정마다 router.refresh()로 서버 목록을 다시 받으므로 처리하면 다음 편이 이어 들어온다.
 * 실측(스펙 §1): 평상시 0편 — 상한은 장애 때만 의미가 있다. 상한에 걸리면 화면이 "앞 N편 · 전체 M편"을 적는다(total).
 *
 * 옛 여정 큐 링크(?paper= · ?expand= — insights/paper-next-action.ts·논문 페이지 collapsed 카드)는 그 논문 카드를 맨 앞에 세운다(lead).
 * 그 논문이 덱에 없으면(처리 중은 큐가 세우지 않는다 — src/journey/queue.ts · 이미 끝남) leadMissing — page가 무대 위에 한 줄로
 * 알리고 논문 페이지로 잇는다(그 논문이 없는 덱에 말없이 떨어지지 않게).
 * 흡수 알림(absorbed_duplicate 미확인)·노트 대기는 판단이 아니라 수에 넣지 않는다 — 흐름 줄로만 싣는다.
 * 서재 밖 논문(대화에서 다뤘는데 S2가 arXiv에 없다고 확인한 논문 — 2026-11-24)도 같다: 카드가 아니라 카드 아래 회색 기록 목록(outside —
 * capture/ledger listOutsideCaptures, 대기 수 밖). 카드(UNRESOLVED_CAPTURE)와 목록(OUTSIDE_LIBRARY_CAPTURE)은 겹치지 않는다.
 */
import type { Db } from "@/db/client";
import { loadJourneyQueue, type JourneyQueue } from "@/journey/queue";
import { loadJourneyCardsData, type JourneyCardData } from "@/journey/card-data";
import {
  countUnresolvedCaptures, listOutsideCaptures, listUnresolvedCaptures, type OutsideCapture, type UnresolvedCapture,
} from "@/capture/ledger";

export const REPAIR_CARD_LIMIT = 20;

export type RepairItem = Exclude<JourneyCardData, { stage: "done" }>;

/** 대화 포착 unresolved 카드(2026-10-19 MCP 커넥터 포착 §4-3) — 논문 행이 아직 없다(arXiv ID를 못 얻었다). 여정 카드 뒤에 선다. */
export type CaptureRepairItem = { stage: "capture"; capture: UnresolvedCapture };
export type RepairDeckItem = RepairItem | CaptureRepairItem;

export type RepairDeck = {
  /** 여정 카드(큐 순서) → 대화 포착 unresolved 카드(먼저 들어온 순). 합쳐서 REPAIR_CARD_LIMIT장. */
  items: RepairDeckItem[];
  /** 대기 전체(= loadInboxCounts.repair — 여정 남은 논문 수 + unresolved 포착 수). items보다 크면 상한에 걸린 것. */
  total: number;
  absorbedNotices: JourneyQueue["absorbedNotices"];
  /** 노트 대기 수(진행 상황 — 판단 아님). */
  awaitingNotes: number;
  /** 서재 밖 논문(기록 — 판단 아님, 대기 수 밖). 가장 늦게 포착한 순. */
  outside: OutsideCapture[];
  /** ?paper=·?expand=가 가리킨 논문이 덱에 없다(처리 중 — 큐가 세우지 않는다 · 이미 끝남 · 없는 id). 무대 위 안내 한 줄의 재료. */
  leadMissing: boolean;
};

/** 큐 순서에서 lead를 맨 앞으로(큐에 없으면 그대로) — 순수. */
export function orderWithLead(ids: string[], lead: string | null): string[] {
  if (!lead || !ids.includes(lead)) return ids;
  return [lead, ...ids.filter((id) => id !== lead)];
}

export async function loadRepairDeck(db: Db, lead: string | null = null): Promise<RepairDeck> {
  const queue = await loadJourneyQueue(db);
  const ids = orderWithLead(queue.items.map((i) => i.paperId), lead).slice(0, REPAIR_CARD_LIMIT);
  const cards = await loadJourneyCardsData(db, ids);
  // 큐 계산과 카드 읽기 사이에 끝난 논문(done)은 뺀다 — 빈 카드를 세우지 않는다.
  const items = cards.filter((c): c is RepairItem => c.stage !== "done");
  const [captureTotal, captures, outside] = await Promise.all([
    countUnresolvedCaptures(db),
    listUnresolvedCaptures(db, REPAIR_CARD_LIMIT - items.length),
    listOutsideCaptures(db),
  ]);
  return {
    items: [...items, ...captures.map((capture): CaptureRepairItem => ({ stage: "capture", capture }))],
    leadMissing: lead != null && !items.some((it) => it.paper.id === lead),
    total: queue.remaining + captureTotal,
    absorbedNotices: queue.absorbedNotices,
    awaitingNotes: queue.awaitingNotes.length,
    outside,
  };
}
