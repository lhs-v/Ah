// 변경 소식(Events) 행 — paper_events(외부가 논문에 대해 알려온 것: 피인용 급증·문턱·게재)의 한 줄. /status(오른쪽 열, compact)와
// 드릴다운 /status/events(전폭)가 같은 부품을 쓴다(2026-10-19 한 화면 — entity-feed.tsx FeedLine과 같은 짝).
// 순수 렌더(서버·정적 렌더 테스트 공용) — 행은 페이지가 loadRecentEvents로 읽어 내려준다.

import Link from "next/link";
import type { RecentEvent } from "@/events/paper-events";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtRecent, fmtWhen } from "@/app/format-time";
import { FS_BADGE, READ_MEASURE_W } from "@/app/home/home-scale";
import { EmptyLine, EVENTS_DAYS, LINE_ROW, PREVIEW_ROWS, SectionHead, clip, compactTimeCell, timeCell } from "./entity-feed";

/**
 * "무엇" 칸 — 소식 제목은 생산 쪽이 "<논문 제목> — <무엇>"으로 만든다(예: "… — 피인용 1,000 돌파 (981→1,010)"). 논문 칸이 따로 서므로
 * 그 머리를 떼고 "무엇"만 남긴다. 머리가 논문 제목과 다르면(제목이 바뀐 뒤의 옛 소식 등) 원문 그대로 — 지어내지 않는다.
 */
export function eventWhat(e: Pick<RecentEvent, "title" | "paperTitle">): string {
  const head = `${e.paperTitle} — `;
  return e.title.startsWith(head) ? e.title.slice(head.length) : e.title;
}

/** 변경 소식 한 행 — 전폭: 언제(TIME_COL_W 한 줄 병기) · 무엇 · 논문(링크, 말줄임 READ_MEASURE_W 640). compact: 언제(상대) · 무엇 · 논문. */
export function EventLine(props: { e: RecentEvent; now: number; from: string; compact?: boolean }) {
  const { e, now, from, compact = false } = props;
  const when = fmtRecent(e.createdAt, now);
  const what = eventWhat(e);
  return (
    <div style={LINE_ROW}>
      {compact
        ? <span style={compactTimeCell} title={when.abs}>{when.text}</span>
        : <span style={timeCell}>{fmtWhen(e.createdAt, now)} · {fmtAbs(e.createdAt)}</span>}
      <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--text)", ...clip }} title={what}>{what}</span>
      <Link
        href={withFrom(`/papers/${e.paperId}`, from)}
        title={e.paperTitle}
        style={{ flex: compact ? "0 1 50%" : `0 1 ${READ_MEASURE_W}px`, minWidth: 0, color: "var(--link)", textDecoration: "none", ...clip }}
      >
        {e.paperTitle}
      </Link>
    </div>
  );
}

/** 드릴다운 /status/events의 표 — 열 머리(행과 같은 LINE_ROW·열 폭) + 전폭 행. 0건이면 "없음". */
export function EventsTable(props: { events: RecentEvent[]; now: number }) {
  const { events, now } = props;
  if (events.length === 0) return <EmptyLine />;
  return (
    <div>
      <div style={{ ...LINE_ROW, fontSize: FS_BADGE, color: "var(--muted)" }}>
        <span style={timeCell}>언제</span>
        <span style={{ flex: "1 1 auto", minWidth: 0 }}>무엇</span>
        <span style={{ flex: `0 1 ${READ_MEASURE_W}px`, minWidth: 0 }}>논문</span>
      </div>
      {events.map((e) => <EventLine key={e.id} e={e} now={now} from="/status/events" />)}
    </div>
  );
}

/** /status의 변경 소식 절 — 최근 PREVIEW_ROWS건(좁은 행) + "모두 보기 N →" /status/events. 0건이면 제목 + "없음". */
export function EventsSection(props: { events: RecentEvent[]; total: number; now: number }) {
  const { events, total, now } = props;
  return (
    <section>
      <SectionHead
        title="변경 소식 (Events)"
        about={`최근 ${EVENTS_DAYS}일 동안 외부가 논문에 대해 알려온 것(피인용 급증·문턱·게재) — 중복 흡수 알림은 인박스 몫이라 뺀다.`}
        more={{ href: "/status/events", n: total }}
      />
      {events.length === 0
        ? <EmptyLine />
        : <div>{events.slice(0, PREVIEW_ROWS).map((e) => <EventLine key={e.id} e={e} now={now} from="/status" compact />)}</div>}
    </section>
  );
}
