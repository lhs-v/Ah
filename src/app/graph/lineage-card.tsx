"use client";

import { useEffect, useState } from "react";
import { TierBadge } from "@/app/ui";

type Item = { id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null; tier: "load" | "nominal" | null; grade: number; influential: boolean; mentionCount: number; sections: string[] };
type Lineage = { ancestors: Item[]; descendants: Item[]; wikiSlug: string | null };

/** L2 카드 확장 데이터(E-2 §1.9 Task 10 Step 4) — 부모(graph3-client)가 G2Node+stats에서 계산해 주입.
 *  카드는 이 값을 표시만 한다(자체 fetch 금지). null 필드는 렌더 생략. */
export type CardExtra = {
  implSiblings: number;         // 구현 형제(repoKeys 교집합) 편수
  intentPct: number | null;     // 성격비(methodology %) — stats 미로드면 null
  generationDepth: number | null; // 세대 깊이(발행연도 − median citedYear) — null이면 생략
  officialRepoStars: number | null; // 공식 레포 스타(없으면 null)
  hasModel: boolean;
  modelCount: number;
};

export function LineageCard({
  node,
  extra,
  onClose,
}: {
  // E-3 §1.10: lane 철거 — 카드는 id·title만 소비(lane은 미사용 사장 필드였다).
  node: { id: string; title: string } | null;
  extra?: CardExtra | null;
  onClose: () => void;
}) {
  const [lineage, setLineage] = useState<Lineage | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!node) return;
    setError(false);
    setLineage(null);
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

  const row = (it: Item, color: string) => (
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
      {/* 동결 중엔 생성이 없으므로 "생성 중…" 문구 대신 빈 칸 — 있으면(재설계 후) 표시 */}
      {it.insight && <div style={{ fontSize: 12, opacity: 0.85 }}>{it.insight}</div>}
    </li>
  );

  return (
    <div
      style={{
        position: "absolute", top: 0, right: 0, zIndex: 3, width: 320, maxWidth: "90vw", height: "100%",
        background: "rgba(12,16,32,0.96)", color: "var(--text)", padding: 16,
        borderLeft: "1px solid var(--border)", overflowY: "auto", boxSizing: "border-box",
      }}
    >
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "var(--muted)", fontSize: 20, cursor: "pointer" }}>×</button>
      <h3 style={{ marginTop: 0, paddingRight: 24 }}>{node.title}</h3>
      {/* 의도적 하드 네비게이션(<a>): 그래프를 떠나 논문/위키로 이동 — Next <Link> 아님 */}
      <div style={{ display: "flex", gap: 12, margin: "8px 0 16px" }}>
        <a href={`/papers/${node.id}`} style={{ color: "var(--link)", fontSize: 13 }}>논문 페이지 →</a>
        {lineage === null ? null : lineage.wikiSlug ? (
          <a href={`/wiki/${encodeURIComponent(lineage.wikiSlug)}`} style={{ color: "var(--accent-teal)", fontSize: 13 }}>위키 →</a>
        ) : (
          <span style={{ color: "var(--accent-teal)", fontSize: 13, opacity: 0.4 }}>위키 미생성</span>
        )}
      </div>
      {/* 카드 확장(§1.9 Task 10 Step 4): 구현 형제·성격비·세대 깊이·코드★·모델 — prop 주입값 표시(fetch 없음). */}
      {extra && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "0 0 14px", fontSize: 11 }}>
          {extra.implSiblings > 0 && (
            <span style={{ color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 8, padding: "1px 6px" }}>구현 형제 {extra.implSiblings}편</span>
          )}
          {extra.intentPct != null && (
            <span style={{ color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 8, padding: "1px 6px" }}>성격: 방법 {extra.intentPct}%</span>
          )}
          {extra.generationDepth != null && (
            <span style={{ color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 8, padding: "1px 6px" }}>세대 깊이 +{extra.generationDepth.toFixed(1)}y</span>
          )}
          {extra.officialRepoStars != null && (
            <span style={{ color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 8, padding: "1px 6px" }}>코드 ★{extra.officialRepoStars >= 1000 ? `${(extra.officialRepoStars / 1000).toFixed(1)}k` : extra.officialRepoStars}</span>
          )}
          {extra.hasModel && (
            <span style={{ color: "#f2994a", border: "1px solid #6a4a2a", borderRadius: 8, padding: "1px 6px" }}>모델 {extra.modelCount || "○"}</span>
          )}
        </div>
      )}
      {error ? (
        <p style={{ opacity: 0.6, color: "#e88" }}>계보를 불러오지 못했습니다.</p>
      ) : !lineage ? (
        <p style={{ opacity: 0.5 }}>불러오는 중…</p>
      ) : (
        <>
          <h4 style={{ color: "var(--accent-gold)", marginBottom: 6 }}>◀ 영향 받음 (조상)</h4>
          {lineage.ancestors.length ? (
            <ul style={{ padding: 0, margin: 0 }}>{lineage.ancestors.map((a) => row(a, "var(--accent-gold)"))}</ul>
          ) : (
            <p style={{ opacity: 0.4, fontSize: 13 }}>코퍼스 내 조상 없음</p>
          )}
          <h4 style={{ color: "var(--accent-teal)", margin: "14px 0 6px" }}>영향 줌 (후손) ▶</h4>
          {lineage.descendants.length ? (
            <ul style={{ padding: 0, margin: 0 }}>{lineage.descendants.map((d) => row(d, "var(--accent-teal)"))}</ul>
          ) : (
            <p style={{ opacity: 0.4, fontSize: 13 }}>코퍼스 내 후손 없음</p>
          )}
        </>
      )}
    </div>
  );
}
