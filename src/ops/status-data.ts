/**
 * §10 상태 탭 데이터 — 신선도 카드·이력·대기열 잔량의 단일 로더.
 *
 * 대기열(③): 인용 확인·인박스 여정·needsLlm·형식 미인식·venue 수동 확정 후보. 각 화면 딥링크.
 *  - unrecognizedStyle은 rebuild 결과라 매 렌더 재계산이 부담 → 가장 최근 rebuild job_run.summary에서
 *    읽는다(§8 "영속 기록은 §10 job_runs" 그대로 — job_runs가 이 값의 영속 저장소).
 */
import { cache } from "react";
import { and, count, desc, eq, isNotNull, isNull, or } from "drizzle-orm";
import type { Db } from "@/db/client";
import { citations, classifyInbox, entityRevisions, papers, jobRuns, ingestJobs } from "@/db/schema";
import { loadJourneyQueue } from "@/journey/queue";
import { buildFreshnessCards, freshnessIntervalDays, FRESHNESS_SOURCES, type FreshnessCard, type FreshnessSource } from "./schedule";
import { recentRuns, lastFreshBySource, type JobRunRow, type RebuildRunSummary } from "./job-runs";
import { loadJobPolicies } from "@/jobs/policy";
import { citationGaps } from "@/citations/gaps";
import { selectNoteTargets, selectSuggestTargets } from "@/notes/select-targets";
import { selectEnrichTargetsWithStats } from "@/classify/enrich-targets";
import { countAuthorVerifyTargets } from "@/verify/author/select";
import { countInstitutionVerifyTargets } from "@/verify/institution/select";

/** venue 수동 확정 후보 여부(§9): 정본 미연결 + 원문 문자열이 유의미(arXiv/저장소류 아님). 순수. */
export function isVenueCandidate(venueId: string | null, venue: string | null): boolean {
  if (venueId != null) return false; // 이미 정본 연결됨
  const v = (venue ?? "").trim().toLowerCase();
  if (v === "") return false; // 미게재(문자열 없음) — 후보 아님
  if (v.startsWith("arxiv") || v.includes("arxiv.org")) return false; // 프리프린트 저장소는 게재처 아님
  return true;
}

export type StatusQueue = {
  citations: number; // 인용 확인 pending
  classify: number; // 여정에 남은 논문 수(카드 수 아님 — §6.1)
  needsLlm: number; // signals.needsLlm && !llmJudged
  unrecognizedStyle: number; // 최근 rebuild가 보고한 형식 미인식 논문 수
  venueCandidates: number; // 정본 미연결 + 유의미 venue 문자열
  curateProposals: number; // 큐레이터 제안(listProposals — /concepts/proposals, audit A97)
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
  // 개념·벤치마크 카드와 합칠 수 없다. 계산은 K 수출 countAuthorVerifyTargets 한 곳(select 3버킷:
  // 갱신 요청·교정 후속·최초 — 순수 읽기 재사용, 술어 중복 금지). 정책 verifyLimitPerRun이 0이어도
  // 그대로 보인다(notesPendingD 관례). 이 검증기는 VERIFIER_FACTORIES에서 벤치마크 **뒤**라 회당
  // 예산이 벤치마크 선별에 다 먹히면 굶는다(E3 이월 기아) — 그 굶김을 사람이 보는 유일한 화면 자리.
  authorVerifyPending: number;
  // 기관 검증 대기(기관 사이클 §9 — V 큐 셋째 검증기 institution의 백로그). **두 칸인 채로** 둔다:
  // promote는 아직 어느 기관으로도 못 접은 **원문 표기 수**(INSTITUTION_PROMOTE_BATCH건 묶음 = LLM 호출
  // 1회)이고 profile은 **기관 수**(1곳 = 호출 1회)라, 합쳐 저장하면 남은 호출 수를 속인다(승격 200표기는
  // 호출 10회지 200회가 아니다). 화면이 합을 보여줄지 갈라 보여줄지는 화면 판단 — 로더는 원자료를 준다.
  // 계산은 K 수출 countInstitutionVerifyTargets 한 곳(select 3버킷의 순수 읽기 재사용 — 술어 중복 금지).
  // 이 검증기는 VERIFIER_FACTORIES에서 벤치마크·저자 **뒤**(셋째)라 회당 검증 예산이 앞 둘에 다 먹히면
  // 가장 먼저 굶는다(스펙 §12 "pending 폭주로 예산 점유") — 그 굶김을 사람이 보는 유일한 화면 자리.
  institutionVerifyPending: { promote: number; profile: number };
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

// ── 운영 대기열 카운트(W2-2, C2) — nav 뱃지와 /status가 공유하는 단일 계산(SSOT) ──────────
// 뱃지 합산 대상 = 사람 몫 3덱(인용 확인 · 인박스 여정 · 큐레이터 제안 — 셋째는 audit A97). venue 후보는 **별도 키**다(§6.1) —
// 게재처 확정은 카드가 하나씩 뜨는 /status 덱이고 여정과 단위가 달라(논문 vs 게재처 문자열) 합치면
// "지금 몇 편 남았나"를 속인다. 인박스 수는 카드 수가 아니라 **여정에 남은 논문 수**다(loadJourneyQueue).
// needsLlm(/reconcile 인용 중요도 덱 — 선택)·unrecognizedStyle(지표)은 화면 행동이 없어 뱃지 총량에서 제외 —
// /status 대기열 표에는 그대로 남는다.
export type OpsQueueCounts = {
  citations: number; // 인용 확인 pending → /reconcile
  inbox: number;     // 여정에 남은 논문 수 → /inbox
  venue: number;     // 정본 미연결 후보 → /venues/confirm (뱃지 합산 제외)
  // 큐레이터 제안(audit A97) — 사람이 [적용]/[무시]로 비워야 하는 덱인데 뱃지·대기열 어디에도 없었다.
  // 계산은 /concepts/proposals 화면과 같은 listProposals 한 벌(묵은 제안 여과까지 같다 — 화면과 숫자가 갈리지 않게).
  // 덱 순환(queue-cycle)에는 넣지 않는다 — 덱 빈 상태가 "따로 볼 것" 별도 줄로 말한다(ops-next-queue).
  curate: number;    // → /concepts/proposals (뱃지 합산 포함)
};

/** 덱 잔량 — layout(nav 뱃지)·status·덱 순환 링크가 재사용(계산 이중화 금지). */
// 감사 G-3: layout(nav 뱃지)과 홈 page(상태 한 줄)가 요청당 각 1회씩 총 2회 실행하던 것을
// React cache()로 요청 단위 dedupe — 계산 SSOT(함수 공유)에 실행 dedupe까지.
export const loadOpsQueueCounts = cache(async function loadOpsQueueCounts(db: Db): Promise<OpsQueueCounts> {
  const [citPending] = await db.select({ n: count() }).from(citations).where(eq(citations.status, "pending"));
  // 인박스 수의 원천은 여정 큐 한 곳이다(§6.1) — 카드 수를 따로 세면 /inbox 목록이 말하는 "남은 N편"과
  // nav 뱃지가 갈라진다(제안 3장이 한 논문에서 나오면 3 vs 1).
  const journey = await loadJourneyQueue(db);
  // venue 후보: venueId null 행만 읽어 원문 문자열로 판정(isVenueCandidate 순수 술어 — §9와 동일).
  const venueRows = await db.select({ venue: papers.venue }).from(papers).where(isNull(papers.venueId));
  // 동적 import — curate/proposals는 적용 경로(mergeMethod·앵커 이동)까지 싣는다. layout이 매 요청 이 함수를 부르므로
  // 그 그래프를 모든 페이지 모듈 그래프에 얹지 않는다(아래 loadStatusData의 jobs/view 동적 import와 같은 이유).
  const { listProposals } = await import("@/curate/proposals");
  const proposals = await listProposals(db);
  return {
    citations: Number(citPending?.n ?? 0),
    inbox: journey.remaining,
    venue: venueRows.filter((r) => isVenueCandidate(null, r.venue)).length,
    curate: proposals.length,
  };
});

/** nav 뱃지 총량 — 사람 몫 3덱 합산(인용 확인·인박스 여정·큐레이터 제안 — venue 제외, 순수). */
export function opsBadgeTotal(c: OpsQueueCounts): number {
  return c.citations + c.inbox + c.curate;
}

export type StatusData = {
  freshness: FreshnessCard[];
  runs: JobRunRow[];
  queue: StatusQueue;
  failedPapers: FailedPaper[];
};

export async function loadStatusData(db: Db, now: number = Date.now()): Promise<StatusData> {
  // 신선도 카드 = /status/jobs와 같은 원천(audit A35): 간격은 유효 정책(loadJobPolicies — 덮어쓰기 ∪ 메타 기본값,
  // /status/jobs cadence·데몬 periodicDue와 같은 resolveJobPolicy), 마지막 수확은 종결된 ok ∪ partial, "예정"은
  // /status/jobs 잡 행 next.at과 같은 함수(view.ts runTimingOf·periodicNextAt — 성공은 ok만 · partial 백오프 포함).
  // view.ts·레지스트리는 동적 import — 이 모듈은 layout(nav 뱃지 loadOpsQueueCounts)도 import하므로 잡 러너
  // 그래프를 매 페이지 모듈 그래프에 싣지 않는다.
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
    const { facts, boMs } = runTimingOf(await recentRuns(db, RUN_FACT_ROWS, s), isRoundJob(JOB_REGISTRY[s]), lockHeld, nowDate);
    nextAt[s] = periodicNextAt(facts.lastOkAt, intervalOf(s), boMs, nowDate);
  }
  const freshness = buildFreshnessCards(lastAt, now, intervalOf, { partial, nextAt });
  const runs = await recentRuns(db, 20);

  // 덱 잔량은 nav 뱃지와 같은 계산을 재사용(W2-2 SSOT — 이중화 금지).
  const deck = await loadOpsQueueCounts(db);

  // Citation Gaps 수집 후보 수(G-3 F): citationGaps는 paper_references 전량 로드 집계라
  // 매 렌더 도는 loadOpsQueueCounts(nav 뱃지 — layout 매 요청)에 넣기엔 무겁다(비용 판단).
  // /status 방문 시에만 계산하고 뱃지 총량엔 미포함(트리아지 덱이 아니라 성장 후보 목록).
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

  // 저자 검증 대기 — K의 select 순수 읽기(3버킷 술어 = 러너 선별과 같은 셈). 저자 수(4천)에 선형인
  // 집계 1회라 D 스캔(위 도크)과 달리 payload를 끌어오지 않는다.
  const authorVerifyPending = await countAuthorVerifyTargets(db);

  // 기관 검증 대기 — K의 select 순수 읽기(3버킷 술어 = 러너 선별과 같은 셈). aliases 집계 1회 +
  // paper_institutions 상관 count 1회라 D 스캔(위 도크)과 달리 jsonb payload를 끌어오지 않는다.
  const institutionVerifyPending = await countInstitutionVerifyTargets(db);

  // 성장 임계 카운터(A4) — count(*) 두 개라 가볍다(위 D 스캔과 달리 payload를 끌어오지 않는다).
  const [revTotal] = await db.select({ n: count() }).from(entityRevisions);
  const [inboxTotalRow] = await db.select({ n: count() }).from(classifyInbox);

  // needsLlm(규칙 미판정): /reconcile GET의 인용 중요도 덱 술어와 완전 일치 — status in (auto,pending) 사전 필터 + signals 검사
  // (llmJudged 행은 구 judge 잡(2026-09-24 은퇴)이 판정을 끝낸 이력이라 제외). status 필터 없으면 rejected 회색지대 인용
  // (거절해도 signals.needsLlm 잔존 — decide.ts)이 과다 계상돼 "미판정"이 부풀려진다(07-19 리뷰).
  const sigRows = await db
    .select({ signals: citations.signals })
    .from(citations)
    .where(or(eq(citations.status, "auto"), eq(citations.status, "pending")));
  const needsLlm = sigRows.filter((r) => {
    const s = (r.signals ?? {}) as Record<string, unknown>;
    return s.needsLlm === true && s.llmJudged !== true;
  }).length;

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
      citations: deck.citations,
      classify: deck.inbox,
      needsLlm,
      unrecognizedStyle,
      venueCandidates: deck.venue,
      curateProposals: deck.curate,
      gaps: gapsCount,
      notesPendingA,
      notesPendingB,
      notesPendingD,
      baselinePolluted: enrichStats.baselinePolluted,
      authorVerifyPending,
      institutionVerifyPending,
      revisionsTotal: Number(revTotal?.n ?? 0),
      inboxTotal: Number(inboxTotalRow?.n ?? 0),
    },
    failedPapers,
  };
}
