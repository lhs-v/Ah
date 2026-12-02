"use client";

/**
 * /status 변경 소식·페이지 갱신 줄(2026-11-26) — 재료(change-groups.ts — 서버가 묶고 문구·링크·시각을 문자열로 만든다)를 받아 그린다.
 * /status 미리보기와 드릴다운(/status/events·/status/feed)이 같은 부품이다. 사용자 "변경 소식 모두 보기·페이지 갱신 모두 보기가 버벅이거나
 * 안 들어가지고 · 들어가서 봐도 무엇이 잘려보여, 논문 보다 무엇이 중요하지 않을까?".
 *
 * 자리마다 근거(지도 UX 스펙 §15의 표와 같은 방식 — 홈 비율 설계 §2 견주기(표) 행에 기록):
 *   - 첫 자리 = 무엇이 바뀌었나, 자르지 않고 접는다 — NN/g "F-Shaped Pattern"(줄의 왼쪽 첫 낱말만 훑는다) · 옛 줄은 460에서 무엇이 69px(253 필요)였다.
 *   - 논문·때는 덧말 — 먼저 줄어든다(논문 한 줄 말줄임) · GitHub 알림함(제목이 주, 저장소·때는 곁) · Material 3 목록(좁으면 두 줄: 머리 + 곁글).
 *   - 같은 대상의 되풀이는 한 줄 + 펼침 — Linear 인박스(이슈마다 한 줄, 최신 활동) · Shneiderman "overview first, zoom and filter, then details on demand"
 *     (종류별 수 = 개요 · 칩 = 거르기 · 지난 소식·사유 = 자세히).
 *   - 링크는 미리 받지 않는다(RowLink — 목록 줄 링크의 한 규칙) — 옛 드릴다운은 끝까지 넘기면 논문 미리 받기가 320건이었다. 누를 때만 받는다.
 * 폭은 칸으로 가른다(globals.css .cl-* 컨테이너 질의 — /status 오른쪽 열은 1440에서도 좁다): 760 이상이면 한 줄 표, 아래면 두 줄.
 */
import { useState } from "react";
import RowLink from "@/app/row-link";
import type { EventGroup, FeedGroup, KindCount } from "./change-groups";

function Empty() {
  return <div className="cl-empty">없음</div>;
}

/** 변경 소식 줄들 — counts가 있으면(드릴다운) 종류 거르기 칩. 미리보기는 칩 없이 줄만. */
export function EventRows(props: { groups: EventGroup[]; counts?: KindCount[]; total?: number }) {
  const { groups, counts, total } = props;
  const [kind, setKind] = useState<string | null>(null);
  const shown = kind == null ? groups : groups.filter((g) => g.kind === kind);
  return (
    <div className="cl-list">
      {counts && counts.length > 1 && (
        <div className="cl-filter" role="group" aria-label="종류로 거르기">
          <button type="button" aria-pressed={kind == null} onClick={() => setKind(null)}>전체 {total}</button>
          {counts.map((c) => (
            <button key={c.kind} type="button" aria-pressed={kind === c.kind} onClick={() => setKind(c.kind)}>{c.label} {c.n}</button>
          ))}
        </div>
      )}
      {shown.length === 0 ? <Empty /> : shown.map((g) => <EventRow key={g.key} g={g} />)}
    </div>
  );
}

function EventRow({ g }: { g: EventGroup }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="cl-row" data-row="event">
      <div className="cl-what">
        <span className="cl-kind">{g.kindLabel}</span>
        {g.latest.what}
        {g.older.length > 0 && (
          <button type="button" className="cl-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "접기" : `지난 소식 ${g.older.length}`}
          </button>
        )}
      </div>
      <div className="cl-meta">
        <RowLink className="cl-link" href={g.paperHref} title={g.paperTitle}>{g.paperTitle}</RowLink>
        <span className="cl-when">{g.latest.when} · {g.latest.abs}</span>
      </div>
      {open && (
        <ul className="cl-older">
          {g.older.map((o) => (
            <li key={o.id}><span className="cl-when">{o.when} · {o.abs}</span> {o.what}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 페이지 갱신 줄들 — 한 페이지를 한 번에 고친 절들이 한 줄(이름 · 행위별 수 / 고친 절 · 근거 논문 · 때), 절마다의 사유는 펼침. */
export function FeedRows(props: { groups: FeedGroup[] }) {
  const { groups } = props;
  return <div className="cl-list">{groups.length === 0 ? <Empty /> : groups.map((g) => <FeedRow key={g.key} g={g} />)}</div>;
}

function FeedRow({ g }: { g: FeedGroup }) {
  const [open, setOpen] = useState(false);
  const reasons = g.items.filter((i) => i.reason != null);
  return (
    <div className="cl-row" data-row="feed">
      <div className="cl-what">
        <RowLink className="cl-name" href={g.href}>{g.name}</RowLink>
        <span className="cl-sum">{g.summary}</span>
        <span className="cl-secs">{g.sections.join(", ")}</span>
        {reasons.length > 0 && (
          <button type="button" className="cl-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {open ? "접기" : "사유"}
          </button>
        )}
      </div>
      <div className="cl-meta">
        <span className="cl-src" title={g.sources.join(" · ")}>{g.sources.length > 0 ? `근거 ${g.sources.join(" · ")}` : ""}</span>
        <span className="cl-when">{g.when} · {g.abs}</span>
      </div>
      {open && (
        <ul className="cl-older">
          {reasons.map((it, i) => (
            <li key={i}><span className="cl-sec">{it.section}</span> {it.action} — {it.reason}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
