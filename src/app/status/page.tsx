import Link from "next/link";
import { db } from "@/db/client";
import { loadStatusData } from "@/ops/status-data";
import { countRuns } from "@/ops/job-runs";
import { countEventsInWindow, loadRecentEvents } from "@/events/paper-events";
import { countEntityRevisions, recentEntityRevisions } from "@/classify/entity-history";
import { EVENTS_DAYS, PREVIEW_LOAD, PREVIEW_ROWS, RUN_PREVIEW_ROWS } from "./entity-feed";
import { groupEvents, groupFeedRows } from "./change-groups";
import { StatusBody, type QueueItem } from "./status-view";
import { JOB_META } from "@/jobs/registry-meta";
import { HISTORY_LIMIT } from "./jobs/labels";
import { toRunView } from "@/jobs/view";
import { withFrom } from "@/app/nav-back";
import { t, tFull, tKo } from "@/app/terms";
import { INSTITUTION_ENTITY_MIN_PAPERS, INSTITUTION_PROMOTE_BATCH } from "@/db/schema";
import { CITATION_VERIFY_BATCH } from "@/verify/citation/select";
import { VENUE_VERIFY_JOB } from "@/ops/venue-awaiting";
import { STREAM_KEYS, STREAM_META, inboxHref } from "@/inbox/streams";
import { notAskedLine } from "@/authors/worth-asking";
import { AFFILIATION_RECHECK_DAYS } from "@/verify/author/select";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD } from "@/app/home/home-scale";
import ViewportLine from "./viewport-line";

// §10 상태 탭 — 유지보수 가시성(주목적과 분리): "잘 돌고 있나"만 본다. 실행 구조 리뉴얼(§6)로 LLM 정책 카드·실행 버튼은
// /status/jobs(잡 관리)로, 사람 판단(큐레이터 제안 포함)은 인박스(/inbox?stream=…)로 모였다.
// 2026-10-19 한 화면(목적 "상태 살피기" — 근거 Few·Shneiderman·NN/g는 status-view.tsx 머리): 본문 배치·렌더는 status-view.tsx StatusBody,
// 여기는 데이터 읽기와 대기열 항목 조립(흐름 여섯 · 지표)만. 목록 전체는 드릴다운(/status/jobs·/status/events·/status/feed).
// 치수·글자는 홈 표 값 한 벌(10-07 통일 3묶음): 폭 CONTENT_MAX_W · 여백 PAGE_PAD · 절 간격 GAP.block · 본문 FS[0].
// 글로벌 내비 제외(주목적 아님) — 홈 상태 줄의 "운영 상태 →"·경보 줄 + ⌘K 등록으로 진입.
export const dynamic = "force-dynamic";

export default async function StatusPage() {
  const now = Date.now();
  const { freshness, runs: runRows, queue, failedPapers } = await loadStatusData(db, now);
  const runs = runRows.slice(0, RUN_PREVIEW_ROWS).map(toRunView);
  // "모두 보기 N →" — 실행 이력은 /status/jobs 이력 표가 보이는 행 수(최근 HISTORY_LIMIT).
  const runsMore = Math.min(await countRuns(db), HISTORY_LIMIT);
  // 변경 소식(G-3): NewsCard 폐지 후 paper_events 목록의 정면 거처. 홈은 2026-10-02부터 이 목록으로 잇지 않고
  //   스포트라이트가 같은 표를 카드로 읽는다 — 여기는 홈 상태 줄 "운영 상태 →"로 들어와 보는 원장이다(전체는 /status/events).
  //   중복 흡수 알림(absorbed_duplicate)은 loadRecentEvents가 뺀다(인박스 수집 복구 흐름의 흡수 알림 줄 몫).
  //   창은 드릴다운과 같은 EVENTS_DAYS — "모두 보기 N"이 미리보기와 같은 집합을 센다(옛 14일).
  //   줄은 드릴다운과 같은 묶음(change-groups.ts — 같은 논문의 같은 소식은 한 줄)이라 몇 줄을 채우려고 PREVIEW_LOAD행을 읽어 묶는다(2026-11-26).
  const eventGroups = groupEvents(await loadRecentEvents(db, EVENTS_DAYS, PREVIEW_LOAD), now, "/status").slice(0, PREVIEW_ROWS);
  const eventsTotal = await countEventsInWindow(db, EVENTS_DAYS);
  // 페이지 갱신(§7-6): 내부 피드 — 위 events(외부發)와 축이 다른 별도 창(entity-feed.tsx 도크). 전체는 /status/feed.
  const feedGroups = groupFeedRows(await recentEntityRevisions(db, PREVIEW_LOAD), now, "/status").slice(0, PREVIEW_ROWS);
  const feedTotal = await countEntityRevisions(db);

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
  // 지표 칸(잡 대기열·성장 카운터) — 흐름 타일 아래 같은 열에 한 줄 칸으로(2026-10-19 한 화면: 열아홉 장 타일 네 줄 → 타일 한 줄 + 칸 세 줄).
  const metricItems: QueueItem[] = [
    { label: "규칙 미판정 인용", n: queue.needsLlm, href: withFrom(inboxHref("citation"), "/status"), hint: "본문 언급·S2 신호가 없어 규칙이 성격을 못 정한 인용 — 명목(nominal)으로 둔 채 지도에 잉크 없음. 실제로 기대는 인용이면 인용 확인에서 load로 올린다(선택)" },
    { label: "형식 미인식", n: queue.unrecognizedStyle, href: null, hint: "본문에서 인용 형식을 못 읽은 논문 수(멘션 감지기 사각지대)" },
    // G-3 F: gaps의 정면 거처 = Status(규약 2 — 구 홈 더보기·서재 보조 링크 제거의 수렴점).
    //   수집 후보라 뱃지 총량(인박스 여섯 흐름의 합)엔 미포함 — 여기 행으로만 상시 가시화. 표는 2026-10-21부터 /recommend "원천별 보기 — 빈틈"(#src-gap).
    { label: `${t("gaps")} — 수집 후보`, n: queue.gaps, href: withFrom("/recommend#src-gap", "/status") },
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
    { label: "저자 검증 대기", n: queue.authorVerifyPending, href: null, hint: `저자 프로필 검증 — 서재 3편+ 저자의 정체성 검증·첫 프로필(최초) + 갱신 요청·교정 후속(갱신) + 지금 소속을 출처로 확인하지 못한 저자의 다시 찾기(다시 찾기 요청 · 마지막 확인 ${AFFILIATION_RECHECK_DAYS}일 뒤 — 지금 소속만 묻는 짧은 호출) 대상 수. ${jobName("verify.author")} 잡이 시간당 상한만큼 처리합니다(벤치마크·기관 검증과 예산을 나누지 않습니다). 초기 소진은 잡 관리에서 상한을 올리세요` },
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
    { label: "출처 검증 대기", n: queue.venueVerifyPending.unlinked + queue.venueVerifyPending.unpublished + queue.venueVerifyPending.yearless, href: null,
      hint: queue.venueVerifyJobOn
        ? `LLM 출처 확인 — 출처 미연결 후보 중 LLM이 아직 보지 않은 논문 ${queue.venueVerifyPending.unlinked}편 · 출처가 없는 논문 중 LLM이 볼 차례인 ${queue.venueVerifyPending.unpublished}편 · 출처는 있는데 실린 해가 없는 논문 중 LLM이 아직 묻지 않은 ${queue.venueVerifyPending.yearless}편(1편이 LLM 호출 1회 — 미연결 후보 → 출처가 없는 논문의 첫 확인 → 실린 해 → 재확인 순). ${venueJobName} 잡이 시간당 상한만큼 처리하고, 못 정한 미연결 후보와 실린 해만 출처 확정에 남깁니다`
        : `${venueJobName} 잡이 꺼져 있어 출처 미연결 후보 전부가 출처 확정(사람)으로 갑니다 — 실린 해가 없는 논문은 기다립니다(켜면 LLM이 먼저 확인합니다)` },
    // 성장 임계 카운터(S-Task A4 · ARCHITECTURE §4 🟡→G1) — 대기열이 아니라 성장 축(총 행수).
    // 임계 감시를 사람 기억에서 화면으로: 처방과 임계는 hint에(정본은 ARCHITECTURE 위험 대장).
    { label: "절 이력 총량", n: queue.revisionsTotal, href: null, hint: "entity_revisions 총 행수 — no_change까지 남겨 단조 증가(R17). 수천 행이면 /status·게이트의 전량 스캔을 DISTINCT ON+인덱스로 바꿀 임계(R12)" },
    { label: "인박스 총량", n: queue.inboxTotal, href: null, hint: "classify_inbox 총 행수 — approved/rejected도 잔존해 단조 증가. jsonb 전량 스캔 2곳(R13)의 비용 축 — 눈에 띄게 커지면 payload paperId 컬럼 승격(G2)" },
  ];

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD, display: "flex", flexDirection: "column", gap: GAP.block }}>
      <div>
        {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). h1 위 여백은 main 여백(PAGE_PAD)이 맡고 아래는 GAP.inner(2026-10-19 한 화면). */}
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner, flexWrap: "wrap" }}>
          <h1 style={{ margin: `0 0 ${GAP.inner}px` }}>{tFull("status")}</h1>
          {/* 실행 구조 리뉴얼 §6 — 잡 켜기/끄기·지금 실행·LLM 정책의 거처(사람 판단은 인박스 — 아래 대기열의 흐름 카드). */}
          <Link href="/status/jobs" style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>잡 관리 →</Link>
        </div>
        {/* 설명은 한 줄(FS[0]) — 긴 안내는 title(호버). 두 줄 문단이던 자리(한 화면 예산 — 머리 122 → ≈ 70). */}
        <p
          style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}
          title={`잡 켜기/끄기·지금 실행·LLM 정책은 잡 관리에서, 사람이 판단할 일은 ${tKo("inbox")}에서 다룹니다. 신선도 3색은 소스별 주기(카드의 주기 N일) 기준입니다. 목록 전체는 각 절의 "모두 보기"에서.`}
        >
          서재가 잘 돌고 있나 한눈에 — 조작은 잡 관리, 사람 판단은 {tKo("inbox")}.
        </p>
      </div>

      <StatusBody
        now={now}
        streams={streamItems}
        metrics={metricItems}
        notAsked={notAskedLine(queue.authorNotAsked)}
        freshness={freshness}
        runs={runs}
        runsMore={runsMore}
        eventGroups={eventGroups}
        eventsTotal={eventsTotal}
        feedGroups={feedGroups}
        feedTotal={feedTotal}
        failedPapers={failedPapers}
      />
      <ViewportLine />
    </main>
  );
}

