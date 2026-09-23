import Link from "next/link";
import { db } from "@/db/client";
import { loadStatusData } from "@/ops/status-data";
import { loadRecentEvents } from "@/events/paper-events";
import { recentEntityRevisions } from "@/classify/entity-history";
import { EntityFeedSection } from "./entity-feed";
import { RUNNER_GUARD_DAYS, type Freshness } from "@/ops/schedule";
import type { JobRunRow } from "@/ops/job-runs";
import { summarizeRun } from "@/jobs/summary";
import RunControls from "./run-controls";
import RetryButton from "../retry-button";
import DbAdmin from "./db-admin";
import NotePolicy from "./note-policy";
import { CurateProposals } from "./jobs/curate-proposals";
import { withFrom } from "@/app/nav-back";
import { t, tFull } from "@/app/terms";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH } from "@/db/schema";

// §10 상태 탭 — 유지보수 가시성(주목적과 분리): 신선도 3색·잡 이력 20·대기열 잔량·수동 실행.
// 글로벌 내비 제외(주목적 아님) — 홈 하단 링크 + ⌘K 등록으로 진입.
export const dynamic = "force-dynamic";

const COLOR: Record<Freshness, string> = {
  fresh: "var(--ok)",
  warn: "var(--accent-gold)",
  stale: "var(--err)",
};
const STATUS_LABEL: Record<Freshness, string> = { fresh: "신선", warn: "주의", stale: "지연" };

const JOB_LABEL: Record<string, string> = {
  weekly: "주간 전체",
  cwc: "CWC 리더보드",
  github: "GitHub 속도",
  conferences: "학회 라벨",
  s2: "S2 계량",
  authors: "저자",
  rebuild: "인용 재구축",
  judge: "LLM 판정",
  evolution: "진화 제안",
  notes: "노트 생성",
  curate: "개념 큐레이션",
};

// 인제스트 스텝 한글 라벨 — 실패 논문 표시용.
const STEP_LABEL: Record<string, string> = {
  fetch_pdf: "PDF 받기",
  extract: "텍스트 추출",
  metadata: "메타데이터",
  embed: "임베딩",
  reception: "인용 수집",
  references: "참고문헌",
  graph: "지도 반영",
  wiki: "위키",
  cwc: "CWC 연동",
};

function fmtDuration(startedAt: Date, finishedAt: Date | null): string {
  if (!finishedAt) return "진행 중";
  const s = Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000);
  if (s < 60) return `${s}초`;
  return `${Math.floor(s / 60)}분 ${s % 60}초`;
}

// fmtWhen·fmtAbs는 format-time.ts로 추출 — 절 블록(entity-sections-view)과 표기 단일 원천.

/** 이력에서 항상 펼쳐 보이는 줄 수 — 그 아래는 details로 접는다(목록이 자라도 화면 높이는 고정). */
const VISIBLE_RUNS = 8;

function runRow(r: JobRunRow, now: number) {
  const summaryText = summarizeRun(r.job, (r.summary ?? {}) as Record<string, unknown>, r.unitCount);
  return (
    <div key={r.id} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 84px", display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{fmtWhen(r.startedAt, now)}</span>
        <span style={{ fontSize: 10, color: "var(--muted)", opacity: 0.75 }}>{fmtAbs(r.startedAt)}</span>
      </span>
      <span style={{ flex: "0 0 80px", fontSize: 13, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{JOB_LABEL[r.job] ?? r.job}</span>
      <span style={{ flex: "0 0 40px", fontSize: 12, color: r.finishedAt == null ? "var(--accent-gold)" : r.ok ? "var(--ok)" : "var(--err)" }}>
        {r.finishedAt == null ? "진행" : r.ok ? "성공" : "실패"}
      </span>
      <span style={{ flex: "0 0 60px", fontSize: 12, color: "var(--muted)" }}>{fmtDuration(r.startedAt, r.finishedAt)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={summaryText}>
        {summaryText}
      </span>
    </div>
  );
}

export default async function StatusPage() {
  const now = Date.now();
  const { freshness, runs, queue, failedPapers, proposals, lastCurate } = await loadStatusData(db, now);
  // 변경 소식(G-3): NewsCard 폐지 후 paper_events 목록의 정면 거처 — 홈 "소식 N건 →"의 목적지.
  //   감사 G-3: 인라인 쿼리(기간 무제한)가 홈 카운트 창(14일)과 어긋나던 SSOT 결함 → loadRecentEvents로 통일.
  const events = await loadRecentEvents(db, 14, 15);
  // 페이지 갱신(§7-6): 내부 피드 — 위 events(외부發)와 축이 다른 별도 창(entity-feed.tsx 도크).
  const feed = await recentEntityRevisions(db, 15);

  // 딥링크(href)는 그 화면에서 실제로 처리 가능한 것만 — 나머지는 지표(hint로 해소 경로 안내).
  // needsLlm은 status=auto 회색지대라 /reconcile(pending만 표시)에 안 나타난다 → 아래 "LLM 판정"
  // 수동 실행으로 해소. 형식 미인식은 전용 목록 화면이 아직 없어 지표로 둔다(07-19 리뷰).
  // 출처 정본 후보: /venues/confirm 카드 덱으로 하나씩 확정(07-20 — 논문 상세 순회 대체, 인용 확인과 동형).
  const queueItems: { label: string; n: number; href: string | null; hint?: string }[] = [
    // W2-1(?from=): 덱으로 들어가면 백링크가 상태로 복귀하도록 from 부착.
    { label: "인용 확인", n: queue.citations, href: withFrom("/reconcile", "/status") },
    { label: "인박스 여정", n: queue.classify, href: withFrom("/inbox", "/status"), hint: "복구 → 메타 확인 → 정리가 아직 안 끝난 논문 수(카드 수가 아니다)" },
    { label: "LLM 판정 대기", n: queue.needsLlm, href: null, hint: "아래 '수동 실행 → LLM 판정'으로 소진" },
    { label: "형식 미인식", n: queue.unrecognizedStyle, href: null, hint: "본문에서 인용 형식을 못 읽은 논문 수(멘션 감지기 사각지대)" },
    { label: "출처 확정", n: queue.venueCandidates, href: withFrom("/venues/confirm", "/status"), hint: "게재처 문자열은 있으나 정본 미연결 — 카드로 하나씩 확정(제안 원클릭·지도 즉시 반영)" },
    // G-3 F: gaps의 정면 거처 = Status(규약 2 — 구 홈 더보기·서재 보조 링크 제거의 수렴점).
    //   수집 후보라 뱃지 총량(트리아지 3덱)엔 미포함 — 여기 행으로만 상시 가시화.
    { label: `${t("gaps")} — 수집 후보`, n: queue.gaps, href: withFrom("/gaps", "/status") },
    // H-5에선 "CLI(claude -p)라 웹에서 실행 버튼을 못 붙인다"며 미채택했으나, F-2에서 플래그 방식
    // (웹은 DB runNowRequested만 세우고 CLI 러너가 읽어 판단·소비)으로 가능해졌다 — 아래 "노트 배치 정책" 블록.
    { label: "노트 생성 대기", n: queue.notesPendingA, href: null, hint: "본문 → 노트(정리 노트). 아래 '노트 배치 정책'에서 편수·시간 창 조정 또는 '지금 실행'" },
    // 연결 제안 큐를 정리 노트와 별도 카드로 세우는 이유: SUGGEST_PROMPT_VERSION을 올리면 노트가 있는 논문 전량이 B 큐로
    // 돌아오는데, A만 세던 동안엔 그 백로그가 화면에 안 잡힌 채 소진됐다. 한 숫자로 합치면 "본문 → 노트"와
    // "노트 → 연결 제안"이 뭉개져 어느 쪽이 밀렸는지 못 읽는다(비용·소진 수단이 다르다).
    { label: "노트 연결 제안 대기", n: queue.notesPendingB, href: null, hint: "노트 → 연결 제안 — 저장된 노트를 현행 연결 제안 단계가 아직 처리하지 않은 편수(프롬프트 개정 시 전량 재큐잉). 예약 실행과 '지금 실행'도 이 큐를 비운다: 회당 편수를 정리 노트가 먼저 쓰고 남은 만큼 연결 제안이 가져간다(정리 노트가 밀려 있으면 연결 제안은 그만큼 늦게 준다). 연결 제안만 몰아서 비우려면 npm run notes:run -- --stage suggest" },
    // 절 보강 큐. 단위가 **논문이 아니라 개념·분야**라 정리 노트·연결 제안과 한 숫자로 합칠 수 없고, 예산도 별개다.
    // 이 숫자는 정책의 "회당 개념 수"가 0(기본=끔)이어도 그대로 보인다 — 백로그가 안 보이면 켤
    // 판단의 근거가 없다. 그래서 힌트가 켜는 방법을 직접 알려준다.
    { label: "개념 보강 대기", n: queue.notesPendingD, href: null, hint: "개념·분야 절 보강(enrich) — 링크된 논문의 노트 발췌로 페이지 절을 다시 쓰는 대상 종수(새 논문이 붙었거나 프롬프트 버전이 낡은 것). 기본값은 꺼짐(0종)이니 켜려면 아래 '노트 배치 정책'에서 회당 개념 수를 올리세요. 1종만 시험해 보려면 npm run notes:run -- --stage enrich --limit 1" },
    // 기준선 오염(S-Task A2②) — 지표. 0이 정상이고 카드가 0을 보여주는 것 자체가 안심 신호다.
    // 게이트·로그가 침묵하는 상태의 유일한 화면 신호(status-data.ts StatusQueue.baselinePolluted 주석).
    { label: "기준선 오염", n: queue.baselinePolluted, href: null, hint: "링크 선행·노트 후행 — 어떤 개념·분야·벤치마크의 기준선(검토된 논문 집합)에 '검토됨'으로 굳었는데 노트가 그 기록보다 늦게 생긴 논문 수. 0이 정상. 0이 아니면 그 노트들은 페이지에 반영되지 않은 채 갇힌 것 — 소진 수단은 ENRICH_PROMPT_VERSION 상향(전량 재검토)뿐" },
    // 저자 검증 대기(저자 사이클 §9) — V 큐 저자 검증기(VERIFIER_FACTORIES 둘째)의 select 3버킷 합.
    // K 수출 countAuthorVerifyTargets 소비(status-data.ts StatusQueue.authorVerifyPending 주석). 개념 보강
    // 카드와 같은 원칙: 정책 예산이 0이어도 백로그는 보인다. 벤치마크 뒤 순서라 예산이 작으면 굶으므로
    // 힌트가 초기 소진 CLI를 직접 알려준다(스펙 §12 — 30명×4회).
    { label: "저자 검증 대기", n: queue.authorVerifyPending, href: null, hint: "저자 프로필 검증(검증 큐 author) — 서재 3편+ 저자의 정체성 검증·첫 프로필(최초) + 갱신 요청·교정 후속(갱신) 대상 수. 벤치마크 검증 뒤 순서라 회당 검증(V) 예산이 작으면 밀린다. 초기 소진: npm run notes:run -- --stage verify --verify-limit N" },
    // 기관 검증 대기(기관 사이클 §9) — V 큐 셋째 검증기 institution의 백로그. 카드 숫자는 두 갈래의
    // **합**이다: 격자가 한 숫자만 크게 보여주므로 "0인가 아닌가"를 먼저 답하게 하고, 단위가 다른 두
    // 수치(승격=**표기 수** — 묶음 수가 아니다, D4 / 프로필=**기관 수**)는 hint가 갈라서 말한다(합만
    // 보면 남은 호출 수를 오독한다 — 승격 200표기는 호출 10회). 그래서 hint가 표기 수를
    // ceil(promote / INSTITUTION_PROMOTE_BATCH)로 한 번 더 접어 **남은 호출 수**까지 적는다.
    // href가 null인 이유: 승격 백로그를 비우는 수단이 화면이 아니라 러너 회차다(/institutions 별칭 표는
    // **판정 뒤** 훑어보고 되돌리는 자리라 대기열 딥링크가 아니다).
    // 벤치마크·저자 뒤 셋째 순서라 예산이 작으면 가장 먼저 굶으므로 hint가 초기 소진 CLI를 직접 알려준다.
    { label: "기관 검증 대기", n: queue.institutionVerifyPending.promote + queue.institutionVerifyPending.profile, href: null,
      hint: `기관 검증(검증 큐 institution) — 승격 대기 ${queue.institutionVerifyPending.promote}표기(아직 어느 기관으로도 못 접은 원문 소속 표기 · ${INSTITUTION_PROMOTE_BATCH}건 묶음이 LLM 호출 1회 = 회차 예산 ${Math.ceil(queue.institutionVerifyPending.promote / INSTITUTION_PROMOTE_BATCH)}) · 프로필 대기 ${queue.institutionVerifyPending.profile}곳(서재 ${INSTITUTION_ENTITY_MIN_PAPERS}편+ 기관의 첫 프로필 + 갱신 요청 — 1곳이 호출 1회). 벤치마크·저자 뒤 순서라 회당 검증(V) 예산이 작으면 가장 먼저 밀린다. 초기 소진: npm run notes:run -- --stage verify --verify-limit N` },
    // 성장 임계 카운터(S-Task A4 · ARCHITECTURE §4 🟡→G1) — 대기열이 아니라 성장 축(총 행수).
    // 임계 감시를 사람 기억에서 화면으로: 처방과 임계는 hint에(정본은 ARCHITECTURE 위험 대장).
    { label: "절 이력 총량", n: queue.revisionsTotal, href: null, hint: "entity_revisions 총 행수 — no_change까지 남겨 단조 증가(R17). 수천 행이면 /status·게이트의 전량 스캔을 DISTINCT ON+인덱스로 바꿀 임계(R12)" },
    { label: "인박스 총량", n: queue.inboxTotal, href: null, hint: "classify_inbox 총 행수 — approved/rejected도 잔존해 단조 증가. jsonb 전량 스캔 2곳(R13)의 비용 축 — 눈에 띄게 커지면 payload paperId 컬럼 승격(G2)" },
  ];

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem", display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
        <h1 style={{ marginBottom: 4 }}>{tFull("status")}</h1>
        <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
          서재가 잘 갱신되고 있는지 한눈에 — 자동을 기본으로 하되 원할 때 수동으로도 돌립니다.
          신선도 3색은 소스별 주기(아래 주기 N일) 기준이고, 러너 중복 방지 가드는 {RUNNER_GUARD_DAYS}일입니다
          (주기보다 짧아 매주 실행은 통과하되 로그온 만회 시 이중 실행만 막음).
        </p>
      </div>

      {/* ③ 대기열 잔량 — W2-2: 최상단 승격("대기열 한눈에"). nav 뱃지 합산과 같은 계산(SSOT)이라
          뱃지를 보고 들어온 사용자가 첫 화면에서 3덱 잔량과 딥링크를 바로 본다. */}
      <section>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>대기열</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
          {queueItems.map((q) => {
            const cardStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.6rem 0.8rem", display: "block" };
            const num = <div style={{ fontSize: 22, fontWeight: 600, color: q.n > 0 ? "var(--text)" : "var(--muted)" }}>{q.n}</div>;
            // 딥링크는 그 화면에서 처리 가능한 것만(인용 확인·여정) — 링크 색·화살표·커서로 구분.
            if (q.href) {
              return (
                <Link key={q.label} href={q.href} style={{ ...cardStyle, textDecoration: "none", cursor: "pointer" }}>
                  {num}
                  <div style={{ fontSize: 12, color: "var(--link)" }}>{q.label} →</div>
                </Link>
              );
            }
            // 지표(비클릭) — hint를 툴팁으로 해소 경로 안내.
            return (
              <div key={q.label} style={cardStyle} title={q.hint}>
                {num}
                <div style={{ fontSize: 12, color: "var(--muted)" }}>{q.label}</div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 큐레이터 제안(개념 층 §3.2·§5) — 대기열 바로 아래에 둔다: 이것도 "사람이 비워야 하는 덱"이고,
          병합·개명과 달리 여기 쌓인 것은 사람이 누르기 전까지 아무 일도 일어나지 않는다. */}
      <section>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>
          큐레이터 제안{" "}
          <span style={{ color: proposals.length > 0 ? "var(--accent-gold)" : "var(--ok)" }}>{proposals.length}</span>
        </h2>
        <CurateProposals
          // 화면이 쓰는 칸만 내린다(ProposalCard) — after jsonb 전문까지 넘기면 RSC 페이로드에
          // 개념 본문이 통째로 실린다. 적용·무시는 revisionId 하나로 T6 API가 다시 읽는다.
          proposals={proposals.map((p) => ({
            revisionId: p.revisionId, methodName: p.methodName, action: p.action, reason: p.reason, guard: p.guard,
          }))}
          lastRun={lastCurate == null ? null : {
            when: fmtAbs(lastCurate.startedAt),
            // 요약 문법은 jobs/summary 한 원천 — 클라로 내리는 것은 **결과 문자열**뿐이다(이력 행과 같은 말).
            summary: summarizeRun("curate", (lastCurate.summary ?? {}) as Record<string, unknown>, lastCurate.unitCount),
          }}
        />
      </section>

      {/* ① 소스별 신선도 3색 */}
      {/* ③b 변경 소식(Events) — G-3: 홈 관측 일지 "소식 N건 →"의 목적지(NewsCard 폐지 후 유일 목록 거처). */}
      {events.length > 0 && (
        <section>
          <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>변경 소식 (Events)</h2>
          <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 4 }}>
            {events.map((e) => (
              <li key={e.id} style={{ fontSize: 12.5, color: "var(--text)", display: "flex", gap: 8, alignItems: "baseline" }}>
                <span style={{ color: "var(--muted)", flex: "0 0 auto", fontVariantNumeric: "tabular-nums" }}>
                  {e.createdAt.toISOString().slice(5, 10)}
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
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>소스 신선도</h2>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
          {freshness.map((c) => (
            <div key={c.source} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.6rem 0.8rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <span style={{ fontSize: 14, color: "var(--text)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>{c.label}</span>
                <span style={{ fontSize: 12, color: COLOR[c.status], fontWeight: 600, flex: "0 0 auto" }}>● {STATUS_LABEL[c.status]}</span>
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                {c.daysAgo == null
                  ? "아직 실행 이력 없음"
                  : `마지막 성공 ${c.daysAgo}일 전 · ${c.dueInDays != null && c.dueInDays >= 0 ? `${c.dueInDays}일 후 예정` : `${c.dueInDays != null ? -c.dueInDays : "?"}일 지남`}`}
              </div>
              <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>주기 {c.intervalDays}일</div>
            </div>
          ))}
        </div>
      </section>

      {/* ④ 수동 실행 */}
      <section>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>수동 실행</h2>
        <RunControls />
      </section>

      {/* 노트 배치 정책(F-2) — "언제 깨우나"(OS 60분 고정 틱)와 "무엇을 할지"(이 정책)를 분리.
          웹은 DB 한 행만 바꾸고 CLI 러너가 읽어 판단한다(무인증 앱에 OS 권한을 주지 않음). */}
      <section>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>노트 배치 정책</h2>
        <NotePolicy />
      </section>

      {/* 처리 실패(§8 은닉 정지 가시화) — 0건이어도 "없음"을 명시해 "기능 없음"과 구분한다.
          재시도(기존 API) + 상세로 직접 조치(삭제·재업로드). */}
      <section>
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>
          처리 실패{" "}
          <span style={{ color: failedPapers.length > 0 ? "var(--err)" : "var(--ok)" }}>{failedPapers.length}</span>
        </h2>
        {failedPapers.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
            처리 실패한 논문이 없습니다 — 모든 논문의 인제스트 단계가 정상입니다.
          </p>
        ) : (
          <>
            <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0, marginBottom: 8 }}>
              일부 단계가 3회 실패한 논문. 비필수 단계는 나머지가 자동으로 이어져 완성되지만 이 단계는 비어
              있습니다. 재시도(일시 장애면 복구)하거나 논문을 열어 직접 처리(삭제 후 재업로드 등)하세요.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {failedPapers.map((p) => (
                <div key={p.paperId} style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.6rem 0.8rem" }}>
                  <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10 }}>
                    <Link href={withFrom(`/papers/${p.paperId}`, "/status")} style={{ fontSize: 14, color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 }}>
                      {p.title ?? "(제목 인식 중)"}
                    </Link>
                    <div style={{ flex: "0 0 auto", display: "flex", alignItems: "center", gap: 8 }}>
                      {p.paperStatus === "failed" && <span style={{ fontSize: 11, color: "var(--err)" }}>본문 실패</span>}
                      <RetryButton paperId={p.paperId} />
                    </div>
                  </div>
                  <div style={{ marginTop: 4, fontSize: 12, color: "var(--muted)" }}>
                    {p.steps.map((s, i) => (
                      <span key={s.step}>
                        {i > 0 && " · "}
                        <span style={{ color: "var(--err)" }}>{STEP_LABEL[s.step] ?? s.step}</span>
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
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>실행 이력</h2>
        {runs.length === 0 && <p style={{ fontSize: 13, color: "var(--muted)" }}>아직 실행 이력이 없습니다. 위에서 수동으로 돌려볼 수 있습니다.</p>}
        {runs.length > 0 && (
          <div>
            {/* 열 머리 — 고정 열 합을 320px에서도 요약이 살도록 축소(07-19 리뷰). 언제 열은 상대+절대 2줄이라 84px. */}
            <div style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.3rem 0.4rem", borderBottom: "1px solid var(--border)", fontSize: 11, color: "var(--muted)" }}>
              <span style={{ flex: "0 0 84px" }}>언제</span>
              <span style={{ flex: "0 0 80px" }}>무엇</span>
              <span style={{ flex: "0 0 40px" }}>결과</span>
              <span style={{ flex: "0 0 60px" }}>소요</span>
              <span style={{ flex: "1 1 auto", minWidth: 0 }}>요약</span>
            </div>
            {runs.slice(0, VISIBLE_RUNS).map((r) => runRow(r, now))}
            {runs.length > VISIBLE_RUNS && (
              /* details/summary — 서버 컴포넌트라 클라 상태 없이 접힘. 기본 닫힘 = 목록이 자라도 화면은 고정. */
              <details>
                <summary style={{ padding: "0.45rem 0.4rem", fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>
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
        <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>DB 관리</h2>
        <DbAdmin />
      </section>
    </main>
  );
}
