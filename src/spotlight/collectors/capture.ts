/**
 * 수집기 — 대화에서 들어온 논문(captured_from_chat, 2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4-6·§5). 내 기록 갈래
 * (같은 날 사용자 결정 — 사용자가 직접 올린 것이 아니라 대화에서 관심을 보인 기록이라 서재의 변화와 따로 점수를 매긴다).
 * 원천은 포착 원장 paper_captures: 최근 CAPTURE_LOOKBACK_DAYS일 ∧ 논문에 이어진 행(paper_id 있음) ∧ 되돌리지 않은 행(undone_at null).
 * **논문당 한 장**: 재료는 그 논문의 최신 행(이유·출처·시각·원장 id)과 창 안의 포착 횟수. occurredAt = 최신 포착 시각 — 다시 다루면
 * 카드가 다시 신선해진다. 되돌린 논문은 원장 행이 전부 undone_at을 가져(되돌린 뒤의 재포착도 되돌려진 채로 태어난다 —
 * src/capture/capture.ts) 여기서 빠진다.
 *
 * 포착 고유 요인(공통 요인 종류 × 크기 × 희소 × 거리 × 확인 위에 — 기존 훅 magnitudeRaw·demote·payload만 쓴다):
 *   재포착 횟수   magnitudeRaw = 창 안 포착 횟수 — 같은 논문을 대화에서 다시 다룰수록 크다(관심의 반복).
 *   준비도        정리 노트가 아직 없으면(paper_notes 행 없음 ∨ 논문 status ≠ ready) demote CAPTURE_NOT_READY_DEMOTE · noteReady false,
 *                 있으면 낮춤 없음 · noteReady true. 읽을 수 있게 된 순간이 사용자에게 의미 있는 변화라, 준비 여부를 키에 넣어
 *                 (capturedFromChatCardKey) 준비되면 **새 카드**로 뜬다 — 옛 pending 카드는 이 회차에 나오지 않아 expireMissing이 닫는다.
 *                 서지만 있는 논문(공개 PDF를 얻지 못해 본문이 없다 — 2026-11-25 src/papers/no-pdf.ts)은 노트를 기다리지 않는다: bibliographyOnly를 싣고
 *                 근거 줄이 "노트 처리 중" 대신 그 이름을 말한다(낮춤은 같다 — 읽을 본문이 없다). PDF를 올리면 노트가 생겨 새 카드가 된다.
 *   열어 보면 닫힘 논문 방문(entity_visits — 거리 요인과 같은 ctx.visits)이 1 이상이면 초안을 내지 않는다(mine.ts why_note와 같은
 *                 규율 "열면 다음 회차에 닫힌다" — 카드가 할 일을 했다).
 * actor "llm"(대화의 Claude가 넣었다 — filters가 빼는 것은 user뿐), 자동 표지는 kinds.ts가 끈다.
 * 제목은 papers.title — 막 들어와 아직 메타가 없으면 ref 원문(arXiv ID·제목)을 쓴다("제목 인식 중"보다 무엇이 들어왔는지 말한다).
 */
import { and, asc, eq, gte, isNull } from "drizzle-orm";
import { paperCaptures, paperNotes, papers } from "@/db/schema";
import { capturedFromChatCardKey, visitKey } from "@/spotlight/kinds";
import { isBibliographyOnly } from "@/papers/no-pdf";
import type { CardDraft } from "@/spotlight/types";
import { DAY_MS, anchorKeyOf, hrefOf, type Collector } from "./ctx";

/** 되돌아볼 창(일) — 브리프 "최근 30일 원장". 내 기록 갈래 반감기(7일)의 만료 문턱(≈39일)보다 짧아 창이 먼저 닫는다. */
export const CAPTURE_LOOKBACK_DAYS = 30;
/** 정리 노트가 아직 없는 포착의 낮춤 배수(2026-10-19 사용자 결정) — 읽을 것이 없는 동안은 자리를 덜 차지하고, 준비되면 새 카드로 1.0이 된다. */
export const CAPTURE_NOT_READY_DEMOTE = 0.6;
/** 확인 가치 — 원장에 확신 재료가 없다(호출 측 판단) → 중립. */
const CAPTURE_VERIFY = 1.0;

export const capturedFromChat: Collector = {
  name: "captured_from_chat",
  kinds: ["captured_from_chat"],
  async collect({ db, now, anchors, visits }) {
    const since = new Date(now.getTime() - CAPTURE_LOOKBACK_DAYS * DAY_MS);
    const rows = await db.select({
      id: paperCaptures.id, paperId: papers.id, refRaw: paperCaptures.refRaw, why: paperCaptures.why,
      surface: paperCaptures.surface, capturedAt: paperCaptures.capturedAt, title: papers.title,
      status: papers.status, notePaperId: paperNotes.paperId, pdfPath: papers.pdfPath, noPdfReason: papers.noPdfReason,
    }).from(paperCaptures)
      .innerJoin(papers, eq(papers.id, paperCaptures.paperId))
      .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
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
      if ((visits.get(visitKey("paper", paperId)) ?? 0) > 0) continue; // 연 논문 — 카드가 할 일을 했다
      const noteReady = latest.notePaperId != null && latest.status === "ready";
      const bibliographyOnly = !noteReady && isBibliographyOnly(latest);
      out.push({
        key: capturedFromChatCardKey(paperId, noteReady), kind: "captured_from_chat", subjectKind: "paper", subjectId: paperId,
        payload: {
          title: latest.title ?? latest.refRaw, why: latest.why, surface: latest.surface ?? null,
          capturedAt: latest.capturedAt.toISOString(), captures: count, captureId: latest.id, noteReady,
          ...(bibliographyOnly ? { bibliographyOnly: true } : {}),
        },
        href: hrefOf.paper(paperId), anchorKey: anchorKeyOf(anchors, [paperId]), occurredAt: latest.capturedAt,
        magnitudeRaw: count, verify: CAPTURE_VERIFY, paperIds: [paperId], actor: "llm", subjectAlive: true,
        ...(noteReady ? {} : { demote: CAPTURE_NOT_READY_DEMOTE }),
      });
    }
    return out;
  },
};
