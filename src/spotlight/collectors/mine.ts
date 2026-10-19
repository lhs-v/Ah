/**
 * 수집기 — 내 기록 갈래(홈 스포트라이트 스펙 §3 mine 2행). 사람이 남긴 것을 다시 보여 준다:
 *   why_note   papers.why_note ∧ 아직 안 연 논문(방문 0회) — 열면 다음 회차에 나오지 않아 카드가 닫힌다.
 *   highlight  highlights 한 줄 = 한 장.
 *   captured_from_chat  대화에서 다룬 논문(./capture.ts — 2026-10-19, 목록 끝에 붙는다).
 * actor는 "system"이다 — filters의 actor=user 제거는 이력 행의 사람 변경("이미 아는 일") 몫이고, 이 갈래는 사람이 **다시 볼**
 * 재료라 빼면 갈래가 통째로 사라진다.
 * occurredAt = 사실의 시각(담은 날 papers.created_at · 밑줄 친 시각 highlights.created_at — R4) — 되돌아볼 창을 걸지 않는다:
 * 두 종류는 감쇠·만료가 없고(halfLifeDays null) 본 횟수 원복(14일·7일)은 점수 쪽 규칙이다. 그래서 카드를 닫는 길은
 * "여기서 더 내지 않음 → expireMissing"뿐이라, 조건이 풀린 것(연 논문·지운 메모·지운 하이라이트)은 내지 않는다.
 * 공백뿐인 메모·인용은 카드가 아니다(R41 — 따옴표만 남은 빈 카드).
 */
import { eq, isNotNull, isNull } from "drizzle-orm";
import { highlights, paperCaptures, papers } from "@/db/schema";
import { visitKey } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, type Collector } from "./ctx";
import { capturedFromChat } from "./capture";

/** 내 기록의 크기·확인 가치 — 스펙 §3 표 "1.0"(한 줄은 한 줄이다). */
const MINE_MAGNITUDE = 1;
const MINE_VERIFY = 1.0;
const UNTITLED = "(제목 인식 중)";

const whyNote: Collector = {
  name: "why_note",
  kinds: ["why_note"],
  async collect({ db, anchors, visits }) {
    const rows = await db.select({ id: papers.id, title: papers.title, note: papers.whyNote, createdAt: papers.createdAt })
      .from(papers).where(isNotNull(papers.whyNote));
    // 대화 포착 논문(원장에 살아 있는 행)은 포착 카드(./capture.ts)가 그 이유를 들고 있다 — 같은 갈래에 두 장이 서지 않게 여기서는 뺀다
    // (2026-10-19 구현 리뷰 우려 1: 포착 9편 모두 why_note가 있어 둘 다 active였다). 되돌린 포착은 원장 행이 undone이라 메모 카드로 돌아온다.
    const captured = new Set(
      (await db.select({ paperId: paperCaptures.paperId }).from(paperCaptures)
        .where(isNull(paperCaptures.undoneAt))).map((r) => r.paperId).filter((id): id is string => id != null),
    );
    const out: CardDraft[] = [];
    for (const r of rows) {
      const note = (r.note ?? "").trim();
      if (note === "") continue; // R41
      if (captured.has(r.id)) continue; // 포착 카드 몫
      if ((visits.get(visitKey("paper", r.id)) ?? 0) > 0) continue; // 연 논문 — 메모가 할 일을 했다
      out.push({
        key: `why_note:${r.id}`, kind: "why_note", subjectKind: "paper", subjectId: r.id,
        payload: { title: r.title ?? UNTITLED, note, addedAt: r.createdAt.toISOString() },
        href: hrefOf.paper(r.id), anchorKey: anchorKeyOf(anchors, [r.id]), occurredAt: r.createdAt,
        magnitudeRaw: MINE_MAGNITUDE, verify: MINE_VERIFY, paperIds: [r.id], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

const highlight: Collector = {
  name: "highlight",
  kinds: ["highlight"],
  async collect({ db, anchors }) {
    const rows = await db.select({
      id: highlights.id, paperId: highlights.paperId, text: highlights.selectedText, createdAt: highlights.createdAt, title: papers.title,
    }).from(highlights).innerJoin(papers, eq(papers.id, highlights.paperId));
    const out: CardDraft[] = [];
    for (const r of rows) {
      const quote = r.text.trim();
      if (quote === "") continue; // R41
      out.push({
        key: `highlight:${r.id}`, kind: "highlight", subjectKind: "paper", subjectId: r.paperId,
        payload: { title: r.title ?? UNTITLED, quote, at: r.createdAt.toISOString() },
        href: hrefOf.paper(r.paperId), anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt,
        magnitudeRaw: MINE_MAGNITUDE, verify: MINE_VERIFY, paperIds: [r.paperId], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

// 대화 포착(captured_from_chat — 2026-10-19 사용자 결정으로 서재가 바뀜에서 옮겨 왔다)은 원천이 C의 포착 원장이라 제 파일(./capture.ts)에
// 살고, 갈래 목록에는 끝에 붙는다(종류 표 순서).
export const MINE_COLLECTORS: Collector[] = [whyNote, highlight, capturedFromChat];
