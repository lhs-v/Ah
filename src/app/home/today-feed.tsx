/**
 * 오늘의 관측 피드(스펙 §3.3) — 서버 컴포넌트(표시) + 병합 규칙(순수) + 로더.
 *
 * 이번 사이클의 계약은 **시간순 상한 5** 하나다. 순위(종류 가중 × 지수 감쇠 × 관련도)·종류 비율은
 * 스펙 §5 이월이라 여기서 지어내지 않는다 — 근거 없는 가중치는 "왜 이게 위에 있나"에 답할 수 없고,
 * 답할 수 없는 정렬은 블랙박스다(§0). 시간순은 적어도 스스로를 설명한다.
 *
 * 하단 "최근 2주 변경 소식 N건 →" 한 줄을 이 블록이 대신한다(§3.3 말미): 건수만 말하고 내용은
 * 다른 페이지에 있던 신호를, 읽을 수 있는 카드 다섯 장으로 바꾼다.
 */
import { cmpStr } from "@/lib/cmp";
import Link from "next/link";
import { desc, eq, gte } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, paperNotes } from "@/db/schema";
import { loadRecentEvents, type PaperEventKind, type RecentEvent } from "@/events/paper-events";
import { getNoteSummary, type NoteSections } from "@/notes/types";
import { withFrom } from "@/app/nav-back";
import { FS, FS_BADGE, GAP, FEED_MAX } from "./home-scale";

/** 최근 노트 한 건 — 로더가 만들고 mergeFeed가 읽는 중간 형태(DB 행 그대로가 아니다). */
export type FeedNote = { paperId: string; paperTitle: string; createdAt: Date; summary: string | null };

export type FeedItem = {
  key: string;
  kind: "news" | "note";
  badge: string;
  title: string;
  line: string;
  href: string;
  at: Date;
};

/** 종류 배지 — 어휘는 여기 한 벌. 소식 3종은 paper_events의 kind 그대로다. */
const BADGE: Record<PaperEventKind | "note", string> = {
  venue_change: "출처 변경",
  citation_surge: "인용 급증",
  rank_change: "순위 변동",
  citation_milestone: "기록 갱신",
  note: "정리 노트",
};

/** 소식 창 14일 · 노트 창 7일(§3.3). 소식을 더 길게 보는 이유는 방출이 수확 잡(7~14일 주기)에 묶여 드물어서다. */
const NEWS_DAYS = 14;
const NOTE_DAYS = 7;
/** 병합 전 원재료 상한 — 상한 5의 두 배를 각자 가져와야 한쪽이 최신을 독식해도 섞인다. */
const RAW_LIMIT = FEED_MAX * 2;

/**
 * 요약(`NoteSummary.md`)의 첫 문장. 노트 요약은 여러 줄 markdown이라 그대로 실으면 카드가 문단이
 * 된다 — 카드 한 줄의 몫은 "무슨 논문인가"까지다. 머리표(#·-·>)를 떼고 첫 문장 부호에서 끊는다.
 */
export function noteFirstSentence(md: string | null): string {
  if (!md) return "";
  const firstLine = md
    .split("\n")
    // 머리글(`## 요약`)은 본문이 아니라 이름표다 — 카드에 "요약"만 실리면 아무 말도 안 한 것이다.
    // 목록 표시(-, *, >)는 그 줄이 본문이라 표시만 떼고 쓴다.
    .filter((l) => !/^\s*#{1,6}\s/.test(l))
    .map((l) => l.replace(/^\s*(?:[>*+-]\s*)+/, "").trim())
    .find((l) => l !== "");
  if (!firstLine) return "";
  const cut = /^(.*?[.!?])(?:\s|$)/.exec(firstLine);
  const sentence = (cut ? cut[1] : firstLine).trim();
  return sentence.length > 120 ? `${sentence.slice(0, 119)}…` : sentence;
}

/** 두 종류를 시간 내림차순으로 섞고 max에서 끊는다. 동시각은 key 오름차순(결정적 정렬). */
export function mergeFeed(events: RecentEvent[], notes: FeedNote[], max: number): FeedItem[] {
  const items: FeedItem[] = [
    ...events.map((e) => ({
      key: `news-${e.id}`,
      kind: "news" as const,
      badge: BADGE[e.kind] ?? "변경",
      title: e.paperTitle,
      line: e.title,
      href: withFrom(`/papers/${e.paperId}`, "/"),
      at: e.createdAt,
    })),
    ...notes.map((n) => ({
      key: `note-${n.paperId}`,
      kind: "note" as const,
      badge: BADGE.note,
      title: n.paperTitle,
      line: noteFirstSentence(n.summary),
      href: withFrom(`/papers/${n.paperId}`, "/"),
      at: n.createdAt,
    })),
  ];
  items.sort((a, b) => b.at.getTime() - a.at.getTime() || cmpStr(a.key, b.key));
  return items.slice(0, max);
}

/** 피드 재료 — 최근 14일 소식 + 최근 7일 노트. 병합·상한은 mergeFeed가 한다. */
export async function loadFeedItems(db: Db, now: Date = new Date()): Promise<FeedItem[]> {
  const events = await loadRecentEvents(db, NEWS_DAYS, RAW_LIMIT);
  const since = new Date(now.getTime() - NOTE_DAYS * 86_400_000);
  const noteRows = await db
    .select({
      paperId: paperNotes.paperId,
      sections: paperNotes.sections,
      createdAt: paperNotes.createdAt,
      title: papers.title,
    })
    .from(paperNotes)
    .innerJoin(papers, eq(papers.id, paperNotes.paperId))
    .where(gte(paperNotes.createdAt, since))
    .orderBy(desc(paperNotes.createdAt))
    .limit(RAW_LIMIT);
  const notes: FeedNote[] = noteRows.map((r) => ({
    paperId: r.paperId,
    paperTitle: r.title ?? "(제목 인식 중)",
    createdAt: r.createdAt,
    summary: getNoteSummary(r.sections as NoteSections)?.md ?? null,
  }));
  return mergeFeed(events, notes, FEED_MAX);
}

export default function TodayFeed({ items }: { items: FeedItem[] }) {
  if (items.length === 0) return null; // 빈 틀은 정보가 없다(회수 인용·다음 읽기와 같은 판단)

  return (
    // 카드 사이는 **요소 간격**(8px)이다 — 피드는 한 블록이고 카드는 그 안의 요소다(1:3:4 §2).
    // 배지+제목+한 줄(4px 내부 간격)에 이 8이 붙어 카드 한 장이 표 값 ≈72px로 선다.
    <section style={{ minWidth: 0 }}>
      <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: GAP.inner }}>
        {items.map((it) => (
          <li key={it.key} style={{ display: "flex", flexDirection: "column", gap: GAP.inner / 2, minWidth: 0 }}>
            <span style={{ fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
              {it.badge}
            </span>
            <Link
              href={it.href}
              title={it.title}
              style={{
                fontSize: FS[0], fontWeight: 600, color: "var(--text)", textDecoration: "none",
                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0,
              }}
            >
              {it.title}
            </Link>
            {it.line !== "" && (
              <span style={{ fontSize: FS[0], color: "var(--muted)", lineHeight: 1.5 }}>{it.line}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
