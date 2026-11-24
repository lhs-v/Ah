/**
 * 관측 일지 두루마리(세로, 최신이 위 — 시안 B를 정식으로). 세션 하나 = <details> 한 행:
 *   날짜 · 종류 글리프 · 질문(이유 전문은 title) + 수 줄 · 별 한 줄(앵커 순 → 들어온 순) · 끝에 따로 묶은 "다시 본 n"(속 빈 점선 원).
 *   행 아래 계보 줄(실을 글로): "↑ <앞 세션> 에서 자람 · 인용 n · 다시 본 별 n" — 시안의 왼쪽 여백 곡선은 없앴다(시안 우려 4: 행이
 *   많아지면 곡선끼리 엉켜 어느 행에서 어느 행인지 안 읽힌다).
 * 7일 넘는 공백은 행 사이 "… N일 비어 있음" 한 줄. 라벨 클릭 = ?open=sN#sN로 그 행을 펼친다(요약 줄 빈 곳 클릭은 <details> 기본 동작).
 * 서버 렌더만(클라 JS 없음) — 호버는 title·CSS.
 */
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import type { Journal, Session } from "@/journal/sessions";
import { fmtAbs, fmtDate } from "@/app/format-time";
import { withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import { OUTSIDE_LIBRARY_ANCHOR } from "@/app/inbox/outside-words";
import { DOT_D, FS, FS_BADGE, GAP, LIST_ROW_H } from "@/app/home/home-scale";
import {
  DATE_W, FOLD_DAYS, GLYPH_W, Icon, JOURNAL_PATH, KIND_GLYPH, KIND_NAME, LABEL_W, RevisitMark, STAR_GAP, STAR_LINE_H, STAR_R,
  StarMark, dayDiff, labelTitle, lineageOf, openHref, slotOf, starHref, tallyLine,
} from "./journal-ui";

const MUTED = { color: "var(--muted)" } as const;
/** 질문 칸 왼쪽 끝 — 계보 줄·펼침 본문이 여기서 시작한다(날짜 + 글리프 + 칸 사이 둘). */
const BODY_INDENT = DATE_W + GLYPH_W + GAP.inner * 2;
const repairHref = withFrom(inboxHref("repair"), JOURNAL_PATH);
/** 서재 밖 논문 목록(인박스 수집 복구 카드 아래 회색 기록 — src/app/inbox/outside-library.tsx의 자리 id). */
const outsideHref = `${repairHref}#${OUTSIDE_LIBRARY_ANCHOR}`;
/** 서재 밖 논문의 설명(세션 줄 title · 펼침 본문) — 기관 스펙 §17.1 용어집. */
const OUTSIDE_TITLE = "대화에서 다뤘지만 arXiv에 없는 논문(Semantic Scholar 확인) — 서재는 arXiv 논문만 들인다. 대화 기록은 남는다";
/** 세션 행 → 지도(일지 2묶음): /graph?session=sN — 지도가 이 질문을 고정(별자리·관측 기록 줄)한 채로 연다(journal-lens 같은 slot). */
const mapHref = (slot: string) => withFrom(`/graph?session=${slot}`, JOURNAL_PATH);

type Ctx = {
  anchorName: Map<string, string>;
  lane: Map<string, number>;
  slotById: Map<string, string>;
  labelById: Map<string, string>;
};

const anchorKey = (id: string | null) => id ?? "residual";

/** 별 칸 하나 — 지름 DOT_D의 SVG(호버 테두리는 overflow로 넘친다). 칸 사이 STAR_GAP → 피치 16. */
function Cell({ children }: { children: ReactNode }) {
  return (
    <svg width={DOT_D} height={DOT_D} viewBox={`${-STAR_R} ${-STAR_R} ${DOT_D} ${DOT_D}`} overflow="visible" style={{ display: "block" }} aria-hidden>
      {children}
    </svg>
  );
}

function StarLine({ s, ctx }: { s: Session; ctx: Ctx }) {
  // 별은 앵커 순(범례 순)으로 모으고 같은 앵커 안에서는 들어온 순 — 들어온 순 그대로면 색이 섞여 "한쪽으로 몰림"이 안 읽힌다.
  const stars = [...s.papers].sort((x, y) => (ctx.lane.get(anchorKey(x.anchorId)) ?? ctx.lane.size) - (ctx.lane.get(anchorKey(y.anchorId)) ?? ctx.lane.size));
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", alignContent: "center", gap: STAR_GAP, minHeight: STAR_LINE_H, minWidth: 0 }}>
      {stars.map((p) => (
        <a key={p.id} href={starHref(p.id)} title={`${p.title}\n${ctx.anchorName.get(anchorKey(p.anchorId)) ?? "잔여"}${p.noteReady ? "" : " · 노트 전"}${p.visited ? " · 열어 봄" : ""}`}>
          <Cell><StarMark className="jr-star" cx={0} cy={0} hue={p.hue} noteReady={p.noteReady} visited={p.visited} /></Cell>
        </a>
      ))}
      {s.revisits.length > 0 && (
        <span style={{ fontSize: FS_BADGE, ...MUTED, marginLeft: s.papers.length > 0 ? STAR_GAP : 0 }} title="이미 다른 세션의 별인 논문을 이 질문이 다시 가리켰다 — 별로 세지 않는다">
          다시 본 {s.revisits.length}
        </span>
      )}
      {s.revisits.map((v) => (
        <a key={`r:${v.paperId}`} href={`#${ctx.slotById.get(v.fromSessionId)}`} title={`${v.title}\n다시 봄 — 원래 「${ctx.labelById.get(v.fromSessionId)}」의 별`}>
          <Cell><RevisitMark className="jr-star" cx={0} cy={0} hue={v.hue} /></Cell>
        </a>
      ))}
    </div>
  );
}

/** 계보 줄 — 이 세션으로 들어오는 실(cite·revisit)을 앞 세션별로 합쳐 큰 순 둘 + "외 n". */
function LineageLine({ s, journal, ctx }: { s: Session; journal: Journal; ctx: Ctx }) {
  const { shown, more } = lineageOf(journal.threads, s.id);
  if (shown.length === 0) return null;
  return (
    <span className="jr-lineage" style={{ gridColumn: "3 / 5", fontSize: FS_BADGE, ...MUTED, paddingBottom: GAP.inner / 2 }}>
      ↑{" "}
      {shown.map((l, i) => (
        <Fragment key={l.from}>
          {i > 0 && " / "}
          <a href={`#${ctx.slotById.get(l.from)}`} style={{ color: "var(--link)" }}>{ctx.labelById.get(l.from)}</a> 에서 자람
          {l.cite > 0 && ` · 인용 ${l.cite}`}
          {l.revisit > 0 && ` · 다시 본 별 ${l.revisit}`}
        </Fragment>
      ))}
      {more > 0 && ` · 외 ${more}`}
    </span>
  );
}

/** 펼침 본문 — 이유 전문 · 별 목록 · 다시 본 별(원래 세션 링크) · 못 찾은 별 · 서재 밖 논문. */
function SessionBody({ s, ctx }: { s: Session; ctx: Ctx }) {
  return (
    <div style={{ padding: `0 0 ${GAP.inner}px ${BODY_INDENT}px`, fontSize: FS[0] }}>
      {s.why && s.why !== s.label && <p style={{ ...MUTED, margin: `0 0 ${GAP.inner / 2}px` }}>{s.why}</p>}
      {s.papers.length > 0 && (
        <ol style={{ margin: 0, paddingLeft: GAP.block }}>
          {s.papers.map((p) => (
            <li key={p.id}>
              <Icon><StarMark cx={0} cy={0} hue={p.hue} noteReady={p.noteReady} visited={p.visited} /></Icon>{" "}
              <Link href={starHref(p.id)} style={{ color: "var(--link)" }}>{p.title}</Link>{" "}
              <span style={{ ...MUTED, fontSize: FS_BADGE }}>
                {ctx.anchorName.get(anchorKey(p.anchorId)) ?? "잔여"} · {fmtDate(p.createdAt)}{p.noteReady ? "" : " · 노트 전"}{p.visited ? " · 열어 봄" : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
      {s.revisits.length > 0 && (
        <>
          <div style={{ fontSize: FS_BADGE, ...MUTED, marginTop: GAP.inner / 2 }}>다시 본 별 {s.revisits.length}</div>
          <ul style={{ margin: 0, paddingLeft: GAP.block, listStyle: "none" }}>
            {s.revisits.map((v) => (
              <li key={v.paperId}>
                <Icon><RevisitMark cx={0} cy={0} hue={v.hue} /></Icon>{" "}
                <Link href={starHref(v.paperId)} style={{ color: "var(--link)" }}>{v.title}</Link>{" "}
                <span style={{ ...MUTED, fontSize: FS_BADGE }}>
                  {fmtDate(v.at)} · 원래 <a href={`#${ctx.slotById.get(v.fromSessionId)}`} style={{ color: "var(--link)" }}>{ctx.labelById.get(v.fromSessionId)}</a>의 별
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      {s.unresolved > 0 && (
        <p style={{ ...MUTED, fontSize: FS_BADGE, margin: `${GAP.inner / 2}px 0 0` }}>
          아직 못 찾은 별 {s.unresolved} — 포착했지만 논문을 얻지 못했다. <Link href={repairHref} style={{ color: "var(--link)" }}>인박스 수집 복구 →</Link>
        </p>
      )}
      {s.outside > 0 && (
        <p style={{ ...MUTED, fontSize: FS_BADGE, margin: `${GAP.inner / 2}px 0 0` }}>
          서재 밖 논문 {s.outside}편 — arXiv에 없는 논문이라 서재에 넣지 않았다(Semantic Scholar 확인). 대화 기록은 남는다.{" "}
          <Link href={outsideHref} style={{ color: "var(--link)" }}>인박스에서 목록 보기 →</Link>
        </p>
      )}
    </div>
  );
}

function SessionRow({ s, slot, isOpen, journal, ctx }: { s: Session; slot: string; isOpen: boolean; journal: Journal; ctx: Ctx }) {
  return (
    <details id={slot} className="jr-row" open={isOpen} style={{ borderTop: "1px solid var(--border)" }}>
      <summary
        style={{
          display: "grid", gridTemplateColumns: `${DATE_W}px ${GLYPH_W}px ${LABEL_W}px minmax(0, 1fr)`, columnGap: GAP.inner,
          alignItems: "center", minHeight: LIST_ROW_H,
        }}
      >
        <span title={fmtAbs(s.at)} style={{ fontSize: FS_BADGE, ...MUTED, fontVariantNumeric: "tabular-nums" }}>{fmtDate(s.at)}</span>
        <span title={KIND_NAME[s.kind]} style={{ fontSize: FS[1], fontWeight: 700, textAlign: "center" }}>{KIND_GLYPH[s.kind]}</span>
        <span style={{ minWidth: 0 }}>
          <a
            className="jr-label" href={openHref(slot, isOpen)} title={labelTitle(s)}
            style={{ display: "block", fontSize: FS[0], overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
          >
            {s.label}
          </a>
          <span style={{ display: "block", fontSize: FS_BADGE, ...MUTED }}>
            {tallyLine(s)}
            {s.unresolved > 0 && (
              <>
                {" · "}
                <a href={repairHref} style={{ color: "var(--link)" }} title="포착했지만 논문을 얻지 못한 ref — 인박스 수집 복구">못 찾은 {s.unresolved}</a>
              </>
            )}
            {s.outside > 0 && (
              <>
                {" · "}
                <a href={outsideHref} style={{ color: "var(--link)" }} title={OUTSIDE_TITLE}>서재 밖 논문 {s.outside}편</a>
              </>
            )}
            {" · "}
            <a className="jr-map" href={mapHref(slot)} style={{ color: "var(--link)" }} title="지도에서 이 질문을 고정해 별들을 별자리로 잇는다">
              지도에서 보기 →
            </a>
          </span>
        </span>
        <StarLine s={s} ctx={ctx} />
        <LineageLine s={s} journal={journal} ctx={ctx} />
      </summary>
      <SessionBody s={s} ctx={ctx} />
    </details>
  );
}

export default function JournalScroll({ journal, open }: { journal: Journal; open: string | null }) {
  if (journal.sessions.length === 0) {
    return <p style={{ fontSize: FS[0], ...MUTED }}>아직 관측한 세션이 없다 — 서재에 논문이 들어오면 그 질문이 첫 줄이 된다.</p>;
  }
  const ctx: Ctx = {
    anchorName: new Map(journal.anchors.map((a) => [a.id, a.name])),
    lane: new Map(journal.anchors.map((a, i) => [a.id, i])),
    slotById: new Map(journal.sessions.map((s, i) => [s.id, slotOf(i)])),
    labelById: new Map(journal.sessions.map((s) => [s.id, s.label])),
  };
  // 최신이 위 — 자리(slot)는 오름차순 인덱스를 그대로 쓴다(주소가 새 세션에 밀려 바뀌지 않게).
  const rows = journal.sessions.map((s, i) => ({ s, slot: slotOf(i) })).reverse();
  return (
    <div style={{ borderBottom: "1px solid var(--border)" }}>
      {rows.map(({ s, slot }, ri) => {
        const gap = ri > 0 ? dayDiff(s.day, rows[ri - 1].s.day) : 0;
        return (
          <Fragment key={slot}>
            {gap > FOLD_DAYS && (
              <div className="jr-gap" style={{ fontSize: FS_BADGE, ...MUTED, padding: `${GAP.inner / 2}px 0 ${GAP.inner / 2}px ${BODY_INDENT}px`, borderTop: "1px solid var(--border)" }}>
                … {gap}일 비어 있음
              </div>
            )}
            <SessionRow s={s} slot={slot} isOpen={open === slot} journal={journal} ctx={ctx} />
          </Fragment>
        );
      })}
    </div>
  );
}
