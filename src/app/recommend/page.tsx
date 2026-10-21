// /recommend — 추천 드릴다운(2026-10-21 추천 스펙 §4·§6 · 브리프 G). 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W·
// 여백 PAGE_PAD · 행 TABLE_ROW_H · 숫자 열 우측 + tabular-nums. /gaps와 같은 칸 문법(cell·numCell·headRow·bodyRow).
//   머리: h1 · 측정 한 줄(지난 4묶음 수집률·무시율·자리별 수집률 — measureLine) · [새로 뽑기](잡 recommend 수동 회차 — /status/jobs [지금 실행]과 같은 부품)
//   표 1 "이번 묶음": 자리 · 제목(새 탭) · 연도 · 인용 · 점수 · 이유 · 행동
//   표 2 "지난 묶음": 최근 8묶음 — 날짜 · 트리거 · 편 · 수집 · 무시 · 미처리
//   표 3 "요인": 이번 묶음 각 편의 관심·구조·인용 속도·중심
// /gaps 흡수·스포트라이트 weekly_pick은 2묶음이다(이 화면은 아직 빈틈 표를 싣지 않는다).
import Link from "next/link";
import { db } from "@/db/client";
import { loadBatchSummaries, loadLatestBatch, loadRecentPickRows } from "@/recommend/store";
import { MEASURE_BATCHES, measureLine } from "@/recommend/measure";
import { SLOT_LABEL, TRIGGER_LABEL, outsideHref } from "@/recommend/vocab";
import type { CentroidKind } from "@/recommend/types";
import { backLabel, backLinkRedundant, backTarget } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { fmtAbs } from "@/app/format-time";
import { RunJobAction } from "@/app/run-job-button";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD, READ_MEASURE_W, TABLE_ROW_H } from "@/app/home/home-scale";
import { PickActions } from "./pick-actions";

export const dynamic = "force-dynamic";

/** 지난 묶음 표의 행 수(브리프 G — 최근 8묶음). */
const HISTORY_BATCHES = 8;

const cell: React.CSSProperties = { padding: `${GAP.inner / 2}px ${GAP.inner}px` };
const numCell: React.CSSProperties = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };
const mutedNumCell: React.CSSProperties = { ...numCell, color: "var(--muted)" };
/** 말줄임 칸(제목·이유) — 글 열 절반 폭에서 자르고 전문은 title. */
const clipCell: React.CSSProperties = { ...cell, maxWidth: READ_MEASURE_W / 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const headRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "2px solid var(--border)", color: "var(--muted)", textAlign: "left" };
const bodyRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "1px solid var(--border)" };
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: FS[0] };
const h2: React.CSSProperties = { fontSize: FS[1], marginTop: GAP.column, marginBottom: GAP.inner / 2 };

const KIND_LABEL: Record<CentroidKind, string> = {
  anchor_task: "앵커(태스크)", anchor_concept: "앵커(개념)", topic: "대화 주제", recent: "최근 서재", behavior: "최근 읽은 논문",
};
const f2 = (x: number | null) => (x == null ? "—" : x.toFixed(2));

export default async function RecommendPage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams;
  const back = backTarget(from, "/");
  const [latest, history] = await Promise.all([loadLatestBatch(db), loadBatchSummaries(db, HISTORY_BATCHES)]);
  const measured = history.slice(0, MEASURE_BATCHES);
  const measureRows = await loadRecentPickRows(db, measured.map((h) => h.batch.id));

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("recommend")}</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
        서재 밖 논문을 관심 모델(앵커·대화 주제·최근 서재·읽은 흔적)과 인용 구조(참고문헌 빈틈·피인용·S2 추천)로 골라 한 묶음 5편 — 관심에 가까운 3편 ·
        같은 과제를 다른 방법으로 푸는 1편 · 서재 주변에서 인용이 빨리 느는 최근 논문 1편.
      </p>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: GAP.inner, flexWrap: "wrap" }}>
        <span data-measure style={{ fontSize: FS[0], color: "var(--text)" }}>{measureLine(measureRows, measured.length)}</span>
        <RunJobAction
          jobId="recommend" label="추천" text="새로 뽑기"
          title="처리하지 않은 편이 남아 있어도 새 묶음을 뽑습니다(잡 recommend 1회차 — 후보 풀 보충 포함)"
          done="요청했습니다 — 데몬이 곧 새 묶음을 뽑습니다."
        />
      </div>

      <h2 style={h2}>이번 묶음</h2>
      {!latest ? (
        <p style={{ color: "var(--muted)", fontSize: FS[0] }}>아직 묶음이 없습니다 — [새로 뽑기]나 주기 회차가 첫 묶음을 만듭니다.</p>
      ) : (
        <>
          <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
            {fmtAbs(latest.batch.createdAt)} · {TRIGGER_LABEL[latest.batch.trigger]} · 후보 {latest.batch.poolSize}편에서
          </p>
          <table style={table}>
            <thead>
              <tr style={headRow}>
                <th style={cell}>자리</th>
                <th style={cell}>제목</th>
                <th style={numCell}>연도</th>
                <th style={numCell}>인용</th>
                <th style={numCell}>점수</th>
                <th style={cell}>이유</th>
                <th style={cell}>행동</th>
              </tr>
            </thead>
            <tbody>
              {latest.rows.map((p) => (
                <tr key={p.id} data-slot={p.slot} style={bodyRow}>
                  <td style={cell}>
                    {p.components.slotFallback ? `${SLOT_LABEL.exploit}(${SLOT_LABEL[p.components.slotFallback]} 대체)` : SLOT_LABEL[p.slot]}
                  </td>
                  <td style={clipCell}>
                    <a href={outsideHref(p)} target="_blank" rel="noopener noreferrer" title={p.title} style={{ color: "var(--text)" }}>{p.title}</a>
                  </td>
                  <td style={mutedNumCell}>{p.year ?? "—"}</td>
                  <td style={mutedNumCell}>{p.citationCount != null ? p.citationCount.toLocaleString() : "—"}</td>
                  <td style={numCell}>{p.score.toFixed(2)}</td>
                  <td style={{ ...clipCell, color: "var(--muted)" }} title={p.reason}>{p.reason}</td>
                  <td style={cell}>
                    <PickActions row={{ id: p.id, s2Id: p.s2Id, arxivId: p.arxivId, title: p.title, action: p.action, paperId: p.paperId }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h2 style={h2}>지난 묶음</h2>
      {history.length === 0 ? (
        <p style={{ color: "var(--muted)", fontSize: FS[0] }}>아직 묶음이 없습니다.</p>
      ) : (
        <table style={table}>
          <thead>
            <tr style={headRow}>
              <th style={cell}>날짜</th>
              <th style={cell}>트리거</th>
              <th style={numCell}>편</th>
              <th style={numCell}>수집</th>
              <th style={numCell}>무시</th>
              <th style={numCell}>미처리</th>
            </tr>
          </thead>
          <tbody>
            {history.map((h) => (
              <tr key={h.batch.id} style={bodyRow}>
                <td style={cell}>{fmtAbs(h.batch.createdAt)}</td>
                <td style={cell}>{TRIGGER_LABEL[h.batch.trigger]}</td>
                <td style={numCell}>{h.total}</td>
                <td style={numCell}>{h.collected}</td>
                <td style={numCell}>{h.dismissed}</td>
                <td style={numCell}>{h.open}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {latest && latest.rows.length > 0 && (
        <>
          <h2 style={h2}>요인</h2>
          <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
            점수 = 관심 × (0.5 + 0.5 × 구조 백분위). 관심 = 가장 가까운 중심 하나의 가중 × 코사인 · 구조 = log₂(1 + 서재 인용 편수) + log₂(1 + 서재를 인용한 편수) +
            0.5(S2 추천) · 인용 속도 = 주당 인용 증가.
          </p>
          <table style={table}>
            <thead>
              <tr style={headRow}>
                <th style={cell}>제목</th>
                <th style={numCell}>관심</th>
                <th style={numCell}>구조</th>
                <th style={numCell}>인용 속도(주)</th>
                <th style={cell}>중심</th>
              </tr>
            </thead>
            <tbody>
              {latest.rows.map((p) => (
                <tr key={p.id} style={bodyRow}>
                  <td style={clipCell} title={p.title}>{p.title}</td>
                  <td style={numCell}>{f2(p.components.interest)}</td>
                  <td style={numCell}>{f2(p.components.structural)}</td>
                  <td style={numCell}>{f2(p.components.velocity)}</td>
                  <td style={cell}>
                    {p.components.centroidKind ? `${KIND_LABEL[p.components.centroidKind]} · ${p.components.centroidLabel ?? ""}` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </main>
  );
}
