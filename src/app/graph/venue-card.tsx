"use client";

// 출처 카드(07-20 재작성 — CardShell 조립):
//   상세(VenueDetailCard) = named 레인 클릭. ① 정체(왼쪽 금 스트립 · 출처명 · 편수·연도).
//     ② 분야 구성 막대(앵커 색·비율 — areaBreakdown은 count만, 비율은 count/total 렌더 계산).
//     ③ 대표작(피인용 top) — 행 클릭=지도 점화(onSelectPaper)·호버=스포트라이트(onHoverPaper).
//     ④ 시간 경계(최초/최신 — 중립색 1줄, 클릭=점화). ⑤ 오가는 출처(← Cited by 청록 / → Cites 금).
//   간이(VenueSimpleCard) = minor·unpublished 레인 클릭 — 같은 셸. minor는 개별 출처 목록,
//     unpublished는 설명 문구. 대표작은 상세와 동일하게 클릭=점화.

import type { VenueCard as VenueCardData } from "@/insights/venue-card";
import { CardShell, CardHead, CardSection, CardRow, CARD } from "./card-shell";
// G-2b: 지역 상수를 공용 승격(@/app/ui) — 클램프 2규칙(제목 1줄/요약 2줄)의 단일 출처.
import { clampInline } from "@/app/ui";
import { NONE_SLUG } from "@/insights/venue-constants";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { anchorInks } from "@/graph/light-color";
import { AnchorStar, anchorGlowLayer, anchorGlowInk } from "@/app/anchor-star";

/** 카드 → 밖으로 나가는 행동 줄(감사 B5 A108 — 출처 카드는 href가 0인 막다른 카드였다). 서재 필터(slug 있을 때)와
 *  출처 목록(/venues). 두 목적지 모두 목록 화면이라 ?from을 읽지 않는다 — 싣지 않는다(복귀는 nav 탭). */
function VenueCardLinks({ slug }: { slug: string | null }) {
  const link: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  return (
    <CardSection>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: FS[0] }}>
        {slug && <a href={`/library?venue=${encodeURIComponent(slug)}`} style={link}>서재에서 이 출처 →</a>}
        <a href="/venues" style={link}>출처 목록 →</a>
      </div>
    </CardSection>
  );
}

/** 간이 카드 데이터(graph3-client venueSimpleCard useMemo 반환 형태 — 타입만 명명). */
export type VenueSimpleCardData = {
  kind: "minor" | "unpublished";
  title: string;
  count: number;
  yearMin: number | null;
  yearMax: number | null;
  members: { slug: string; short: string; count: number }[];
  topPapers: { id: string; title: string; citationCount: number | null }[];
};

/** 편수 · 연도 범위 메타 문자열(상세·간이 공용). */
function metaLine(count: number, yearMin: number | null, yearMax: number | null): string {
  const yr = yearMin != null
    ? (yearMax != null && yearMax !== yearMin ? `${yearMin}–${yearMax}` : `${yearMin}`)
    : null;
  return [`${count}편`, yr].filter(Boolean).join(" · ");
}

export function VenueDetailCard({ card, onClose, onSelectPaper, onHoverPaper }: {
  card: VenueCardData; onClose: () => void;
  onSelectPaper: (id: string) => void; onHoverPaper: (id: string | null) => void;
}) {
  const total = card.count || 1; // 분야 비율 분모(0 나눗셈 방지)
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose}>
      <CardHead kindLabel="출처" title={card.shortName ?? card.slug} meta={metaLine(card.count, card.yearMin, card.yearMax)} />

      {/* 분야 구성 막대 — pct는 count/total로 계산(areaBreakdown엔 count만) */}
      {card.areaBreakdown.length > 0 && (
        <CardSection label="앵커 구성">
          {/* 앵커 구성 막대 = 앵커 빛(몸은 중간 색 조각, 아래 흐린 조각 층이 둘레만 번진다 — 화면 곳곳과 같은 문법) */}
          <div style={{ position: "relative", display: "flex", height: 8, margin: "0 0 6px" }}>
            <span aria-hidden style={anchorGlowLayer(4)}>
              {card.areaBreakdown.map((a) => <span key={a.key} style={{ width: `${(a.count / total) * 100}%`, background: anchorGlowInk(a.hue) }} />)}
            </span>
            <div style={{ position: "relative", display: "flex", width: "100%", height: "100%", borderRadius: 4, overflow: "hidden" }}>
              {card.areaBreakdown.map((a) => (
                <span key={a.key} style={{ width: `${(a.count / total) * 100}%`, background: anchorInks(a.hue).mid }} title={`${a.name} ${a.count}편`} />
              ))}
            </div>
          </div>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", fontSize: FS_BADGE, color: "#aeb6d6" }}>
            {card.areaBreakdown.map((a) => (
              <span key={a.key}>
                <AnchorStar hue={a.hue} size={8} style={{ marginRight: 4 }} />
                {a.name} {Math.round((a.count / total) * 100)}%
              </span>
            ))}
          </div>
        </CardSection>
      )}

      {/* 대표작 — 클릭=지도 점화 */}
      {card.topPapers.length > 0 && (
        <CardSection label="대표작" aside={<span style={{ color: CARD.muted, fontWeight: 400 }}>클릭 → 지도 점화</span>}>
          {card.topPapers.map((p) => (
            <CardRow key={p.id} dir="" title={p.title}
              onClick={() => onSelectPaper(p.id)} onHover={(on) => onHoverPaper(on ? p.id : null)}
              signals={p.citationCount != null ? <span style={{ fontSize: FS_BADGE, color: CARD.muted }}>인용 {p.citationCount.toLocaleString()}</span> : undefined} />
          ))}
        </CardSection>
      )}

      {/* 시간 경계 — 최초/최신 중립색, 클릭=점화 */}
      <CardSection label="시간 경계">
        <div style={{ display: "flex", gap: 16, fontSize: FS[0] }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>최초</div>
            <div style={{ color: CARD.neutral, cursor: "pointer", ...clampInline }} onClick={() => onSelectPaper(card.earliest.id)} title={card.earliest.title}>{card.earliest.title}</div>
          </div>
          {card.latest.id !== card.earliest.id && (
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: FS_BADGE, color: CARD.muted }}>최신</div>
              <div style={{ color: CARD.neutral, cursor: "pointer", ...clampInline }} onClick={() => onSelectPaper(card.latest.id)} title={card.latest.title}>{card.latest.title}</div>
            </div>
          )}
        </div>
      </CardSection>

      {/* 오가는 출처 — ← Cited by(청록·피인용) / → Cites(금·인용) */}
      {(card.inflow.length > 0 || card.outflow.length > 0) && (
        <CardSection label="오가는 출처">
          {card.inflow.length > 0 && (
            <div style={{ display: "flex", gap: 8, fontSize: FS[0], padding: "3px 0" }}>
              <span style={{ flex: "0 0 64px", color: CARD.teal, fontSize: FS_BADGE }}>← Cited by</span>
              <span style={{ flex: 1, minWidth: 0 }}>{card.inflow.map((f) => `${f.short ?? f.slug ?? "미게재"} ${f.n}`).join(" · ")}</span>
            </div>
          )}
          {card.outflow.length > 0 && (
            <div style={{ display: "flex", gap: 8, fontSize: FS[0], padding: "3px 0" }}>
              <span style={{ flex: "0 0 64px", color: CARD.gold, fontSize: FS_BADGE }}>→ Cites</span>
              <span style={{ flex: 1, minWidth: 0 }}>{card.outflow.map((f) => `${f.short ?? f.slug ?? "미게재"} ${f.n}`).join(" · ")}</span>
            </div>
          )}
        </CardSection>
      )}
      <VenueCardLinks slug={card.slug} />
    </CardShell>
  );
}

export function VenueSimpleCard({ card, onClose, onSelectPaper, onHoverPaper }: {
  card: VenueSimpleCardData; onClose: () => void;
  onSelectPaper: (id: string) => void; onHoverPaper: (id: string | null) => void;
}) {
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose}>
      <CardHead kindLabel="출처" title={card.title} meta={metaLine(card.count, card.yearMin, card.yearMax)} />

      {/* 성격 안내 — minor=개별 산재 / unpublished=arXiv 직행 */}
      <CardSection>
        <div style={{ color: CARD.muted, fontSize: FS_BADGE, lineHeight: 1.5 }}>
          {card.kind === "minor"
            ? "1~2편씩 산재한 개별 출처를 한 레인으로 묶었습니다."
            : "정식 게재 없이 arXiv로 직행한 논문입니다."}
        </div>
      </CardSection>

      {/* minor: 개별 출처 목록 */}
      {card.kind === "minor" && card.members.length > 0 && (
        <CardSection label="개별 출처">
          <div style={{ fontSize: FS[0], color: "var(--text)" }}>
            {card.members.map((m, i) => (
              <span key={m.slug}>
                {i > 0 && <span style={{ color: CARD.muted }}> · </span>}
                {m.short}<span style={{ color: CARD.muted }}> {m.count}</span>
              </span>
            ))}
          </div>
        </CardSection>
      )}

      {/* 대표작 — 상세와 동일하게 클릭=지도 점화 */}
      {card.topPapers.length > 0 && (
        <CardSection label="대표작" aside={<span style={{ color: CARD.muted, fontWeight: 400 }}>클릭 → 지도 점화</span>}>
          {card.topPapers.map((p) => (
            <CardRow key={p.id} dir="" title={p.title}
              onClick={() => onSelectPaper(p.id)} onHover={(on) => onHoverPaper(on ? p.id : null)}
              signals={p.citationCount != null ? <span style={{ fontSize: FS_BADGE, color: CARD.muted }}>인용 {p.citationCount.toLocaleString()}</span> : undefined} />
          ))}
        </CardSection>
      )}
      {/* minor는 여러 출처를 묶은 레인이라 서재 필터 대상이 없다 — 목록 링크만. 미게재는 예약 키로 서재 필터. */}
      <VenueCardLinks slug={card.kind === "unpublished" ? NONE_SLUG : null} />
    </CardShell>
  );
}
