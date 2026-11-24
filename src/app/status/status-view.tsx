// /status 본문 — 목적 "상태 살피기"(2026-10-19 사용자 결정: "목적성에 가장 용이한 것으로, 슬라이딩 결정을 뒤집어도 좋다").
//
// 근거: Few(Information Dashboard Design) — 대시보드는 **한 화면**에 지표를 두고 스크롤·넘겨 보기 없이 한눈에 읽힌다.
// Shneiderman mantra — overview first, details on demand: 목록은 최근 몇 건만 두고 전체는 드릴다운(/status/jobs·/status/events·
// /status/feed). NN/g carousels — 넘겨 보는 칸은 둘째 장 이후를 거의 안 본다 → 슬라이딩 칸을 두지 않는다.
//
// 배치(위 → 아래): 전폭 ① 대기열(인박스 여섯 흐름 타일 한 줄 + 같은 여섯 열의 잡 대기열·지표 한 줄 칸) ② 소스 신선도(타일 한 줄),
// 그 아래 2열(62:38 — 홈과 같은 .status-cols, 960 아래 한 열) ③ 실행 이력 | 변경 소식 + 페이지 갱신 ④ 처리 실패 | DB 관리.
// 1440×900 실측 목표: main 높이 ≤ 900 − NAV_BAR_H 45(코디네이터가 잰다). 추정 ≈ 머리 60 + 대기열 201 + 신선도 104 + ③ 258 + ④ 74
// + 절 간격 24×4 + 여백 32 ≈ 825.
//
// 페이지(page.tsx)는 async 서버 컴포넌트라 정적 렌더가 안 된다 — 본문을 여기 순수 컴포넌트로 떼어 렌더 테스트
// (tests/home/status-view-render.test.tsx)가 선다. 데이터 읽기·대기열 항목 조립은 페이지 몫이다.
// 치수·글자는 홈 표 값 한 벌(home-scale): 본문 FS[0] · 보조 FS_BADGE · 타일 수치 FS[2] · 칸 수치 FS[1] · 모서리 RADIUS · 간격 GAP.

import Link from "next/link";
import type { FreshnessCard, Freshness } from "@/ops/schedule";
import type { FailedPaper } from "@/ops/status-data";
import type { RecentEvent } from "@/events/paper-events";
import type { FeedRow } from "@/classify/entity-history";
import type { RunView } from "@/jobs/view";
import { STREAM_KEYS } from "@/inbox/streams";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import { ingestStepLabel } from "@/ingest/step-labels";
import { FS, FS_BADGE, GAP, RADIUS, TABLE_ROW_H } from "@/app/home/home-scale";
import RetryButton from "../retry-button";
import DbAdmin from "./db-admin";
import { STATUS_COL_W, fmtRunDuration, runStatusView } from "./jobs/labels";
import { EntityFeedSection, LINE_ROW, RUN_PREVIEW_ROWS, SECTION_H2, SectionHead, clip, timeCell } from "./entity-feed";
import { EventsSection } from "./events-feed";

const COLOR: Record<Freshness, string> = {
  fresh: "var(--ok)",
  warn: "var(--accent-gold)",
  stale: "var(--err)",
};
const STATUS_LABEL: Record<Freshness, string> = { fresh: "신선", warn: "주의", stale: "지연" };

export type QueueItem = { label: string; n: number; href: string | null; hint?: string };

/** 대기열·지표 격자 — 열 수 = 인박스 흐름 수(STREAM_KEYS — 여섯). 흐름 타일이 한 줄에 서고, 아래 지표 칸이 같은 열에 맞춰 선다.
 *  본문 1120 − 여백 32 − 간격 GAP.inner×5 = 1048 → 칸 ≈ 175(옛 auto-fill 150 — 19장이 4줄이던 자리). */
const TILE_GRID: React.CSSProperties = { display: "grid", gridTemplateColumns: `repeat(${STREAM_KEYS.length}, minmax(0, 1fr))`, gap: GAP.inner };
/** 타일·카드 공통 — 모서리 RADIUS, 안쪽 여백 위아래 한 칸·좌우 두 칸(글자가 가로로 읽히니 좌우가 넉넉 — 버튼 BUTTON_PAD_X 16과 같은 값). */
const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS, padding: `${GAP.inner}px ${GAP.inner * 2}px` };

/** 대기열 타일 한 장(인박스 흐름) — 수치는 FS[2] 23(글자 5단의 셋째 — 타일 안에서 하나만 크다), 라벨 FS[0]. 목적지는 그 흐름의 인박스. */
function QueueCard({ q }: { q: QueueItem }) {
  const num = <div style={{ fontSize: FS[2], fontWeight: 600, fontVariantNumeric: "tabular-nums", color: q.n > 0 ? "var(--text)" : "var(--muted)" }}>{q.n}</div>;
  const label = <div style={{ fontSize: FS[0], color: q.href ? "var(--link)" : "var(--muted)", ...clip }}>{q.label}{q.href ? " →" : ""}</div>;
  if (q.href) {
    return <Link href={q.href} title={q.hint ?? q.label} style={{ ...card, display: "block", minWidth: 0, textDecoration: "none", cursor: "pointer" }}>{num}{label}</Link>;
  }
  return <div style={{ ...card, minWidth: 0 }} title={q.hint ?? q.label}>{num}{label}</div>;
}

/** 지표 칸 한 장(잡 대기열·성장 카운터) — 한 줄(TABLE_ROW_H 32): 라벨(말줄임 — 전문·해소 경로는 title) + 수(FS[1], 우측·tabular-nums).
 *  타일(두 줄)로 두면 열세 장이 세 줄 × 타일 높이를 먹어 한 화면이 깨진다 — 지표는 "0인가 아닌가"만 먼저 답하면 된다. */
function MetricCell({ q }: { q: QueueItem }) {
  const style: React.CSSProperties = {
    ...card, padding: `0 ${GAP.inner}px`, minHeight: TABLE_ROW_H, minWidth: 0,
    display: "flex", alignItems: "center", justifyContent: "space-between", gap: GAP.inner, textDecoration: "none",
  };
  const body = (
    <>
      <span style={{ fontSize: FS[0], color: q.href ? "var(--link)" : "var(--muted)", minWidth: 0, ...clip }}>{q.label}{q.href ? " →" : ""}</span>
      <span style={{ fontSize: FS[1], fontWeight: 600, fontVariantNumeric: "tabular-nums", color: q.n > 0 ? "var(--text)" : "var(--muted)", flex: "0 0 auto" }}>{q.n}</span>
    </>
  );
  const title = q.hint ? `${q.label} — ${q.hint}` : q.label;
  return q.href
    ? <Link href={q.href} title={title} style={style}>{body}</Link>
    : <div title={title} style={style}>{body}</div>;
}

/** 실행 이력 열(시각 칸은 timeCell) — 열 순서 = 중요도(언제 → 무엇이 → 결과 → 소요 → 요약). 무엇 80·소요 60("12분 34초")은 그 칸의 가장 긴
 *  글자가 한 줄에 드는 폭, 결과는 STATUS_COL_W(5어휘 중 가장 긴 "중단(프로세스 종료)" — labels.ts 산식). 머리와 행이 같은 값을 쓴다. */
const RUN_COL = {
  label: { flex: "0 0 80px" },
  status: { flex: `0 0 ${STATUS_COL_W}px` },
  duration: { flex: "0 0 60px", textAlign: "right", fontVariantNumeric: "tabular-nums" },
} as const satisfies Record<string, React.CSSProperties>;

function RunLine({ r, now }: { r: RunView; now: number }) {
  // 상태는 5어휘(labels.runStatusView) — 잡 관리 이력 표와 같은 말. 행은 T8 RunView 한 벌(R18) — 라벨·요약·소요는 toRunView가 채워 온다.
  const st = runStatusView(r.status, r.finishedAt);
  const started = new Date(r.startedAt);
  return (
    <div style={LINE_ROW}>
      <span style={timeCell}>{fmtWhen(started, now)} · {fmtAbs(started)}</span>
      <span style={{ ...RUN_COL.label, color: "var(--text)", ...clip }}>{r.label}</span>
      <span style={{ ...RUN_COL.status, color: st.color, ...clip }}>{st.label}</span>
      <span style={{ ...RUN_COL.duration, color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt, r.status)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--muted)", ...clip }} title={r.summary}>
        {r.summary}
      </span>
    </div>
  );
}

export type StatusBodyProps = {
  now: number;
  /** 인박스 여섯 흐름(STREAM_KEYS 순) — 한 줄 타일. */
  streams: QueueItem[];
  /** 잡 대기열·성장 카운터 — 한 줄 칸. */
  metrics: QueueItem[];
  /** 사람에게 묻지 않고 둔 저자 일 한 줄(src/authors/worth-asking.ts notAskedLine — 없으면 줄 없음). */
  notAsked?: string | null;
  freshness: FreshnessCard[];
  runs: RunView[];
  /** "모두 보기 N →"의 N — /status/jobs 이력 표가 보이는 행 수(min(전체, 상한)). */
  runsMore: number;
  events: RecentEvent[];
  eventsTotal: number;
  feed: FeedRow[];
  feedTotal: number;
  failedPapers: FailedPaper[];
};

/** 본문 블록들 — main(page.tsx)의 flex 열 안에 그대로 선다(절 간격 GAP.block은 main의 gap). */
export function StatusBody(p: StatusBodyProps) {
  const { now } = p;
  return (
    <>
      {/* ① 대기열 — 첫 줄은 인박스 여섯 흐름 타일(nav 뱃지 합산과 같은 계산 — SSOT: 뱃지를 보고 들어온 사용자가 흐름별 잔량과 인박스 딥링크를 본다),
          그 아래 같은 열에 잡 대기열·지표 한 줄 칸(기계 차례의 백로그·성장 카운터 — 해소 경로는 칸의 title). 한 절 제목 아래 둔다(옛 열아홉 장 한 격자와
          같은 묶음 — 제목 하나·절 간격 하나를 아껴 한 화면 예산 안에 든다). */}
      <section data-status-sec="queue">
        <h2 style={SECTION_H2}>대기열</h2>
        <div style={TILE_GRID}>
          {p.streams.map((q) => <QueueCard key={q.label} q={q} />)}
        </div>
        <div data-status-metrics="" style={{ ...TILE_GRID, marginTop: GAP.inner }}>
          {p.metrics.map((q) => <MetricCell key={q.label} q={q} />)}
        </div>
        {/* 묻지 않고 둔 저자 일(2026-11-24) — 인박스 저자 흐름 수 밖의 판단 대기가 지워지지 않았다는 한 줄. 보조 글(FS_BADGE·muted) — 처리할 곳이 아니라
            있는 줄 아는 자리라 링크 없이(저자 페이지가 그 상태를 그대로 보인다). */}
        {p.notAsked && <p data-status-not-asked="" style={{ fontSize: FS_BADGE, color: "var(--muted)", margin: `${GAP.inner}px 0 0`, lineHeight: 1.5, wordBreak: "keep-all" }}>{p.notAsked}</p>}
      </section>

      {/* ② 소스 신선도 3색 — 소스별 주기(카드의 "주기 N일") 기준. */}
      <section data-status-sec="freshness">
        <h2 style={SECTION_H2} title="신선도 3색은 소스별 주기(카드의 주기 N일) 기준 — 마지막 수확(ok·부분)으로부터 센다">소스 신선도</h2>
        {/* 열 최소 200 = 소스 이름 + "● 신선" 배지가 한 줄에 드는 폭(타일 격자 유지). */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: GAP.inner }}>
          {p.freshness.map((c) => (
            <div key={c.source} style={card}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: GAP.inner }}>
                <span style={{ fontSize: FS[0], color: "var(--text)", ...clip, minWidth: 0 }}>{c.label}</span>
                <span style={{ fontSize: FS[0], color: COLOR[c.status], fontWeight: 600, flex: "0 0 auto" }}>● {STATUS_LABEL[c.status]}</span>
              </div>
              <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: GAP.inner / 2 }}>
                {c.daysAgo == null
                  ? "아직 실행 이력 없음"
                  : `마지막 수확${c.lastPartial ? "(부분)" : ""} ${c.daysAgo}일 전 · ${c.dueInDays != null && c.dueInDays >= 0 ? `${c.dueInDays}일 후 예정` : `${c.dueInDays != null ? -c.dueInDays : "?"}일 지남`}`}
              </div>
              <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: GAP.inner / 2 }}>주기 {c.intervalDays}일</div>
            </div>
          ))}
        </div>
      </section>

      {/* ③ 2열(62:38) — 왼쪽 실행 이력(최근 RUN_PREVIEW_ROWS — 접힘 없음), 오른쪽 변경 소식 + 페이지 갱신(최근 몇 건 + 드릴다운). */}
      <div className="status-cols">
        <section data-status-sec="runs" style={{ minWidth: 0 }}>
          <SectionHead title="실행 이력" about="잡 필터·최근 회차 전체는 잡 관리 이력 표" more={{ href: "/status/jobs", n: p.runsMore }} />
          {p.runs.length === 0 ? (
            <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 실행 이력이 없습니다 — 잡 관리에서 [지금 실행]으로 돌려볼 수 있습니다.</p>
          ) : (
            <div>
              {/* 열 머리 — 행과 같은 LINE_ROW·열 폭(RUN_COL·timeCell). 숫자 열(소요)은 머리도 우측. */}
              <div style={{ ...LINE_ROW, fontSize: FS_BADGE, color: "var(--muted)" }}>
                <span style={timeCell}>언제</span>
                <span style={RUN_COL.label}>무엇</span>
                <span style={RUN_COL.status}>결과</span>
                <span style={RUN_COL.duration}>소요</span>
                <span style={{ flex: "1 1 auto", minWidth: 0 }}>요약</span>
              </div>
              {p.runs.slice(0, RUN_PREVIEW_ROWS).map((r) => <RunLine key={r.id} r={r} now={now} />)}
            </div>
          )}
        </section>
        <div style={{ display: "flex", flexDirection: "column", gap: GAP.block, minWidth: 0 }}>
          <div data-status-sec="events"><EventsSection events={p.events} total={p.eventsTotal} now={now} /></div>
          <div data-status-sec="feed"><EntityFeedSection rows={p.feed} total={p.feedTotal} now={now} /></div>
        </div>
      </div>

      {/* ④ 2열 — 처리 실패(§8 은닉 정지 가시화 — 0건이어도 "없음"을 적어 "기능 없음"과 구분) | DB 관리(위험 작업이라 맨 아래 · 2단계 확인). */}
      <div className="status-cols">
        <section data-status-sec="failed" style={{ minWidth: 0 }}>
          <h2 style={SECTION_H2}>
            처리 실패{" "}
            <span style={{ color: p.failedPapers.length > 0 ? "var(--err)" : "var(--ok)" }}>{p.failedPapers.length}</span>
          </h2>
          {p.failedPapers.length === 0 ? (
            <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>없음 — 모든 논문의 인제스트 단계가 정상입니다.</p>
          ) : (
            <>
              <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, marginBottom: GAP.inner }}>
                일부 단계가 3회 실패한 논문. 비필수 단계는 나머지가 자동으로 이어져 완성되지만 이 단계는 비어
                있습니다. 재시도(일시 장애면 복구)하거나 논문을 열어 직접 처리(삭제 후 재업로드 등)하세요.
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
                {p.failedPapers.map((f) => (
                  <div key={f.paperId} style={card}>
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner }}>
                      <Link href={withFrom(`/papers/${f.paperId}`, "/status")} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none", ...clip, minWidth: 0 }}>
                        {f.title ?? "(제목 인식 중)"}
                      </Link>
                      <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: GAP.inner }}>
                        {f.paperStatus === "failed" && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>본문 실패</span>}
                        <RetryButton paperId={f.paperId} />
                      </div>
                    </div>
                    <div style={{ marginTop: GAP.inner / 2, fontSize: FS[0], color: "var(--muted)" }}>
                      {f.steps.map((s, i) => (
                        <span key={s.step}>
                          {i > 0 && " · "}
                          <span style={{ color: "var(--err)" }}>{ingestStepLabel(s.step)}</span>
                          {s.error && <span title={s.error}> — {s.error.slice(0, 60)}</span>}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
        <section data-status-sec="db" style={{ minWidth: 0 }}>
          <h2 style={SECTION_H2}>DB 관리</h2>
          <DbAdmin />
        </section>
      </div>
    </>
  );
}
