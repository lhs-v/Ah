/**
 * affiliations 잡 러너(기관 스펙 §15.3 · §16) — 첫 쪽 소속 읽기 한 회차 = runRound. 읽기 한 번 = LLM 호출 1회(도구 없음 — 재료가 첫 쪽 글과
 * 서재 저자 목록뿐이다). 프롬프트·파서·적용은 src/institutions/printed.ts 한 벌이고, 여기는 대상 선별·호출·v1 쪽 받기·실패 규율·씨앗 적용만 한다.
 *
 * 왜 batch 모드의 회차 잡인가: 도는 때는 데이터 조건(hasWork)이 정한다(spotlight·recommend와 같은 결). 회차 크기 = min(시간당 상한 perHour,
 * 링 잔여 ctx.rateRemaining) — 링은 회차의 처리 수(unitCount = 호출한 논문 수)만큼 채워지므로 perHour를 통째로 쓰면 한 시간에 두 회차가 상한의
 * 두 배를 부른다(구 judge 최종 리뷰 m2와 같은 규칙). 수동 회차는 상한을 무시하므로 perHour 그대로. 단위는 논문이다(상한·요약 머리 "논문 N편") —
 * 안 읽은 v2 이후 판 논문(아래 ②)은 한 편이 호출 둘을 쓴다.
 *
 * 대상(targetWhere — hasWork와 같은 술어): first_page가 PRINTED_MIN_FIRST_PAGE자 이상 ∧ 저자 행이 서기 전의 인입 스텝(fetch_pdf·extract·
 * metadata)이 대기·실행 중이 아님 ∧ 단위 억제(cooldown.ts — 키 = 논문 id)에 걸리지 않음 ∧ 다음 셋 중 하나, 새 논문(created_at 내림차순,
 * 같으면 id) 먼저:
 *   ㉠ 안 읽음(printed_affiliations null) ∨ 실패 기록 attempts < PRINTED_MAX_ATTEMPTS
 *   ㉡ v1이 아닌 판을 읽은 기록(version이 "v2" 이상 — §16) ∧ arxiv_id 있음 ∧ v1Attempts < PRINTED_V1_MAX_ATTEMPTS — v1으로 바꿔 끼울 논문.
 *      판을 적기 전의 옛 기록(version 칸 없음)은 이행 백필이 first_page 스탬프로 판을 적어야 대상이 된다.
 * 인입 조건의 이유: extract가 first_page를 쓰고 metadata가 저자를 넣기까지 틈이 있는데, 새 논문 먼저라 막 올린 논문이 그 틈에 저자 0명
 * 목록으로 읽힌다(헛 호출 — metadata가 저자를 넣으며 그 읽기 원본을 비운다). S2 재수확이 저자 목록을 바꾼 논문은 읽기 원본이 비워져
 * (ingest/paper-authors.ts) 다시 ㉠이 된다.
 *
 * 논문 한 편의 길(§16 — 논문 당시 소속은 v1 첫 쪽에서, 뒤 판에만 적힌 것은 날짜 있는 관찰로):
 *   ① 오늘의 길 — ㉠이고 first_page가 v1이거나 스탬프가 없거나 arXiv id가 없다: first_page를 읽어 논문 당시로 적용(판 칸 = 스탬프).
 *   ② ㉠이고 first_page가 v2 이후 판인 arXiv 논문: first_page를 읽고(최신판 읽기) → v1 쪽(first_page_v1, 없으면 받아 둔다)을 읽어 v1 읽기를
 *      논문 당시로 적용하고, 최신판에만 보인 이름·두 읽기의 now_at 각주를 관찰로 적는다(호출 2). v1을 못 받으면(못 읽으면) 최신판 읽기를
 *      v1Attempts와 함께 논문 당시로 적용해 둔다 — 그 논문은 ㉡이 되어 다음 회차가 v1만 다시 해 본다.
 *   ③ ㉡: 서 있는 최신판 읽기를 그대로 다시 쓰고(LLM 다시 안 묻는다 — 11-16의 읽기 239편이 이 경우) v1 쪽만 받아 읽는다(호출 1).
 *      v1을 못 받으면(못 읽으면) 그 기록에 v1Attempts를 센다(notePrintedV1Failure — 호출 0) · 상한이면 note를 남기고 최신판을 논문 당시로 둔다.
 * 관찰(paperObservations → 적용 트랜잭션 안의 replacePaperObservations — relations.ts): 위치는 서재 저자 목록(S2 — 최신판 기준)이고, 정체성이
 * 모호한 저자(identity_verdict ambiguous)의 자리는 건너뛴다. 뒤 판 관찰의 근거는 그 뒤 판 첫 쪽에 그 저자로 적힌 이름 전부(samePage — 첫 항목이
 * 그 쪽의 주 소속)를 싣는다: 이동 한 규칙의 "함께 적힘"(Adam v9 Kingma "University of Amsterdam, OpenAI"는 옮김이 아니다 — 기관 스펙 §15.6)이
 * 이 칸을 읽는다. ③은 서 있는 최신판 읽기 전부를 쥐고 있어 그 자리에서 채운다. v1 쪽은 https://arxiv.org/pdf/<id>v1.pdf(arXiv 관문 하나 — 3초) 1쪽이다.
 *
 * 호출 사이의 경합: 호출(30~120초) 동안 S2 재수확·인입 metadata가 저자 목록을 갈아 끼울 수 있다. 프롬프트에 실은 목록(위치·저자 id)과 전체
 * 저자 수를 expect로 넘기면 applyPrintedRead가 논문 행을 잠근 뒤 다시 대조해, 다르거나 그사이 읽혔으면(③은 바꿔 끼울 그 읽기가 그대로인지 —
 * expect.readAt) 아무것도 쓰지 않는다(stale). 못 읽은 답의 실패 기록도 그사이 읽기가 섰으면 덮지 않는다(recorded false). 둘 다 stale로 세고
 * 로그 한 줄만 남긴다 — 시도로 세지 않고 단위 실패도 아니다(공급자는 답했다). 받아 둔 v1 쪽(first_page_v1)은 stale이어도 남는다(쪽 캐시다).
 *
 * 실패 규율 — 무엇이 논문의 시도를 태우나(verify/attempt.ts와 같은 판단):
 *   · 못 읽은 답(parsePrintedAnswer 실패 — 형식·종류 어휘·이름 길이) → 최신판·오늘의 길이면 recordPrintedFailure(attempts+1, PRINTED_MAX_ATTEMPTS회면
 *     더 묻지 않는다) · v1 쪽의 답이면 v1 실패 한 번(v1Attempts+1 — 논문 당시 읽기는 최신판으로 남는다). 회차는 ok다(판정 없음 ≠ 실패).
 *   · v1 쪽 받기: 그 판이 없다(404 같은 4xx)·추출 실패·쪽이 짧다·스탬프가 다른 논문·판 → v1 실패 한 번 · 일시 장애(망·시간 초과·429·5xx·PDF
 *     아닌 응답) → 시도로 세지 않고 단위 억제(v1Deferred), 연속 FETCH_FAIL_STOP회면 남은 논문은 다음 회차(arXiv를 두드리지 않는다).
 *   · 호출 실패(공급자 오류·로그인 만료·시간 초과 — 폴백까지 실패한 것) → 시도를 태우지 않는다: 공급자 고장 세 번에 논문이 영구 탈락하면
 *     되살릴 길이 없다(읽기 원본을 비우는 버튼이 없다). 그 논문은 단위 억제로 잠시 빼고(연속 UNIT_FAILURE_GIVE_UP회면 포기 — [지금 실행]은 다시
 *     시도한다), 연속 CALL_FAIL_STOP회면 남은 논문을 다음 회차로 넘긴다(고장 난 공급자를 회차 끝까지 두드리지 않는다). 회차는 partial,
 *     답이 하나도 없었으면 failed. ②에서 v1 쪽 호출만 실패했으면 받은 최신판 읽기는 적용해 둔다(호출을 버리지 않는다).
 *   · 한도(LimitError) → 그 자리에서 멈추고 blocked(공급자 정지는 데몬 몫 — 그 논문은 시도도 억제도 없다).
 *   · 그 밖의 예외(DB) → failed.
 *
 * 씨앗 적용(새 표기 → 원장 pending · rule, 이어서 재구축 — applySeedAliases 한 트랜잭션)은 **읽기를 적용할 때마다** 한다. 회차 끝 한 번이 아닌
 * 이유: 데몬 재시작은 SIGTERM 뒤 20초에 SIGKILL이고 그 순간은 대개 30~120초짜리 LLM 호출 한가운데라, 회차 끝으로 미루면 이미 적용한 읽기가
 * 링크 없이 남는다(남은 대상이 없으면 hasWork 0이라 다음 회차도 안 열린다). 씨앗 적용이 던지면 기억하고 이어 간다 — 같은 회차의 다음 씨앗
 * 적용이 성공하면 지운다(재구축은 전량이라 앞 읽기의 링크도 그때 선다). 회차의 마지막 씨앗 적용이 실패였으면 partial이다(읽기는 남는다 —
 * 다음 회차나 s2 회차의 씨앗 적용이 링크를 잇는다). 합계(규칙·승격 대기·링크)는 회차 끝에 한 줄, 실패만 그 자리에서 적는다. v1 실패만 센
 * 단위(논문 당시 읽기가 그대로)는 씨앗 적용을 부르지 않는다.
 *
 * 저자 목록 불일치(authorListMatches false — GAN처럼 S2가 다른 논문의 저자를 붙였을 때): 읽기는 그대로 적용하되 저자별로 펼치지 않는다
 * (printed-shape paperTimeNamesByPosition이 빈 지도 — 위치를 믿지 않아 그 논문 저자 행은 비고, 논문 당시 기관은 전부 바이라인으로만 링크된다 ·
 * 관찰도 적지 않는다). s2_id가 있으면 applyPrintedRead(refetchOnMismatch)가 같은 트랜잭션에서 s2_fetched_at을 비워 다음 s2 회차가 그 논문을
 * 다시 받게 한다(applied.refetch). 저자 목록이 바뀌어 오면 읽기 원본이 비워져 이 잡이 다시 읽고, 같은 목록이 오면 읽은 값이 그대로라
 * 되풀이하지 않는다.
 *
 * counters(전부 숫자 — summary.ts 요약 표가 이 이름을 읽는다): read(적용한 논문 당시 읽기) · noInfo(그중 첫 쪽에 논문 당시 소속이 하나도 없던
 * 것) · mismatch(그중 저자 목록이 다르다고 읽힌 것) · refetch(그래서 s2_fetched_at을 비운 논문) · stale(호출 사이 저자 목록·읽기가 바뀌어 쓰지
 * 않은 답) · failed(못 읽은 답 — 실패 기록) · gaveUp(그 실패로 시도 상한에 닿은 논문) · callFailed(호출 실패 — 시도로 세지 않음) ·
 * aliasesPending(이 회차 씨앗 적용들이 새로 들인 승격 대기 표기의 합) · v1Read(그중 v1 쪽에서 읽은 것) · v1Fetched(받아 둔 v1 쪽) ·
 * v1Failed(v1 실패 — 시도로 셈) · v1GaveUp(그래서 최신판을 논문 당시로 둔 논문) · v1Deferred(v1 받기 일시 장애 — 시도로 안 셈) ·
 * laterReused(다시 쓴 최신판 읽기 — 호출 없음) · laterObs(새로 적은 이후 소속 관찰 — paper_version) · nowAtObs(새로 적은 now_at 관찰) ·
 * llmClaude·llmCodex·llmAgy·llmFallbacks(trackLlm). unitCount = 호출한 논문 수(답이 왔거나 호출이 실패한 호출이 하나라도 있는 논문 — 한도로 막힌
 * 호출은 뺀다. stale도 답이 왔으므로 든다 · 호출 없이 v1 실패만 센 논문은 빠진다). runRound는 던지지 않는다.
 * kinds(종류별 기록 — 호출 종류 설계 §6)는 회차 하나가 한 단위다: 호출 수 · 답한 모델 · 큰 모델로 다시 · 폴백은 호출마다 세지만 units는 회차마다 1이고,
 * 회차가 failed로 끝났을 때만 unitsFailed가 선다(논문 하나의 못 읽은 답 · 호출 실패는 counters가 센다).
 */
import { and, asc, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, ingestJobs, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import {
  PRINTED_AUTHOR_LIST_MAX, PRINTED_MAX_ATTEMPTS, PRINTED_PROMPT_VERSION, PRINTED_V1_MAX_ATTEMPTS, applyPrintedRead, buildPrintedPrompt,
  notePrintedV1Failure, paperObservations, parsePrintedAnswer, printedPositions, recordPrintedFailure, stampFields, toPrintedRead,
  type ApplyPrintedResult, type ParsedPrinted, type PrintedExpect, type PrintedRead, type PrintedVersionMeta,
} from "@/institutions/printed";
import { PRINTED_MIN_FIRST_PAGE, parseArxivStamp, readOf, versionLabel, versionNumberOf } from "@/institutions/printed-shape";
import { applySeedAliases, type SeedApplyResult } from "@/institutions/seed";
import { fetchArxivVersionPdf } from "@/ingest/fetch-pdf";
import { JOB_META } from "@/jobs/registry-meta";
import { asLimitError, type LimitError } from "@/notes/llm-limit";
import { formatRunError } from "@/ops/job-runs";
import { noteUnitFailure, noteUnitSuccess, unitSkipIds } from "./cooldown";
import { blockedFields, kindOutcomeOf, replyLabel, trackLlm } from "./common";
import type { JobRunners, LlmReply, RoundResult } from "./types";

const JOB = "affiliations" as const;
/** 이 잡의 호출 종류(call-kinds.ts) — 논문마다 첫 쪽 글에서 저자별 소속을 읽는 호출 하나. 웹 검색 없음. */
const CALL_KIND = "first-page" as const;

/** 회차 안에서 호출 실패가 이만큼 이어지면 남은 논문을 다음 회차로 넘긴다. 2인 이유: 한 번은 그 논문의 문제(시간 초과)일 수 있고, 두 논문이
 *  잇달아 죽으면 공급자 쪽 고장으로 본다. 데몬의 회로 차단(loop.ts PROVIDER_FAIL_STREAK)은 회차 하나를 걸음 하나로 세서 회차 안을 못 본다. */
export const CALL_FAIL_STOP = 2;
/** v1 쪽 받기의 일시 장애가 이만큼 이어지면 남은 논문을 다음 회차로 넘긴다(CALL_FAIL_STOP과 같은 판단 — arXiv 쪽 고장). */
export const FETCH_FAIL_STOP = 2;

/** 저자 행이 서기 전의 인입 스텝(대상 술어 — 머리주석). 이 스텝 잡이 pending·running인 논문은 아직 읽지 않는다. */
const PRE_AUTHOR_STEPS = ["fetch_pdf", "extract", "metadata"] as const;

/** v1 쪽 받기 결과 — transient = 다음에 다시(시도로 세지 않는다) · 아니면 시도로 센다(머리주석 실패 규율). */
export type V1Page = { ok: true; page: string } | { ok: false; transient: boolean; error: string };

export type AffiliationsRunnerDeps = {
  /** 읽기를 적용할 때마다의 씨앗 적용(새 표기 → 원장 pending · rule, 이어서 재구축) — 테스트 주입 자리. 실전 applySeedAliases. */
  seed: (db: Db) => Promise<SeedApplyResult>;
  now: () => Date;
  /** v1 첫 쪽 받기 — 실전 fetchV1FirstPage(arXiv 관문 · PDF 1쪽 추출). 테스트 주입 자리(실 네트워크 0). */
  fetchV1: (arxivId: string) => Promise<V1Page>;
};

/** https://arxiv.org/pdf/<id>v1.pdf → 1쪽 글. 추출기(unpdf)는 쪽을 받을 때만 불러온다 — 웹(상태 표의 hasWork)이 이 모듈을 불러도 PDF 엔진을
 *  싣지 않게. 추출 실패는 시도로 세는 실패다(같은 PDF는 다음에도 같다). */
export async function fetchV1FirstPage(arxivId: string): Promise<V1Page> {
  const pdf = await fetchArxivVersionPdf(arxivId, 1);
  if (!pdf.ok) return pdf;
  try {
    const { extractPdfText } = await import("@/ingest/extract");
    const { firstPage } = await extractPdfText(pdf.bytes);
    return { ok: true, page: firstPage };
  } catch (e) {
    return { ok: false, transient: false, error: `추출 실패: ${formatRunError(e)}` };
  }
}

const REAL_DEPS: AffiliationsRunnerDeps = { seed: applySeedAliases, now: () => new Date(), fetchV1: fetchV1FirstPage };

type Target = {
  id: string; title: string | null; firstPage: string; firstPageV1: string | null; arxivId: string | null; printed: PrintedAffiliations | null;
};
type ListedAuthor = { position: number; name: string; authorId: string; ambiguous: boolean };
/** 회차 counters의 잡 칸(머리주석) — 요약 표(summary.ts)가 Vocab<AffiliationsCounters>로 키를 이 형상에 묶는다(LLM 3키는 trackLlm 몫). */
export type AffiliationsCounters = {
  read: number; noInfo: number; mismatch: number; refetch: number; stale: number;
  failed: number; gaveUp: number; callFailed: number; aliasesPending: number;
  v1Read: number; v1Fetched: number; v1Failed: number; v1GaveUp: number; v1Deferred: number;
  laterReused: number; laterObs: number; nowAtObs: number;
};
const emptyTally = (): AffiliationsCounters => ({
  read: 0, noInfo: 0, mismatch: 0, refetch: 0, stale: 0, failed: 0, gaveUp: 0, callFailed: 0, aliasesPending: 0,
  v1Read: 0, v1Fetched: 0, v1Failed: 0, v1GaveUp: 0, v1Deferred: 0, laterReused: 0, laterObs: 0, nowAtObs: 0,
});

/** 대상 술어 — 회차 선별과 hasWork가 같은 한 벌을 쓴다. skip = 단위 억제 중 ∪ 포기된 논문 id(cooldown unitSkipIds — 수동 회차는 빈 목록). */
function targetWhere(skip: readonly string[]): SQL | undefined {
  const printed = papers.printedAffiliations;
  return and(
    isNotNull(papers.firstPage),
    sql`length(${papers.firstPage}) >= ${PRINTED_MIN_FIRST_PAGE}`,
    or(
      isNull(printed),
      sql`(${printed} ->> 'status' = 'failed' and (${printed} ->> 'attempts')::int < ${PRINTED_MAX_ATTEMPTS})`,
      // ㉡ v1으로 바꿔 끼울 최신판 읽기(머리주석) — version "v2" 이상 · arXiv id · v1 실패 상한 전.
      sql`(${printed} ->> 'status' = 'read' and ${printed} ->> 'version' ~ '^v[0-9]+$' and ${printed} ->> 'version' <> 'v1'
        and ${papers.arxivId} is not null and coalesce((${printed} ->> 'v1Attempts')::int, 0) < ${PRINTED_V1_MAX_ATTEMPTS})`,
    ),
    sql`not exists (select 1 from ${ingestJobs} where ${ingestJobs.paperId} = ${papers.id}
      and ${inArray(ingestJobs.step, [...PRE_AUTHOR_STEPS])} and ${inArray(ingestJobs.status, ["pending", "running"])})`,
    notInArray(papers.id, [...skip]),
  );
}

/** 지금 읽을 논문 수(억제 제외) — hasWork(웹 상태 표가 렌더마다 부른다 — count 한 문장). */
export async function countAffiliationTargets(db: Db, skip: readonly string[] = []): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(papers).where(targetWhere(skip));
  return Number(r?.n ?? 0);
}

async function selectTargets(db: Db, limit: number, skip: readonly string[]): Promise<Target[]> {
  if (limit <= 0) return [];
  const rows = await db
    .select({
      id: papers.id, title: papers.title, firstPage: papers.firstPage, firstPageV1: papers.firstPageV1, arxivId: papers.arxivId,
      printed: papers.printedAffiliations,
    })
    .from(papers)
    .where(targetWhere(skip))
    .orderBy(desc(papers.createdAt), asc(papers.id))
    .limit(limit);
  return rows.map((r) => ({ ...r, firstPage: r.firstPage ?? "" })); // 술어가 null을 걸렀다 — 형만 좁힌다
}

/** 프롬프트에 싣는 저자 — 위치순(같으면 저자 id순 — 적용 직전 대조와 같은 순서) 앞 PRINTED_AUTHOR_LIST_MAX명(큰 팀 보고서의 1,000여 행을 다
 *  읽지 않는다)과 전체 수. 저자 id는 프롬프트에 싣지 않고 적용 직전 대조(PrintedExpect)·관찰의 주어에만 쓴다. ambiguous = 정체성이 모호한
 *  저자(관찰을 적지 않는다 — paperObservations authorAt). */
async function loadAuthorList(db: Db, paperId: string): Promise<{ listed: ListedAuthor[]; authorCount: number }> {
  const rows = await db
    .select({ position: paperAuthors.position, name: authors.name, authorId: paperAuthors.authorId, verdict: authors.identityVerdict })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(eq(paperAuthors.paperId, paperId))
    .orderBy(asc(paperAuthors.position), asc(paperAuthors.authorId))
    .limit(PRINTED_AUTHOR_LIST_MAX);
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(paperAuthors).where(eq(paperAuthors.paperId, paperId));
  return {
    listed: rows.map((r) => ({ position: r.position, name: r.name, authorId: r.authorId, ambiguous: r.verdict === "ambiguous" })),
    authorCount: Number(c?.n ?? 0),
  };
}

/** 받은 v1 쪽이 쓸 만한가 — 짧은 쪽(추출 실패 쪽)·스탬프가 다른 논문이나 다른 판이면 사유(시도로 세는 실패). 스탬프가 없으면 받아 둔다. */
function v1PageProblem(page: string, arxivId: string): string | null {
  if (page.length < PRINTED_MIN_FIRST_PAGE) return `v1 첫 쪽이 짧다(${page.length}자)`;
  const stamp = parseArxivStamp(page);
  if (stamp && (stamp.arxivId !== arxivId || stamp.version !== 1)) return `v1 첫 쪽 스탬프가 다르다(${stamp.arxivId}${versionLabel(stamp.version)})`;
  return null;
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}…` : s);
/** 로그·마지막 실패 칸의 논문 이름 — 요약은 마지막 실패를 80자에서 자르므로 제목을 짧게 둔다. */
const refOf = (t: Target): string => clip(t.title?.trim() || t.id, 40);

/** 한 번 읽기의 결과 — ok(읽은 값) · unparsed(답은 왔는데 못 읽음) · callFailed(호출 실패 — 시도로 안 셈, 억제는 이미 적었다) · limit(한도). */
type ReadOutcome =
  | { kind: "ok"; value: ParsedPrinted; model: string }
  | { kind: "unparsed"; error: string }
  | { kind: "callFailed" }
  | { kind: "limit"; limit: LimitError };

export function createAffiliationsRunners(deps: AffiliationsRunnerDeps = REAL_DEPS): JobRunners {
  return {
    hasWork: async (ctx) => countAffiliationTargets(ctx.db, await unitSkipIds(ctx.db, JOB, deps.now(), { log: ctx.log })),

    async runRound(ctx): Promise<RoundResult> {
      const llm = trackLlm(ctx);
      const tally = emptyTally();
      /** LLM 호출 수 — 답이 왔거나 호출이 실패한 것(상태 판정: 답 = 호출 − 호출 실패). */
      let attempted = 0;
      /** 호출한 논문(링 단위 · unitCount — 머리주석). */
      const calledPapers = new Set<string>();
      /** 회차가 격리하고 이어 간 실패 중 마지막(못 읽은 답·연속이 아닌 호출 실패·v1 실패) — 요약 "마지막 실패:". */
      let lastError: string | undefined;
      /** 회차를 멈춘 사유 — 한도 · 호출 실패 연속 · v1 받기 일시 장애 연속 · 예상 밖 예외. */
      let stop: { kind: "limit"; limit: LimitError } | { kind: "calls" | "fetch" | "error"; error: string } | null = null;
      /** 씨앗 적용 합계(회차 끝 한 줄) — 규칙·링크(링크는 마지막 재구축의 전체 수). 승격 대기의 합은 tally.aliasesPending. */
      const seeds = { runs: 0, rule: 0, links: 0 };
      /** 마지막 씨앗 적용의 실패 사유 — 뒤 씨앗 적용이 성공하면 지운다(머리주석). */
      let seedError: string | null = null;
      let callStreak = 0;
      let fetchStreak = 0;
      /** 읽기 하나를 적용한 직후의 씨앗 적용 — 성공이면 null(합계에 더한다), 실패면 사유(그 자리에서 한 줄 적는다). */
      const seedAfterRead = async (ref: string): Promise<string | null> => {
        try {
          const s = await deps.seed(ctx.db);
          seeds.runs++;
          seeds.rule += s.aliases.rule;
          seeds.links = s.links;
          tally.aliasesPending += s.aliases.pending;
          return null;
        } catch (e) {
          const error = formatRunError(e);
          ctx.log(`씨앗 적용 실패(${ref} 읽은 뒤): ${error} — 읽기는 남는다(다음 씨앗 적용이 링크를 잇는다)`);
          return error;
        }
      };
      const perHour = ctx.policy.perHour ?? JOB_META.affiliations.defaults.perHour ?? 1;
      const size = ctx.manual ? perHour : Math.max(0, Math.min(perHour, ctx.rateRemaining));

      /** 호출 하나 — 호출·실패 규율(호출 실패 연속은 stop을 세운다)·단위 억제/해제. strong = 큰 모델로 다시(trackLlm callStrong). */
      const ask = async (t: Target, prompt: string, strong: boolean): Promise<{ kind: "reply"; reply: LlmReply } | Extract<ReadOutcome, { kind: "callFailed" | "limit" }>> => {
        const ref = refOf(t);
        let reply: LlmReply;
        try {
          // 도구 없음(allowedTools undefined — 플래그 자체가 안 붙는다)
          reply = strong ? await llm.callStrong(CALL_KIND, prompt) : await llm.call(CALL_KIND, prompt);
        } catch (e) {
          const limit = asLimitError(e);
          if (limit) return { kind: "limit", limit };
          const error = formatRunError(e);
          attempted++;
          calledPapers.add(t.id);
          tally.callFailed++;
          callStreak++;
          ctx.log(`실패 ${ref}: ${error} — 시도로 세지 않고 이 논문은 잠시 건너뛴다`);
          await noteUnitFailure(ctx.db, JOB, t.id, error, deps.now(), ctx.log);
          if (callStreak >= CALL_FAIL_STOP) stop = { kind: "calls", error: `호출 실패 연속 ${callStreak}회 — 남은 논문은 다음 회차: ${error}` };
          else lastError = `${ref}: ${error}`;
          return { kind: "callFailed" };
        }
        attempted++;
        calledPapers.add(t.id);
        callStreak = 0;
        // 공급자가 답했다 — 이 논문의 호출 실패 연속은 끊긴다(답을 못 읽었어도: 그쪽 몫은 실패 기록의 attempts가 센다).
        await noteUnitSuccess(ctx.db, JOB, t.id, ctx.log);
        return { kind: "reply", reply };
      };

      /** 쪽 하나를 LLM에 읽힌다(호출 규율은 ask). 실패 기록은 부른 쪽이 갈래에 맞게 남긴다. */
      const readPage = async (t: Target, page: string, listed: ListedAuthor[], authorCount: number): Promise<ReadOutcome> => {
        // 첫 쪽 자르기(PRINTED_FIRST_PAGE_MAX)는 buildPrintedPrompt가 한다 — 잘렸다는 표시도 그쪽이 붙인다.
        const prompt = buildPrintedPrompt({ title: t.title, firstPage: page, authors: listed, authorCount });
        const first = await ask(t, prompt, false);
        if (first.kind !== "reply") return first;
        let reply = first.reply;
        let parsed = parsePrintedAnswer(reply.text, printedPositions(listed));
        // 어려우면 큰 모델로 다시(2026-11-26 — reports/llm-policy 시험: 빠른 모델이 첫 쪽의 연구소 표기를 "소속 없음"으로 읽었다) — 못 읽은 답·
        // "첫 쪽에 소속 없음"이면 같은 프롬프트를 큰 모델로 한 번 더. 큰 모델의 답을 못 읽으면 앞 답을 쓴다. 큰 모델 호출이 실패하면 호출 실패와
        // 같다(앞 답도 쓰지 않는다 — "소속 없음" 읽기는 다시 묻지 않으니, 쓰면 큰 모델이 볼 기회가 사라진다).
        if (llm.canEscalate(CALL_KIND) && (!parsed.ok || !parsed.value.hasInfo)) {
          ctx.log(`큰 모델로 다시 ${refOf(t)} — ${parsed.ok ? "첫 쪽에 소속 없음" : "못 읽은 답"}`);
          const second = await ask(t, prompt, true);
          if (second.kind !== "reply") return second;
          const again = parsePrintedAnswer(second.reply.text, printedPositions(listed));
          if (again.ok) { reply = second.reply; parsed = again; }
        }
        if (!parsed.ok) llm.markUnreadable(CALL_KIND); // 큰 모델로 다시 물을 수 있었으면 그 뒤에도 못 읽은 답 — 종류별 기록의 못 읽은 답(논문마다 한 번 · 회차는 ok라 unitsFailed는 아니다)
        return parsed.ok ? { kind: "ok", value: parsed.value, model: replyLabel(reply) } : { kind: "unparsed", error: parsed.error };
      };

      /** 최신판·오늘의 길에서 못 읽은 답 — 실패 기록(attempts+1). 그사이 읽기가 섰으면 덮지 않는다(stale). */
      const recordUnparsed = async (t: Target, error: string): Promise<void> => {
        const ref = refOf(t);
        const { attempts, recorded } = await recordPrintedFailure(ctx.db, t.id, error, deps.now());
        if (!recorded) { // 그사이 읽기가 섰다(다른 회차·백필) — 읽은 값을 실패로 덮지 않는다
          tally.stale++;
          ctx.log(`건너뜀 ${ref}: 못 읽은 답(${error})이지만 그사이 읽혀 실패로 남기지 않는다`);
          return;
        }
        const spent = attempts >= PRINTED_MAX_ATTEMPTS;
        tally.failed++;
        if (spent) tally.gaveUp++;
        lastError = `${ref}: ${error}`;
        ctx.log(`읽기 실패 ${ref}(${attempts}/${PRINTED_MAX_ATTEMPTS}회): ${error}${spent ? " — 더 묻지 않는다" : ""}`);
      };

      /** 논문 당시 읽기 적용 + (관찰) + 씨앗 적용. stale이면 쓰지 않고 센다. */
      const applyPaperTime = async (
        t: Target, value: ParsedPrinted, meta: { model: string } & PrintedVersionMeta,
        p: { expect: PrintedExpect; observations: ReturnType<typeof paperObservations>; v1: boolean },
      ): Promise<ApplyPrintedResult> => {
        const ref = refOf(t);
        const applied = await applyPrintedRead(
          ctx.db, t.id, value,
          { source: "llm", readAt: deps.now(), promptVersion: PRINTED_PROMPT_VERSION, ...meta },
          { expect: p.expect, refetchOnMismatch: true, observations: p.observations },
        );
        if (applied.status === "stale") {
          tally.stale++;
          ctx.log(`건너뜀 ${ref}: ${applied.reason} — 쓰지 않는다(아직 대상이면 다음 회차가 지금 목록으로 다시 읽는다)`);
          return applied;
        }
        tally.read++;
        if (p.v1) tally.v1Read++;
        if (!value.hasInfo) tally.noInfo++;
        if (value.authorListMatches === false) tally.mismatch++;
        if (applied.refetch) tally.refetch++;
        const later = applied.observations?.bySource.paper_version ?? 0;
        const nowAt = applied.observations?.bySource.now_at ?? 0;
        tally.laterObs += later;
        tally.nowAtObs += nowAt;
        ctx.log(`읽음 ${ref}${meta.version ? ` ${meta.version}` : ""} — 기관 ${value.institutions.length}·소속 못 찾은 저자 ${value.unassigned.length}`
          + (later > 0 ? ` · 이후 소속 관찰 +${later}` : "")
          + (nowAt > 0 ? ` · 지금 소속 관찰 +${nowAt}` : "")
          + (meta.note ? " · v1 포기 — 이 판을 논문 당시로 둔다" : "")
          + (value.hasInfo ? "" : " · 첫 쪽에 소속 없음")
          + (value.authorListMatches === false ? ` · 저자 목록 다름${applied.refetch ? " → 다음 S2 회차가 저자를 다시 받는다" : ""}` : ""));
        // 성공이면 앞서 실패한 씨앗 적용의 기억을 지운다 — 재구축은 전량이라 그 읽기의 링크도 여기서 선다.
        seedError = await seedAfterRead(ref);
        return applied;
      };

      /** v1 실패 하나를 센다(로그·마지막 실패) — 상한이면 gaveUp. */
      const countV1Failure = (t: Target, attempts: number, gaveUp: boolean, error: string, version: string | null) => {
        tally.v1Failed++;
        if (gaveUp) tally.v1GaveUp++;
        lastError = `${refOf(t)}: ${error}`;
        ctx.log(`v1 실패 ${refOf(t)}(${attempts}/${PRINTED_V1_MAX_ATTEMPTS}회): ${error}`
          + (gaveUp ? ` — 더 받지 않고 ${version ?? "최신판"} 첫 쪽을 논문 당시로 둔다` : ""));
      };

      /** v1 쪽 — 받아 둔 것이 있으면 그것, 없으면 받는다(쓸 만하면 first_page_v1에 둔다). 실패면 갈래(transient)와 사유. */
      const v1PageOf = async (t: Target): Promise<V1Page> => {
        if (t.firstPageV1 != null) return { ok: true, page: t.firstPageV1 };
        const arxivId = t.arxivId!; // 부른 쪽이 arXiv id를 확인했다
        const got = await deps.fetchV1(arxivId);
        if (!got.ok) {
          if (got.transient) {
            fetchStreak++;
            tally.v1Deferred++;
            ctx.log(`v1 받기 미룸 ${refOf(t)}: ${got.error} — 시도로 세지 않고 이 논문은 잠시 건너뛴다`);
            await noteUnitFailure(ctx.db, JOB, t.id, `v1 받기: ${got.error}`, deps.now(), ctx.log);
            if (fetchStreak >= FETCH_FAIL_STOP) stop = { kind: "fetch", error: `v1 받기 일시 장애 연속 ${fetchStreak}회 — 남은 논문은 다음 회차: ${got.error}` };
            else lastError = `${refOf(t)}: v1 받기 ${got.error}`;
          }
          return got;
        }
        fetchStreak = 0;
        const problem = v1PageProblem(got.page, arxivId);
        if (problem) return { ok: false, transient: false, error: problem };
        await ctx.db.update(papers).set({ firstPageV1: got.page }).where(eq(papers.id, t.id));
        tally.v1Fetched++;
        ctx.log(`v1 받음 ${refOf(t)} — ${arxivId}v1 첫 쪽 ${got.page.length}자`);
        return { ok: true, page: got.page };
      };

      try {
        const skip = await unitSkipIds(ctx.db, JOB, deps.now(), { manual: ctx.manual, log: ctx.log });
        const targets = await selectTargets(ctx.db, size, skip);
        if (targets.length === 0) { // 판정과 실행 사이에 대상이 사라졌다(다른 경로가 읽음·억제) — 빈 회차
          ctx.log("첫 쪽 소속 읽기 — 대상 없음");
          return { status: "ok", unitCount: 0, counters: { ...tally, ...llm.counters() } };
        }
        ctx.log(`첫 쪽 소속 읽기 — ${targets.length}편(회차 상한 ${size})`);
        for (const t of targets) {
          if (ctx.shouldStop()) break; // 종료 신호 — 남은 논문은 다음 기동이 잇는다(적용한 읽기는 이미 씨앗 적용까지 마쳤다)
          const ref = refOf(t);
          const { listed, authorCount } = await loadAuthorList(ctx.db, t.id);
          const byPosition = new Map(listed.map((a) => [a.position, a]));
          const authorAt = (pos: number) => { const a = byPosition.get(pos); return a && !a.ambiguous ? a.authorId : null; };
          const current = readOf(t.printed);
          const expect: PrintedExpect = {
            authors: listed.map((a) => ({ position: a.position, authorId: a.authorId })), authorCount,
            ...(current ? { readAt: current.readAt } : {}),
          };

          // ── 최신판 읽기(③ 서 있는 기록 / ② 지금 읽기) 또는 ① 오늘의 길 ──
          let later: PrintedRead;
          /** ②에서 이번에 읽은 최신판 읽기(아직 안 적용) — v1이 안 되면 논문 당시로 적용해 둔다. ③이면 null. */
          let fresh: { value: ParsedPrinted; model: string; stamp: ReturnType<typeof stampFields> } | null = null;
          if (current) {
            if (versionNumberOf(current) == null || versionNumberOf(current)! < 2 || t.arxivId == null) {
              ctx.log(`건너뜀 ${ref}: v1으로 바꿔 끼울 판이 아니다(${current.version ?? "판 없음"})`); // 술어가 막는다 — 경합 방어
              continue;
            }
            later = current; // 다시 쓴 횟수(laterReused)는 v1 읽기를 적용했을 때 센다
          } else {
            const stamp = parseArxivStamp(t.firstPage);
            const r = await readPage(t, t.firstPage, listed, authorCount);
            if (r.kind === "limit") { stop = { kind: "limit", limit: r.limit }; break; }
            if (r.kind === "callFailed") { if (stop) break; continue; }
            if (r.kind === "unparsed") { await recordUnparsed(t, r.error); continue; }
            const fields = stampFields(stamp);
            if (!(stamp && stamp.version > 1 && t.arxivId != null)) { // ① 오늘의 길
              const paperTime = toPrintedRead(r.value, { source: "llm", model: r.model, readAt: deps.now(), ...fields });
              await applyPaperTime(t, r.value, { model: r.model, ...fields }, {
                expect, observations: paperObservations({ paperId: t.id, paperTime, later: null, authorAt }), v1: false,
              });
              continue;
            }
            fresh = { value: r.value, model: r.model, stamp: fields };
            later = toPrintedRead(r.value, { source: "llm", model: r.model, readAt: deps.now(), ...fields });
          }

          /** v1 없이 이 단위를 맺는다 — counted면 v1 실패 한 번. ②는 최신판 읽기를 논문 당시로 적용(v1Attempts 실어), ③은 기록에 센다. */
          const settleWithoutV1 = async (counted: boolean, error: string): Promise<void> => {
            if (fresh) {
              const attempts = counted ? 1 : 0;
              const gaveUp = attempts >= PRINTED_V1_MAX_ATTEMPTS;
              if (counted) countV1Failure(t, attempts, gaveUp, error, fresh.stamp.version);
              const note = gaveUp ? `v1 첫 쪽을 ${attempts}번 못 받아(읽어) ${fresh.stamp.version} 첫 쪽을 논문 당시로 둔다: ${error}` : undefined;
              await applyPaperTime(t, fresh.value, { model: fresh.model, ...fresh.stamp, v1Attempts: attempts, ...(note ? { note } : {}) }, {
                expect, observations: paperObservations({ paperId: t.id, paperTime: later, later: null, authorAt }), v1: false,
              });
              return;
            }
            if (!counted) return; // ③의 일시 장애 — 기록은 그대로(억제가 다음 시도를 미룬다)
            const n = await notePrintedV1Failure(ctx.db, t.id, { readAt: later.readAt, error });
            if (!n.recorded) {
              tally.stale++;
              ctx.log(`건너뜀 ${ref}: v1 실패(${error})이지만 그사이 읽기가 바뀌어 세지 않는다`);
              return;
            }
            countV1Failure(t, n.attempts, n.gaveUp, error, later.version ?? null);
          };

          // ── v1 쪽 받기·읽기 ──
          const page = await v1PageOf(t);
          if (!page.ok) {
            await settleWithoutV1(!page.transient, page.error);
            if (stop) break;
            continue;
          }
          const v1Stamp = parseArxivStamp(page.page);
          const r = await readPage(t, page.page, listed, authorCount);
          if (r.kind === "limit") {
            if (fresh) await settleWithoutV1(false, "한도"); // 받은 최신판 읽기는 버리지 않는다
            stop = { kind: "limit", limit: r.limit };
            break;
          }
          if (r.kind === "callFailed") {
            if (fresh) await settleWithoutV1(false, "호출 실패");
            if (stop) break;
            continue;
          }
          if (r.kind === "unparsed") { await settleWithoutV1(true, `v1 답 못 읽음: ${r.error}`); continue; }
          const v1Fields = { version: versionLabel(1), versionDate: v1Stamp?.date ?? null };
          const paperTime = toPrintedRead(r.value, { source: "llm", model: r.model, readAt: deps.now(), ...v1Fields });
          const applied = await applyPaperTime(t, r.value, {
            model: r.model, ...v1Fields,
            later: { version: later.version!, versionDate: later.versionDate ?? null, source: later.source, readAt: later.readAt, model: later.model },
          }, { expect, observations: paperObservations({ paperId: t.id, paperTime, later, authorAt }), v1: true });
          if (applied.status === "applied" && fresh == null) tally.laterReused++;
        }
      } catch (e) {
        stop = { kind: "error", error: formatRunError(e) };
        ctx.log(`실패 첫 쪽 소속 읽기: ${stop.error}`);
      }

      if (seeds.runs > 0) {
        ctx.log(`씨앗 적용 ${seeds.runs}회 — 새 표기 규칙 ${seeds.rule}·승격 대기 ${tally.aliasesPending} · 링크 ${seeds.links}`);
      }
      const counters = { ...tally, ...llm.counters() };
      ctx.log(`첫 쪽 소속 읽기 끝 — 읽음 ${tally.read}(소속 없음 ${tally.noInfo}·저자 목록 다름 ${tally.mismatch})`
        + `·저자 목록 바뀜 ${tally.stale}·읽기 실패 ${tally.failed}·호출 실패 ${tally.callFailed}`
        + (tally.v1Read + tally.v1Fetched + tally.v1Failed + tally.v1Deferred + tally.laterReused > 0
          ? ` · v1 읽음 ${tally.v1Read}·v1 받음 ${tally.v1Fetched}·v1 실패 ${tally.v1Failed}(포기 ${tally.v1GaveUp})·v1 미룸 ${tally.v1Deferred}`
            + `·최신판 재사용 ${tally.laterReused}·이후 소속 관찰 ${tally.laterObs}·지금 소속 관찰 ${tally.nowAtObs}`
          : ""));
      // stop은 콜백 안에서도 서므로 TS 흐름 분석이 null로 좁혀 둔 값을 다시 넓힌다.
      const halt = stop as typeof stop;
      if (halt?.kind === "limit") {
        return {
          status: "blocked", unitCount: calledPapers.size, counters, kinds: llm.kinds("blocked"),
          ...blockedFields(halt.limit),
        };
      }
      const answered = attempted - tally.callFailed;
      let status: RoundResult["status"] = "ok";
      let error: string | undefined;
      if (halt?.kind === "error") {
        status = "failed";
        error = halt.error;
      } else if (tally.callFailed + tally.v1Deferred > 0) {
        // 바깥 고장(공급자·arXiv) — 해낸 일이 있으면 partial, 답이 하나도 없었으면 failed.
        status = answered > 0 ? "partial" : "failed";
        error = halt?.kind === "calls" || halt?.kind === "fetch" ? halt.error : answered > 0 ? undefined : lastError;
      }
      if (seedError != null) { // 마지막 씨앗 적용이 실패로 끝났다 — 읽기는 남지만 링크가 아직 안 섰다
        if (status === "ok") status = "partial";
        error = error ? `${error} · 씨앗 적용 실패: ${seedError}` : `씨앗 적용 실패: ${seedError}`;
      }
      return {
        status, unitCount: calledPapers.size, counters, ...llm.stamp(), kinds: llm.kinds(kindOutcomeOf(status)), // 회차 하나가 한 단위 — 종류별 기록은 회차 단위로 센다
        ...(error === undefined ? {} : { error }),
        ...(lastError === undefined || lastError === error ? {} : { lastError }),
      };
    },
  };
}

export const affiliationsRunners: JobRunners = createAffiliationsRunners();
