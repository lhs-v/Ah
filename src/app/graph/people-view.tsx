"use client";
/**
 * 사람 보기 화면 조각(엔티티 지도 스펙 §9 · 2026-11-15 기관·저자 리뉴얼 시안) — 목록과 카드. 지도 쪽(별자리·흐림·구도)은 graph3-client.
 *   목록 = ① "내 앵커마다 어느 기관·누가 이끄나" — 앵커 줄마다 상위 PEOPLE_TOP_N(그 앵커에 든 논문 수 → 서재가 인용한 수) · 올해 몰린 곳 표시(②).
 *   카드 = ③ "그 기관·사람이 내 하늘 어디에 빛을 남겼나" — 고르면 지도에서 그 별들이 별자리로 이어지고, 카드는 앵커별 편수·논문(연도순)·
 *          함께한 곳(④ 공저·이동)·서재 안 인용을 목록으로 둔다(옛 지도의 선·점선·껍질 대신).
 *   셋째 렌즈 `오간 사람`(§9.6 · sources §3-3 A — 11-16 시안): 첫 쪽 주 소속이 바뀐 사람을 무리로(해마다 | 쌍마다 — 주소 `moves=`) ·
 *          고르면 하늘에 두 기관 별자리와 사람마다 건넌 선 · 카드는 사람마다 두 근거의 날짜 "사이"와 근거 낱말(첫 쪽·v9 첫 쪽·각주·확인).
 *          방향은 색이 아니라 낱말과 화살(금·청록은 인용 방향 몫 — §4-2) · 이름 옆에 기호를 붙이지 않는다(§4-4).
 *   데스크톱 = 오른쪽 카드 자리(CardShell side), 폴드 = 아래 시트(variant sheet) — 같은 내용. 시트에서는 누르는 것을 TOUCH_TARGET 높이로.
 */
import type React from "react";
import type { EntityMap, EntityNode, Lens, MoveEnd, MoveLog } from "@/entity-map/types";
import { peopleByAnchor, anchorCountsOf, relatedOf, risingOf, RISING_MIN } from "@/graph/people-lens";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorBarStyle } from "@/app/anchor-star";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
import { CARD, CardHead, CardRow, CardSection, CardShell, SigChip, clamp2 } from "./card-shell";
import { seg } from "./panel-style";
import { betweenText, endText, fromToText, groupLine, roParticle, spanText as yearsSpanText } from "./moves-words";
import { entFamily, visibleCoListings, visibleGroups, type MovePerson, type MovesPick, type MovesView } from "./moves-lens";

/** 사람 보기 렌즈 — 엔티티 지도 렌즈 둘(기관·저자) + 오간 사람(기관 렌즈 응답의 moveLog를 읽는다). */
export type PeopleLensKey = Lens | "moves";
const LENS_NAME: Record<PeopleLensKey, string> = { institution: "기관", author: "저자", moves: "오간 사람" };
const COUNTER: Record<Lens, string> = { institution: "곳", author: "명" };
const LENSES: readonly PeopleLensKey[] = ["institution", "author", "moves"];

/** 시안 근거 번호(sources.md — 프로토타입 막대의 `근거`가 켜면 요소 옆에 보인다). */
export function Refs({ on, ids }: { on: boolean; ids: string }) {
  if (!on) return null;
  return <span style={{ fontSize: FS_BADGE, color: CARD.muted, marginLeft: GAP.inner / 2, whiteSpace: "nowrap", fontWeight: 400 }}>{`근거 ${ids}`}</span>;
}

/** 렌즈 세그먼트 — 기관 | 저자 | 오간 사람. 시트(폴드)에서는 누르는 높이 TOUCH_TARGET. */
function LensSeg({ lens, onLens, variant, refs }: { lens: PeopleLensKey; onLens: (l: PeopleLensKey) => void; variant: "side" | "sheet"; refs: boolean }) {
  return (
    <div style={{ display: "flex", gap: 4, marginTop: GAP.inner, alignItems: "center" }}>
      {LENSES.map((l) => (
        <button
          key={l} onClick={() => onLens(l)} aria-pressed={lens === l}
          style={{ ...seg(lens === l), minHeight: variant === "sheet" ? TOUCH_TARGET : seg(false).minHeight, whiteSpace: "nowrap" }}
        >
          {LENS_NAME[l]}
        </button>
      ))}
      <Refs on={refs && lens === "moves"} ids="§4-6·9" />
    </div>
  );
}
const spanText = (span: [number, number] | null) => (span == null ? "연도 없음" : span[0] === span[1] ? `${span[0]}` : `${span[0]}–${span[1]}`);
const entityHref = (n: EntityNode) => `/${n.kind === "institution" ? "institutions" : "authors"}/${n.slug}`;
const RISING_TIP = `떠오름 — 올해 논문이 ${RISING_MIN}편 이상이고 전체 논문의 절반 이상`;

function RisingChip({ n }: { n: number }) {
  return (
    <span title={RISING_TIP} style={{ fontSize: FS_BADGE, borderRadius: 5, padding: "0 5px", lineHeight: "16px", whiteSpace: "nowrap", border: `1px solid ${CARD.gold}`, color: CARD.gold }}>
      {`올해 ${n}편`}
    </span>
  );
}

/** 사람 보기 목록 — 렌즈(기관·저자) · 앵커 줄마다 이끄는 곳. 렌즈 `오간 사람`은 MovesList. */
export function PeopleList({ map, lens, onLens, onSelect, nowYear, loading, variant, onClose }: {
  map: EntityMap | null; lens: Lens; onLens: (l: PeopleLensKey) => void; onSelect: (id: string) => void; nowYear: number;
  loading: boolean; variant: "side" | "sheet"; onClose: () => void;
}) {
  const sections = map ? peopleByAnchor(map, nowYear) : [];
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <CardHead
        kindLabel="사람 보기"
        title="앵커마다 누가 이끄나"
        meta="순위 = 그 앵커에 든 논문 수, 같으면 서재 논문이 인용한 수 · 고르면 그 논문들이 지도에서 별자리로 이어진다"
      />
      <LensSeg lens={lens} onLens={onLens} variant={variant} refs={false} />
      {loading && <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: GAP.inner }}>불러오는 중</div>}
      {!loading && map && sections.length === 0 && (
        <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: GAP.inner }}>문턱을 넘는 {LENS_NAME[lens]}이 아직 없다</div>
      )}
      {sections.map((s) => (
        <CardSection key={s.anchorIdx ?? "residual"} aside={s.more > 0 ? `그 외 ${s.more}${COUNTER[lens]}` : undefined}>
          <div style={{ display: "flex", alignItems: "center", gap: GAP.inner / 2, fontSize: FS[0], fontWeight: 600, marginBottom: 2, color: anchorInks(s.hue).core }}>
            <AnchorStar hue={s.hue} size={9} />
            <span style={{ minWidth: 0, ...clamp2 }}>{s.name}</span>
          </div>
          {s.rows.map((r, i) => (
            <CardRow
              key={r.id}
              dir={`${i + 1}`}
              title={r.name}
              signals={
                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                  <SigChip on>{`${r.inAnchor}편`}</SigChip>
                  <SigChip on={r.inLoad > 0}>{`서재 인용 ${r.inLoad}`}</SigChip>
                  {r.rising && <RisingChip n={r.thisYear} />}
                </span>
              }
              onClick={() => onSelect(r.id)}
            />
          ))}
        </CardSection>
      ))}
    </CardShell>
  );
}

/** 사람 보기 카드 — 고른 기관·사람이 내 하늘에 남긴 빛. 논문 행 = 지도에서 그 별 고르기(onPickPaper).
 *  onMoves(기관 카드) = `오간 사람` 렌즈를 이 기관으로 걸러 연다. */
export function PeopleCard({ map, node, nowYear, onsky, onBack, onClose, onSelect, onPickPaper, onMoves, variant }: {
  map: EntityMap; node: EntityNode; nowYear: number;
  /** 지도에 보이는 이 엔티티의 별 수(별자리로 이어진 수) */
  onsky: number;
  onBack: () => void; onClose: () => void; onSelect: (id: string) => void; onPickPaper: (paperId: string) => void;
  onMoves?: (institutionSlug: string) => void;
  variant: "side" | "sheet";
}) {
  const from = currentPathWithQuery("/graph?mode=entity");
  const anchors = anchorCountsOf(map, node);
  const top = anchors[0]?.count ?? 1;
  const r = risingOf(node.years, nowYear);
  const dominantHue = anchors[0]?.hue ?? "var(--border)";
  const near = relatedOf(map, node.id, node.kind === "institution" ? "move" : "coauthor");
  const cites = relatedOf(map, node.id, "cite");
  const papers = [...node.paperIds].sort((a, b) => (map.papers[a]?.year ?? 9999) - (map.papers[b]?.year ?? 9999));
  const back = (
    <button onClick={onBack} style={{ background: "none", border: "none", color: CARD.teal, fontSize: FS_BADGE, cursor: "pointer", padding: 0 }}>← 목록</button>
  );
  return (
    <CardShell stripHue={anchorInks(dominantHue).mid} onClose={onClose} variant={variant}>
      <CardHead
        kindLabel={LENS_NAME[node.kind]}
        title={node.name}
        meta={
          <span style={{ display: "inline-flex", gap: GAP.inner, flexWrap: "wrap" }}>
            {back}
            <a href={withFrom(entityHref(node), from)} style={{ color: CARD.teal, textDecoration: "none" }}>{`${LENS_NAME[node.kind]} 페이지 →`}</a>
          </span>
        }
      />
      <CardSection label="내 하늘에 남긴 빛">
        <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}>
          {/* 산하를 접어 받은 기관(family.ts 계열 맨 위)은 계열 전체 distinct 편수와 자기 링크 수 — 기관 목록·페이지·팔레트와 같은 두 수 */}
          {node.directPapers != null ? (
            <>
              <SigChip on>{`논문 계열 전체 ${node.papers}편`}</SigChip>
              <SigChip on>{`직접 ${node.directPapers}편`}</SigChip>
            </>
          ) : (
            <SigChip on>{`논문 ${node.papers}편`}</SigChip>
          )}
          <SigChip on>{`지도의 별 ${onsky}`}</SigChip>
          <SigChip on={node.inLoad > 0}>{`서재 인용 ${node.inLoad}`}</SigChip>
          <SigChip on>{`활동 ${spanText(node.span)}`}</SigChip>
          {r.rising && <RisingChip n={r.thisYear} />}
        </div>
      </CardSection>
      <CardSection label="앵커">
        {anchors.map((a) => (
          <div key={a.anchorIdx ?? "residual"} style={{ display: "flex", alignItems: "center", gap: GAP.inner / 2, padding: "3px 0", fontSize: FS[0] }}>
            <AnchorStar hue={a.hue} size={8} />
            <span style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={a.name}>{a.name}</span>
            <span aria-hidden style={{ flex: "0 0 60px", height: 4, borderRadius: 2, background: "var(--border)" }}>
              <span style={{ display: "block", height: "100%", width: `${(a.count / top) * 100}%`, borderRadius: 2, ...anchorBarStyle(a.hue) }} />
            </span>
            <span style={{ flex: "0 0 auto", color: CARD.muted, fontSize: FS_BADGE }}>{`${a.count}편`}</span>
          </div>
        ))}
      </CardSection>
      <CardSection label={`논문 ${papers.length}편`} aside="연도순 · 누르면 지도에서 그 별">
        {papers.map((pid) => {
          const p = map.papers[pid];
          const hue = p?.anchorIdx == null ? null : map.anchors[p.anchorIdx]?.hue ?? null;
          return (
            <button
              key={pid}
              onClick={() => onPickPaper(pid)}
              title={p?.title ?? pid}
              style={{
                display: "flex", gap: 8, alignItems: "baseline", width: "100%", textAlign: "left", padding: "5px 0",
                background: "none", border: "none", borderTop: `1px solid ${CARD.rowBorder}`, color: "inherit", cursor: "pointer",
              }}
            >
              <span style={{ flex: "0 0 34px", fontSize: FS_BADGE, color: CARD.muted }}>{p?.year ?? "—"}</span>
              <span style={{ flex: 1, minWidth: 0, fontSize: FS[0], ...clamp2 }}>{p?.title ?? pid}</span>
              {hue && <AnchorStar hue={hue} size={7} style={{ alignSelf: "center" }} />}
            </button>
          );
        })}
      </CardSection>
      <CardSection label={node.kind === "institution" ? "오간 사람이 있는 기관" : "함께 쓴 저자"} aside={near.length === 0 ? undefined : `상위 ${near.length}`}>
        {/* 오간 사람 행은 색 없이 화살과 낱말로만 가른다(sources §4-2 — 금·청록은 별빛 띠·인용 행의 방향 몫이라 뜻이 겹친다). */}
        {near.length === 0 ? <Empty /> : near.map((x) => (
          <CardRow
            key={x.id}
            dir={node.kind === "institution" ? (x.out ? "→" : "←") : "공저"}
            title={x.name}
            note={node.kind === "institution" ? (x.out ? fromToText(node.name, x.name) : fromToText(x.name, node.name)) : undefined}
            insight={node.kind === "institution" ? (x.out ? `${node.name}에서 옮겨 감` : `${node.name}${roParticle(node.name)} 옮겨 옴`) : null}
            signals={<SigChip on>{`${x.count}${node.kind === "institution" ? "명" : "편"}`}</SigChip>}
            onClick={() => onSelect(x.id)}
          />
        ))}
        {node.kind === "institution" && onMoves && (
          <button
            onClick={() => onMoves(node.slug)}
            style={{
              marginTop: GAP.inner / 2, background: "none", border: "none", padding: 0, color: CARD.teal, fontSize: FS_BADGE, cursor: "pointer",
              minHeight: variant === "sheet" ? TOUCH_TARGET : undefined,
            }}
          >
            {`오간 사람에서 ${node.name} 보기 →`}
          </button>
        )}
      </CardSection>
      <CardSection label="서재 안에서 오간 인용" aside={cites.length === 0 ? undefined : `상위 ${cites.length}`}>
        {cites.length === 0 ? <Empty /> : cites.map((x) => (
          <CardRow
            key={`${x.id}${x.out ? ">" : "<"}`}
            dir={x.out ? "→" : "←"}
            dirColor={x.out ? CARD.gold : CARD.teal}
            title={x.name}
            insight={x.out ? `${node.name}이(가) 인용` : `${node.name}을(를) 인용`}
            signals={<SigChip on>{`${x.count}편`}</SigChip>}
            onClick={() => onSelect(x.id)}
          />
        ))}
      </CardSection>
    </CardShell>
  );
}

function Empty(): React.JSX.Element {
  return <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>없음</div>;
}

// ── 오간 사람(엔티티 지도 스펙 §9.6 · sources §3-3 A) ─────────────────────────────────────────

const nameIn = (log: MoveLog, id: string | null): string => (id == null ? "" : log.institutions[id]?.name ?? "");
/** 한 끝의 기관 이름 — 그때 이름(positions.ts thenId — 2020년 칸의 Google Brain). 사전에 없으면 지금 기관. */
const endName = (log: MoveLog, e: Pick<MoveEnd, "thenId" | "instId">): string =>
  log.institutions[e.thenId] ? nameIn(log, e.thenId) : nameIn(log, e.instId);
const MUTED_LINE: React.CSSProperties = { fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.5 };

/** 글 링크 — 시트(폴드)에서는 누르는 높이 TOUCH_TARGET. */
function LinkChip({ href, variant, children }: { href: string; variant: "side" | "sheet"; children: React.ReactNode }) {
  return (
    <a href={href} style={{ display: "inline-flex", alignItems: "center", minHeight: variant === "sheet" ? TOUCH_TARGET : undefined, color: CARD.teal, textDecoration: "none", fontSize: FS_BADGE }}>
      {children}
    </a>
  );
}

/** 글 단추(목록으로·전체 보기 등) — 링크와 같은 모양, 시트에서는 TOUCH_TARGET 높이. */
function TextButton({ onClick, variant, children, pressed }: { onClick: () => void; variant: "side" | "sheet"; children: React.ReactNode; pressed?: boolean }) {
  return (
    <button
      onClick={onClick} aria-pressed={pressed}
      style={{ background: "none", border: "none", padding: 0, color: CARD.teal, fontSize: FS_BADGE, cursor: "pointer", minHeight: variant === "sheet" ? TOUCH_TARGET : undefined }}
    >
      {children}
    </button>
  );
}

/** 오간 사람 목록 — 무리(해마다 | 쌍마다) · 기관 거르기(ent) · 함께 적힘(옮김으로 세지 않음). 무리를 누르면 카드(MovesCard)와 하늘. */
export function MovesList({ log, view, onView, onLens, onPickPaper, loading, variant, onClose }: {
  log: MoveLog | null; view: MovesView; onView: (patch: Partial<MovesView>) => void; onLens: (l: PeopleLensKey) => void;
  onPickPaper: (paperId: string) => void; loading: boolean; variant: "side" | "sheet"; onClose: () => void;
}) {
  const groups = log ? visibleGroups(log, view) : [];
  const coListings = log ? visibleCoListings(log, view.ent) : [];
  const fam = log ? entFamily(log, view.ent) : null;
  const sections: { year: string | null; groups: typeof groups }[] = [];
  if (view.by === "year") {
    for (const g of groups) {
      const last = sections[sections.length - 1];
      if (last && last.year === g.year) last.groups.push(g);
      else sections.push({ year: g.year, groups: [g] });
    }
  } else if (groups.length > 0) sections.push({ year: null, groups });
  const groupRow = (g: (typeof groups)[number]) => {
    const span = yearsSpanText(g.span);
    const from = nameIn(log!, g.fromId), to = nameIn(log!, g.toId);
    return (
      <CardRow
        key={g.key}
        dir=""
        title={fromToText(from, to)}
        insight={groupLine(from, to, g.people, g.span)}
        signals={
          <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
            <SigChip on>{`${g.people}명`}</SigChip>
            {span && <SigChip on>{span}</SigChip>}
          </span>
        }
        onClick={() => onView({ grp: g.key, who: null })}
      />
    );
  };
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <CardHead
        kindLabel="사람 보기"
        title="누가 어디서 어디로"
        meta={
          <>
            {`첫 쪽 주 소속이 바뀐 때 · 고르면 두 별자리와 건넌 선 · ${view.by === "year" ? "해 = 도착 쪽 첫 인쇄 근거의 해(확인으로만 아는 옮김은 해 모름)" : "쌍마다 모든 해"}`}
            <Refs on={view.refs} ids={view.by === "year" ? "37·28" : "24·25"} />
          </>
        }
      />
      <LensSeg lens="moves" onLens={onLens} variant={variant} refs={view.refs} />
      {view.ent && log && (
        <div style={{ ...MUTED_LINE, display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap", marginTop: GAP.inner }}>
          <span>{fam ? `${nameIn(log, fam)} 쪽 무리만` : "이 기관에 닿은 오간 사람이 없다"}</span>
          <TextButton variant={variant} onClick={() => onView({ ent: null, grp: null, who: null })}>전체 보기</TextButton>
        </div>
      )}
      {loading && <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>불러오는 중</div>}
      {!loading && log && groups.length === 0 && !view.ent && (
        <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>첫 쪽 주 소속이 바뀐 사람이 없다</div>
      )}
      {sections.map((s) => (
        <CardSection
          key={s.year ?? (view.by === "year" ? "none" : "pair")}
          label={view.by === "pair" ? "쌍마다 · 모든 해" : s.year ? `${s.year}년` : "해 모름 · 확인으로만"}
          aside={`무리 ${s.groups.length}`}
        >
          {s.groups.map(groupRow)}
        </CardSection>
      ))}
      {log && coListings.length > 0 && (
        <CardSection label="함께 적힘 · 옮김으로 세지 않음" aside={<>{`${coListings.length}건`}<Refs on={view.refs} ids="§4-1·3" /></>}>
          <div style={{ ...MUTED_LINE, marginBottom: 4 }}>뒤 판 첫 쪽이 주 소속은 그대로 두고 새 기관을 함께 적은 사람 · 누르면 그 논문 별</div>
          {coListings.map((c) => (
            <CardRow
              key={`${c.authorId}|${c.paperId}|${c.version}|${c.raw}`}
              dir=""
              title={c.authorName}
              note={`${nameIn(log, c.withInstId)} · ${c.instId ? nameIn(log, c.instId) : c.raw} — ${c.title}`}
              signals={
                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                  <SigChip on>함께 적힘</SigChip>
                  <SigChip on>{endText({ date: c.date, basis: "later_page", version: c.version })}</SigChip>
                </span>
              }
              onClick={c.paperId ? () => onPickPaper(c.paperId!) : undefined}
            />
          ))}
        </CardSection>
      )}
    </CardShell>
  );
}

/** 한 끝의 근거 줄 — "출발 근거 · 2017년 1월 v9 첫 쪽 · Adam: …" · 확인이면 논문 없이. */
function EvidenceLine({ label, end }: { label: string; end: MoveEnd }) {
  return <div style={{ ...MUTED_LINE, ...clamp2 }}>{[label, endText(end), ...(end.title ? [end.title] : [])].join(" · ")}</div>;
}

/** 사람 한 덩이 — 이름(누르면 하늘에 그 사람의 선만) · 사람마다 이동: 출발·도착(접기 전 기관) · 두 근거 사이 · 근거 줄 · 함께 적힘 · 링크. */
function PersonBlock({ log, p, active, onPick, variant, refs, from }: {
  log: MoveLog; p: MovePerson; active: boolean; onPick: () => void; variant: "side" | "sheet"; refs: boolean; from: string;
}) {
  const insts: { id: string; name: string; slug: string }[] = [];
  for (const m of p.moves) {
    for (const id of [m.from.instId, m.to.instId]) {
      const i = log.institutions[id];
      if (i && !insts.some((x) => x.id === id)) insts.push({ id, name: i.name, slug: i.slug });
    }
  }
  return (
    <div style={{ padding: "7px 0", borderTop: `1px solid ${CARD.rowBorder}`, background: active ? "rgba(255,255,255,0.06)" : undefined, borderRadius: active ? 6 : undefined }}>
      <button
        onClick={onPick} aria-pressed={active}
        style={{
          display: "flex", alignItems: "baseline", gap: GAP.inner / 2, width: "100%", textAlign: "left", background: "none", border: "none",
          padding: 0, color: "inherit", cursor: "pointer", minHeight: variant === "sheet" ? TOUCH_TARGET : undefined,
        }}
      >
        <span style={{ fontSize: FS[0], fontWeight: 600, minWidth: 0, ...clamp2 }}>{p.authorName}</span>
        {!p.verified && <span style={{ fontSize: FS_BADGE, color: CARD.muted, whiteSpace: "nowrap" }}>확인 전</span>}
        <Refs on={refs && !p.verified} ids="§3-3" />
      </button>
      {p.moves.map((m) => (
        <div key={`${m.from.date}|${m.to.date}|${m.from.instId}|${m.to.instId}`} style={{ marginTop: 4 }}>
          <div style={{ fontSize: FS[0] }}>{fromToText(endName(log, m.from), endName(log, m.to))}</div>
          <div style={{ fontSize: FS_BADGE, color: "var(--text)" }}>{betweenText(m.from, m.to)}</div>
          <EvidenceLine label="출발 근거" end={m.from} />
          <EvidenceLine label="도착 근거" end={m.to} />
          {m.coListed && <div style={MUTED_LINE}>{`함께 적힘 · 그 쪽에 ${nameIn(log, m.from.instId)}도 적힘`}</div>}
          {m.from.stars.length === 0 && <div style={MUTED_LINE}>출발 쪽 서재 논문 없음</div>}
          {m.from.stars.length > 0 && m.to.stars.length === 0 && (
            <div style={MUTED_LINE}>도착 쪽 서재 논문 없음 — 하늘에는 출발 별에 짧은 화살<Refs on={refs} ids="35" /></div>
          )}
        </div>
      ))}
      {p.coListings.map((c) => (
        <div key={`${c.paperId}|${c.version}|${c.raw}`} style={{ ...MUTED_LINE, marginTop: 4 }}>
          {`함께 적힘 · ${c.instId ? nameIn(log, c.instId) : c.raw} — ${c.title} ${endText({ date: c.date, basis: "later_page", version: c.version })}`}
          <Refs on={refs} ids="§4-1" />
        </div>
      ))}
      <div style={{ display: "flex", gap: GAP.inner, flexWrap: "wrap", marginTop: 4 }}>
        <LinkChip variant={variant} href={withFrom(`/authors/${p.authorSlug}`, from)}>저자 페이지 →</LinkChip>
        {insts.map((i) => <LinkChip key={i.id} variant={variant} href={withFrom(`/institutions/${i.slug}`, from)}>{`${i.name} →`}</LinkChip>)}
      </div>
    </div>
  );
}

/** 오간 사람 카드 — 고른 무리: 사람마다 두 근거 사이·근거 줄·링크 · 하늘 범례 한 줄. 사람을 누르면 하늘에 그 사람의 선만(who). */
export function MovesCard({ log, pick, view, onView, variant, onClose }: {
  log: MoveLog; pick: MovesPick; view: MovesView; onView: (patch: Partial<MovesView>) => void;
  variant: "side" | "sheet"; onClose: () => void;
}) {
  const g = pick.group!;
  const from = currentPathWithQuery("/graph?mode=entity&lens=moves");
  const head = [`${g.people}명`, yearsSpanText(g.span), view.by === "year" && g.year ? `도착 쪽 첫 근거 ${g.year}년` : null].filter((x): x is string => !!x);
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <CardHead
        kindLabel="오간 사람"
        title={fromToText(nameIn(log, g.fromId), nameIn(log, g.toId))}
        meta={
          <span style={{ display: "inline-flex", gap: GAP.inner, flexWrap: "wrap", alignItems: "center" }}>
            <TextButton variant={variant} onClick={() => onView({ grp: null, who: null })}>← 목록</TextButton>
            <span>{head.join(" · ")}</span>
            <Refs on={view.refs} ids="37·§3-3" />
          </span>
        }
      />
      {pick.person && (
        <div style={{ ...MUTED_LINE, display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap", marginTop: GAP.inner }}>
          <span>{`하늘에 ${pick.person.authorName}의 선만`}</span>
          <TextButton variant={variant} onClick={() => onView({ who: null })}>무리 전체로</TextButton>
        </div>
      )}
      <CardSection label={`사람 ${pick.people.length}명`} aside="이름을 누르면 하늘에 그 사람의 선만">
        {pick.people.map((p) => (
          <PersonBlock
            key={p.authorId} log={log} p={p} active={pick.person?.authorId === p.authorId} variant={variant} refs={view.refs} from={from}
            onPick={() => onView({ who: pick.person?.authorId === p.authorId ? null : p.authorSlug })}
          />
        ))}
      </CardSection>
      <CardSection label="하늘" aside={<Refs on={view.refs} ids="32·36·37·§6" />}>
        <div style={MUTED_LINE}>
          출발 쪽 별자리와 도착 쪽 별자리 · 사람마다 휜 선 하나(출발 쪽 마지막 별에서 도착 쪽 첫 별로 — 가운데 화살이 도착 쪽) · 나머지 별은 흐리게 · 옮긴 날은 모른다 — 두 근거의 날짜 사이
        </div>
      </CardSection>
      {pick.people.some((p) => p.coListings.length > 0) && (
        <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>
          함께 적힘 = 뒤 판 첫 쪽이 주 소속은 그대로 두고 새 기관을 함께 적은 것 · 옮김으로 세지 않는다(규칙은 사용자 확인 대기)
        </div>
      )}
    </CardShell>
  );
}
