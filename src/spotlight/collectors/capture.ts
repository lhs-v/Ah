/**
 * 수집기 — 대화에서 들어온 논문(captured_from_chat, 2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4-6·§5). 서재가 바뀜 갈래.
 * 원천은 포착 원장 paper_captures: 최근 CAPTURE_LOOKBACK_DAYS일 ∧ 논문에 이어진 행(paper_id 있음) ∧ 되돌리지 않은 행(undone_at null).
 * **논문당 한 장**(키 capturedFromChatCardKey — 되돌리기가 같은 키로 바로 닫는다): 재료는 그 논문의 최신 행(이유·출처·시각·원장 id)과
 * 창 안의 포착 횟수(관심의 반복 = 크기). occurredAt = 최신 포착 시각 — 다시 다루면 카드가 다시 신선해진다.
 * 되돌린 논문은 원장 행이 전부 undone_at을 가져(되돌린 뒤의 재포착도 되돌려진 채로 태어난다 — src/capture/capture.ts) 여기서 빠진다.
 * actor "llm"(대화의 Claude가 넣었다 — filters가 빼는 것은 user뿐), 자동 표지는 kinds.ts가 끈다.
 * 제목은 papers.title — 막 들어와 아직 메타가 없으면 ref 원문(arXiv ID·제목)을 쓴다("제목 인식 중"보다 무엇이 들어왔는지 말한다).
 */
import { and, asc, eq, gte, isNull } from "drizzle-orm";
import { paperCaptures, papers } from "@/db/schema";
import { capturedFromChatCardKey } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { DAY_MS, anchorKeyOf, hrefOf, type Collector } from "./ctx";

/** 되돌아볼 창(일) — 브리프 "최근 30일 원장". 서재 갈래 반감기(5일)의 만료 문턱(≈28일)과 거의 같다. */
export const CAPTURE_LOOKBACK_DAYS = 30;
/** 확인 가치 — 원장에 확신 재료가 없다(호출 측 판단) → 중립. */
const CAPTURE_VERIFY = 1.0;

export const capturedFromChat: Collector = {
  name: "captured_from_chat",
  kinds: ["captured_from_chat"],
  async collect({ db, now, anchors }) {
    const since = new Date(now.getTime() - CAPTURE_LOOKBACK_DAYS * DAY_MS);
    const rows = await db.select({
      id: paperCaptures.id, paperId: papers.id, refRaw: paperCaptures.refRaw, why: paperCaptures.why,
      surface: paperCaptures.surface, capturedAt: paperCaptures.capturedAt, title: papers.title,
    }).from(paperCaptures)
      .innerJoin(papers, eq(papers.id, paperCaptures.paperId))
      .where(and(isNull(paperCaptures.undoneAt), gte(paperCaptures.capturedAt, since)))
      .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id));
    // 논문별로 접는다 — 시각 오름차순이라 마지막 행이 최신이다.
    const byPaper = new Map<string, { latest: (typeof rows)[number]; count: number }>();
    for (const r of rows) {
      const cur = byPaper.get(r.paperId);
      byPaper.set(r.paperId, { latest: r, count: (cur?.count ?? 0) + 1 });
    }
    const out: CardDraft[] = [];
    for (const [paperId, { latest, count }] of byPaper) {
      out.push({
        key: capturedFromChatCardKey(paperId), kind: "captured_from_chat", subjectKind: "paper", subjectId: paperId,
        payload: {
          title: latest.title ?? latest.refRaw, why: latest.why, surface: latest.surface ?? null,
          capturedAt: latest.capturedAt.toISOString(), captures: count, captureId: latest.id,
        },
        href: hrefOf.paper(paperId), anchorKey: anchorKeyOf(anchors, [paperId]), occurredAt: latest.capturedAt,
        magnitudeRaw: count, verify: CAPTURE_VERIFY, paperIds: [paperId], actor: "llm", subjectAlive: true,
      });
    }
    return out;
  },
};
