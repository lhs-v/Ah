/**
 * 잡 회차 요약 한 줄(실행 구조 리뉴얼 스펙 §5) — job_runs 행(job · summary jsonb · unit_count) → 사람이 읽는 문장.
 *
 * 왜 한 벌인가: 구 summarizeRun(src/ops/job-runs.ts)은 잡 id를 받지 않아 **키 모양으로 생산자를 추측**했다.
 * 노트 러너 칸 · 주간 계열(weekly·rebuild·judge·{value}) 칸 · 큐레이션(`called` 입구) 칸의 세 갈래가 한
 * 함수에 얽혀, 같은 이름 키(judge의 candidates · s2의 skipped vs curate)가 충돌하지 않게 입구 술어로 피해
 * 다녔고, 기관 검증의 프로필이 "저자 프로필"로 찍혔고, 수확 4잡은 "완료" 한 단어였다. 행이 job을 들고 있으니
 * 이제 **잡의 라벨 표를 고르고 그 표만 읽는다** — 충돌이 구조적으로 사라진다.
 *
 * 키 어휘 = 러너 실제 키(판정 R36): 새 행의 counters는 Task 4·Task 5 러너가 낸 숫자 칸 그대로다(Task 7
 * addCounters가 비숫자를 버리므로 불리언·배열은 오지 않는다 — curate called 0/1 · judge skipped 1 · 수확
 * failed·errors 수). 0051 이전 행은 같은 잡 이름에 옛 형상(불리언·배열·s2Filled·{value})을 남겼으므로 머리
 * 함수는 둘 다 받고, countOf는 배열을 길이로 세며, 옛 키는 새 키와 같은 라벨로 한 줄씩 둔다.
 * 표 키는 생산자 타입의 keyof에 묶는다(Vocab<T>) — 생산자가 키를 개명하면 여기서 tsc가 터진다(구
 * SummarizableKey 규율의 계승). 생산자 타입이 없는 새 키(러너 counters는 Record<string, number>)는 아래
 * 로컬 형상 타입에 적는다. 라벨 한 줄을 지우는 무력화는 tsc가 못 잡으므로 tests/jobs/summary.test.ts가 킬
 * 스위치다. 러너가 새 키를 만들면 이 표에 한 줄을 얹는 것이 같은 커밋의 일이다.
 *
 * 버킷 행(Task 7 — 즉시·배치 잡의 60분 묶음)의 고정 칸(units*·lastUnitId)은 싣지 않는다(실패 수는 잡
 * counters가 센다). 실패 사유 lastError는 끝에 "마지막 실패: …"로 — error("오류: …")는 행 전체 예외 전용이다.
 * 단위 수 자리(`저자 6`)는 종류가 둘 이상인 잡이면 종류별 수(`신원 4 · 지금 소속 2`)로 바뀐다 — 수는 summary.kinds(kind-tally.ts)가 내고, 합이 묶음의 단위 수와 같을 때만 쓴다(호출 종류 설계 §7.1 ·
 * 사용자 2026-12-06 "하위 기록에 전부 페이지 기록이 아니라 좀 더 구체적으로"). 종류가 하나인 잡 · 종류 칸이 없는 옛 행 · 합이 단위 수와 안 맞는 행(정리 노트 · 호출 없이 끝난 단위가 낀 묶음)은 그대로다(지어낸 수가 없다).
 *
 * 구 잡 셋(ids.ts LEGACY_JOB_NAMES)은 과거 행 판독용 요약 표를 둔다(새 행은 안 생긴다). 은퇴 이름 중
 * 트립와이어 금지어는 이 파일에 적지 않는다 — 구 표는 LEGACY_JOB_NAMES로 펼친다. 잡 **이름 라벨**은 여기 두지
 * 않는다 — registry-meta.ts의 jobLabelOf 한 벌(R27)이다.
 * 순수 모듈 — 값 import는 순수 상수 모듈(ids·registry-meta·call-kinds·kind-tally)뿐이고 나머지는 타입이다(서버·화면 공용).
 */
import { isJobId, LEGACY_JOB_NAMES, type JobId, type JobRunName, type JobRunStatus, type LegacyJobName } from "./ids";
import { CALL_KINDS } from "./call-kinds";
import { readKindTallies } from "./kind-tally";
import { JOB_META } from "./registry-meta";
import type { BucketRunSummary } from "./run-record";
import type {
  ABORTED_RUN_SUMMARY, BlockedRunSummary, ErrorRunSummary, NoteRunSummary,
  RebuildRunSummary, ValueRunSummary, WeeklyRunSummary,
} from "@/ops/job-runs";
import type { EnrichTally } from "@/notes/run-enrich";
import type { PassVTally } from "@/verify/run-verify";
import type { CurateRunSummary } from "@/curate/run";
import type { HarvestReport } from "@/ingest/harvest";
import type { CwcHarvestReport } from "@/ingest/harvest-cwc";
import type { GithubReport } from "@/ingest/github";
import type { ConfReport } from "@/ingest/conferences";
import type { SpotlightRunSummary } from "@/spotlight/run";
import type { CitationSnapshotReport } from "@/ingest/citation-history";
import type { AffiliationsCounters } from "./runners/affiliations";
import type { LlmCounters } from "./runners/common";

/** 라벨 표 한 줄 = [생산자 키, 화면 라벨]. 키를 생산자 타입의 keyof로 묶는다(개명하면 여기가 tsc 빨강). */
type Vocab<T> = readonly (readonly [key: keyof T & string, label: string])[];

/** 한 칸을 런타임에 다시 확인하려고 읽을 때의 형상 — 키는 생산자 타입에 묶고 값은 모른다(DB jsonb). */
type Loose<T> = { [K in keyof T]?: unknown };

/** 좌초 종결 행의 요약 형상 — 생산자는 abortUnfinishedRuns 한 곳(타입만 빌린다: 이 모듈을 순수로 두려고). */
type AbortedRunSummary = typeof ABORTED_RUN_SUMMARY;

// ── 생산자 타입이 없는 새 counters 키(R36) — 이름은 Task 5 runners/harvest.ts의 counters 리터럴 그대로 ──
/** s2 회차: 새 행 = { filled, done, skipped, missing(10-04~), failed, remaining, retries(10-04~), refsSkipped·receptionSkipped(10-04~) } · 0051 이전 구 주간 s2 스텝 행 = 리포트 + s2Filled. */
type S2Counters = HarvestReport & { filled: number; s2Filled: number; retries: number; recaptured: number; authorsMerged: number };
/** authors 회차: 새 행 = { updated, failed, retries(10-04~) } · 0051 이전 행 = 숫자 원반환 {value}(은퇴한 구 잡 래퍼가 감싼 형상). */
type AuthorsCounters = ValueRunSummary & { updated: number; failed: number; retries: number };

export type SummaryRule = {
  /** 순서대로 `라벨 N` — 숫자는 그대로, 배열은 길이(과거 수확 리포트의 failed·errors 목록). 0·빈 값은 싣지 않는다. */
  counters: Vocab<Record<string, unknown>>;
  /** 표로 못 적는 칸(입구 여부 등) — counters 앞에 선다. */
  head?: (s: Record<string, unknown>) => string[];
};

// 큰 모델로 다시(2026-11-26 — runners/common.ts trackLlm callStrong): 빠른 모델로 도는 잡이 답이 애매·없음·못 읽음이라 큰 모델에 한 번 더 물은 수.
// 다시 묻는 잡(note·suggest·enrich·verify.*·affiliations)의 줄 끝에 둔다. 다른 LLM 칸(llm*)은 여전히 싣지 않는다(호출 수는 run-record llmCallsOf).
const ESCALATED: Vocab<LlmCounters> = [["llmEscalated", "큰 모델로 다시"]];

// note 단위는 doneA만, suggest 단위는 doneB만 싣는다(Task 4 — note→suggest를 이어 붙여도 제안 적립은 deposited 칸).
const NOTE: Vocab<NoteRunSummary> = [["doneA", "정리 노트"], ["failed", "실패"]];
const SUGGEST: Vocab<NoteRunSummary> = [["doneB", "연결 제안"], ["failed", "실패"]];
// 빈 칸을 비운 답(dUnanswered — 2026-12-02)은 실패(failedD)와 뜻이 다르지만(기록 없음 · 그 종을 잠시 건너뜀) 이력에는 떠야 한다 — 검증 파싱실패와 같은 자리.
const ENRICH: Vocab<EnrichTally> = [
  ["doneD", "절 보강"], ["failedD", "절 보강 실패"], ["dUnanswered", "빈 칸을 비운 답"],
  ["dSectionSumMismatch", "⚠ 절 집계 불일치"], // 도달 불가여야 정상 — 보이면 인입이 절을 흘린 것
];
// 파싱 실패(vUnparsed)는 실패(failedV)와 뜻이 다르지만(카드 pending 유지·재선정) 이력에는 떠야 한다 —
// 전량 파싱 실패 묶음이 '완료'로 남으면 재선정 루프가 숨는다.
const VERIFY_FAIL: Vocab<PassVTally> = [["failedV", "검증 실패"], ["vUnparsed", "검증 파싱실패"]];
const VERIFY_BENCHMARK: Vocab<PassVTally> = [["doneV", "검증"], ...VERIFY_FAIL];
const VERIFY_AUTHOR: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vProfiled", "저자 프로필"], ["vCorrected", "저자 교정"], ["vAmbiguous", "저자 모호"], ...VERIFY_FAIL,
];
const VERIFY_INSTITUTION: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vPromoted", "기관 승격"], ["vProfiled", "기관 프로필"], ...VERIFY_FAIL,
];
// 인용(인박스 스펙 §7): "검증" = 묶음 수(vCitationBatches와 같은 값이라 그 칸은 싣지 않는다), 뒤 네 칸은 **쌍** 수.
// 못 읽음 = 묶음 응답에서 답이 빠진 쌍(시도 수가 오른다) — 묶음 전체가 안 읽힌 것은 VERIFY_FAIL의 "검증 파싱실패"가 센다.
const VERIFY_CITATION: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vSame", "확인"], ["vDifferent", "아님"], ["vUnsure", "못 정함"], ["vUnread", "못 읽음"], ...VERIFY_FAIL,
];
// 출처(인박스 스펙 §7): 단위 논문 1편 = 호출 1. "검증" = 착지한 논문 수(doneV — 아래 네 칸의 합).
// 확정 = 출처를 붙임(근거 URL 실측 통과) · 출처 없음 = 아직 어디에도 실리지 않음(화면 용어 "출처" 한 낱말 — 감사 B5 A98) · 못 정함 = LLM이
// 못 정했거나 근거 URL이 끝내 열리지 않음 · 다시 볼 것 = 근거 URL이 아직 안 열려 답을 미룸(실패가 아니다 — 시도 상한까지 다음 회차에 다시).
const VERIFY_VENUE: Vocab<PassVTally> = [
  ["doneV", "검증"], ["vVenueAssigned", "확정"], ["vVenueUnpublished", "출처 없음"], ["vVenueUnsure", "못 정함"], ["vVenueRetry", "다시 볼 것"],
  ...VERIFY_FAIL,
];
// 첫 쪽 소속 읽기(기관 스펙 §15.3 — runners/affiliations.ts counters): 단위 논문 1편 = 호출 1. 읽음 = 적용한 읽기 · 첫 쪽 소속 없음·저자 목록
// 다름은 그중(앞은 논문 당시 소속이 하나도 없던 것, 뒤는 첫 쪽 저자가 서재 목록과 다른 사람들로 읽힌 것) · S2 다시 받기 = 그래서 s2_fetched_at을
// 비운 논문 · 저자 목록 바뀜 = 호출 사이 저자 목록이 바뀌었거나 그사이 읽혀 쓰지 않은 답(실패가 아니다 — 시도로 안 세고 다음 회차가 다시 읽는다) ·
// 읽기 실패 = 못 읽은 답(실패 기록 attempts+1) · 읽기 포기 = 그 실패로 시도 상한에 닿은 논문 · 호출 실패 = 시도로 세지 않은 공급자 실패 ·
// 새 승격 대기 표기 = 이 회차 씨앗 적용들이 원장에 새로 들인 pending 표기(기관 검증이 승격한다). LLM 칸(llm*)은 다른 LLM 잡처럼 싣지 않는다.
// v1 묶음(기관 스펙 §16 — 논문 당시 소속은 v1 첫 쪽에서): v1로 읽음 = 그중 v1 쪽에서 읽은 것 · v1 첫 쪽 받음 = arXiv에서 받아 둔 v1 쪽 ·
// 최신판 읽기 재사용 = 다시 묻지 않고 쓴 최신판 읽기 · 이후 소속 관찰 = 뒤 판에만 적힌 소속을 날짜와 함께 적은 수 · 지금 소속 관찰 = now_at
// 각주를 적은 수 · v1 실패 = v1 쪽을 못 받았거나 답을 못 읽은 것(시도로 셈) · v1 포기 = 그래서 최신판을 논문 당시로 둔 논문 ·
// v1 받기 미룸 = arXiv 일시 장애(시도로 안 셈 — 다음에 다시).
const AFFILIATIONS: Vocab<AffiliationsCounters> = [
  ["read", "읽음"], ["noInfo", "첫 쪽 소속 없음"], ["mismatch", "저자 목록 다름"], ["refetch", "S2 다시 받기"], ["stale", "저자 목록 바뀜"],
  ["failed", "읽기 실패"], ["gaveUp", "읽기 포기"], ["callFailed", "호출 실패"], ["aliasesPending", "새 승격 대기 표기"],
  ["v1Read", "v1로 읽음"], ["v1Fetched", "v1 첫 쪽 받음"], ["laterReused", "최신판 읽기 재사용"], ["laterObs", "이후 소속 관찰"],
  ["nowAtObs", "지금 소속 관찰"], ["v1Failed", "v1 실패"], ["v1GaveUp", "v1 포기"], ["v1Deferred", "v1 받기 미룸"],
];
// 라벨 "건너뜀"(최종 리뷰 m6): 안전장치 강등분은 `제안`이 세고, 이 칸은 회차가 손대지 않은 항목(중복·부재·실패)이다.
// "출력 못 읽음"(수정 라운드 1 C): 그 묶음은 노출 도장도 "다르다" 기억도 안 남겨 다음 회차가 같은 후보를 다시 본다.
// "임베딩 건너뜀"(embed-fix): 회차 ①에서 임베딩 갱신에 실패해 건너뛴 개념·태스크 앵커 수 — 마지막 건의 이름·사유는 lastError 칸.
const CURATE: Vocab<CurateRunSummary> = [
  ["merged", "병합"], ["renamed", "개명"], ["proposed", "제안"], ["skipped", "건너뜀"], ["unreadable", "출력 못 읽음"],
  ["embedFailed", "임베딩 건너뜀"],
  // 회차가 끝난 뒤에도 한 번도 카드에 안 실린 개념 수(10-04) — 회차마다 줄지 않으면 밀리고 있다. 과거 행엔 키가 없어 줄이 안 바뀐다.
  ["freshRemaining", "안 본 개념 남음"],
];
/** 구 judge 회차(2026-09-24 은퇴)의 요약 형상 — 과거 행 판독용. 새 행은 안 생긴다. */
type LegacyJudgeSummary = { candidates: number; judged: number; applied: number; promoted: number; parseFailed: number; skipped?: boolean | number };
const LEGACY_JUDGE: Vocab<LegacyJudgeSummary> = [["promoted", "승격"], ["judged", "판정"], ["parseFailed", "파싱 실패"]];
const REBUILD: Vocab<RebuildRunSummary> = [["auto", "확정"], ["pending", "대기"], ["unrecognizedStyle", "형식 미인식"]];
const CWC: Vocab<CwcHarvestReport> = [["done", "수확"], ["failed", "실패"], ["remaining", "남음"]];
/** s2 회차 = 폴백 논문 S2 채움 → 재수확(Task 5 runners/harvest.ts). filled·s2Filled는 한 행에 같이 오지 않는다.
 *  missing = S2가 모른다고 확정한 논문(10-04 — 시도 시각만 찍고 건너뜀). 과거 행엔 키가 없어 줄이 안 바뀐다. skipped(식별자
 *  방어 칸 — 예전엔 s2Id 없는 논문)는 싣지 않는다(종전 그대로).
 *  retries = S2 요청 층이 물러났다 다시 두드린 수(10-04 — semantic-scholar.ts s2RetryCount). 0이면 줄에 안 나온다.
 *  refsSkipped·receptionSkipped(10-04 — 참고문헌·인용 맥락 요청을 변경이 없어 안 보낸 수)도 싣지 않는다: 수확은 "수확 N"에 이미
 *  세였고, 이 둘은 아낀 요청의 관측값이라 counters에만 남긴다.
 *  recaptured(11-08) = 포착 다시 묻기로 논문에 이은 포착 ref 수(capture.ts recaptureTransient). 과거 행엔 키가 없다. */
const S2:Vocab<S2Counters> = [
  ["done", "수확"], ["filled", "폴백 채움"], ["s2Filled", "폴백 채움"], ["recaptured", "포착 다시 찾음"], ["authorsMerged", "같은 사람 저자 합침"],
  ["missing", "S2에 없음"], ["failed", "실패"],
  ["remaining", "남음"], ["retries", "재시도"],
];
/** points = 이력 점(0061 repo_star_history) — 과거 행엔 키가 없고 0도 안 싣는다(24시간 안 재수확).
 *  gone = 사라진 레포(404·451 — 10-04, 시도 시각만 찍음) · skipped = 일시 실패. */
const GITHUB: Vocab<GithubReport> = [["done", "갱신"], ["gone", "사라짐"], ["skipped", "건너뜀"], ["points", "점"]];
const CONFERENCES: Vocab<ConfReport> = [["labeled", "라벨"], ["matched", "매칭"], ["errors", "스캔 오류"]];
/** updated(새 행)·value(과거 행)는 한 행에 같이 오지 않는다. retries = S2 요청 층 재시도 수(10-04, s2와 같은 눈금). */
const AUTHORS: Vocab<AuthorsCounters> = [["updated", "프로필"], ["value", "프로필"], ["failed", "실패"], ["retries", "재시도"]];
/** citations.snapshot 회차(2026-10-23 혜성 3묶음 — runners/harvest.ts counters · snapshotCitationCounts 리포트). points = 이력 점(인용 속도 재료) ·
 *  influential = 영향력 인용 수를 고친 논문 · missing = S2 응답에 인용 수가 없던 논문 · failed = 실패한 묶음 요청 수(리포트는 사유 목록 — 수로 센다) ·
 *  retries = S2 요청 층 재시도(s2와 같은 눈금). targets·requests는 싣지 않는다(대상 = 점 + 없음 + 실패 묶음의 편이라 점이 이미 말한다). */
type CitationsSnapshotCounters = Omit<CitationSnapshotReport, "failed"> & { failed: number; retries: number; news?: number };
const CITATIONS_SNAPSHOT: Vocab<CitationsSnapshotCounters> = [
  ["points", "점"], ["influential", "영향력 갱신"], ["missing", "S2에 없음"], ["failed", "실패 묶음"], ["retries", "재시도"], ["news", "인용 급증 소식"],
];
/** spotlight 회차(홈 스포트라이트 — runners/spotlight.ts counters). kept는 싣지 않는다(후보 − 거름이라 새 카드·유지가 이미 말한다).
 *  updated의 라벨은 "유지"다 — 이미 있던 카드를 다시 쓴 수라 매 회차 활성 카드 수와 같다("갱신"이면 바뀐 것처럼 읽힌다).
 *  failedCollectors는 counters에서 수(숫자)지만 키를 생산자 타입에 묶는다 — countOf가 배열이 와도 길이로 센다.
 *  격리한 실패의 마지막 수집기 이름·사유는 lastError("마지막 실패:")다. */
const SPOTLIGHT: Vocab<SpotlightRunSummary> = [
  ["collected", "후보"], ["inserted", "새 카드"], ["updated", "유지"], ["expired", "만료"], ["failedCollectors", "수집기 실패"],
];
/** recommend 회차(2026-10-21 추천 — runners/recommend.ts counters). 머리(recommendHead)가 묶음을 만들었나·건너뛰었나를 먼저 말하고,
 *  표는 풀 보충의 크기를 잇는다. candidates(순위에 든 후보 수)는 0이어도 머리에 싣는다(빈 풀과 안 돈 회차를 가르려고). profileRebuilt는 싣지 않는다
 *  (관심 모델 캐시가 낡아 잡이 직접 다시 계산했다는 관측값 — counters에만). 마지막 실패(S2·임베딩)의 사유는 lastError("마지막 실패:"). */
/** 2묶음(A): searched = 검색 원천이 준 후보 수 · hinted = LLM이 "다른 접근"이라 답한 후보 수 · hintFailed = 가점 호출이 실패하거나 못 읽은 과제 수.
 *  searchCalls(S2 호출에 이미 든다)·hintCalls(LLM 호출 수는 llmClaude·llmCodex·llmAgy가 센다)·poolRefreshed(전체 회차 표지 — hasWork의 7일 시계)는 싣지 않는다. */
type RecommendCounters = {
  candidates: number; added: number; embedded: number; s2Calls: number; picks: number; slotFallbacks: number; skippedUnconsumed: number;
  fetched: number; s2Failed: number; embedFailed: number; budgetHit: number; profileRebuilt: number;
  searchCalls: number; searched: number; poolRefreshed: number; hintCalls: number; hinted: number; hintFailed: number;
  consumedRound: number; topicRound: number; recounted: number;
};
const RECOMMEND: Vocab<RecommendCounters> = [
  ["slotFallbacks", "자리 대체"], ["added", "새 후보"], ["searched", "검색 후보"], ["fetched", "초록"], ["embedded", "임베딩"],
  ["recounted", "인용 수 갱신"], ["s2Calls", "S2 호출"],
  ["hinted", "다른 접근"], ["s2Failed", "S2 실패"], ["embedFailed", "임베딩 실패"], ["hintFailed", "가점 실패"],
];
function recommendHead(s: Record<string, unknown>): string[] {
  const c = s as Loose<RecommendCounters>;
  if (typeof c.candidates !== "number") return [];
  const parts: string[] = [];
  // 2묶음 B — 트리거 회차(풀을 다시 채우지 않는다)는 무엇이었는지를 먼저 말한다.
  if (typeof c.consumedRound === "number" && c.consumedRound > 0) parts.push("소비 회차(풀 재사용)");
  if (typeof c.topicRound === "number" && c.topicRound > 0) parts.push("주제 회차");
  parts.push(`후보 ${c.candidates}`);
  if (typeof c.skippedUnconsumed === "number" && c.skippedUnconsumed > 0) parts.push("처리 안 된 묶음 — 새로 안 뽑음");
  else parts.push(`묶음 ${typeof c.picks === "number" ? c.picks : 0}편`);
  if (typeof c.budgetHit === "number" && c.budgetHit > 0) parts.push("S2 예산 소진");
  return parts;
}

// ── 구 잡(과거 행만) ──
// 구 노트 러너는 한 회차에 네 큐를 돌았다 — 나열은 구 요약의 순서(note→suggest→공급자→verify→enrich→실패들) 그대로.
const LEGACY_NOTES: Vocab<NoteRunSummary> = [
  ["doneA", "정리 노트"], ["doneB", "연결 제안"],
  ["llmClaude", "claude"], ["llmCodex", "codex"], ["llmFallbacks", "폴백"],
  ["doneV", "검증"], ["vProfiled", "저자 프로필"], ["vCorrected", "저자 교정"], ["vAmbiguous", "저자 모호"], ["vPromoted", "기관 승격"],
  ["doneD", "절 보강"],
  ["failed", "실패"], ["failedV", "검증 실패"], ["vUnparsed", "검증 파싱실패"], ["failedD", "절 보강 실패"],
  ["dSectionSumMismatch", "⚠ 절 집계 불일치"],
];
// 구 주간 묶음 행은 {steps}, 나머지 구 회차 행은 {value}만 남겼다 — 두 칸이 한 행에 같이 온 적이 없어 한 표로 읽는다.
const LEGACY_BATCH: Vocab<WeeklyRunSummary & ValueRunSummary> = [["steps", "스텝"], ["value", "결과"]];

/** Ollama 미가동 회차(구 judge) — 새 행은 counters { skipped: 1 }, 더 옛 행은 { skipped: true }. '완료'로 남으면 이력이 헛돈다. */
function legacyJudgeHead(s: Record<string, unknown>): string[] {
  const k = (s as Loose<LegacyJudgeSummary>).skipped;
  return k === true || (typeof k === "number" && k > 0) ? ["Ollama 미가동 — 건너뜀"] : [];
}

/** 구 잡 셋의 요약 규칙 — 이름 리터럴 없이 LEGACY_JOB_NAMES로 펼친다(머리주석). notes·judge는 제 형상, 나머지는 {steps|value}. */
const LEGACY_RULES = Object.fromEntries(
  LEGACY_JOB_NAMES.map((name) => [
    name,
    name === "notes" ? { counters: LEGACY_NOTES }
      : name === "judge" ? { counters: LEGACY_JUDGE, head: legacyJudgeHead }
      : { counters: LEGACY_BATCH },
  ]),
) as Record<LegacyJobName, SummaryRule>;

/** 큐레이션 입구 — 후보 수와 호출 유무는 0이어도 싣는다(안 부른 회차와 부르고 빈손인 회차를 가르려고).
 *  called: 새 행은 0/1(Task 4 curateCounters), 과거 행은 불리언 — 둘 다 아니면 입구 없음. */
function curateHead(s: Record<string, unknown>): string[] {
  const c = s as Loose<CurateRunSummary>;
  const called = typeof c.called === "boolean" ? c.called : typeof c.called === "number" ? c.called > 0 : null;
  if (called == null) return [];
  const parts = [`큐레이션 후보 ${typeof c.candidates === "number" ? c.candidates : 0}`];
  if (!called) parts.push("호출 없음");
  // 묶음별 호출(0050) — 0050 이전 행에는 calls가 없어 줄이 한 글자도 안 바뀐다.
  else if (typeof c.calls === "number") parts.push(`호출 ${c.calls}`);
  return parts;
}

/** job_runs.job 어휘 전부의 요약 규칙(현행 `JOB_IDS` 전부 + 구 `LEGACY_JOB_NAMES` — Record라 하나라도 빠지면 tsc 빨강). */
export const SUMMARY_RULES: Record<JobRunName, SummaryRule> = {
  note: { counters: [...NOTE, ...ESCALATED] },
  suggest: { counters: [...SUGGEST, ...ESCALATED] },
  enrich: { counters: [...ENRICH, ...ESCALATED] },
  "verify.benchmark": { counters: [...VERIFY_BENCHMARK, ...ESCALATED] },
  "verify.author": { counters: [...VERIFY_AUTHOR, ...ESCALATED] },
  affiliations: { counters: [...AFFILIATIONS, ...ESCALATED] },
  "verify.institution": { counters: [...VERIFY_INSTITUTION, ...ESCALATED] },
  "verify.citation": { counters: [...VERIFY_CITATION, ...ESCALATED] },
  "verify.venue": { counters: [...VERIFY_VENUE, ...ESCALATED] },
  curate: { counters: CURATE, head: curateHead },
  cwc: { counters: CWC },
  github: { counters: GITHUB },
  conferences: { counters: CONFERENCES },
  s2: { counters: S2 },
  authors: { counters: AUTHORS },
  rebuild: { counters: REBUILD },
  spotlight: { counters: SPOTLIGHT },
  recommend: { counters: RECOMMEND, head: recommendHead },
  "citations.snapshot": { counters: CITATIONS_SNAPSHOT },
  ...LEGACY_RULES,
};

function countOf(v: unknown): number {
  if (typeof v === "number") return v;
  if (Array.isArray(v)) return v.length;
  return 0;
}

// ── 성공 · 실패 한 쌍(부분 회차의 머리 — 사용자 2026-11-18 "부분이면 일부 성공했다는 것인가 · 성공 수를 같이") ──

/**
 * 잡마다 성공을 세는 칸과 실패를 세는 칸. 라벨 표는 잡마다 다른 말로 성공을 적어("수확 11" · "프로필 15" · "검증 3") 부분 회차의 줄이 성공으로
 * 읽히지 않았다 — 부분(partial) 회차와 성공이 하나라도 있는 실패(failed) 회차는 이 표로 센 `성공 N · 실패 M`을 맨 앞에 세운다(ok · blocked · aborted
 * 행은 그대로). 쌍에 쓴 칸은 꼬리(라벨 표)에 다시 싣지 않는다.
 *   - 버킷 행(즉시·배치 단위 잡 — summary에 unitsOk 칸)은 단위 칸으로 센다: 성공 = unitsOk + unitsPartial(곁일만 일부 실패한 단위 — 본 일은 했다,
 *     run-record.ts bucketStatus) · 실패 = unitsFailed. 꼬리에서는 그 잡의 성공·실패 칸을 뺀다(정리 노트 "실패 1"이 쌍의 "실패 1"과 겹쳐 섰다 — 실패의
 *     까닭은 "마지막 실패:"가 그대로 말한다).
 *   - 회차 행은 counters에서: ok = 칸들의 합 · failed = 칸들의 합 또는 함수(단위가 다른 칸을 맞출 때).
 * 잡별 성공 칸 — s2: 재수확 + 폴백 채움 + 포착 다시 찾음(러너의 unitCount와 같은 합 · 실패 칸 failed도 세 갈래의 합) · authors: updated(프로필을 갱신한 저자 —
 * 회로 사유의 "연속 거절 N건"은 회로를 연 S2 거절 수라 성공 수가 아니다 · 옛 행은 value) · citations.snapshot: 점(논문) — 실패도 논문으로(대상 − 점 − S2에
 * 없음 = 실패한 묶음 요청에 든 논문 · 꼬리의 "실패 묶음"은 요청 수라 그대로) · affiliations: 읽음 / 읽기 실패 + 호출 실패 · github: 갱신 / 건너뜀(일시 실패) ·
 * conferences: 훑은 학회 / 스캔 오류. null = 쌍을 세우지 않는다(회차 하나가 단위라 부분이 없는 잡 — curate · rebuild · spotlight · recommend · 구 잡).
 */
type OutcomeRule = { ok: readonly string[]; failed: readonly string[] | ((s: Record<string, unknown>) => number) };
const outcome = <T>(ok: readonly (keyof T & string)[], failed: readonly (keyof T & string)[] | ((s: Loose<T>) => number)): OutcomeRule =>
  ({ ok, failed: failed as OutcomeRule["failed"] });
const VERIFY_OUTCOME = outcome<PassVTally>(["doneV"], ["failedV", "vUnparsed"]);
const LEGACY_OUTCOMES = Object.fromEntries(LEGACY_JOB_NAMES.map((name) => [name, null])) as Record<LegacyJobName, null>;

export const OUTCOME_RULES: Record<JobRunName, OutcomeRule | null> = {
  note: outcome<NoteRunSummary>(["doneA"], ["failed"]),
  suggest: outcome<NoteRunSummary>(["doneB"], ["failed"]),
  enrich: outcome<EnrichTally>(["doneD"], ["failedD", "dUnanswered"]),
  "verify.benchmark": VERIFY_OUTCOME,
  "verify.author": VERIFY_OUTCOME,
  "verify.institution": VERIFY_OUTCOME,
  "verify.citation": VERIFY_OUTCOME,
  "verify.venue": VERIFY_OUTCOME,
  affiliations: outcome<AffiliationsCounters>(["read"], ["failed", "callFailed"]),
  curate: null,
  cwc: outcome<CwcHarvestReport>(["done"], ["failed"]),
  github: outcome<GithubReport>(["done"], ["skipped"]),
  conferences: outcome<ConfReport>(["scanned"], ["errors"]),
  s2: outcome<S2Counters>(["done", "filled", "s2Filled", "recaptured"], ["failed"]),
  authors: outcome<AuthorsCounters>(["updated", "value"], ["failed"]),
  rebuild: null,
  spotlight: null,
  recommend: null,
  "citations.snapshot": outcome<CitationSnapshotReport>(["points"], (s) =>
    Math.max(0, countOf(s.targets) - countOf(s.points) - countOf(s.missing))),
  ...LEGACY_OUTCOMES,
};

/** 성공 · 실패 한 쌍(OUTCOME_RULES 머리주석) — 부분 회차, 또는 성공이 하나라도 있는 실패 회차만. omit = 꼬리(라벨 표)에서 뺄 칸. */
export function outcomeOf(
  job: JobRunName, summary: Record<string, unknown>, status: JobRunStatus,
): { ok: number; failed: number; omit: ReadonlySet<string> } | null {
  if (status !== "partial" && status !== "failed") return null;
  // job은 DB text라 표 밖 값이 올 수 있다 — 그때는 버킷 행만 센다.
  const rule: OutcomeRule | null = OUTCOME_RULES[job] ?? null;
  const sum = (keys: readonly string[]) => keys.reduce((n, k) => n + countOf(summary[k]), 0);
  // 꼬리에서 뺄 칸 — 쌍이 이미 말한 성공·실패 칸(실패가 함수면 그 칸은 단위가 달라 남긴다 — citations.snapshot "실패 묶음")
  const omit = new Set([...(rule?.ok ?? []), ...(rule == null || typeof rule.failed === "function" ? [] : rule.failed)]);
  let pair: { ok: number; failed: number; omit: ReadonlySet<string> };
  if (typeof (summary as Loose<BucketRunSummary>).unitsOk === "number") {
    const b = summary as Loose<BucketRunSummary>;
    pair = { ok: countOf(b.unitsOk) + countOf(b.unitsPartial), failed: countOf(b.unitsFailed), omit };
  } else {
    if (rule == null) return null;
    pair = { ok: sum(rule.ok), failed: typeof rule.failed === "function" ? rule.failed(summary) : sum(rule.failed), omit };
  }
  return status === "failed" && pair.ok === 0 ? null : pair;
}

/** 옛 회로 사유 "S2 429 회로 — N건 뒤 중단"의 N은 처리한 대상 수가 아니라 회로를 연 연속 S2 거절 수다(runners/harvest.ts s2Circuit trippedAt) —
 *  "프로필 15 · … 6건 뒤 중단"이 앞뒤가 안 맞게 읽혀(사용자 11-18) 러너의 말을 "연속 거절 N건에 중단"으로 바꿨고, 옛 행도 같은 말로 읽는다. */
const circuitWords = (err: string): string => err.replace(/^S2 429 회로 — (\d+)건 뒤 중단/, "S2 429 회로 — 연속 거절 $1건에 중단");

/**
 * 종류별 단위 수 한 줄(호출 종류 설계 §7.1) — 종류가 둘 이상인 잡만, 단위가 있는 종류만, 잡이 선언한 순서(JOB_META[잡].kinds)대로 `줄임말 수`를 " · "로 잇는다
 * (예: 저자 검증 "신원 4 · 지금 소속 2"). 줄임말은 종류 선언(CALL_KINDS[k].short) 한 곳이다. 이 줄이 단위 수 자리(`저자 6`)를 대신한다 — 합만 쓰면 어느 종류를 몇 번 했는지 안 보인다.
 * **종류별 수의 합이 묶음의 단위 수(unit_count)와 같을 때만** 쓴다 — 산수로 정하고 잡 이름으로 가르지 않는다. 단위마다 종류를 하나씩 물으면 합이 단위 수와 같다(저자 · 기관 · 출처 검증의 보통 모습).
 * 정리 노트는 단위마다 노트와 이어 붙인 연결 제안, 곧 두 종류를 함께 물어 합이 대개 단위 수보다 커서 맞지 않으므로 종전 줄이 남는다(종류별 수는 화면이 보인다 §7.2). 호출 없이 끝난 단위 ·
 * 종류를 알기 전에 던진 단위가 낀 묶음은 합이 모자라 종전 줄이다(모자란 채 쓰면 "신원 2"로 읽혀 한 단위가 줄에서 사라진다).
 * null = 이 행은 종류별로 못 센다(종류가 하나인 잡 · 종류 칸이 없는 옛 행 · 모양이 틀린 칸 · 합이 단위 수와 안 맞는다) → 부른 쪽이 종전의 단위 수를 쓴다(지어낸 수가 없다).
 */
function kindLead(job: JobId, summary: Record<string, unknown>, unitCount: number): string | null {
  const declared = JOB_META[job].kinds ?? [];
  if (declared.length < 2) return null;
  const tallies = readKindTallies((summary as Loose<BucketRunSummary>).kinds);
  const counts = declared.map((kind) => ({ kind, units: tallies[kind]?.units ?? 0 }));
  if (counts.reduce((n, c) => n + c.units, 0) !== unitCount) return null;
  return counts.filter((c) => c.units > 0).map((c) => `${CALL_KINDS[c.kind].short} ${c.units}`).join(" · ");
}

/**
 * 한 행의 요약 한 줄. 조각 순서: (부분·성공 있는 실패만) 성공 · 실패 → 중단 → ⏸ 한도 → 단위 머리 → 잡 입구(head) → 라벨 표(쌍에 쓴 칸은 뺀다) →
 * 마지막 실패 → 오류 사유. status = 행의 상태(job_runs.status — view.ts가 넘긴다 · 생략하면 ok: 쌍 없이 종전 그대로).
 * summary는 DB jsonb(과거 행 포함)라 모든 칸을 런타임에 다시 확인한다(typeof·isArray) — 타입 캐스트는
 * 참조를 생산자 타입에 묶는 용도일 뿐이다. 단위 머리는 단위마다 종류를 하나 물은 여러 종류 잡이면 종류별 수(kindLead)다.
 */
export function summarizeRun(job: JobRunName, summary: Record<string, unknown>, unitCount: number, status: JobRunStatus = "ok"): string {
  const parts: string[] = [];
  const pair = outcomeOf(job, summary, status);
  if (pair) parts.push(`성공 ${pair.ok} · 실패 ${pair.failed}`);
  // 좌초 종결(abortUnfinishedRuns)은 사유 칸을 기존 요약에 **병합**한다(Task 8 코디네이터 판정 a) — 버킷 행이면
  // 그 시간 앞 단위들의 집계가 남아 있으므로 사유를 맨 앞에 세우고 집계를 그대로 잇는다(회차 행은 사유뿐).
  if (typeof (summary as Loose<AbortedRunSummary>).reason === "string") parts.push("중단 — 러너 재시작");
  // blocked는 앞 — 뒤에 묻히면 "실패 1" 옆에서 고장처럼 읽힌다. 사유는 고정 형상 "limit:<provider>"(R37),
  // 재설정 시각은 알 때만(지어내지 않는다).
  const blocked = summary as Loose<BlockedRunSummary>;
  // 공급자 아닌 막힘(embed:ollama — B4)은 한도 일시정지가 아니다: 사유는 끝의 "오류:"(error 칸 — "임베딩 서버(Ollama) 연결 안 됨 — …")가 말한다.
  if (typeof blocked.blockedReason === "string" && blocked.blockedReason.startsWith("limit:")) {
    const reset = typeof blocked.resetAt === "string" ? ` · 재설정 ${blocked.resetAt}` : "";
    parts.push(`⏸ 한도 일시정지(${blocked.blockedReason}${reset})`);
  }
  // 단위 머리 — 즉시·배치 잡은 60분 묶음 행에 단위를 누적하므로 "논문 3"이 그 행의 크기다(스펙 §5). 단위마다 종류를 하나 물은 여러 종류 잡(검증 셋)은 그 자리에 종류별 수("신원 4 · 지금 소속 2")를 쓴다 — 합이 단위 수와 맞을 때만(kindLead).
  // 주기 잡은 단위가 "회차"라 머리가 뜻이 없고, 구 잡은 메타가 없다.
  if (isJobId(job) && JOB_META[job].mode !== "periodic" && unitCount > 0) {
    parts.push(kindLead(job, summary, unitCount) ?? `${JOB_META[job].unit} ${unitCount}`);
  }
  // job은 DB text라 표 밖 값이 올 수 있다(enum은 TS만 좁힌다) — 그때는 머리·사유만 남는다.
  const rule: SummaryRule = SUMMARY_RULES[job] ?? { counters: [] };
  if (rule.head) parts.push(...rule.head(summary));
  for (const [key, label] of rule.counters) {
    if (pair?.omit.has(key)) continue; // 쌍이 이미 말한 칸(성공 칸 — 회차 행은 실패 칸도)
    const n = countOf(summary[key]);
    if (n > 0) parts.push(`${label} ${n}`);
  }
  // 버킷 행의 가장 최근 단위 실패 사유(Task 7)·회차가 격리한 실패(embed-fix) — 행 전체가 예외로 끝난 것이 아니라 "오류:"와 말을 가른다.
  const lastError = (summary as Loose<BucketRunSummary>).lastError;
  if (typeof lastError === "string") parts.push(`마지막 실패: ${lastError.slice(0, 80)}`);
  // 오류는 끝에 — partial 회차(S2 429 등)는 해낸 일과 멈춘 사유가 한 줄에 같이 선다.
  const err = (summary as Loose<ErrorRunSummary>).error;
  if (typeof err === "string") parts.push(`오류: ${circuitWords(err).slice(0, 80)}`);
  return parts.length > 0 ? parts.join(" · ") : "완료";
}
