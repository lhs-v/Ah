import Link from "next/link";
import { db } from "@/db/client";
import { loadStatusData } from "@/ops/status-data";
import { loadRecentEvents } from "@/events/paper-events";
import { recentEntityRevisions } from "@/classify/entity-history";
import { EntityFeedSection, LINE_ROW, SECTION_H2, clip, timeCell } from "./entity-feed";
import type { Freshness } from "@/ops/schedule";
import RetryButton from "../retry-button";
import DbAdmin from "./db-admin";
import { JOB_META } from "@/jobs/registry-meta";
import type { RunView } from "@/jobs/view";
import { fmtRunDuration, runStatusView } from "./jobs/labels";
import { toRunView } from "@/jobs/view";
import { withFrom } from "@/app/nav-back";
import { t, tFull, tKo } from "@/app/terms";
import { fmtAbs, fmtDate, fmtWhen } from "@/app/format-time";
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH } from "@/db/schema";
import { CITATION_VERIFY_BATCH } from "@/verify/citation/select";
import { VENUE_VERIFY_JOB } from "@/ops/venue-awaiting";
import { STREAM_KEYS, STREAM_META, inboxHref } from "@/inbox/streams";
import { ingestStepLabel } from "@/ingest/step-labels";
import { CONTENT_MAX_W, FS, FS_BADGE, GAP, PAGE_PAD, RADIUS } from "@/app/home/home-scale";

// 치수·글자는 홈 표 값 한 벌(10-07 통일 3묶음 — 상태 화면 한 장은 글자 리터럴까지): 본문 FS[0] 13(옛 12.5·12·13·14), 보조 FS_BADGE 11(옛 10·11),
// 타일 수치 FS[2] 23(옛 22), 절 제목 SECTION_H2(FS_BADGE 자간 0.8 대문자 — 옛 15px 600), 카드 모서리 RADIUS 6(옛 8), 간격 GAP.inner/block(옛 4·8·10·20),
// 여백 PAGE_PAD(옛 "1rem"). 타일 격자는 유지(열 최소 150은 격자 산식 — 아래 QUEUE_GRID). 900 뷰포트 한 화면 여부는 코디네이터 실측.
// §10 상태 탭 — 유지보수 가시성(주목적과 분리): 대기열 잔량·신선도 3색·잡 이력 20. 실행 구조 리뉴얼(§6)로
// LLM 정책 카드·실행 버튼은 /status/jobs(잡 관리)로, 사람 판단(큐레이터 제안 포함)은 인박스(/inbox?stream=…)로 모였다 — 여기는 "잘 돌고 있나"만 본다.
// 글로벌 내비 제외(주목적 아님) — 홈 상태 줄의 "운영 상태 →"·경보 줄 + ⌘K 등록으로 진입.
export const dynamic = "force-dynamic";

const COLOR: Record<Freshness, string> = {
  fresh: "var(--ok)",
  warn: "var(--accent-gold)",
  stale: "var(--err)",
};
const STATUS_LABEL: Record<Freshness, string> = { fresh: "신선", warn: "주의", stale: "지연" };

// 인제스트 스텝 한글 라벨(실패 논문 표시용)은 src/ingest/step-labels.ts 한 벌 — 인박스 수집 복구 카드와 같이 쓴다.

// fmtWhen·fmtAbs는 format-time.ts로 추출 — 절 블록(entity-sections-view)과 표기 단일 원천.

/** 이력에서 항상 펼쳐 보이는 줄 수 — 그 아래는 details로 접는다(목록이 자라도 화면 높이는 고정). */
const VISIBLE_RUNS = 8;

function runRow(r: RunView, now: number) {
  // 상태는 5어휘(labels.runStatusView) — 구 표가 blocked(한도)·aborted(좌초)를 "실패"로 적던 것(§1)을
  // 잡 관리 이력 표와 같은 말로 고친다. 행은 T8 RunView 한 벌(R18) — 라벨·요약·소요는 toRunView가 채워 온다.
  const st = runStatusView(r.status, r.finishedAt);
  const started = new Date(r.startedAt);
  // 한 줄 행(LINE_ROW — 잡 관리 이력 표와 같은 규격) · 시각 한 줄 병기(timeCell) · 소요(숫자 열)는 우측 + tabular-nums.
  return (
    <div key={r.id} style={LINE_ROW}>
      <span style={timeCell}>{fmtWhen(started, now)} · {fmtAbs(started)}</span>
      <span style={{ ...RUN_COL.label, color: "var(--text)", ...clip }}>{r.label}</span>
      <span style={{ ...RUN_COL.status, color: st.color }}>{st.label}</span>
      <span style={{ ...RUN_COL.duration, color: "var(--muted)" }}>{fmtRunDuration(r.durationMs, r.finishedAt)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--muted)", ...clip }} title={r.summary}>
        {r.summary}
      </span>
    </div>
  );
}
/** 실행 이력 열(시각 칸은 timeCell) — 열 순서 = 중요도(언제 → 무엇이 → 결과 → 소요 → 요약). 무엇 80·결과 64("막힘(한도)")·소요 60("12분 34초")은
 *  그 칸의 가장 긴 글자가 한 줄에 드는 폭(07-19 리뷰 — 320px에서도 요약이 살게 고정 열을 줄였다). 머리와 행이 같은 값을 쓴다. */
const RUN_COL = {
  label: { flex: "0 0 80px" },
  status: { flex: "0 0 64px" },
  duration: { flex: "0 0 60px", textAlign: "right", fontVariantNumeric: "tabular-nums" },
} as const satisfies Record<string, React.CSSProperties>;

type QueueItem = { label: string; n: number; href: string | null; hint?: string };
// auto-fill(구 auto-fit): 카드 수와 무관하게 열 폭이 같다(카드가 적은 줄도 한 줄을 다 먹지 않는다). 열 최소 150 = 가장 긴 라벨("노트 연결 제안 대기 →"
// 13px ≈ 12자) + 좌우 여백 — 본문 1120에서 7열(격자 간격 GAP.inner).
const QUEUE_GRID: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: GAP.inner };
/** 타일·카드 공통 — 모서리 RADIUS, 안쪽 여백 위아래 한 칸·좌우 두 칸(글자가 가로로 읽히니 좌우가 넉넉 — 버튼 BUTTON_PAD_X 16과 같은 값). */
const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: RADIUS, padding: `${GAP.inner}px ${GAP.inner * 2}px` };

/** 대기열 카드 한 장 — 인박스 흐름 카드와 지표 카드가 같은 카드를 쓴다. 수치는 FS[2] 23(글자 5단의 셋째 — 타일 안에서 하나만 크다), 라벨 FS[0]. */
function QueueCard({ q }: { q: QueueItem }) {
  const cardStyle: React.CSSProperties = { ...card, display: "block" };
  const num = <div style={{ fontSize: FS[2], fontWeight: 600, fontVariantNumeric: "tabular-nums", color: q.n > 0 ? "var(--text)" : "var(--muted)" }}>{q.n}</div>;
  // 딥링크는 그 화면에서 처리 가능한 것만(인박스 흐름·인용 빈틈) — 링크 색·화살표·커서로 구분.
  if (q.href) {
    return (
      <Link href={q.href} style={{ ...cardStyle, textDecoration: "none", cursor: "pointer" }}>
        {num}
        <div style={{ fontSize: FS[0], color: "var(--link)" }}>{q.label} →</div>
      </Link>
    );
  }
  // 지표(비클릭) — hint를 툴팁으로 해소 경로 안내.
  return (
    <div style={cardStyle} title={q.hint}>
      {num}
      <div style={{ fontSize: FS[0], color: "var(--muted)" }}>{q.label}</div>
    </div>
  );
}

export default async function StatusPage() {
  const now = Date.now();
  const { freshness, runs: runRows, queue, failedPapers } = await loadStatusData(db, now);
  const runs = runRows.map(toRunView);
  // 변경 소식(G-3): NewsCard 폐지 후 paper_events 목록의 정면 거처(최근 14일). 홈은 2026-10-02부터 이 목록으로 잇지 않고
  //   스포트라이트가 같은 표를 카드로 읽는다 — 여기는 홈 상태 줄 "운영 상태 →"로 들어와 보는 원장이다.
  //   중복 흡수 알림(absorbed_duplicate)은 loadRecentEvents가 뺀다(인박스 수집 복구 흐름의 흡수 알림 줄 몫).
  const events = await loadRecentEvents(db, 14, 15);
  // 페이지 갱신(§7-6): 내부 피드 — 위 events(외부發)와 축이 다른 별도 창(entity-feed.tsx 도크).
  const feed = await recentEntityRevisions(db, 15);

  // 딥링크(href)는 그 화면에서 실제로 처리 가능한 것만 — 나머지는 지표(hint로 해소 경로 안내).
  // LLM 큐 카드(판정·노트·연결 제안·보강·검증)의 해소 경로는 실행 구조 리뉴얼(§6)로 전부 **잡 관리**
  // (/status/jobs)에 모였다 — 구 노트 정책 카드·실행 버튼 8개가 거기서 잡별 스위치·상한·[지금 실행]이
  // 됐다. hint의 잡 이름은 JOB_META 라벨을 그대로 끌어 쓴다(두 화면이 같은 잡을 다른 이름으로 부르지 않게).
  // 인박스 여섯 흐름(2026-10-04 인박스 스펙 H8): 수는 nav 뱃지·홈 판단 대기와 같은 loadInboxCounts, 순서는 STREAM_KEYS,
  //   이름은 STREAM_META.label, 목적지는 그 흐름의 인박스(inboxHref). 0건 흐름도 카드가 선다(인박스 레일과 같은 규칙 — H3).
  // needsLlm(규칙 미판정)은 status=auto라 인용 확인 흐름 수 밖이지만 그 흐름 뒤의 "중요도" 선택 카드가 골라 보여준다(스펙 §2 citation)
  //   — 이 수 = 그 선택 카드 수(같은 상수 src/citations/awaiting.ts CITATION_IMPORTANCE_OPTIONAL).
  // 형식 미인식은 전용 목록 화면이 아직 없어 지표로 둔다(07-19 리뷰).
  const jobName = (id: keyof typeof JOB_META) => `잡 관리의 '${JOB_META[id].label}'`;
  // 잡 id 리터럴을 한글 문구 안에 두지 않는다(tests/home/terms.test.ts의 소문자 venue 검사 — 식별자는 문구 밖에서 꺼낸다).
  const venueJobName = jobName(VENUE_VERIFY_JOB);
  const streamItems: QueueItem[] = STREAM_KEYS.map((k) => ({
    // W2-1(?from=): 인박스로 들어가면 백링크가 상태로 복귀하도록 from 부착.
    label: STREAM_META[k].label, n: queue.streams[k], href: withFrom(inboxHref(k), "/status"),
  }));
  const queueItems: QueueItem[] = [
    ...streamItems,
    { label: "규칙 미판정 인용", n: queue.needsLlm, href: withFrom(inboxHref("citation"), "/status"), hint: "본문 언급·S2 신호가 없어 규칙이 성격을 못 정한 인용 — 명목(nominal)으로 둔 채 지도에 잉크 없음. 실제로 기대는 인용이면 인용 확인에서 load로 올린다(선택)" },
    { label: "형식 미인식", n: queue.unrecognizedStyle, href: null, hint: "본문에서 인용 형식을 못 읽은 논문 수(멘션 감지기 사각지대)" },
    // G-3 F: gaps의 정면 거처 = Status(규약 2 — 구 홈 더보기·서재 보조 링크 제거의 수렴점).
    //   수집 후보라 뱃지 총량(인박스 여섯 흐름의 합)엔 미포함 — 여기 행으로만 상시 가시화.
    { label: `${t("gaps")} — 수집 후보`, n: queue.gaps, href: withFrom("/gaps", "/status") },
    { label: "노트 생성 대기", n: queue.notesPendingA, href: null, hint: `본문 → 노트(정리 노트). ${jobName("note")} 잡이 논문 도착 즉시·백로그를 처리합니다 — 끄기·상한·[지금 실행]은 잡 관리에서` },
    // 연결 제안 큐를 정리 노트와 별도 카드로 세우는 이유: SUGGEST_PROMPT_VERSION을 올리면 노트가 있는 논문 전량이 B 큐로
    // 돌아오는데, A만 세던 동안엔 그 백로그가 화면에 안 잡힌 채 소진됐다. 한 숫자로 합치면 "본문 → 노트"와
    // "노트 → 연결 제안"이 뭉개져 어느 쪽이 밀렸는지 못 읽는다(비용·소진 수단이 다르다 — 이제는 잡도 따로다).
    { label: "노트 연결 제안 대기", n: queue.notesPendingB, href: null, hint: `노트 → 연결 제안 — 저장된 노트를 현행 연결 제안 단계가 아직 처리하지 않은 편수(프롬프트 개정 시 전량 재큐잉). 정리 노트와 별개 잡(${jobName("suggest")})이라 상한도 따로이고, 데몬이 잡을 번갈아 돌려 노트 백로그가 밀려 있어도 굶지 않습니다. 몰아서 비우려면 잡 관리에서 시간당 상한을 올리세요` },
    // 절 보강 큐. 단위가 **논문이 아니라 개념·분야**라 정리 노트·연결 제안과 한 숫자로 합칠 수 없다.
    // 이 숫자는 enrich 잡이 꺼져 있어도 그대로 보인다 — 백로그가 안 보이면 켤 판단의 근거가 없다.
    { label: "개념 보강 대기", n: queue.notesPendingD, href: null, hint: `개념·태스크 절 보강(enrich) — 링크된 논문의 노트 발췌로 페이지 절을 다시 쓰는 대상 종수(새 논문이 붙었거나 프롬프트 버전이 낡은 것). ${jobName("enrich")} 잡이 실행 창 안에서 시간당 상한만큼 처리합니다 — 켜기·상한은 잡 관리, 1종만 돌려 보려면 [지금 실행]` },
    // 기준선 오염(S-Task A2②) — 지표. 0이 정상이고 카드가 0을 보여주는 것 자체가 안심 신호다.
    // 게이트·로그가 침묵하는 상태의 유일한 화면 신호(status-data.ts StatusQueue.baselinePolluted 주석).
    { label: "기준선 오염", n: queue.baselinePolluted, href: null, hint: "링크 선행·노트 후행 — 어떤 개념·태스크·벤치마크의 기준선(검토된 논문 집합)에 '검토됨'으로 굳었는데 노트가 그 기록보다 늦게 생긴 논문 수. 0이 정상. 0이 아니면 그 노트들은 페이지에 반영되지 않은 채 갇힌 것 — 소진 수단은 ENRICH_PROMPT_VERSION 상향(전량 재검토)뿐" },
    // 저자 검증 대기(저자 사이클 §9) — 저자 검증기의 select 3버킷 합(K 수출 countAuthorVerifyTargets 소비 —
    // status-data.ts StatusQueue.authorVerifyPending 주석). 검증기 셋이 잡 3개로 갈라져(§2 — 예산 기아 해소)
    // 벤치마크 뒤에서 굶던 순서 문제는 사라졌다. 잡이 꺼져 있어도 백로그는 보인다(개념 보강 카드와 같은 원칙).
    { label: "저자 검증 대기", n: queue.authorVerifyPending, href: null, hint: `저자 프로필 검증 — 서재 3편+ 저자의 정체성 검증·첫 프로필(최초) + 갱신 요청·교정 후속(갱신) 대상 수. ${jobName("verify.author")} 잡이 시간당 상한만큼 처리합니다(벤치마크·기관 검증과 예산을 나누지 않습니다). 초기 소진은 잡 관리에서 상한을 올리세요` },
    // 기관 검증 대기(기관 사이클 §9) — 셋째 검증기 institution의 백로그. 카드 숫자는 두 갈래의 **합**이다:
    // 격자가 한 숫자만 크게 보여주므로 "0인가 아닌가"를 먼저 답하게 하고, 단위가 다른 두 수치(승격=**표기 수** —
    // 묶음 수가 아니다, D4 / 프로필=**기관 수**)는 hint가 갈라서 말한다(합만 보면 남은 호출 수를 오독한다 —
    // 승격 200표기는 호출 10회). 그래서 hint가 표기 수를 ceil(promote / INSTITUTION_PROMOTE_BATCH)로 한 번 더 접어
    // **남은 호출 수**까지 적는다. href가 null인 이유: 승격 백로그를 비우는 수단이 화면이 아니라 잡 회차다
    // (/institutions 별칭 표는 **판정 뒤** 훑어보고 되돌리는 자리라 대기열 딥링크가 아니다. 자동 처리가 재시도 상한까지
    // 실패한 표기는 기계 몫이 끝난 것이라 위 인박스 소속 표기 흐름 카드가 센다 — 여기 승격 대기와 겹치지 않는다).
    { label: "기관 검증 대기", n: queue.institutionVerifyPending.promote + queue.institutionVerifyPending.profile, href: null,
      hint: `기관 검증 — 승격 대기 ${queue.institutionVerifyPending.promote}표기(아직 어느 기관으로도 못 접은 원문 소속 표기 · ${INSTITUTION_PROMOTE_BATCH}건 묶음이 LLM 호출 1회 = 남은 호출 ${Math.ceil(queue.institutionVerifyPending.promote / INSTITUTION_PROMOTE_BATCH)}회) · 프로필 대기 ${queue.institutionVerifyPending.profile}곳(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편+ 기관의 첫 프로필 + 갱신 요청 — 1곳이 호출 1회). ${jobName("verify.institution")} 잡이 시간당 상한만큼 처리합니다(벤치마크·저자 검증과 예산을 나누지 않습니다)` },
    // 인용 검증 대기(2026-10-04 인박스 스펙 §7) — verify.citation의 기계 차례인 쌍 수(status-data.ts StatusQueue.citationVerifyPending).
    // 단위가 쌍이고 20쌍 묶음이 호출 1회라 hint가 남은 호출 수로 접는다(기관 승격 카드와 같은 규율). href가 null인 이유: 비우는 수단이
    // 잡 회차다 — LLM이 못 정한 쌍은 위 인용 확인 흐름 카드가 센다(겹치지 않는다). 잡이 꺼져 있으면 0이고 그 쌍들은 인용 확인으로 간다.
    { label: "인용 검증 대기", n: queue.citationVerifyPending, href: null,
      hint: queue.citationVerifyJobOn
        ? `LLM 인용 확인 — 규칙이 신원을 확정하지 못했고 LLM이 아직 보지 않은 인용 쌍 수(${CITATION_VERIFY_BATCH}쌍 묶음이 LLM 호출 1회 = 남은 호출 ${Math.ceil(queue.citationVerifyPending / CITATION_VERIFY_BATCH)}회). ${jobName("verify.citation")} 잡이 시간당 상한만큼 처리하고, 못 정한 쌍만 인용 확인에 남깁니다`
        : `${jobName("verify.citation")} 잡이 꺼져 있어 대기 쌍 전부가 인용 확인(사람)으로 갑니다 — 켜면 LLM이 먼저 판정합니다` },
    // 출처 검증 대기(2026-10-04 인박스 스펙 §7) — verify.venue의 기계 차례인 논문 수(status-data.ts StatusQueue.venueVerifyPending) — 두 갈래의
    // **합**(기관 검증 카드와 같은 규율 — hint가 가른다). 단위 논문 1편 = 호출 1회. href가 null인 이유: 비우는 수단이 잡 회차다 — LLM이 끝내지
    // 못한 미연결 후보는 위 출처 확정 흐름 카드가 센다(겹치지 않는다). 잡이 꺼져 있으면 0이고 미연결 후보는 출처 확정으로 간다.
    { label: "출처 검증 대기", n: queue.venueVerifyPending.unlinked + queue.venueVerifyPending.unpublished, href: null,
      hint: queue.venueVerifyJobOn
        ? `LLM 출처 확인 — 출처 미연결 후보 중 LLM이 아직 보지 않은 논문 ${queue.venueVerifyPending.unlinked}편 · 출처가 없는 논문 중 LLM이 볼 차례인 ${queue.venueVerifyPending.unpublished}편(1편이 LLM 호출 1회 — 미연결 후보가 먼저). ${venueJobName} 잡이 시간당 상한만큼 처리하고, 못 정한 미연결 후보만 출처 확정에 남깁니다`
        : `${venueJobName} 잡이 꺼져 있어 출처 미연결 후보 전부가 출처 확정(사람)으로 갑니다 — 켜면 LLM이 먼저 확인합니다` },
    // 성장 임계 카운터(S-Task A4 · ARCHITECTURE §4 🟡→G1) — 대기열이 아니라 성장 축(총 행수).
    // 임계 감시를 사람 기억에서 화면으로: 처방과 임계는 hint에(정본은 ARCHITECTURE 위험 대장).
    { label: "절 이력 총량", n: queue.revisionsTotal, href: null, hint: "entity_revisions 총 행수 — no_change까지 남겨 단조 증가(R17). 수천 행이면 /status·게이트의 전량 스캔을 DISTINCT ON+인덱스로 바꿀 임계(R12)" },
    { label: "인박스 총량", n: queue.inboxTotal, href: null, hint: "classify_inbox 총 행수 — approved/rejected도 잔존해 단조 증가. jsonb 전량 스캔 2곳(R13)의 비용 축 — 눈에 띄게 커지면 payload paperId 컬럼 승격(G2)" },
  ];

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner, flexWrap: "wrap" }}>
          <h1 style={{ marginBottom: GAP.inner / 2 }}>{tFull("status")}</h1>
          {/* 실행 구조 리뉴얼 §6 — 잡 켜기/끄기·지금 실행·LLM 정책의 거처(사람 판단은 인박스 — 아래 대기열의 흐름 카드). */}
          <Link href="/status/jobs" style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>잡 관리 →</Link>
        </div>
        <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
          서재가 잘 갱신되고 있는지 한눈에 — 대기열·신선도·최근 이력. 잡 켜기/끄기·지금 실행·LLM 정책은
          잡 관리에서, 사람이 판단할 일은 {tKo("inbox")}에서 다룹니다. 신선도 3색은 소스별 주기(아래 주기 N일) 기준입니다.
        </p>
      </div>

      {/* ③ 대기열 잔량 — W2-2: 최상단 승격("대기열 한눈에"). 앞 여섯 카드는 nav 뱃지 합산과 같은 계산(SSOT)이라
          뱃지를 보고 들어온 사용자가 첫 화면에서 흐름별 잔량과 인박스 딥링크를 바로 본다. */}
      <section>
        <h2 style={SECTION_H2}>대기열</h2>
        <div style={QUEUE_GRID}>
          {queueItems.map((q) => <QueueCard key={q.label} q={q} />)}
        </div>
      </section>

      {/* ① 소스별 신선도 3색 */}
      {/* ③b 변경 소식(Events) — G-3: paper_events의 유일한 목록 거처(NewsCard 폐지 후). 홈은 스포트라이트 카드로 읽는다. */}
      {events.length > 0 && (
        <section>
          <h2 style={SECTION_H2}>변경 소식 (Events)</h2>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: GAP.inner / 2 }}>
            {events.map((e) => (
              <li key={e.id} style={{ fontSize: FS[0], color: "var(--text)", display: "flex", gap: GAP.inner, alignItems: "baseline" }}>
                <span style={{ color: "var(--muted)", flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                  {fmtDate(e.createdAt)}
                </span>
                <span style={{ minWidth: 0 }}>
                  {e.title}{" "}
                  <Link href={withFrom(`/papers/${e.paperId}`, "/status")} style={{ color: "var(--link)" }}>
                    {(e.paperTitle ?? "(제목 없음)").length > 40 ? `${(e.paperTitle ?? "").slice(0, 39)}…` : e.paperTitle ?? "(제목 없음)"} →
                  </Link>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ③c 페이지 갱신 — 내부 피드(§7-6). 0건 생략은 컴포넌트 안 가드(렌더 테스트가 지킨다). */}
      <EntityFeedSection rows={feed} now={now} />

      <section>
        <h2 style={SECTION_H2}>소스 신선도</h2>
        {/* 열 최소 200 = 소스 이름 + "● 신선" 배지가 한 줄에 드는 폭(타일 격자 유지). */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: GAP.inner }}>
          {freshness.map((c) => (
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

      {/* 처리 실패(§8 은닉 정지 가시화) — 0건이어도 "없음"을 명시해 "기능 없음"과 구분한다.
          재시도(기존 API) + 상세로 직접 조치(삭제·재업로드). */}
      <section>
        <h2 style={SECTION_H2}>
          처리 실패{" "}
          <span style={{ color: failedPapers.length > 0 ? "var(--err)" : "var(--ok)" }}>{failedPapers.length}</span>
        </h2>
        {failedPapers.length === 0 ? (
          <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
            처리 실패한 논문이 없습니다 — 모든 논문의 인제스트 단계가 정상입니다.
          </p>
        ) : (
          <>
            <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, marginBottom: GAP.inner }}>
              일부 단계가 3회 실패한 논문. 비필수 단계는 나머지가 자동으로 이어져 완성되지만 이 단계는 비어
              있습니다. 재시도(일시 장애면 복구)하거나 논문을 열어 직접 처리(삭제 후 재업로드 등)하세요.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
              {failedPapers.map((p) => (
                <div key={p.paperId} style={card}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner }}>
                    <Link href={withFrom(`/papers/${p.paperId}`, "/status")} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none", ...clip, minWidth: 0 }}>
                      {p.title ?? "(제목 인식 중)"}
                    </Link>
                    <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: GAP.inner }}>
                      {p.paperStatus === "failed" && <span style={{ fontSize: FS_BADGE, color: "var(--err)" }}>본문 실패</span>}
                      <RetryButton paperId={p.paperId} />
                    </div>
                  </div>
                  <div style={{ marginTop: GAP.inner / 2, fontSize: FS[0], color: "var(--muted)" }}>
                    {p.steps.map((s, i) => (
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

      {/* ② 잡 실행 이력(최근 20) — 8건까지 펼치고 나머지는 접는다(사용자 08-06: 밑으로 계속 길어짐). */}
      <section>
        <h2 style={SECTION_H2}>
          실행 이력{" "}
          <Link href="/status/jobs" style={{ fontWeight: 400, color: "var(--link)", textDecoration: "none" }}>잡 필터·최근 50 →</Link>
        </h2>
        {runs.length === 0 && <p style={{ fontSize: FS[0], color: "var(--muted)" }}>아직 실행 이력이 없습니다 — 잡 관리에서 [지금 실행]으로 돌려볼 수 있습니다.</p>}
        {runs.length > 0 && (
          <div>
            {/* 열 머리 — 행과 같은 LINE_ROW·열 폭(RUN_COL·timeCell). 숫자 열(소요)은 머리도 우측. */}
            <div style={{ ...LINE_ROW, fontSize: FS_BADGE, color: "var(--muted)" }}>
              <span style={timeCell}>언제</span>
              <span style={RUN_COL.label}>무엇</span>
              <span style={RUN_COL.status}>결과</span>
              <span style={RUN_COL.duration}>소요</span>
              <span style={{ flex: "1 1 auto", minWidth: 0 }}>요약</span>
            </div>
            {runs.slice(0, VISIBLE_RUNS).map((r) => runRow(r, now))}
            {runs.length > VISIBLE_RUNS && (
              /* details/summary — 서버 컴포넌트라 클라 상태 없이 접힘. 기본 닫힘 = 목록이 자라도 화면은 고정. summary는 한 줄 행과 같은 높이·여백. */
              <details>
                <summary style={{ minHeight: LINE_ROW.minHeight, display: "flex", alignItems: "center", padding: LINE_ROW.padding, fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>
                  이전 {runs.length - VISIBLE_RUNS}건 더 보기
                </summary>
                {runs.slice(VISIBLE_RUNS).map((r) => runRow(r, now))}
              </details>
            )}
          </div>
        )}
      </section>

      {/* DB 관리(§10, 07-19) — 논문 완전 삭제. 위험 작업이라 맨 아래, 2단계 확인. 서재엔 진입점 없음. */}
      <section>
        <h2 style={SECTION_H2}>DB 관리</h2>
        <DbAdmin />
      </section>
    </main>
  );
}
