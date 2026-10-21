"use client";

// Next Read(다음 읽기) 블록 — G-3 3라운드: "관측 일지" 섹션 폐지, 일지의 "다음 읽기" 행을
//   홈 우측 칼럼의 존재감 있는 추천 블록으로 승격. 추천 1편을 제목(15px)+근거 한 줄(11px muted)로.
//   박스 테두리 금지(G-3 G 장면형) — 타이포+여백 위계, 좌측 2px 액센트 보더만 허용(--link).
// 후보는 서버(loadNextReadCandidates 상위 5), 선택은 클라: reading-store(localStorage)로
//   순수 미착수 1편(진행 중은 읽기 큐 몫 — 구 NextReadCard 계약). mounted 가드로 하이드레이션 안정.
// 2026-10-21 추천 스펙 §4 "읽기 블록 통합": 위 = 서재에서 다음 1편(그대로), 아래 절 = "밖에서 이번 주"(최신 추천 묶음의 미처리 행, 최대 5,
//   한 줄 행 TABLE_ROW_H) — 제목(S2/arXiv 새 탭)·연도·이유 한 줄·[+ 수집]·[관심 없음]. 묶음이 없으면 그 절만 생략한다.
//   두 행동은 낙관 갱신(누르면 행이 사라지고, 실패면 돌아와 사유를 보인다). 행은 숨겨도 마운트를 유지한다(수집 버튼의 실패 문구가 살아 있게).

import { useEffect, useState } from "react";
import Link from "next/link";
import { loadProgress } from "@/viewer/reading-store";
import { withFrom } from "@/app/nav-back";
import { t } from "@/app/terms";
import { formatWorld } from "@/app/ui";
import { fmtDate } from "@/app/format-time";
import { apiCall } from "@/app/api-call";
import { CollectButton } from "@/app/collect-button";
import type { HomePicks } from "./home-data";
import { BUTTON_H, BUTTON_PAD_X, FS, FS_BADGE, GAP, RADIUS, TABLE_ROW_H } from "./home-scale";

// 클라 안전 형태(서버 insights/next-read.ts NextReadItem의 부분집합 — DB 모듈 번들 격리, 기존 관례).
export type NextReadLite = {
  paperId: string;
  title: string;
  internalCitations: number;
  worldCitations: number;
};

/** 바깥 논문 링크 — arXiv가 있으면 abs, 없으면 S2 논문 페이지(새 탭). */
export function outsideHref(r: { s2Id: string; arxivId: string | null }): string {
  return r.arxivId ? `https://arxiv.org/abs/${r.arxivId}` : `https://www.semanticscholar.org/paper/${r.s2Id}`;
}

const labelStyle: React.CSSProperties = { fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" };
const ellipsis: React.CSSProperties = { minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const quietBtn: React.CSSProperties = {
  fontSize: FS[0], padding: "4px 10px", borderRadius: RADIUS, border: "1px solid var(--border)", background: "transparent",
  color: "var(--muted)", cursor: "pointer", whiteSpace: "nowrap",
};

/** 아래 절 — 최신 추천 묶음의 미처리 행. */
export function OutsidePicks({ picks }: { picks: HomePicks }) {
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const hide = (id: string, on: boolean) => setGone((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  async function dismiss(id: string) {
    hide(id, true);
    setNotes((m) => ({ ...m, [id]: "" }));
    const r = await apiCall<unknown>(`/api/recommend/${id}/dismiss`, "POST", {});
    if (!r.ok) {
      hide(id, false); // 실패면 되돌린다
      setNotes((m) => ({ ...m, [id]: `관심 없음 실패 — ${r.error}` }));
    }
  }

  const left = Math.max(0, picks.remaining - picks.rows.filter((r) => gone.has(r.id)).length);
  return (
    <section aria-label="밖에서 이번 주" style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner }}>
        <span style={labelStyle}>밖에서 이번 주</span>
        <span style={{ fontSize: FS_BADGE, color: "var(--muted)" }}>
          {fmtDate(new Date(picks.batchCreatedAt))} 묶음 · 남은 {left}편 ·{" "}
          <Link href={withFrom("/recommend", "/")} style={{ color: "var(--link)" }}>모두 보기 →</Link>
        </span>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {picks.rows.map((r) => (
          <li
            key={r.id}
            data-pick={r.id}
            style={{
              display: gone.has(r.id) ? "none" : "flex", alignItems: "center", gap: GAP.inner, minHeight: TABLE_ROW_H,
              borderBottom: "1px solid var(--border)", fontSize: FS[0], minWidth: 0,
            }}
          >
            <a href={outsideHref(r)} target="_blank" rel="noopener noreferrer" title={r.title} style={{ ...ellipsis, flex: "1 1 0", color: "var(--text)", textDecoration: "none" }}>
              {r.title}
            </a>
            {r.year != null && <span style={{ flex: "0 0 auto", color: "var(--muted)", fontVariantNumeric: "tabular-nums" }}>{r.year}</span>}
            <span title={r.reason} style={{ ...ellipsis, flex: "1 1 0", color: "var(--muted)" }}>{notes[r.id] || r.reason}</span>
            {r.arxivId && (
              <CollectButton
                input={{ s2Id: r.s2Id, arxivId: r.arxivId, title: r.title, openAccessPdfUrl: null }}
                recommendationId={r.id}
                onStart={() => hide(r.id, true)}
                onDone={(ok) => { if (!ok) hide(r.id, false); }}
              />
            )}
            <button type="button" onClick={() => dismiss(r.id)} style={quietBtn}>관심 없음</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function NextReadBlock({ candidates, picks = null }: { candidates: NextReadLite[]; picks?: HomePicks | null }) {
  const [next, setNext] = useState<NextReadLite | null>(null);
  useEffect(() => {
    setNext(candidates.find((c) => loadProgress(c.paperId) === null) ?? null);
  }, [candidates]);

  // mount 전(SSR 포함)·미착수 후보 없음이면 위 절을 그리지 않는다(빈 껍데기 금지). 추천 묶음도 없으면 블록 자체가 없다.
  if (!next && !picks) return null;

  return (
    <>
      {next && (
        <section style={{ borderLeft: "2px solid var(--link)", paddingLeft: 12, display: "flex", flexDirection: "column", gap: GAP.inner }}>
          <span style={labelStyle}>
            {t("nextRead")}
          </span>
          {/* 히어로 제목(§2 표) — 17px 2줄 클램프. 세 줄짜리 제목이 히어로를 밀어내면 같은 열의 읽기 큐·판단 대기가
              그만큼 첫 화면 아래로 밀린다(제목 한 칸이 열 전체의 위치를 흔들지 않게). */}
          <Link
            href={withFrom(`/papers/${next.paperId}`, "/")}
            title={next.title}
            style={{
              fontSize: FS[1], fontWeight: 600, lineHeight: 1.4, color: "var(--text)", textDecoration: "none",
              display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden",
            }}
          >
            {next.title}
          </Link>
          {/* 근거 한 줄(블랙박스 금지 — 구 NextReadCard 문구 유지) */}
          <span style={{ fontSize: FS[0], color: "var(--muted)" }}>
            서재 인용 {next.internalCitations} · 세계 {formatWorld(next.worldCitations)} — 아직 안 읽은 서재 중심 논문
          </span>
          {/* 홈의 유일한 큰 버튼(Fogg B=MAP — 동기가 가장 높은 행동 하나에만 준다. 업로드 독은 두 번째,
              정리 칩은 프롬프트만). 40px는 Fitts 하한이다(§2 표). */}
          <Link
            href={withFrom(`/papers/${next.paperId}`, "/")}
            style={{
              alignSelf: "flex-start", display: "inline-flex", alignItems: "center", height: BUTTON_H,
              padding: `0 ${BUTTON_PAD_X}px`, borderRadius: RADIUS, border: "1px solid var(--link)",
              color: "var(--link)", fontSize: FS[0], textDecoration: "none",
            }}
          >
            읽기 →
          </Link>
        </section>
      )}
      {picks && <OutsidePicks picks={picks} />}
    </>
  );
}
