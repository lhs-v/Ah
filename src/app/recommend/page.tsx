// /recommend — 추천 드릴다운(2026-10-21 추천 스펙 §4·§6 · 1묶음 브리프 G · 2묶음 C). 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행): 본문 CONTENT_MAX_W·
// 여백 PAGE_PAD · 행 TABLE_ROW_H · 숫자 열 우측 + tabular-nums. 표마다 같은 칸 문법(cell·numCell·headRow·bodyRow).
//   머리: h1 · 측정 한 줄(지난 4묶음 수집률·무시율·자리별 수집률 — measureLine) · [새로 뽑기](잡 recommend 수동 회차 — /status/jobs [지금 실행]과 같은 부품)
//   표 1 "이번 묶음": 자리 · 제목(새 탭) · 연도 · 인용 · 지표 · 이유 · 행동 — 지표는 자리마다 그 자리가 잰 값(pickMetric — 2묶음 E: 점수는 자리마다
//   뜻이 달라 한 열에 섞지 않는다. 활용 "관심 · 구조 pct" · 다른 방법 "과제 / 방법 · 속도 pct" · 흐름 "속도/주 · 관심")
//   표 2 "지난 묶음": 최근 8묶음 — 날짜 · 트리거 · 편 · 수집 · 무시 · 미처리
//   표 3 "요인": 이번 묶음 각 편의 관심·구조·인용 속도·중심
//   "원천별 보기"(2묶음 C — 옛 /gaps 흡수, next.config redirect /gaps → #src-gap): 추천 후보가 어디서 왔나를 원천마다 한 표 — 빈틈(#src-gap · 옛 /gaps
//   본표 그대로: citationGaps 상위 50 · 행 id gapAnchorId · "N편" 펼침 · [+ 수집]) · 피인용(#src-reception · 후보 풀) · 검색(#src-search · 후보 풀 · LLM이 답한
//   다른 접근 한 줄). 이번 묶음·요인 표와 떨어지지 않게 화면 끝에 둔다.
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { citationGaps, gapAnchorId } from "@/citations/gaps";
import { loadBatchSummaries, loadLatestBatch, loadRecentPickRows, loadSourceRows, type SourceRow } from "@/recommend/store";
import { MEASURE_BATCHES, measureLine, pickMetric } from "@/recommend/measure";
import { SLOT_LABEL, TRIGGER_LABEL, outsideHref } from "@/recommend/vocab";
import type { CentroidKind } from "@/recommend/types";
import { backLabel, backLinkRedundant, backTarget } from "@/app/nav-back";
import { NAV_BAR_H, NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { fmtAbs } from "@/app/format-time";
import { RunJobAction } from "@/app/run-job-button";
import { CollectButton } from "@/app/collect-button";
import { canCollect } from "@/ingest/collect-rule";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD, READ_MEASURE_W, TABLE_ROW_H } from "@/app/home/home-scale";
import { GapEvidence, GapTitle } from "./gap-cells";
import { PickActions } from "./pick-actions";

export const dynamic = "force-dynamic";

/** 지난 묶음 표의 행 수(브리프 G — 최근 8묶음). */
const HISTORY_BATCHES = 8;
/** 원천별 보기의 행 수 — 빈틈은 옛 /gaps 본표 그대로 50, 피인용·검색은 20(검색 한 번이 20편이다). */
const SOURCE_GAP_ROWS = 50;
const SOURCE_ROWS = 20;

const cell: React.CSSProperties = { padding: `${GAP.inner / 2}px ${GAP.inner}px` };
const numCell: React.CSSProperties = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };
const mutedNumCell: React.CSSProperties = { ...numCell, color: "var(--muted)" };
/** 말줄임 칸(제목·이유) — 글 열 절반 폭에서 자르고 전문은 title. */
const clipCell: React.CSSProperties = { ...cell, maxWidth: READ_MEASURE_W / 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const headRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "2px solid var(--border)", color: "var(--muted)", textAlign: "left" };
const bodyRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "1px solid var(--border)" };
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: FS[0] };
const h2: React.CSSProperties = { fontSize: FS[1], marginTop: GAP.column, marginBottom: GAP.inner / 2 };
/** 원천별 보기의 절 머리 — 본문 글자 한 칸 굵게, 절 사이 GAP.block. 앵커로 오면 sticky 내비 밑에 가리지 않게 내비 높이 + 한 칸. */
const h3: React.CSSProperties = { fontSize: FS[0], fontWeight: 600, marginTop: GAP.block, marginBottom: GAP.inner / 2, scrollMarginTop: NAV_BAR_H + GAP.inner };
/** 제목 칸(원천별 보기) — 글 열 폭에서 한 줄(GapTitle이 말줄임). */
const titleCell: React.CSSProperties = { ...cell, maxWidth: READ_MEASURE_W };
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)", marginTop: 0 };

/** 피인용·검색 절의 표 — 후보 풀 행. evidence = 그 원천의 근거 칸(서재를 인용한 편수 · LLM이 답한 다른 접근). */
function SourceTable({ rows, evidenceLabel, evidence }: { rows: SourceRow[]; evidenceLabel: string; evidence: (r: SourceRow) => string }) {
  return (
    <table style={table}>
      <thead>
        <tr style={headRow}>
          <th style={numCell}>#</th>
          <th style={cell}>제목</th>
          <th style={numCell}>인용수</th>
          <th style={cell}>{evidenceLabel}</th>
          <th style={cell}></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.s2Id} style={bodyRow}>
            <td style={mutedNumCell}>{i + 1}</td>
            <td style={titleCell}><GapTitle title={r.title} year={r.year} arxivId={r.arxivId} s2Id={r.s2Id} /></td>
            <td style={mutedNumCell}>{r.citationCount != null ? r.citationCount.toLocaleString() : "—"}</td>
            <td style={{ ...clipCell, color: "var(--muted)" }} title={evidence(r)}>{evidence(r)}</td>
            <td style={cell}>
              {canCollect(r)
                ? <CollectButton input={{ s2Id: r.s2Id, arxivId: r.arxivId, title: r.title, openAccessPdfUrl: r.openAccessPdfUrl }} />
                : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const KIND_LABEL: Record<CentroidKind, string> = {
  anchor_task: "앵커(태스크)", anchor_concept: "앵커(개념)", topic: "대화 주제", recent: "최근 서재", behavior: "최근 읽은 논문",
};
const f2 = (x: number | null) => (x == null ? "—" : x.toFixed(2));

export default async function RecommendPage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams;
  const back = backTarget(from, "/");
  const [latest, history, gaps, reception, searched] = await Promise.all([
    loadLatestBatch(db), loadBatchSummaries(db, HISTORY_BATCHES),
    citationGaps(db, SOURCE_GAP_ROWS), loadSourceRows(db, "reception", SOURCE_ROWS), loadSourceRows(db, "search", SOURCE_ROWS),
  ]);
  const measured = history.slice(0, MEASURE_BATCHES);
  const measureRows = await loadRecentPickRows(db, measured.map((h) => h.batch.id));
  // 빈틈 "N편" 펼침의 근거 논문 제목(감사 B5 A107 — 옛 /gaps와 같은 한 번 읽기).
  const citerIds = [...new Set(gaps.flatMap((g) => g.citerIds))];
  const titles = new Map(
    citerIds.length === 0 ? [] : (await db.select({ id: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, citerIds))).map((p) => [p.id, p.title] as const),
  );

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
                <th style={numCell}>지표</th>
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
                  <td style={{ ...numCell, whiteSpace: "nowrap" }} title={`점수 ${p.score.toFixed(2)}`}>{pickMetric(p.slot, p.components)}</td>
                  <td style={{ ...clipCell, color: "var(--muted)" }} title={p.reason}>{p.reason}</td>
                  <td style={cell}>
                    <PickActions row={{ id: p.id, s2Id: p.s2Id, arxivId: p.arxivId, openAccessPdfUrl: p.openAccessPdfUrl, title: p.title, action: p.action, paperId: p.paperId }} />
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

      <h2 style={h2}>원천별 보기</h2>
      <p style={muted}>추천 후보가 어디서 왔나 — 원천마다 상위 몇 편. 각 편은 관심 모델이 점수를 매겨야 묶음에 든다.</p>

      <h3 id="src-gap" style={h3}>빈틈 — 서재가 인용하는데 서재에 없는 논문</h3>
      {gaps.length === 0 ? (
        <p style={muted}>아직 빈틈이 없습니다 — 참고문헌 데이터가 쌓이면 여기로 옵니다.</p>
      ) : (
        <table style={table}>
          <thead>
            <tr style={headRow}>
              <th style={numCell}>#</th>
              <th style={cell}>제목</th>
              <th style={numCell}>인용수</th>
              <th style={cell}>코퍼스 인용</th>
              <th style={cell}></th>
            </tr>
          </thead>
          <tbody>
            {gaps.map((g, i) => (
              // id = 옛 /gaps 행 앵커 규칙 그대로(gapAnchorId) — 여백은 sticky 내비 높이 + 한 칸(GAP.inner).
              <tr key={g.citedS2Id ?? g.citedArxivId ?? i} id={gapAnchorId(g)} style={{ ...bodyRow, scrollMarginTop: NAV_BAR_H + GAP.inner }}>
                <td style={mutedNumCell}>{i + 1}</td>
                <td style={titleCell}><GapTitle title={g.citedTitle} year={g.citedYear} arxivId={g.citedArxivId} s2Id={g.citedS2Id} /></td>
                <td style={mutedNumCell}>{g.citedCitationCount != null ? g.citedCitationCount.toLocaleString() : "—"}</td>
                <td style={cell}><GapEvidence papers={g.citerIds.map((id) => ({ id, title: titles.get(id) ?? null }))} /></td>
                <td style={cell}>
                  {canCollect({ arxivId: g.citedArxivId, openAccessPdfUrl: g.citedOpenAccessPdfUrl, s2Id: g.citedS2Id })
                    ? <CollectButton input={{ s2Id: g.citedS2Id, arxivId: g.citedArxivId, title: g.citedTitle, openAccessPdfUrl: g.citedOpenAccessPdfUrl }} />
                    : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3 id="src-reception" style={h3}>피인용 — 서재 논문을 인용한 밖 논문</h3>
      {reception.length === 0 ? (
        <p style={muted}>아직 없습니다 — 추천 잡이 후보 풀을 채우면 여기로 옵니다.</p>
      ) : (
        <SourceTable rows={reception} evidenceLabel="서재를 인용" evidence={(r) => `${r.citedBy}편`} />
      )}

      <h3 id="src-search" style={h3}>검색 — 과제 이름으로 찾은 최근 2년 논문</h3>
      {searched.length === 0 ? (
        <p style={muted}>아직 없습니다 — 추천 잡의 주 1회 검색이 채웁니다.</p>
      ) : (
        <SourceTable rows={searched} evidenceLabel="다른 접근(LLM)" evidence={(r) => r.approach ?? "—"} />
      )}
    </main>
  );
}
