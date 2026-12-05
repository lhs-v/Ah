/**
 * §10 상태 탭 데이터 — 신선도 카드·이력·대기열 잔량의 단일 로더.
 *
 * 대기열(③): 인박스 여섯 흐름(loadInboxCounts — 내비 뱃지·홈과 같은 수) + 지표(needsLlm·형식 미인식·노트·검증 대기·성장 카운터).
 *  - unrecognizedStyle은 rebuild 결과라 매 렌더 재계산이 부담 → 가장 최근 rebuild job_run.summary에서
 *    읽는다(§8 "영속 기록은 §10 job_runs" 그대로 — job_runs가 이 값의 영속 저장소).
 */
import { and, count, desc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authorMergeCandidates, authors, citations, classifyInbox, entityRevisions, papers, jobRuns, ingestJobs } from "@/db/schema";
import { AMBIGUOUS_NOT_ASKED } from "@/verify/author/identity-guards";
import { AFFILIATION_NOT_ASKED } from "@/verify/author/affiliation-review";
import { PAIR_NOT_ASKED } from "@/authors/pair-awaiting";
import type { NotAskedCounts } from "@/authors/worth-asking";
import { CITATION_IMPORTANCE_OPTIONAL, citationAwaitingLlm, loadCitationJobOn } from "@/citations/awaiting";
import { loadInboxCounts, type InboxCounts } from "@/inbox/counts";
import { buildFreshnessCards, freshnessIntervalDays, FRESHNESS_SOURCES, type FreshnessCard, type FreshnessSource } from "./schedule";
import { recentRuns, lastFreshBySource, type JobRunRow, type RebuildRunSummary } from "./job-runs";
import { loadJobPolicies } from "@/jobs/policy";
import { JOB_META } from "@/jobs/registry-meta";
import { citationGaps } from "@/citations/gaps";
import { selectNoteTargets, selectSuggestTargets } from "@/notes/select-targets";
import { selectEnrichTargetsWithStats } from "@/classify/enrich-targets";
import { countAuthorVerifyTargets } from "@/verify/author/select";
import { countInstitutionVerifyTargets } from "@/verify/institution/select";
import { loadVenueGap } from "@/ops/venue-confirm";

export type StatusQueue = {
  // 인박스 여섯 흐름의 남은 수(2026-10-04 인박스 스펙 H8) — 내비 뱃지·홈 판단 대기와 같은 loadInboxCounts 한 벌.
  // (구 citations·classify·venueCandidates·curateProposals 네 칸을 대체 — 출처 수는 이제 덱과 같은 집합이다.)
  streams: InboxCounts;
  needsLlm: number; // 규칙 미판정 인용 = 인박스 인용 흐름의 중요도 선택 카드 수(CITATION_IMPORTANCE_OPTIONAL)
  unrecognizedStyle: number; // 최근 rebuild가 보고한 형식 미인식 논문 수
  gaps: number; // Citation Gaps 수집 후보 수(G-3 F — gaps의 정면 거처=/status)
  // 노트 큐는 두 갈래다(합치지 않는다 — 소진 수단도 의미도 다르다). 이름을 A/B로 대칭시킨 이유:
  // 한쪽만 `notesPending`이면 나중에 어느 pass인지 헷갈려 다시 합쳐지는 압력이 생긴다.
  notesPendingA: number; // H-5: 본문 → 노트 대기(selectNoteTargets 재사용 — 새 술어 아님)
  notesPendingB: number; // 노트 → 분류 제안 대기(selectSuggestTargets 재사용 — 새 술어 아님)
  // 개념·분야 절 보강 대기(enrich — selectEnrichTargetsWithStats 재사용). 단위가 논문이 아니라 개념·분야다.
  // 정책의 enrichLimitPerRun이 0(기본=끔)이어도 이 숫자는 그대로 보여야 한다 — 백로그가 안 보이면
  // 사용자가 켤 판단의 근거를 못 얻는다. 두 값은 서로 다른 질문에 답한다("회당 몇 종" vs "몇 종 밀렸나").
  notesPendingD: number;
  // 기준선 오염(S-Task A2② — 링크 선행·노트 후행): 어떤 엔티티의 기준선(reviewedPaperIds)에
  // "검토됨"으로 굳었는데 노트 생성이 그 기준선 기록보다 늦은 논문 수. 0이 정상. 0이 아니면 그
  // 노트들은 ENRICH_PROMPT_VERSION 상향(전량 재검토) 전까지 해당 페이지에 영영 반영되지 않는다 — 게이트·
  // 로그는 침묵하므로(enrich-targets.ts linkedEntities 도크) 이 지표가 유일한 신호다.
  baselinePolluted: number;
  // 저자 검증 대기(저자 사이클 §9 — V 큐 둘째 검증기 author의 백로그). 단위는 저자(사람)다 — 논문·
  // 개념·벤치마크 카드와 합칠 수 없다. 계산은 K 수출 countAuthorVerifyTargets 한 곳(select 묶음:
  // 갱신 요청·교정 후속·최초·지금 소속 다시 찾기 — 순수 읽기 재사용, 술어 중복 금지). 정책 verifyLimitPerRun이 0이어도
  // 그대로 보인다(notesPendingD 관례). 이 검증기는 VERIFIER_FACTORIES에서 벤치마크 **뒤**라 회당
  // 예산이 벤치마크 선별에 다 먹히면 굶는다(E3 이월 기아) — 그 굶김을 사람이 보는 유일한 화면 자리.
  authorVerifyPending: number;
  // 사람에게 묻지 않고 둔 저자 일(2026-11-24 — src/authors/worth-asking.ts): 인박스 저자 흐름의 세 술어와 같은 판단 대기 중 잣대(팀 보고서를 뺀
  // 서재 논문 3편 이상 · 두 저자는 합쳐서)에 못 미친 것 — 신원 모호(저자) · 지금 소속(저자) · 같은 사람 후보(쌍). 각 술어의 반쪽(*_NOT_ASKED)이라
  // 인박스 수와 겹치지 않고 둘을 더하면 잣대 앞의 판단 대기 전부다. 지워지지 않았다는 것을 보이는 한 줄의 재료(/status 대기열 아래).
  authorNotAsked: NotAskedCounts;
  // 기관 검증 대기(기관 사이클 §9 — V 큐 셋째 검증기 institution의 백로그). **두 칸인 채로** 둔다:
  // promote는 아직 어느 기관으로도 못 접은 **원문 표기 수**(INSTITUTION_PROMOTE_BATCH건 묶음 = LLM 호출
  // 1회)이고 profile은 **기관 수**(1곳 = 호출 1회)라, 합쳐 저장하면 남은 호출 수를 속인다(승격 200표기는
  // 호출 10회지 200회가 아니다). 화면이 합을 보여줄지 갈라 보여줄지는 화면 판단 — 로더는 원자료를 준다.
  // 계산은 K 수출 countInstitutionVerifyTargets 한 곳(select 묶음 — 승격·갱신·최초 — 의 순수 읽기 재사용 — 술어 중복 금지).
  // 이 검증기는 VERIFIER_FACTORIES에서 벤치마크·저자 **뒤**(셋째)라 회당 검증 예산이 앞 둘에 다 먹히면
  // 가장 먼저 굶는다(스펙 §12 "pending 폭주로 예산 점유") — 그 굶김을 사람이 보는 유일한 화면 자리.
  institutionVerifyPending: { promote: number; profile: number };
  // 인용 검증 대기(2026-10-04 인박스 스펙 §7 — verify.citation의 백로그). 단위는 **쌍**(20쌍 묶음 = LLM 호출 1회 — 화면 hint가
  // 남은 호출 수로 접는다). 기계 차례인 수 = citationAwaitingLlm(잡 켜짐) — 검증기 선별(CITATION_AWAITING_LLM)과 같은 술어.
  // 잡이 꺼져 있으면 0이다: 그 쌍들은 사람 차례로 인박스 인용 확인 수(streams.citation)에 들어 있다(두 수가 겹치지 않게).
  citationVerifyPending: number;
  citationVerifyJobOn: boolean;
  // 출처 검증 대기(2026-10-04 인박스 스펙 §7 — verify.venue의 백로그). 단위는 **논문**(1편 = LLM 호출 1회). 기계 차례 = loadVenueGap().llmTurn
  // (검증기 선별과 같은 함수 — venue-awaiting venueLlmTurn) — ① 출처 미연결 후보(unlinked) ② 출처가 없는 논문(unpublished — 첫 확인은 전부 한 번,
  // 재확인은 90일마다 발표 3년 이내 논문만·"출처 없음" 2회 연속이면 중단: venue-awaiting.ts VENUE_RECHECK_* 상수).
  // 잡이 꺼져 있으면 둘 다 0이다: 미연결 후보는 사람 차례로 인박스 출처 확정 수(streams.venue)에 들어 있다(두 수가 겹치지 않게).
  // ③ yearless = 출처는 있는데 실린 해가 없는 논문 중 그 출처에 대해 아직 답이 없는 논문(2026-11-19) — 잡이 꺼져 있으면 0이고 기다린다(사람 대기로 가지 않는다).
  venueVerifyPending: { unlinked: number; unpublished: number; yearless: number };
  venueVerifyJobOn: boolean;
  // ── 성장 임계 카운터(S-Task A4 · ARCHITECTURE §4 🟡 → G1) — 대기열이 아니라 성장 축이라
  // 상태 불문 **총 행수**다. 임계 도달 시의 처방이 각 저장소 도크에 적혀 있고, 이 두 숫자가 그
  // "도달했는가"를 사람 기억 대신 화면이 답하게 한다.
  revisionsTotal: number; // entity_revisions 총량(no_change까지 남겨 단조 증가 — R17). 수천 행 = R12 처방(DISTINCT ON+인덱스) 임계
  inboxTotal: number; // classify_inbox 총량(approved/rejected 잔존·단조 증가). jsonb 전량 스캔 2곳(R13)의 비용 축 — 커지면 payload paperId 승격(G2)
};

// 실패 잡을 안은 논문(§8 은닉 정지 가시화, 07-19) — 비필수 스텝은 사슬 복구로 다음이 진행되지만,
// 이 스텝은 여전히 failed로 남아 "임베딩·지도 빠진 반쪽"을 만든다. 어느 논문이 어느 스텝에서 왜
// 실패했는지 노출해 재시도(같은 API) 또는 논문 상세에서 직접 조치(삭제·재업로드)로 이어지게 한다.
export type FailedPaper = {
  paperId: string;
  title: string | null;
  steps: { step: string; error: string | null }[];
  paperStatus: string; // 논문 자체 status(failed면 본문도 못 만든 것 — critical 실패)
};

export type StatusData = {
  freshness: FreshnessCard[];
  runs: JobRunRow[];
  queue: StatusQueue;
  failedPapers: FailedPaper[];
};

export async function loadStatusData(db: Db, now: number = Date.now()): Promise<StatusData> {
  // 신선도 카드 = /status/jobs와 같은 원천(audit A35): 간격은 유효 정책(loadJobPolicies — 덮어쓰기 ∪ 메타 기본값,
  // /status/jobs cadence·데몬 periodicDue와 같은 resolveJobPolicy), 마지막 수확은 종결된 ok ∪ partial, "예정"은
  // /status/jobs 잡 행 next.at과 같은 함수(view.ts runTimingOf·periodicNextAt — 기준은 돈 회차 = ok ∪ 처리 1건 이상 partial · partial 백오프 포함.
  // S2 수확(JOB_META.retryPartial)은 ok만 — 부분 회차는 그날 다시 돈다, 2026-12-02).
  // view.ts·레지스트리는 동적 import — 잡 러너 그래프를 이 모듈의 정적 그래프에 싣지 않는다(구 layout 소비 시절의 규율 유지).
  const [{ runTimingOf, periodicNextAt, daemonLockHeld }, { JOB_REGISTRY }, { isRoundJob, RUN_FACT_ROWS }] = await Promise.all([
    import("@/jobs/view"), import("@/jobs/registry"), import("@/jobs/state"),
  ]);
  const lastFresh = await lastFreshBySource(db);
  const policies = await loadJobPolicies(db);
  const intervalOf = (s: FreshnessSource) => policies[s].intervalDays ?? freshnessIntervalDays(s);
  const lockHeld = await daemonLockHeld(db);
  const nowDate = new Date(now);
  const nextAt: Partial<Record<FreshnessSource, Date>> = {};
  const partial = new Set<FreshnessSource>();
  const lastAt: Partial<Record<FreshnessSource, Date>> = {};
  for (const s of FRESHNESS_SOURCES) {
    const fresh = lastFresh[s];
    if (fresh) {
      lastAt[s] = fresh.at;
      if (fresh.status === "partial") partial.add(s);
    }
    const { facts, boMs } = runTimingOf(await recentRuns(db, RUN_FACT_ROWS, s), isRoundJob(JOB_REGISTRY[s]), lockHeld, nowDate, JOB_META[s].retryPartial === true);
    nextAt[s] = periodicNextAt(facts.lastDoneAt ?? facts.lastOkAt, intervalOf(s), boMs, nowDate);
  }
  const freshness = buildFreshnessCards(lastAt, now, intervalOf, { partial, nextAt });
  const runs = await recentRuns(db, 20);

  // 인박스 여섯 흐름의 수는 nav 뱃지·홈과 같은 계산을 재사용(스펙 H8 — 이중화 금지).
  const streams = await loadInboxCounts(db);

  // Citation Gaps 수집 후보 수(G-3 F): citationGaps는 paper_references 전량 로드 집계라
  // 매 렌더 도는 loadInboxCounts(nav 뱃지 — layout 매 요청)에 넣기엔 무겁다(비용 판단).
  // /status 방문 시에만 계산하고 뱃지 총량엔 미포함(사람 판단 대기가 아니라 성장 후보 목록).
  const gapsCount = (await citationGaps(db, Number.MAX_SAFE_INTEGER)).length;

  // H-5: 노트 대기 — select*Targets(무저장 파생 큐)를 큰 limit으로 호출해 길이만 센다
  // (술어 중복 금지 — 큐 계산의 단일 원천은 select-targets.ts 두 함수).
  // A와 B를 한 숫자로 합치지 않는 이유: A는 본문 → 노트(비쌈, 본문 전량 재투입), B는 노트 → 분류 제안
  // (쌈, 저장된 노트만 재투입)이라 소진 수단도 비용도 다르다. 특히 SUGGEST_PROMPT_VERSION을 올리면 노트가 있는
  // 논문 전량이 B 큐로 돌아오는데, B만 세지 않으면 그 백로그가 화면 밖에서 조용히 소진된다.
  const notesPendingA = (await selectNoteTargets(db, 9999)).length;
  const notesPendingB = (await selectSuggestTargets(db, 9999)).length;
  // D도 같은 형태(게이트 재사용·큰 limit으로 길이만).
  //
  // ⚠ 비용에 대해 정확히: **limit을 키운 것 자체는 공짜다**(candidatesOfKind가 limit과 무관하게
  // 후보 전량을 계산한 뒤 rankEnrichTargets가 자른다). 그러나 이 호출 자체는 공짜가 아니다 —
  // `llmBaselines`가 kind별로 `entity_revisions` 전량을 스캔하며 **과거 회차의 reviewed_paper_ids
  // jsonb를 전부** 끌어온다(그 함수 도크가 스스로 경고한다: "부담의 축은 행 수가 아니라 이 payload
  // 이고, 그것이 회차마다 단조 증가한다"). 게다가 이 페이지는 force-dynamic이라 **조회마다** 돌고,
  // 러너는 회차당 1회 부르는 반면 화면은 조회당 1회 부른다.
  //
  // 오늘은 entity_revisions가 사실상 비어 있어 무시할 수 있다. 손봐야 하는 임계: **entity_revisions가
  // 수천 행에 이르거나 /status 응답이 눈에 띄게 느려질 때** — 그때는 이 화면용 카운트를
  // `DISTINCT ON (entity_id) … ORDER BY entity_id, created_at DESC`(엔티티별 최신 1건만)로 바꾸고
  // 그에 맞는 (entityKind, actor, entityId, createdAt) 인덱스를 얹어야 한다(enrich-targets.ts의
  // llmBaselines 도크에 같은 처방이 적혀 있다 — 두 곳이 함께 바뀌어야 한다).
  // 기준선 오염 수(baselinePolluted)도 이 호출에서 같이 나온다 — 따로 부르면 위 전량 스캔이
  // 조회마다 두 번 돈다(WithStats가 존재하는 이유 — enrich-targets.ts 도크).
  const enrichStats = await selectEnrichTargetsWithStats(db, 9999);
  const notesPendingD = enrichStats.targets.length;

  // 저자 검증 대기 — K의 select 순수 읽기(묶음 술어 = 러너 선별과 같은 셈). 저자 수(4천)에 선형인
  // 집계 1회라 D 스캔(위 도크)과 달리 payload를 끌어오지 않는다.
  const authorVerifyPending = await countAuthorVerifyTargets(db);

  // 사람에게 묻지 않고 둔 저자 일 — 인박스 술어의 반쪽 셋(count 3방 · 잣대 부질의는 질의마다 한 번). /status 방문 때만 센다(layout 밖).
  const [[notAskedIdentity], [notAskedAffiliation], [notAskedPair]] = await Promise.all([
    db.select({ n: count() }).from(authors).where(AMBIGUOUS_NOT_ASKED),
    db.select({ n: count() }).from(authors).where(AFFILIATION_NOT_ASKED),
    db.select({ n: count() }).from(authorMergeCandidates).where(PAIR_NOT_ASKED),
  ]);
  const authorNotAsked = {
    identity: Number(notAskedIdentity?.n ?? 0), affiliation: Number(notAskedAffiliation?.n ?? 0), pair: Number(notAskedPair?.n ?? 0),
  };

  // 기관 검증 대기 — K의 select 순수 읽기(묶음 술어 = 러너 선별과 같은 셈). aliases 집계 1회 +
  // paper_institutions 상관 count 1회라 D 스캔(위 도크)과 달리 jsonb payload를 끌어오지 않는다.
  const institutionVerifyPending = await countInstitutionVerifyTargets(db);

  // 인용 검증 대기 — 기계 차례인 쌍 수(count 1방 · 켜짐은 job_policy 1행). 사람 차례는 위 streams.citation(같은 awaiting.ts 한 벌).
  const citationVerifyJobOn = await loadCitationJobOn(db);
  const [citationVerifyRow] = await db.select({ n: count() }).from(citations).where(citationAwaitingLlm(citationVerifyJobOn));
  const citationVerifyPending = Number(citationVerifyRow?.n ?? 0);

  // 출처 검증 대기 — 기계 차례인 논문 수(정본 미연결·active 행 1방 + 켜짐 job_policy 1행). 사람 차례는 위 streams.venue(같은 loadVenueGap 한 벌).
  const venueGap = await loadVenueGap(db, nowDate);
  const venueVerifyJobOn = venueGap.jobOn;
  const venueTurn = (s: "unlinked" | "unpublished" | "yearless") => (venueVerifyJobOn ? venueGap.llmTurn.filter((t) => t.section === s).length : 0);
  const venueVerifyPending = { unlinked: venueTurn("unlinked"), unpublished: venueTurn("unpublished"), yearless: venueTurn("yearless") };

  // 성장 임계 카운터(A4) — count(*) 두 개라 가볍다(위 D 스캔과 달리 payload를 끌어오지 않는다).
  const [revTotal] = await db.select({ n: count() }).from(entityRevisions);
  const [inboxTotalRow] = await db.select({ n: count() }).from(classifyInbox);

  // needsLlm(규칙 미판정): 인박스 인용 확인 흐름의 중요도 선택 카드와 **같은 상수**(src/citations/awaiting.ts
  // CITATION_IMPORTANCE_OPTIONAL — 카드 로더 src/inbox/load-citation.ts) — 그래서 이 수 = 그 흐름의 선택 카드 수다.
  // (pending ∧ needsLlm은 신원 카드라 여기 세지 않는다. llmJudged 행·거절 행이 빠지는 이유는 그 상수의 주석.)
  const [needsLlmRow] = await db.select({ n: count() }).from(citations).where(CITATION_IMPORTANCE_OPTIONAL);
  const needsLlm = Number(needsLlmRow?.n ?? 0);

  // unrecognizedStyle: 최근 rebuild job_run.summary.unrecognizedStyle 배열 길이(없으면 0).
  const [lastRebuild] = await db
    .select({ summary: jobRuns.summary })
    .from(jobRuns)
    .where(and(eq(jobRuns.job, "rebuild"), eq(jobRuns.status, "ok"), isNotNull(jobRuns.finishedAt))) // isOkRun의 SQL(audit A33)
    .orderBy(desc(jobRuns.startedAt))
    .limit(1);
  // Partial<RebuildRunSummary> 캐스트(S-Task C 리뷰) — bare 키 접근이면 BuildReport→shape 동반
  // 개명 때 이 칸이 무신호로 0이 된다. 캐스트가 참조를 타입에 묶어 개명 시 여기가 tsc 빨강.
  // isArray 방어는 유지 — summary는 DB jsonb(과거 행 포함)다.
  const us = (lastRebuild?.summary as Partial<RebuildRunSummary> | undefined)?.unrecognizedStyle;
  const unrecognizedStyle = Array.isArray(us) ? us.length : 0;

  // 실패 잡을 논문별로 묶는다 — 논문 제목·자체 status 동반(critical 실패면 논문도 failed).
  const failedRows = await db
    .select({ paperId: ingestJobs.paperId, step: ingestJobs.step, error: ingestJobs.error, title: papers.title, paperStatus: papers.status })
    .from(ingestJobs)
    .innerJoin(papers, eq(papers.id, ingestJobs.paperId))
    .where(eq(ingestJobs.status, "failed"))
    .orderBy(desc(ingestJobs.createdAt));
  const failedByPaper = new Map<string, FailedPaper>();
  for (const r of failedRows) {
    const existing = failedByPaper.get(r.paperId);
    if (existing) {
      existing.steps.push({ step: r.step, error: r.error });
    } else {
      failedByPaper.set(r.paperId, {
        paperId: r.paperId,
        title: r.title,
        paperStatus: r.paperStatus,
        steps: [{ step: r.step, error: r.error }],
      });
    }
  }
  const failedPapers = [...failedByPaper.values()];

  return {
    freshness,
    runs,
    queue: {
      streams,
      needsLlm,
      unrecognizedStyle,
      gaps: gapsCount,
      notesPendingA,
      notesPendingB,
      notesPendingD,
      baselinePolluted: enrichStats.baselinePolluted,
      authorVerifyPending,
      authorNotAsked,
      institutionVerifyPending,
      citationVerifyPending,
      citationVerifyJobOn,
      venueVerifyPending,
      venueVerifyJobOn,
      revisionsTotal: Number(revTotal?.n ?? 0),
      inboxTotal: Number(inboxTotalRow?.n ?? 0),
    },
    failedPapers,
  };
}
