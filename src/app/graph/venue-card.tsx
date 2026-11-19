"use client";

// 출처 카드(07-20 재작성 — CardShell 조립):
//   상세(VenueDetailCard) = named 레인 클릭. ① 정체(왼쪽 금 스트립 · 출처명 · 편수·연도).
//     ② 분야 구성 막대(앵커 색·비율 — areaBreakdown은 count만, 비율은 count/total 렌더 계산).
//     ③ 대표작(피인용 top) — 행 클릭=지도 점화(onSelectPaper)·호버=스포트라이트(onHoverPaper).
//     ④ 시간 경계(최초/최신 — 중립색 1줄, 클릭=점화). ⑤ 오가는 출처(← Cited by 청록 / → Cites 금).
//   간이(VenueSimpleCard) = minor·unpublished 레인 클릭 — 같은 셸. minor는 개별 출처 목록,
//     unpublished는 설명 문구. 대표작은 상세와 동일하게 클릭=점화.

import type { VenueCard as VenueCardData } from "@/insights/venue-card";
import type { VenueListRow } from "@/graph/venue-sky";
import { VENUE_COPY } from "@/graph/mode-copy";
import { CardShell, CardHead, CardSection, CardRow, CARD } from "./card-shell";
// G-2b: 지역 상수를 공용 승격(@/app/ui) — 클램프 2규칙(제목 1줄/요약 2줄)의 단일 출처.
import { clampInline } from "@/app/ui";
import { NONE_SLUG } from "@/insights/venue-constants";
import { FS, FS_BADGE, GAP, TOUCH_TARGET } from "@/app/home/home-scale";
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

/** 간이 카드 데이터(graph3-client venueSimpleCard useMemo 반환 형태 — 타입만 명명). years = 가스(게재 전)의 해마다 수 글(늦은 해부터).
 *  split = 가스 안 별의 확인 결과 한 줄(VENUE_COPY.gasSplit — 출처 없음 · 출처 못 정함 · 아직 찾아보지 않음) · unsure = 출처를 못 정한 별(늦게 발표된 순). */
export type VenueSimpleCardData = {
  kind: "minor" | "unpublished";
  title: string;
  count: number;
  yearMin: number | null;
  yearMax: number | null;
  members: { slug: string; short: string; count: number }[];
  topPapers: { id: string; title: string; citationCount: number | null }[];
  years?: string[];
  split?: string;
  unsure?: { id: string; title: string; citationCount: number | null }[];
};

/** 가스 카드의 출처 못 정함 목록 — 다 싣는 상한(넘으면 "외 N편"). 못 정한 별은 몇 편뿐이라(2026-11-19 실측 3) 목록이 카드를 덮지 않는다. */
const GAS_UNSURE_SHOWN = 5;

/** 폴드 시트에서 목록으로 돌아가는 줄(목록에서 고른 카드만). */
function BackToList({ onBack }: { onBack?: () => void }) {
  if (!onBack) return null;
  return (
    <button
      type="button" onClick={onBack}
      style={{ background: "none", border: "none", padding: 0, marginBottom: GAP.inner, color: "var(--link)", fontSize: FS_BADGE, cursor: "pointer", minHeight: TOUCH_TARGET / 2 }}
    >
      {VENUE_COPY.listBack}
    </button>
  );
}

/** 편수 · 연도 범위 메타 문자열(상세·간이 공용). */
function metaLine(count: number, yearMin: number | null, yearMax: number | null): string {
  const yr = yearMin != null
    ? (yearMax != null && yearMax !== yearMin ? `${yearMin}–${yearMax}` : `${yearMin}`)
    : null;
  return [`${count}편`, yr].filter(Boolean).join(" · ");
}

export function VenueDetailCard({ card, onClose, onSelectPaper, onHoverPaper, variant = "side", onBack }: {
  card: VenueCardData; onClose: () => void;
  onSelectPaper: (id: string) => void; onHoverPaper: (id: string | null) => void;
  /** 폴드(§13): 아래 시트 안 블록 — 목록에서 골랐으면 onBack(← 학회·저널 목록). */
  variant?: "side" | "sheet"; onBack?: () => void;
}) {
  const total = card.count || 1; // 분야 비율 분모(0 나눗셈 방지)
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose} variant={variant}>
      <BackToList onBack={onBack} />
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

export function VenueSimpleCard({ card, onClose, onSelectPaper, onHoverPaper, variant = "side", onBack }: {
  card: VenueSimpleCardData; onClose: () => void;
  onSelectPaper: (id: string) => void; onHoverPaper: (id: string | null) => void;
  variant?: "side" | "sheet"; onBack?: () => void;
}) {
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose} variant={variant}>
      <BackToList onBack={onBack} />
      <CardHead kindLabel="출처" title={card.title} meta={metaLine(card.count, card.yearMin, card.yearMax)} />

      {/* 성격 안내 — 기타 = 1~2편씩 실린 학회·저널을 묶은 물줄기 / 가스 = 아직 게재 전(옛 "arXiv로 직행"은 실릴 수 있는 논문을 단정했다) */}
      <CardSection>
        <div style={{ color: CARD.muted, fontSize: FS_BADGE, lineHeight: 1.5 }}>
          {card.kind === "minor" ? VENUE_COPY.minorAbout : VENUE_COPY.gasAbout}
        </div>
      </CardSection>

      {/* 가스 안 별의 확인 결과(v8.8 · 2026-11-19) — 못 정한 별은 "출처 없음"과 한 덩어리로 세지 않는다(실렸을 수 있다). 고르면 그 별로. */}
      {card.kind === "unpublished" && card.split && (
        <CardSection label="가스 안 별">
          <div style={{ fontSize: FS[0], color: "var(--text)", lineHeight: 1.6 }}>{card.split}</div>
        </CardSection>
      )}
      {card.kind === "unpublished" && card.unsure && card.unsure.length > 0 && (
        <CardSection label={VENUE_COPY.gasUnsureTitle(card.unsure.length)} aside={<span style={{ color: CARD.muted, fontWeight: 400 }}>클릭 → 그 별로</span>}>
          {card.unsure.slice(0, GAS_UNSURE_SHOWN).map((p) => (
            <CardRow key={p.id} dir="" title={p.title}
              onClick={() => onSelectPaper(p.id)} onHover={(on) => onHoverPaper(on ? p.id : null)} />
          ))}
          {card.unsure.length > GAS_UNSURE_SHOWN && (
            <div style={{ fontSize: FS_BADGE, color: CARD.muted, padding: "3px 0" }}>외 {card.unsure.length - GAS_UNSURE_SHOWN}편</div>
          )}
        </CardSection>
      )}

      {/* 가스: 해마다 아직 게재 전인 수와 그해 논문 몫 — 가스 면적은 편수를 정확히 읽게 하지 않는다(수는 글로, 검토 §4.7 안 2) */}
      {card.kind === "unpublished" && card.years && card.years.length > 0 && (
        <CardSection label={VENUE_COPY.gasYears}>
          <div style={{ fontSize: FS[0], color: "var(--text)", lineHeight: 1.6 }}>
            {card.years.map((y) => <div key={y}>{y}</div>)}
          </div>
        </CardSection>
      )}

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

/** 해마다 편수의 작은 물줄기 그림(행 끝 — 지도의 그 물줄기 실루엣을 한 줄로). 막대 높이 = 그해 편수 ÷ 그 물줄기 최댓값. 색은 카드 중립(새 색 없음). */
function YearSpark({ years }: { years: number[] }) {
  const n = years.length;
  if (n === 0) return null;
  const max = Math.max(1, ...years);
  const W = 84, H = 16, bw = W / n;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden style={{ flex: "0 0 auto", display: "block" }}>
      {years.map((c, i) => c > 0 ? (
        <rect key={i} x={i * bw + bw * 0.15} y={H - (H * c) / max} width={bw * 0.7} height={(H * c) / max} rx={0.5} fill={CARD.neutral} opacity={0.75} />
      ) : null)}
    </svg>
  );
}

/** 폴드·폰의 학회·저널 목록(지도 UX §13 — 이름표의 짝): 물줄기마다 이름 · 편수 · 해 범위 · 해마다 막대 · 발표 시기가 가장 늦은 논문 둘(날짜 먼저 —
 *  용어집 규칙 2, 상대 시간어 "최근"을 쓰지 않는다). 지도와 같은 순서(편수 순 물줄기 →
 *  기타 → 아직 게재 전). 행을 누르면 지도가 그 물줄기로 가고 같은 시트가 그 물줄기 카드가 된다. 최근 논문 제목을 누르면 그 별을 고른다.
 *  학회를 보는 표준 형식은 순위 목록이다(검토 R24 Google Scholar Metrics · R4 Inciteful) — 460에서 숨는 작은 물줄기 이름도 여기서는 다 읽힌다. */
export function VenueList({ rows, gasCount, onPick, onSelectPaper, onClose, variant = "sheet", recentWhen }: {
  rows: VenueListRow[]; gasCount: number;
  onPick: (key: string) => void; onSelectPaper: (id: string) => void; onClose: () => void;
  variant?: "side" | "sheet";
  /** 발표 시기 → "2026년 10월"(화면 말 — 절대 날짜). */
  recentWhen: (t: number | null) => string;
}) {
  const lanes = rows.filter((r) => r.kind !== "unpublished").length;
  return (
    <CardShell stripHue={CARD.gold} onClose={onClose} variant={variant}>
      <CardHead kindLabel={VENUE_COPY.listChip} title={VENUE_COPY.listTitle} meta={VENUE_COPY.listMeta(lanes, gasCount)} />
      <CardSection>
        {rows.map((r) => (
          <div
            key={r.key} role="button" tabIndex={0}
            onClick={() => onPick(r.key)}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(r.key); } }}
            style={{ padding: `${GAP.inner}px 0`, borderTop: `1px solid ${CARD.rowBorder}`, cursor: "pointer", minHeight: TOUCH_TARGET }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: GAP.inner }}>
              <span style={{ flex: 1, minWidth: 0, fontSize: FS[0], fontWeight: 600, color: r.kind === "unpublished" ? CARD.neutral : "var(--text)", ...clampInline }} title={r.name}>
                {r.name}
              </span>
              <span style={{ flex: "0 0 auto", fontSize: FS_BADGE, color: CARD.muted }}>
                {r.count}편{r.yearMin != null ? ` · ${r.yearMin === r.yearMax ? r.yearMin : `${r.yearMin}–${r.yearMax}`}` : ""}
              </span>
              <YearSpark years={r.years} />
            </div>
            {r.recent.map((p) => (
              <div
                key={p.id}
                onClick={(e) => { e.stopPropagation(); onSelectPaper(p.id); }}
                style={{ marginTop: 3, fontSize: FS_BADGE, color: CARD.muted, ...clampInline }}
                title={p.title}
              >
                {recentWhen(p.t)} · <span style={{ color: CARD.neutral }}>{p.title}</span>
              </div>
            ))}
          </div>
        ))}
      </CardSection>
    </CardShell>
  );
}
