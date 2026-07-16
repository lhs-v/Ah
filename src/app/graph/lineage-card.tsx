"use client";

import { useEffect, useState } from "react";
import { TierBadge } from "@/app/ui";

type Item = { id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null; tier: "load" | "nominal" | null; grade: number; influential: boolean; mentionCount: number; sections: string[] };
type Lineage = { ancestors: Item[]; descendants: Item[]; wikiSlug: string | null; selfDate: string | null; crossCount: number };

/** L2 카드 확장 데이터(E-2 §1.9 예약 → E-4 Task 6 이행) — 부모(graph3-client)가 G2Node+stats에서 계산해 주입.
 *  카드는 이 값을 표시만 한다(자체 fetch 금지 — 계보 1콜 외 무통신). null 필드는 렌더 생략. */
export type CardExtra = {
  implSiblings: number;         // 구현 형제(repoKeys 교집합) 편수
  intentPct: number | null;     // 성격비(methodology %) — stats 미로드면 null
  generationDepth: number | null; // 세대 깊이(발행연도 − median citedYear) — null이면 생략
  officialRepoStars: number | null; // 공식 레포 스타(없으면 null)
  hasModel: boolean;
  modelCount: number;
  // Task 6 계량·칩 편입(전부 G2Node에서 주입 — fetch 없음)
  degree: number;               // 연결(직계 인용 이웃 수)
  reception: number;            // 반향(피인용 계량)
  citationCount: number | null; // S2 실제 인용수(미수확 null)
  influentialCitationCount: number | null; // S2 영향력 인용수(미수확 null)
  taskLabel: string | null;     // primaryTaskSlug 프리티(태스크 칩) — 없으면 생략
  areaName: string | null;      // 내 Area 표시명(색 스트립 레이블)
};

/** slug(image-classification) → 표시 라벨(Image Classification). null·빈값은 null. */
function prettyTask(slug: string | null): string | null {
  if (!slug) return null;
  const s = slug.replace(/[-_]+/g, " ").trim();
  if (!s) return null;
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** 발행일(2017-06 또는 2017-06-12) → 연도 문자열. 없으면 null. */
function yearOf(date: string | null): string | null {
  if (!date) return null;
  const m = /^(\d{4})/.exec(date);
  return m ? m[1] : null;
}

/** 관계 요약 1줄 압축: 상위 N편 제목을 " · "로, 문맥(intent·insight) 1개를 title 툴팁으로 붙인다. */
function RelationSummary({ items, color, label, topN }: { items: Item[]; color: string; label: string; topN: number }) {
  if (items.length === 0) return <span style={{ opacity: 0.4 }}>{label} 없음</span>;
  const top = items.slice(0, topN);
  const rest = items.length - top.length;
  // 문맥 툴팁: 첫 항목의 insight 우선, 없으면 intent. (플랜: 문맥 1개 title 툴팁)
  const ctx = top[0]?.insight || top[0]?.intent || null;
  return (
    <span title={ctx ?? undefined}>
      <span style={{ color, fontWeight: 600 }}>{label}</span>{" "}
      <span style={{ opacity: 0.9 }}>{top.map((t) => t.title).join(" · ")}</span>
      {rest > 0 && <span style={{ opacity: 0.5 }}> 외 {rest}</span>}
    </span>
  );
}

export function LineageCard({
  node,
  extra,
  onClose,
  onCompare,
  onLineageOnly,
  lineageOnlyActive,
  canLineageOnly,
  onCollect,
  onShelve,
  fireDepth,
  onFireDepth,
}: {
  // E-3 §1.10: lane 철거 — 카드는 id·title·hue·kind만 소비.
  node: { id: string; title: string; hue?: string | null; isStub?: boolean } | null;
  extra?: CardExtra | null;
  onClose: () => void;
  /** 비교에 추가(부모가 compareIds에 이 노드를 A로 세팅). 미지원이면 버튼 생략. */
  onCompare?: () => void;
  /** 계보만 남기기 토글(부모가 lineageOnly 토글). geneology 모드 아니면 canLineageOnly=false로 비활성. */
  onLineageOnly?: () => void;
  lineageOnlyActive?: boolean;
  canLineageOnly?: boolean;
  /** 스텁 [+수집] — 스텁 노드일 때만. 부모가 수집 인큐. */
  onCollect?: () => void;
  /** 지도에서 내리기(F-1 §6.6) — active 실물 논문일 때만. 부모가 shelved 전환+재배분 전이+선택 해제. */
  onShelve?: () => void;
  /** 계보 깊이(사용자 07-15): 점화 조상/후손 세대 수(1~4). onFireDepth와 함께 주어질 때만 세그먼트 노출. */
  fireDepth?: number;
  onFireDepth?: (d: number) => void;
}) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [error, setError] = useState(false);
  // 관계 상세 접이식(기본 접힘 — 요약 1줄로 스크롤 최소화, 플랜 Task 6). 펼치면 전체 목록.
  const [relOpen, setRelOpen] = useState(false);

  useEffect(() => {
    if (!node) return;
    setError(false);
    setLineage(null);
    setRelOpen(false);
    let cancelled = false;
    fetch(`/api/papers/${node.id}/lineage`)
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setLineage(d); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [node?.id]);

  // 인사이트 생성 동결(2026-07-14, 사용자 결정): 구 방식은 제목+초록만으로 관계를 추정해 환각 위험이
  // 구조적 — 캐시 757행 삭제(백업 storage/backup-edge-insights-2026-07-14.sql). 생성 트리거(순차
  // POST /api/insights)를 여기서 제거해 재생성을 차단한다. D-2에서 citation_mentions 증거 문장 기반으로
  // 재설계 시 이 자리에서 부활한다(/api/insights·generateInsight 모듈은 휴면 보존).

  if (!node) return null;

  const year = yearOf(lineage?.selfDate ?? null);
  const hue = node.hue ?? "var(--muted)";

  // 계보 상세 행(펼침 시) — 기존 조상·후손 목록(뱃지·문맥 포함). 회귀 없이 보존.
  const detailRow = (it: Item, color: string) => (
    <li key={it.id} style={{ marginBottom: 8, listStyle: "none" }}>
      <span style={{ color }}>{it.title}</span>
      {it.intent && <span style={{ fontSize: 11, opacity: 0.7 }}> · {it.intent}</span>}
      <TierBadge
        tier={it.tier}
        grade={it.grade}
        influential={it.influential}
        mentionCount={it.mentionCount}
        sections={it.sections}
      />
      {it.insight && <div style={{ fontSize: 12, opacity: 0.85 }}>{it.insight}</div>}
    </li>
  );

  const chipStyle: React.CSSProperties = { color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 8, padding: "1px 6px", whiteSpace: "nowrap" };
  const actionBtn: React.CSSProperties = {
    background: "none", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)",
    fontSize: 12, padding: "3px 8px", cursor: "pointer", whiteSpace: "nowrap",
  };

  return (
    <div
      style={{
        position: "absolute", top: 0, right: 0, zIndex: 3, width: 320, maxWidth: "90vw", height: "100%",
        background: "rgba(12,16,32,0.96)", color: "var(--text)", padding: 16,
        borderLeft: "1px solid var(--border)", overflowY: "auto", boxSizing: "border-box",
      }}
    >
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "var(--muted)", fontSize: 20, cursor: "pointer" }}>×</button>

      {/* ── 헤더: myArea 색 스트립 + 제목 + 연도 ────────────────────────────── */}
      <div style={{ display: "flex", gap: 8, paddingRight: 24 }}>
        <span style={{ flex: "0 0 4px", alignSelf: "stretch", background: hue, borderRadius: 2 }} title={extra?.areaName ?? undefined} />
        <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0, fontSize: 16, lineHeight: 1.25 }}>{node.title}</h3>
          <div style={{ fontSize: 11, opacity: 0.7, marginTop: 2 }}>
            {extra?.areaName ?? ""}{year ? `${extra?.areaName ? " · " : ""}${year}` : ""}
          </div>
        </div>
      </div>

      {/* ── 계보 깊이 세그먼트(사용자 07-15): 점화 조상/후손 세대 수 [1|2|3|4]. onFireDepth 있을 때만(점화 중). ──
           단축키 +/- 로도 증감(부모 키 핸들러). 기본 1 = 직계 1세대(정보 과다 해소). */}
      {onFireDepth && fireDepth != null && !node.isStub && (
        <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "12px 0 4px" }}>
          <span style={{ fontSize: 11, opacity: 0.7, whiteSpace: "nowrap" }}>계보 깊이</span>
          <div role="group" aria-label="계보 깊이" style={{ display: "inline-flex", border: "1px solid var(--border)", borderRadius: 6, overflow: "hidden" }}>
            {[1, 2, 3, 4].map((d) => {
              const active = fireDepth === d;
              return (
                <button
                  key={d}
                  onClick={() => onFireDepth(d)}
                  aria-pressed={active}
                  title={`조상·후손 ${d}세대까지 점화`}
                  style={{
                    background: active ? "var(--accent-teal)" : "none",
                    color: active ? "#0b0e1a" : "var(--text)",
                    border: "none", borderLeft: d > 1 ? "1px solid var(--border)" : "none",
                    fontSize: 12, fontWeight: active ? 600 : 400, padding: "3px 10px", cursor: "pointer", minWidth: 30,
                  }}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <span style={{ fontSize: 10, opacity: 0.5, whiteSpace: "nowrap" }}>+/−</span>
        </div>
      )}

      {/* ── 계량 1줄: 연결·반향·인용·영향력 ─────────────────────────────────── */}
      {extra && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, margin: "10px 0 8px", fontSize: 12, opacity: 0.9 }}>
          <span>연결 {extra.degree}</span>
          <span>반향 {extra.reception}</span>
          {extra.citationCount != null && <span>인용 {extra.citationCount.toLocaleString()}</span>}
          {extra.influentialCitationCount ? <span style={{ color: "var(--accent-gold)" }}>영향력 {extra.influentialCitationCount.toLocaleString()}</span> : null}
        </div>
      )}

      {/* ── 칩 1줄: 태스크·성격·구현형제·세대 / 코드★·모델 ────────────────── */}
      {extra && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "0 0 10px", fontSize: 11 }}>
          {extra.taskLabel && <span style={chipStyle}>{extra.taskLabel}</span>}
          {extra.intentPct != null && <span style={chipStyle}>방법 {extra.intentPct}%</span>}
          {extra.implSiblings > 0 && <span style={chipStyle}>구현 형제 {extra.implSiblings}</span>}
          {extra.generationDepth != null && <span style={chipStyle}>세대 +{extra.generationDepth.toFixed(1)}y</span>}
          {extra.officialRepoStars != null && (
            <span style={{ ...chipStyle, color: "var(--accent-gold)", border: "1px solid #6a5a2a" }}>코드 ★{extra.officialRepoStars >= 1000 ? `${(extra.officialRepoStars / 1000).toFixed(1)}k` : extra.officialRepoStars}</span>
          )}
          {extra.hasModel && (
            <span style={{ ...chipStyle, color: "#f2994a", border: "1px solid #6a4a2a" }}>모델 {extra.modelCount || "○"}</span>
          )}
        </div>
      )}

      {/* ── 관계 요약(유래·파급 각 Top3 압축, 문맥 1개 툴팁) + 주목 교차 수 ── */}
      {error ? (
        <p style={{ opacity: 0.6, color: "#e88", fontSize: 13 }}>계보를 불러오지 못했습니다.</p>
      ) : !lineage ? (
        <p style={{ opacity: 0.5, fontSize: 13 }}>불러오는 중…</p>
      ) : (
        <>
          <div style={{ fontSize: 12, lineHeight: 1.5, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
            <div style={{ marginBottom: 4 }}>
              <RelationSummary items={lineage.ancestors} color="var(--accent-gold)" label="◀ 유래" topN={3} />
            </div>
            <div>
              <RelationSummary items={lineage.descendants} color="var(--accent-teal)" label="파급 ▶" topN={3} />
            </div>
          </div>

          {lineage.crossCount > 0 && (
            <div style={{ fontSize: 12, marginTop: 8, color: "var(--accent-teal)" }} title="내 밑줄이 세상의 인용·반향 문장과 근접한 수(E-4 §5)">
              ✦ 주목 교차 {lineage.crossCount}
            </div>
          )}

          {/* 관계 상세 접이식(기본 접힘 — 스크롤 최소화). 펼치면 기존 조상·후손 목록(뱃지·insight). */}
          {(lineage.ancestors.length > 0 || lineage.descendants.length > 0) && (
            <>
              <button
                onClick={() => setRelOpen((v) => !v)}
                style={{ background: "none", border: "none", color: "var(--link)", fontSize: 12, cursor: "pointer", padding: "8px 0 0", display: "block" }}
              >
                {relOpen ? "관계 접기 ▲" : `관계 펼치기 ▼ (조상 ${lineage.ancestors.length}·후손 ${lineage.descendants.length})`}
              </button>
              {relOpen && (
                <div style={{ marginTop: 6 }}>
                  {lineage.ancestors.length > 0 && (
                    <>
                      <h4 style={{ color: "var(--accent-gold)", margin: "6px 0 4px", fontSize: 13 }}>◀ 영향 받음 (조상)</h4>
                      <ul style={{ padding: 0, margin: 0 }}>{lineage.ancestors.map((a) => detailRow(a, "var(--accent-gold)"))}</ul>
                    </>
                  )}
                  {lineage.descendants.length > 0 && (
                    <>
                      <h4 style={{ color: "var(--accent-teal)", margin: "10px 0 4px", fontSize: 13 }}>영향 줌 (후손) ▶</h4>
                      <ul style={{ padding: 0, margin: 0 }}>{lineage.descendants.map((d) => detailRow(d, "var(--accent-teal)"))}</ul>
                    </>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* ── 행동 줄: 허브 열기·계보만(G)·비교에 추가·(스텁이면)+수집 ──────── */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "14px 0 0", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
        {/* 허브 열기: 의도적 하드 네비게이션(<a>) — 그래프를 떠나 논문 허브로. Next <Link> 아님 */}
        <a href={`/papers/${node.id}`} style={{ ...actionBtn, textDecoration: "none", color: "var(--link)" }}>허브 열기 →</a>
        {lineage?.wikiSlug && (
          <a href={`/wiki/${encodeURIComponent(lineage.wikiSlug)}`} style={{ ...actionBtn, textDecoration: "none", color: "var(--accent-teal)" }}>위키 →</a>
        )}
        {onLineageOnly && (
          <button
            onClick={onLineageOnly}
            disabled={!canLineageOnly}
            title={canLineageOnly ? "이 노드의 계보만 강조 (단축키 G)" : "계보 모드에서만 사용 가능"}
            style={{
              ...actionBtn,
              opacity: canLineageOnly ? 1 : 0.4,
              cursor: canLineageOnly ? "pointer" : "not-allowed",
              borderColor: lineageOnlyActive ? "var(--accent-teal)" : "var(--border)",
              color: lineageOnlyActive ? "var(--accent-teal)" : "var(--text)",
            }}
          >
            계보만 (G){lineageOnlyActive ? " ·켜짐" : ""}
          </button>
        )}
        {onCompare && !node.isStub && (
          <button onClick={onCompare} title="이 노드를 비교 A로 — 다른 노드를 shift+클릭해 공통 조상 비교" style={actionBtn}>비교에 추가</button>
        )}
        {node.isStub && onCollect && (
          <button onClick={onCollect} style={{ ...actionBtn, color: "var(--accent-gold)", borderColor: "#6a5a2a" }}>+수집</button>
        )}
        {/* 지도에서 내리기(F-1 §6.6) — active 실물만(부모가 onShelve 주입 여부로 게이트). 렌더만 제외·데이터 무영향. */}
        {!node.isStub && onShelve && (
          <button
            onClick={onShelve}
            title="지도에서 내리기 — 렌더만 제외(서재·허브·렌즈·통계·DB 무영향). 복원은 좌하단 '지도 밖' 도크·서재 행에서."
            style={{ ...actionBtn, color: "var(--muted)" }}
          >
            지도에서 내리기
          </button>
        )}
      </div>
    </div>
  );
}
