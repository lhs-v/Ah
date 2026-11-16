"use client";
/**
 * 사람 보기 화면 조각(엔티티 지도 스펙 §9 · 2026-11-15 기관·저자 리뉴얼 시안) — 목록과 카드. 지도 쪽(별자리·흐림·구도)은 graph3-client.
 *   목록 = ① "내 앵커마다 어느 기관·누가 이끄나" — 앵커 줄마다 상위 PEOPLE_TOP_N(그 앵커에 든 논문 수 → 서재가 인용한 수) · 올해 몰린 곳 표시(②).
 *   카드 = ③ "그 기관·사람이 내 하늘 어디에 빛을 남겼나" — 고르면 지도에서 그 별들이 별자리로 이어지고, 카드는 앵커별 편수·논문(연도순)·
 *          함께한 곳(④ 공저·이동)·서재 안 인용을 목록으로 둔다(옛 지도의 선·점선·껍질 대신).
 *   데스크톱 = 오른쪽 카드 자리(CardShell side), 폴드 = 아래 시트(variant sheet) — 같은 내용.
 */
import type React from "react";
import type { EntityMap, EntityNode, Lens } from "@/entity-map/types";
import { peopleByAnchor, anchorCountsOf, relatedOf, risingOf, RISING_MIN } from "@/graph/people-lens";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorBarStyle } from "@/app/anchor-star";
import { currentPathWithQuery, withFrom } from "@/app/nav-back";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import { CARD, CardHead, CardRow, CardSection, CardShell, SigChip, clamp2 } from "./card-shell";
import { seg } from "./panel-style";

const LENS_NAME: Record<Lens, string> = { institution: "기관", author: "저자" };
const COUNTER: Record<Lens, string> = { institution: "곳", author: "명" };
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

/** 사람 보기 목록 — 렌즈(기관·저자) · 앵커 줄마다 이끄는 곳. */
export function PeopleList({ map, lens, onLens, onSelect, nowYear, loading, variant, onClose }: {
  map: EntityMap | null; lens: Lens; onLens: (l: Lens) => void; onSelect: (id: string) => void; nowYear: number;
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
      <div style={{ display: "flex", gap: 4, marginTop: GAP.inner }}>
        {(["institution", "author"] as const).map((l) => (
          <button key={l} onClick={() => onLens(l)} style={seg(lens === l)} aria-pressed={lens === l}>{LENS_NAME[l]}</button>
        ))}
      </div>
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

/** 사람 보기 카드 — 고른 기관·사람이 내 하늘에 남긴 빛. 논문 행 = 지도에서 그 별 고르기(onPickPaper). */
export function PeopleCard({ map, node, nowYear, onsky, onBack, onClose, onSelect, onPickPaper, variant }: {
  map: EntityMap; node: EntityNode; nowYear: number;
  /** 지도에 보이는 이 엔티티의 별 수(별자리로 이어진 수) */
  onsky: number;
  onBack: () => void; onClose: () => void; onSelect: (id: string) => void; onPickPaper: (paperId: string) => void;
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
        {near.length === 0 ? <Empty /> : near.map((x) => (
          <CardRow
            key={x.id}
            dir={node.kind === "institution" ? (x.out ? "→" : "←") : "공저"}
            dirColor={node.kind === "institution" ? (x.out ? CARD.gold : CARD.teal) : undefined}
            title={x.name}
            insight={node.kind === "institution" ? (x.out ? `${node.name}에서 옮겨 감` : `${node.name}으로 옮겨 옴`) : null}
            signals={<SigChip on>{`${x.count}${node.kind === "institution" ? "명" : "편"}`}</SigChip>}
            onClick={() => onSelect(x.id)}
          />
        ))}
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
