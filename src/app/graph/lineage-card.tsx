"use client";

import { useEffect, useState } from "react";

type Item = { id: string; title: string; publicationDate: string | null; intent: string | null; insight: string | null; tier: "load" | "nominal" | null; grade: number; influential: boolean; mentionCount: number; sections: string[] };
type Lineage = { ancestors: Item[]; descendants: Item[]; wikiSlug: string | null };

export function LineageCard({
  node,
  onClose,
}: {
  node: { id: string; title: string; lane: string } | null;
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
      {it.tier === "load" && <span style={{ fontSize: 10, color: "#ffd166", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 5px", marginLeft: 4 }}>하중{it.grade > 1 ? ` ×${it.grade}` : ""}</span>}
      {it.influential && <span style={{ fontSize: 10, marginLeft: 4 }}>⚡영향력</span>}
      {it.mentionCount > 0 && <span style={{ fontSize: 10, color: "#8fa0d0", marginLeft: 4 }}>본문 {it.mentionCount}회{it.sections.includes("method") ? "·방법§" : ""}</span>}
      {it.tier === "nominal" && <span style={{ fontSize: 10, color: "#7683ab", marginLeft: 4 }}>명목</span>}
      {/* 동결 중엔 생성이 없으므로 "생성 중…" 문구 대신 빈 칸 — 있으면(재설계 후) 표시 */}
      {it.insight && <div style={{ fontSize: 12, opacity: 0.85 }}>{it.insight}</div>}
    </li>
  );

  return (
    <div
      style={{
        position: "absolute", top: 0, right: 0, zIndex: 3, width: 320, maxWidth: "90vw", height: "100%",
        background: "rgba(12,16,32,0.96)", color: "#cbd2ea", padding: 16,
        borderLeft: "1px solid #1e2540", overflowY: "auto", boxSizing: "border-box",
      }}
    >
      <button onClick={onClose} style={{ float: "right", background: "none", border: "none", color: "#7683ab", fontSize: 20, cursor: "pointer" }}>×</button>
      <h3 style={{ marginTop: 0, paddingRight: 24 }}>{node.title}</h3>
      {/* 의도적 하드 네비게이션(<a>): 그래프를 떠나 논문/위키로 이동 — Next <Link> 아님 */}
      <div style={{ display: "flex", gap: 12, margin: "8px 0 16px" }}>
        <a href={`/papers/${node.id}`} style={{ color: "#5b8cff", fontSize: 13 }}>논문 페이지 →</a>
        {lineage === null ? null : lineage.wikiSlug ? (
          <a href={`/wiki/${encodeURIComponent(lineage.wikiSlug)}`} style={{ color: "#5ecb8a", fontSize: 13 }}>위키 →</a>
        ) : (
          <span style={{ color: "#5ecb8a", fontSize: 13, opacity: 0.4 }}>위키 미생성</span>
        )}
      </div>
      {error ? (
        <p style={{ opacity: 0.6, color: "#e88" }}>계보를 불러오지 못했습니다.</p>
      ) : !lineage ? (
        <p style={{ opacity: 0.5 }}>불러오는 중…</p>
      ) : (
        <>
          <h4 style={{ color: "#ffd166", marginBottom: 6 }}>◀ 영향 받음 (조상)</h4>
          {lineage.ancestors.length ? (
            <ul style={{ padding: 0, margin: 0 }}>{lineage.ancestors.map((a) => row(a, "#ffd166"))}</ul>
          ) : (
            <p style={{ opacity: 0.4, fontSize: 13 }}>코퍼스 내 조상 없음</p>
          )}
          <h4 style={{ color: "#4ececb", margin: "14px 0 6px" }}>영향 줌 (후손) ▶</h4>
          {lineage.descendants.length ? (
            <ul style={{ padding: 0, margin: 0 }}>{lineage.descendants.map((d) => row(d, "#4ececb"))}</ul>
          ) : (
            <p style={{ opacity: 0.4, fontSize: 13 }}>코퍼스 내 후손 없음</p>
          )}
        </>
      )}
    </div>
  );
}
