"use client";
/**
 * 사람 보기 화면 조각(엔티티 지도 스펙 §9 · 2026-11-15 기관·저자 리뉴얼 시안) — 목록과 카드. 지도 쪽(별자리·흐림·구도)은 graph3-client.
 *   목록 = ① "내 앵커마다 어느 기관·누가 이끄나" — 앵커 줄마다 상위 PEOPLE_TOP_N(그 앵커에 든 논문 수 → 서재 인용) · 올해 몰린 곳 표시(②).
 *          줄 글 = `이 앵커 N편`(순위) · `전체 M편`(더 많을 때만) · 떠오름 `올해 K편` · `서재 인용 C` — 뒤 셋은 그 사람·곳 전체(카드와 같은 수) — 2026-11-26.
 *          카드 `서재 안에서 오간 인용`의 편수 = 인용한 논문 수(citeRowsOf — 선의 논문 쌍 수가 아니다).
 *   카드 = ③ "그 기관·사람이 내 하늘 어디에 빛을 남겼나" — 고르면 지도에서 그 별들이 별자리로 이어지고, 카드는 앵커별 편수·논문(연도순)·
 *          함께한 곳(④ 공저·이동)·서재 안 인용을 목록으로 둔다(옛 지도의 선·점선·껍질 대신).
 *   셋째 렌즈 `오간 사람`(§9.6 · 기관 스펙 §17.4 지도 오간 사람 — 2단계): 논문에 적힌 소속이 다른 기관으로 바뀐 사람을 묶음 행으로 — 보기 둘
 *          `옮긴 해별로 | 어디서 어디로`(주소 `moves=`)가 같은 행(app/move-group-row.tsx)을 그린다 · 고르면 지도에 두 기관 별자리와 사람마다 건넌 선 ·
 *          카드는 제목에 두 기관 링크 한 번, 사람마다 자리 줄(position-line.tsx card 꼴 — 이름 = 지도에서 그 사람의 선만 · 해 사슬을 누르면 사람 카드
 *          (출처 보이기 B — 2026-11-18) · 줄 끝 `저자 페이지`) · 줄 아래 합쳐진 기관 덧말 한 번(§17.1 규칙 6).
 *          방향은 색이 아니라 낱말과 화살(금·청록은 인용 방향 몫 — §4-2) · 이름 옆에 기호를 붙이지 않는다(§4-4). 말은 §17.1 용어집(position-words.ts).
 *   데스크톱 = 오른쪽 카드 자리(CardShell side), 폴드 = 아래 시트(variant sheet) — 같은 내용. 시트에서는 누르는 것을 TOUCH_TARGET 높이로.
 */
import type React from "react";
import { useEffect, useRef, useState } from "react";
import type { EntityMap, EntityNode, Lens, MoveEntry, MoveGroup, MoveLog } from "@/entity-map/types";
import { peopleByAnchor, anchorCountsOf, citeRowsOf, relatedOf, risingOf, PEOPLE_TOP_N, RISING_MIN } from "@/graph/people-lens";
import { FIND_COPY } from "@/graph/mode-copy";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorBarStyle } from "@/app/anchor-star";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
import { CARD, CardHead, CardRow, CardSection, CardShell, LoadFailedLine, SigChip, clamp2 } from "./card-shell";
import { seg } from "./panel-style";
import { fromToText, roParticle } from "./moves-words";
import {
  entFamily, groupRowSegs, moveYearSpan, visibleCoListings, visibleGroups, type MovePerson, type MovesPick, type MovesView,
} from "./moves-lens";
import { MoveGroupRow } from "@/app/move-group-row";
import { PositionLines } from "@/app/position-line";
import { MergeNote, NAME_LINK, Segs } from "@/app/position-parts";
import { apiCall } from "@/app/api-call";
import type { EntityCardIdentity } from "@/graph/entity-card";
import { LeadText } from "./lead-text";
import { INTRO_HEAD } from "@/app/entity-labels";
import type { PositionLineView, Seg } from "@/institutions/position-view";
import {
  ALL_PEOPLE, AUTHOR_PAGE, CO_LISTED_SECTION, CO_LISTED_SECTION_NOTE, EMPTY_CELL, HISTORY_TITLE, IDENTITY_UNCHECKED, MOVES_BY_PAIR, MOVES_BY_YEAR, MOVES_EMPTY,
  MOVES_FILTER_EMPTY, MOVES_LIST_META, MOVE_YEAR_HELP, SHOW_ALL_MOVES, UNKNOWN_YEAR_SECTION, UNKNOWN_YEAR_SHORT, asideParts, checkParen, checkText,
  moveCardHelp, moveSkyLegend, movesFilterText, onlyPersonText, unionMergeFacts, unknownYearPeople, yearSectionText, yearSpan,
} from "@/institutions/position-words";

/** 사람 보기 렌즈 — 엔티티 지도 렌즈 둘(기관·저자) + 오간 사람(기관 렌즈 응답의 moveLog를 읽는다). */
export type PeopleLensKey = Lens | "moves";
const LENS_NAME: Record<PeopleLensKey, string> = { institution: "기관", author: "저자", moves: "오간 사람" };
const COUNTER: Record<Lens, string> = { institution: "곳", author: "명" };
const LENSES: readonly PeopleLensKey[] = ["institution", "author", "moves"];
/** 목록 응답(GET /api/graph/entity — 렌즈마다 한 벌) 받기 상태. 못 받으면 "불러오는 중"에 멈춰 두지 않는다 — 2026-12-02 저자 렌즈 응답이
 *  500이던 동안 목록이 영영 "불러오는 중"이었다(실패 갈래가 없었다). 실패 줄은 계보 카드 `관계`와 한 부품(LoadFailedLine). */
export type PeopleLoad = "loading" | "failed" | "ready";
const LIST_LOAD_FAILED = "목록을 불러오지 못했습니다.";

/** 렌즈 세그먼트 — 기관 | 저자 | 오간 사람. 시트(폴드)에서는 누르는 높이 TOUCH_TARGET. */
function LensSeg({ lens, onLens, variant }: { lens: PeopleLensKey; onLens: (l: PeopleLensKey) => void; variant: "side" | "sheet" }) {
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
    </div>
  );
}
const spanText = (span: [number, number] | null) => (span == null ? "연도 없음" : span[0] === span[1] ? `${span[0]}` : `${span[0]}–${span[1]}`);
const entityHref = (n: EntityNode) => `/${n.kind === "institution" ? "institutions" : "authors"}/${n.slug}`;
/** 저자 줄 소속 한 마디의 도움말 — 확인된 지금 소속 · 논문에 적힌 마지막 소속(저자 페이지 머리·소속 이력과 같은 말). */
const AFFILIATION_NOW_TIP = "지금 소속 — 확인된 기록(저자 페이지 머리와 같은 말)";
const AFFILIATION_PRINTED_TIP = "논문에 적힌 마지막 소속과 해(저자 페이지 소속 이력의 마지막 줄)";
/** 떠오름 도움말 — 목록 줄과 카드가 같은 셈(그 엔티티 전체 논문 — people-lens risingOf). */
const RISING_TIP = `떠오름 — 올해 논문이 ${RISING_MIN}편 이상이고 전체 논문의 절반 이상`;

function RisingChip({ n }: { n: number }) {
  return (
    <span title={RISING_TIP} style={{ fontSize: FS_BADGE, borderRadius: 5, padding: "0 5px", lineHeight: "16px", whiteSpace: "nowrap", border: `1px solid ${CARD.gold}`, color: CARD.gold }}>
      {`올해 ${n}편`}
    </span>
  );
}

/** 기관·저자 찾기 목록(지도 왼쪽 창 `기관·저자로 찾기` — 옛 "사람 보기" 탭) — 렌즈(기관·저자) · 앵커 줄마다 이끄는 곳. 렌즈 `오간 사람`은 MovesList.
 *  절 순서 = 하늘의 앵커 순서(order — src/graph/anchor-order.ts, 지도 보기 구조 2026-11-18) 뒤에 잔여. */
export function PeopleList({ map, lens, onLens, onSelect, nowYear, load, onRetry, variant, onClose, order }: {
  map: EntityMap | null; lens: Lens; onLens: (l: PeopleLensKey) => void; onSelect: (id: string) => void; nowYear: number;
  load: PeopleLoad; onRetry: () => void; variant: "side" | "sheet"; onClose: () => void; order?: readonly string[];
}) {
  const sections = map ? peopleByAnchor(map, nowYear, PEOPLE_TOP_N, order) : [];
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <CardHead
        kindLabel={FIND_COPY.people}
        title="앵커마다 누가 이끄나"
        meta="순위 = 그 앵커에 든 논문 수, 같으면 서재 인용(그 논문들을 인용한 서재 논문 수 · 자기 논문 제외) · 고르면 그 별들이 지도에서 켜집니다(계보에서는 별자리로 잇습니다)"
      />
      <LensSeg lens={lens} onLens={onLens} variant={variant} />
      {load === "loading" && <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginTop: GAP.inner }}>불러오는 중</div>}
      {load === "failed" && <div style={{ marginTop: GAP.inner }}><LoadFailedLine text={LIST_LOAD_FAILED} onRetry={onRetry} /></div>}
      {load === "ready" && map && sections.length === 0 && (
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
              // 저자 줄 둘째 줄 = 소속 한 마디(지도 UX 스펙 §15 — 같은 이름의 사람을 가르는 첫 단서): 확인된 지금 소속이면 기관만, 아니면 논문에 적힌 마지막 소속과 해
              note={r.affiliation ? (
                <span title={r.affiliation.checked ? AFFILIATION_NOW_TIP : AFFILIATION_PRINTED_TIP}>
                  {r.affiliation.years ? `${r.affiliation.name} ${r.affiliation.years}` : r.affiliation.name}
                </span>
              ) : undefined}
              signals={
                <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
                  {/* 앞 = 이 앵커 편수(순위) · 뒤 = 그 사람·곳 전체: 편수(더 많을 때만) · 떠오름(전체 편수 곁 — "전체 3편 · 올해 2편") · 서재 인용 */}
                  <SigChip on>{`이 앵커 ${r.inAnchor}편`}</SigChip>
                  {r.papers > r.inAnchor && <SigChip on>{`전체 ${r.papers}편`}</SigChip>}
                  {r.rising && <RisingChip n={r.thisYear} />}
                  <SigChip on={r.citedBy > 0}>{`서재 인용 ${r.citedBy}`}</SigChip>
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
  // 정체(지도 UX 스펙 §15) — 소개 · (저자) 지금 소속·소속 이력 · (기관) 사람. 고를 때 한 번 받는다(저자·기관 페이지와 같은 재료 — graph/entity-card.ts).
  //   받기 전·실패면 그 칸들이 없을 뿐 카드는 그대로 선다.
  const [card, setCard] = useState<EntityCardIdentity | null>(null);
  useEffect(() => {
    setCard(null);
    let cancelled = false;
    apiCall<EntityCardIdentity>(`/api/graph/entity/card?kind=${node.kind}&slug=${encodeURIComponent(node.slug)}`, "GET").then((r) => {
      if (!cancelled && r.ok) setCard(r.data);
    });
    return () => { cancelled = true; };
  }, [node.kind, node.slug]);
  const touch = variant === "sheet";
  // 카드가 바뀌면 맨 위부터 — 폴드 시트는 목록과 같은 스크롤 칸을 써서, 목록을 내린 자리에서 카드가 열려 이름·소속·소개가 화면 위로 밀려 있었다(2026-11-26 실측 460).
  const topRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    let el = topRef.current?.parentElement ?? null;
    while (el && !/(auto|scroll)/.test(getComputedStyle(el).overflowY)) el = el.parentElement;
    if (el) el.scrollTop = 0;
  }, [node.id]);
  const anchors = anchorCountsOf(map, node);
  const top = anchors[0]?.count ?? 1;
  const r = risingOf(node.years, nowYear);
  const dominantHue = anchors[0]?.hue ?? "var(--border)";
  const near = relatedOf(map, node.id, node.kind === "institution" ? "move" : "coauthor");
  const cites = citeRowsOf(map, node);
  const papers = [...node.paperIds].sort((a, b) => (map.papers[a]?.year ?? 9999) - (map.papers[b]?.year ?? 9999));
  const back = (
    <button onClick={onBack} style={{ background: "none", border: "none", color: CARD.teal, fontSize: FS_BADGE, cursor: "pointer", padding: 0 }}>← 목록</button>
  );
  return (
    <CardShell stripHue={anchorInks(dominantHue).mid} onClose={onClose} variant={variant}>
      <div ref={topRef} />
      <CardHead
        kindLabel={LENS_NAME[node.kind]}
        title={node.name}
        titleHref={withFrom(entityHref(node), from)}
        meta={back}
      />
      {/* 저자 — 이름 바로 아래 소속(학술 프로필의 관습: 이름 → 소속 — 같은 이름을 가르는 첫 단서). 말은 저자 페이지 머리·소속 이력 그대로. */}
      {card?.kind === "author" && <AuthorAffiliation card={card} pageHref={withFrom(entityHref(node), from)} from={from} />}
      {/* 소개 — 무엇을 하는 사람·곳인가(정의 절 첫 문단 · 논문 카드 요약과 같은 칸). */}
      {card?.intro && <LeadText head={INTRO_HEAD} text={card.intro} touch={touch} />}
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
          <SigChip on={node.citedBy > 0}>{`서재 인용 ${node.citedBy}`}</SigChip>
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
      {/* 기관 — 사람(기관 페이지 사람 표가 처음 여는 보기의 앞 CARD_PEOPLE_SHOWN명 · 같은 순서·같은 머리 글). 이름 = 저자 페이지.
          자리 = 숫자 → 앵커(주제) 다음(기관 프로필의 관습: 문서·저자 수 → 주제 분야 → 사람 · 지도 UX 스펙 §15 근거 R17·R19). */}
      {card?.kind === "institution" && card.people.length > 0 && <InstitutionPeople card={card} pageHref={withFrom(entityHref(node), from)} from={from} touch={touch} />}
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
            key={`${x.id}${x.out ? ">" : "<"}`} // 같은 기관과 오간 두 방향(→ · ←)이 따로 선다 — 아래 인용 줄과 같은 열쇠(React 중복 열쇠 경고)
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
      <CardSection label="서재 안에서 오간 인용" aside={cites.length === 0 ? undefined : `상위 ${cites.length} · 인용한 논문 수`}>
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

/** 저자 카드의 소속(지도 UX 스펙 §15) — 저자 페이지 머리의 `지금 소속` 한 줄 + 소속 이력 최근 줄(→로 잇는다) · 앞 줄이 더 있으면 저자 페이지로. */
export function AuthorAffiliation({ card, pageHref, from }: { card: Extract<EntityCardIdentity, { kind: "author" }>; pageHref: string; from: string }) {
  return (
    <div data-card-affiliation="" style={{ marginTop: 6, fontSize: FS_BADGE, color: CARD.muted, lineHeight: 1.5, wordBreak: "keep-all" }}>
      <div><Segs segs={card.now.segs} base="text" from={from} /></div>
      {card.history.length > 0 && (
        <div>
          {`${HISTORY_TITLE} `}
          {card.history.map((l, i) => (
            <span key={l.key}>
              {i > 0 ? " → " : ""}
              <Segs segs={l.cells[0] ?? []} base="text" from={from} />
              {(l.cells[1]?.length ?? 0) > 0 && <> <Segs segs={l.cells[1]} base="muted" from={from} /></>}
            </span>
          ))}
          {card.historyMore > 0 && <a href={pageHref} style={{ color: "var(--link)", textDecoration: "none" }}>{` · 앞 ${card.historyMore}줄은 저자 페이지 →`}</a>}
        </div>
      )}
    </div>
  );
}

/** 기관 카드의 사람(지도 UX 스펙 §15) — 기관 페이지 사람 표가 처음 여는 보기의 앞 몇 명(같은 순서·같은 머리 글) · 이름 = 저자 페이지 · 나머지는 기관 페이지. */
export function InstitutionPeople({ card, pageHref, from, touch }: { card: Extract<EntityCardIdentity, { kind: "institution" }>; pageHref: string; from: string; touch: boolean }) {
  return (
    // 칸 머리는 대문자로 바뀌는 짧은 라벨(`사람`) — 기관 이름이 든 머리 글(페이지 사람 표와 같은 말)은 칸 안 첫 줄에(이름이 OPENAI로 바뀌지 않게).
    <CardSection label="사람" aside="적힌 논문 많은 순">
      <div style={{ fontSize: FS_BADGE, color: CARD.muted, marginBottom: 2, lineHeight: 1.45 }}>{card.peopleHead}</div>
      {card.people.map((l) => (
        <div key={l.key} style={{ display: "flex", alignItems: "baseline", gap: GAP.inner / 2, padding: "3px 0", fontSize: FS[0], minHeight: touch ? TOUCH_TARGET : undefined }}>
          <span style={{ flex: "1 1 auto", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><Segs segs={l.cells[0] ?? []} base="text" from={from} /></span>
          <span style={{ flex: "0 0 auto", fontSize: FS_BADGE }}><Segs segs={l.cells[1] ?? []} base="muted" from={from} /></span>
        </div>
      ))}
      {card.peopleTotal > card.people.length && (
        <a href={pageHref} style={{ display: "inline-block", marginTop: 4, color: "var(--link)", fontSize: FS_BADGE, textDecoration: "none", minHeight: touch ? TOUCH_TARGET : undefined }}>
          {`${card.peopleTotal}명 모두 — 기관 페이지 →`}
        </a>
      )}
    </CardSection>
  );
}

function Empty(): React.JSX.Element {
  return <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>없음</div>;
}

// ── 오간 사람(엔티티 지도 스펙 §9.6 · 기관 스펙 §17.4 지도 오간 사람 — 2단계) ─────────────────────────────

const nameIn = (log: MoveLog, id: string | null): string => (id == null ? "" : log.institutions[id]?.name ?? "");
const MUTED_LINE: React.CSSProperties = { fontSize: FS[0], color: CARD.muted, lineHeight: 1.5 };
const DOT: Seg = { text: "\u00a0· ", tone: "muted" };

/** 글 단추(목록으로 · 모두 보기 등) — 링크와 같은 모양, 시트에서는 TOUCH_TARGET 높이. */
function TextButton({ onClick, variant, children, pressed }: { onClick: () => void; variant: "side" | "sheet"; children: React.ReactNode; pressed?: boolean }) {
  return (
    <button
      onClick={onClick} aria-pressed={pressed}
      style={{ background: "none", border: "none", padding: 0, color: "var(--link)", fontSize: FS[0], cursor: "pointer", minHeight: variant === "sheet" ? TOUCH_TARGET : undefined, fontFamily: "inherit" }}
    >
      {children}
    </button>
  );
}

/** 보기 전환 `옮긴 해별로 | 어디서 어디로`(주소 moves=) — 렌즈 세그먼트와 같은 모양 · 폴드는 누르는 높이 44. */
function MovesSwitch({ by, onBy, variant }: { by: MovesView["by"]; onBy: (by: MovesView["by"]) => void; variant: "side" | "sheet" }) {
  const opts: { key: MovesView["by"]; text: string }[] = [{ key: "year", text: MOVES_BY_YEAR }, { key: "pair", text: MOVES_BY_PAIR }];
  return (
    <div role="radiogroup" aria-label="오간 사람 보기" style={{ display: "flex", gap: 4, marginTop: GAP.inner }}>
      {opts.map((o) => (
        <button
          key={o.key} type="button" role="radio" aria-checked={by === o.key} onClick={() => onBy(o.key)}
          style={{ ...seg(by === o.key), minHeight: variant === "sheet" ? TOUCH_TARGET : seg(false).minHeight, whiteSpace: "nowrap" }}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

/** 서로 다른 사람 수(묶음들). */
const distinctPeople = (log: MoveLog, groups: readonly MoveGroup[]): number =>
  new Set(groups.flatMap((g) => g.moves.map((i) => log.moves[i]?.authorId).filter((x): x is string => x != null))).size;

/** 오간 사람 목록 — 보기 둘(옮긴 해별로 · 어디서 어디로)이 같은 묶음 행(MoveGroupRow) · 기관 거르기(ent) · 두 기관이 함께 적힌 사람(옮긴 것으로 세지 않음).
 *  묶음을 누르면 카드(MovesCard)와 지도. 해별 보기는 옮긴 해(새 기관 소속으로 논문에 처음 적힌 해)로만 나누고 끝 칸은 `옮긴 해를 모름 — 지금 소속 확인만 있음`. */
export function MovesList({ log, view, onView, onLens, onPickPaper, load, onRetry, variant, onClose }: {
  log: MoveLog | null; view: MovesView; onView: (patch: Partial<MovesView>) => void; onLens: (l: PeopleLensKey) => void;
  onPickPaper: (paperId: string) => void; load: PeopleLoad; onRetry: () => void; variant: "side" | "sheet"; onClose: () => void;
}) {
  const groups = log ? visibleGroups(log, view) : [];
  const coListings = log ? visibleCoListings(log, view.ent) : [];
  const fam = log ? entFamily(log, view.ent) : null;
  const sections: { key: string; label: string; year: string | null; groups: MoveGroup[] }[] = [];
  if (view.by === "year") {
    for (const g of groups) {
      const last = sections[sections.length - 1];
      if (last && last.year === g.year) last.groups.push(g);
      else sections.push({ key: g.year ?? "none", label: "", year: g.year, groups: [g] });
    }
  } else if (groups.length > 0) sections.push({ key: "pair", label: "", year: null, groups });
  for (const s of sections) {
    const n = log ? distinctPeople(log, s.groups) : 0;
    s.label = view.by === "pair" ? `오간 사람 ${n}명` : s.year ? yearSectionText(s.year, n) : `${UNKNOWN_YEAR_SECTION} · ${n}명`;
  }
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <CardHead kindLabel={FIND_COPY.people} title="누가 어디서 어디로" meta={MOVES_LIST_META} />
      <LensSeg lens="moves" onLens={onLens} variant={variant} />
      <MovesSwitch by={view.by} onBy={(by) => onView({ by })} variant={variant} />
      {view.by === "year" && <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>{MOVE_YEAR_HELP}</div>}
      {view.ent && log && (
        <div style={{ ...MUTED_LINE, display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap", marginTop: GAP.inner }}>
          <span>{fam ? movesFilterText(nameIn(log, fam)) : MOVES_FILTER_EMPTY}</span>
          <TextButton variant={variant} onClick={() => onView({ ent: null, grp: null, who: null })}>{SHOW_ALL_MOVES}</TextButton>
        </div>
      )}
      {load === "loading" && <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>불러오는 중</div>}
      {load === "failed" && <div style={{ marginTop: GAP.inner }}><LoadFailedLine text={LIST_LOAD_FAILED} onRetry={onRetry} /></div>}
      {load === "ready" && log && groups.length === 0 && !view.ent && <div style={{ ...MUTED_LINE, marginTop: GAP.inner }}>{MOVES_EMPTY}</div>}
      {log && sections.map((s) => (
        <CardSection key={s.key} label={s.label}>
          {s.groups.map((g) => (
            <MoveGroupRow
              key={g.key} from=""
              segs={groupRowSegs(log, g, { showYears: view.by === "pair", showUnknown: view.by === "pair", links: false })}
              onClick={() => onView({ grp: g.key, who: null })}
            />
          ))}
        </CardSection>
      ))}
      {log && coListings.length > 0 && (
        <CardSection label={CO_LISTED_SECTION}>
          <div style={{ ...MUTED_LINE, marginBottom: 4 }}>{CO_LISTED_SECTION_NOTE}</div>
          {coListings.map((c) => {
            const co = c.instId ? nameIn(log, c.thenId ?? c.instId) : c.raw;
            const { before, after } = asideParts("coListed", c.date);
            return (
              <MoveGroupRow
                key={`${c.authorId}|${c.paperId}|${c.version}|${c.raw}`} from=""
                segs={{
                  first: [
                    { text: c.authorName, tone: "text" }, DOT, { text: nameIn(log, c.withThenId) || nameIn(log, c.withInstId), tone: "text" }, DOT,
                    { text: before, tone: "muted" }, { text: co, tone: "text" }, { text: after, tone: "muted" },
                  ],
                  second: [{ text: c.title, tone: "muted" }],
                }}
                onClick={c.paperId ? () => onPickPaper(c.paperId!) : undefined}
              />
            );
          })}
        </CardSection>
      )}
    </CardShell>
  );
}

/** 카드 자리 줄의 해 칸 — `2020–2022 → 2022–2023` · 확인으로만 아는 쪽은 괄호 확인 달 `(2026년 11월 확인)`(화살 뒤에서 옮긴 달로 읽히지 않게 —
 *  사용자 11-18) · 그때 이름이 제목 이름과 다르면 이름을 앞에(`→ Google Brain 2020` — 그때 이름만, §17.1 규칙 6). */
export function moveYearsSegs(log: MoveLog, m: MoveEntry, fromTitle: string, toTitle: string): Seg[] {
  const side = (then: readonly string[], title: string, years: [string, string] | null, checked: string | null): Seg[] => {
    const segs: Seg[] = [];
    const only = then.length === 1 ? nameIn(log, then[0]) : "";
    if (only !== "" && only !== title) segs.push({ text: only, tone: "text" }, { text: " ", tone: "muted" });
    segs.push({ text: years ? yearSpan(years[0], years[1]) ?? EMPTY_CELL : checked ? checkParen(checkText(checked)) : EMPTY_CELL, tone: "muted", unit: true });
    return segs;
  };
  return [
    ...side(m.line.fromThen, fromTitle, m.line.fromYears, m.line.fromChecked),
    { text: " → ", tone: "muted" },
    ...side(m.line.toThen, toTitle, m.line.toYears, m.line.toChecked),
  ];
}

/** 카드의 사람 줄 — 옮김마다 한 줄(사람 순서 = 묶음 행과 같다). 열쇠 = 저자 id(같은 사람의 둘째 옮김부터는 |번호). 해 사슬을 누르면 그 사람의 사람
 *  카드(MoveLog.cards) · merged = 두 자리의 그때 이름 중 합쳐진 기관(카드 끝 덧말 한 번의 재료). */
export function moveLines(log: MoveLog, people: readonly MovePerson[], fromTitle: string, toTitle: string): (PositionLineView & { person: MovePerson })[] {
  return people.flatMap((p) => p.moves.map((m, i) => ({
    key: i === 0 ? p.authorId : `${p.authorId}|${i}`,
    cells: [[{ text: p.authorName, tone: "text" as const }], moveYearsSegs(log, m, fromTitle, toTitle)],
    card: log.cards[p.authorId] ?? null,
    merged: m.line.merged,
    person: p,
  })));
}

/** 이름 단추 — 같은 글 링크 모양(--text + 옅은 밑줄) · 누르면 지도에서 그 사람의 선만(다시 누르면 모두). */
const NAME_BUTTON: React.CSSProperties = {
  ...NAME_LINK, background: "none", border: "none", padding: 0, font: "inherit", fontSize: FS[0], cursor: "pointer", textAlign: "left",
};

/** 오간 사람 카드 — 제목에 두 기관 링크 한 번 · 도움말 한 번 · 사람마다 자리 줄(이름 = 지도에서 그 사람의 선만 · 해 사슬 = 사람 카드 · 줄 끝
 *  `저자 페이지`) · 합쳐진 기관 덧말 한 번 · 지도 범례. */
export function MovesCard({ log, pick, view, onView, variant, onClose }: {
  log: MoveLog; pick: MovesPick; view: MovesView; onView: (patch: Partial<MovesView>) => void;
  variant: "side" | "sheet"; onClose: () => void;
}) {
  const g = pick.group!;
  const from = currentPathWithQuery("/graph?mode=entity&lens=moves");
  const a = log.institutions[g.fromId], b = log.institutions[g.toId];
  const A = a?.name ?? "", B = b?.name ?? "";
  const span = moveYearSpan(log, g);
  // 머리 곁말 — 사람 수 · 옮긴 해 범위 · 해 모름(해별 보기의 끝 칸 묶음이면 "옮긴 해를 모름", 어디서 어디로 보기면 그 수)
  const meta = [
    `${g.people}명`, ...(span ? [`${yearSpan(span[0], span[1])}년`] : []),
    ...(view.by === "year" && g.year == null ? [UNKNOWN_YEAR_SHORT] : view.by === "pair" && g.unknownYear > 0 ? [unknownYearPeople(g.unknownYear)] : []),
  ];
  const lines = moveLines(log, pick.people, A, B);
  const instLink = (i: { name: string; slug: string } | undefined) =>
    i ? <a href={withFrom(`/institutions/${i.slug}`, from)} style={NAME_LINK}>{i.name}</a> : null;
  // 줄 끝 작은 글 링크 — 누르는 자리는 위아래로 넓히되(안쪽 여백 + 같은 크기의 바깥 음수 여백) 줄 높이는 글 한 줄 그대로(사람 줄이 두 배로 높아지지 않게)
  const linkSmall: React.CSSProperties = {
    color: "var(--muted)", fontSize: FS_BADGE, textDecoration: "underline", textDecorationColor: "var(--border)", textUnderlineOffset: 3,
    display: "inline-block", padding: `${(TOUCH_TARGET - 20) / 2}px 0 ${(TOUCH_TARGET - 20) / 2}px ${GAP.inner}px`, margin: `-${(TOUCH_TARGET - 20) / 2}px 0`,
  };
  return (
    <CardShell stripHue="var(--border)" onClose={onClose} variant={variant}>
      <div style={{ fontSize: FS_BADGE, letterSpacing: ".05em", color: CARD.muted, marginBottom: 2 }}>오간 사람</div>
      <h3 style={{ margin: 0, fontSize: FS[1], fontWeight: 600, lineHeight: 1.35, wordBreak: "keep-all" }}>
        {instLink(a)}<span style={{ color: CARD.muted, fontWeight: 400 }}>{" → "}</span>{instLink(b)}
      </h3>
      <div style={{ ...MUTED_LINE, display: "flex", gap: GAP.inner, flexWrap: "wrap", alignItems: "center", marginTop: 4 }}>
        <TextButton variant={variant} onClick={() => onView({ grp: null, who: null })}>← 목록</TextButton>
        <span>{meta.join(" · ")}</span>
      </div>
      {pick.person && (
        <div style={{ ...MUTED_LINE, display: "flex", gap: GAP.inner, alignItems: "center", flexWrap: "wrap", marginTop: GAP.inner }}>
          <span>{onlyPersonText(pick.person.authorName)}</span>
          <TextButton variant={variant} onClick={() => onView({ who: null })}>{ALL_PEOPLE}</TextButton>
        </div>
      )}
      <CardSection>
        <div style={{ ...MUTED_LINE, marginBottom: 4 }}>{moveCardHelp(A, B)}</div>
        <PositionLines
          rows={lines} mode="card" from={from} idPrefix="moves" label={`${A} → ${B}`}
          activeKey={pick.person?.authorId ?? null} short={variant === "side"}
          renderLead={(row) => {
            const p = lines.find((l) => l.key === row.key)!.person;
            const active = pick.person?.authorId === p.authorId;
            return (
              <>
                <button type="button" aria-pressed={active} onClick={() => onView({ who: active ? null : p.authorSlug })}
                  style={{ ...NAME_BUTTON, fontWeight: active ? 600 : 400, minHeight: variant === "sheet" ? TOUCH_TARGET : undefined }}>
                  {p.authorName}
                </button>
                {!p.verified && <span style={{ color: CARD.muted }}>{` ${IDENTITY_UNCHECKED}`}</span>}
              </>
            );
          }}
          renderEnd={(row) => {
            const p = lines.find((l) => l.key === row.key)!.person;
            return <a href={withFrom(`/authors/${p.authorSlug}`, from)} style={linkSmall}>{AUTHOR_PAGE}</a>;
          }}
        />
        {/* 카드 끝 합쳐진 기관 덧말 한 번(§17.1 규칙 6) — 줄에 그때 이름으로 선 기관(`2014–2017 → Google Brain 2020`) */}
        <MergeNote facts={unionMergeFacts(lines.map((l) => l.merged))} style={{ marginTop: 6 }} />
      </CardSection>
      <CardSection>
        <div style={MUTED_LINE}>{moveSkyLegend(A, B)}</div>
      </CardSection>
    </CardShell>
  );
}
