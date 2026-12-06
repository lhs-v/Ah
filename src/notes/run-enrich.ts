/**
 * 절 보강(enrich) 한 종 — 상한 → 발췌 → 프롬프트 → LLM → 인입, 그리고 회차 합계.
 *
 * **왜 러너가 아니라 여기인가.** `scripts/note-run.ts`는 import하면 `main()`이 돌고 `callProvider`(공급자 모듈 경유)가
 * `execFileSync` 직결이라 테스트가 못 부른다. 그런데 이 배선에는 절 보강에서 제일 미묘한 판단이
 * 산다 — **상한을 걸 때 기준선(`baselinePaperIds`)도 함께 잘라야 한다.** 계산을 순수 함수로 두는 것만
 * 으로는 부족하다: 계산해 놓고 원본 `target`을 그대로 넘겨도 계산 쪽 테스트는 전부 초록이다.
 * 그래서 LLM 호출만 주입받고(`callLlm`) 나머지 배선을 여기 둔다 — 러너에는 `callProvider`(공급자 모듈 경유)를 넘기는
 * 한 줄과 로그만 남는다(claude-args.ts·src/jobs/scheduler.ts와 같은 관례).
 *
 * ## 상한 — 자를 때 기준선도 함께 자른다
 *
 * 프롬프트 빌더(`buildEnrichPrompt`)는 받은 것을 다 쓴다(그게 맞다). "이번 회차에 무엇을 보여줄지"는
 * 회차 정책이라 자를 곳은 호출자다(`collectEnrichExcerpts` 헤더가 같은 이유로 논문 집합 선택을
 * 호출자에게 남겼다). 실측(2026-08-05, 실DB): 후보 251종 중 최대 프롬프트 30584자
 * (`task/language-modeling` — 논문 58편). 그 크기가 문제가 아니라 **상한이 없는 것**이 문제다 —
 * 발췌는 논문 수에 선형이라 한 개념에 300편이 붙으면 15만 자가 된다. 기본 상한은 오늘의 최대보다
 * 커서 **오늘은 한 종도 자르지 않는다**(동작 변경 0, 순수한 꼬리 방어).
 *
 * `ingestEnrich`는 `target.baselinePaperIds`를 그 회차의 **기준선**(`reviewedPaperIds`)으로 저장하고,
 * 게이트(`enrich-targets.ts`)는 `현재 링크 − 기준선`을 새 논문으로 본다. 그래서 잘라 놓고 기준선에
 * 전량을 적으면 **LLM이 본 적 없는 논문이 "검토했다"로 남아 영영 다시 안 보인다.**
 *
 * ⚠ 기준선이 "이번에 보여준 것"만이 아니라 **합집합(이미 검토한 것 ∪ 보여준 것)**인 것이 수렴의
 * 열쇠다. 게이트의 기준선은 엔티티별 최신 이력 1건이라 **덮어쓰기**이므로, 보여준 것만 적으면 지난
 * 회차에 본 논문이 도로 "새 논문"이 되어 진동한다(전량 100편·상한 60이면 60↔40을 오가며 영원히
 * 후보로 남는다). 합집합이면 기준선이 단조 증가해 ⌈N/max⌉ 회차에 반드시 수렴하고, 상한에 안 걸리는
 * 보통 회차에서는 합집합 = 전량이라 기존 계약과 같다.
 *
 * 선별은 **새 논문 먼저**다(이번 회차를 촉발한 것이 그들이고, 앞에서부터 자르면 새 논문이 뒤쪽에
 * 몰린 엔티티가 새 근거를 한 편도 못 본 채 no_change를 답한다). 다만 **나열 순서는 코드포인트 정렬
 * 그대로** 둔다(선별 규칙 ≠ 나열 순서) — 프롬프트 순서와 이력 순서가 갈리면 안 된다.
 *
 * ## 상한 × 엔티티 단위 버전 조건 — 잘린 논문의 운명이 두 갈래다
 *
 * 위 수렴 논증은 **새 논문**에 대한 것이다. 이미 검토된 논문이 상한에 밀리면 기준선에 그대로 남아
 * 다음 회차에도 "새 논문"이 아니고, 따라서 **다시 보이지 않는다.** 특히 `ENRICH_PROMPT_VERSION`을 올려
 * 뽑힌 재검토(새 논문 0)에서는 기준선이 전량으로 굳어 그 엔티티가 게이트에서 빠지므로, 잘린 논문은
 * **새 프롬프트 버전으로는 영영 검토되지 않는다.**
 *
 * 모순은 아니다 — 게이트의 버전 조건은 논문별이 아니라 **엔티티별**이라("이 엔티티를 현행 버전이
 * 봤는가") 그 엔티티는 정의상 검토를 마친 것이고, 그 논문들은 구버전으로 이미 검토됐다. 논문별
 * 버전 추적으로 바꾸려면 이력 스키마가 달라져야 하고 그건 상한이 정할 일이 아니다. **대신 로그가
 * 이 차이를 말해야 한다** — 그래서 이월이 `deferredNew`/`deferredSeen` 두 칸이고 문장도 둘이다.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { benchmarks } from "@/db/schema";
import type { EnrichTarget } from "@/classify/enrich-targets";
import type { EntityKind, SectionKey } from "@/classify/entity-description";
import { ENRICH_ALLOWED_TOOLS, ENRICH_SECTION_KEYS, PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import { emptyOpenSectionKeys } from "@/classify/section-write";
import { collectEnrichExcerpts } from "@/classify/enrich-excerpts";
import { collectRelatedConcepts } from "@/classify/enrich-neighbors";
import { buildEnrichPrompt } from "./prompts";
import { enrichAnswerProblem, enrichOutputReadable, enrichUnanswered, ingestEnrich, type IngestEnrichResult } from "./ingest-enrich";
import { parseEnrichOutput } from "./types";

/**
 * 한 회차에 한 엔티티가 보여줄 논문 수의 상한. 80편 ≈ 발췌 32K자 + 절·CWC·지시문 ≈ 35K자(≈9k 토큰).
 * 실측 최대(58편)보다 크게 잡아 오늘의 프롬프트를 바꾸지 않으면서 코퍼스가 늘 때 선형 증가만 막는다.
 */
export const ENRICH_MAX_PAPERS = 80;

export type CappedEnrichTarget = {
  /**
   * 프롬프트·인입에 넘길 대상.
   *
   * `baselinePaperIds`는 여기서 실제로 줄어든다 — 게이트가 채운 값(현재 링크 전량)에서 "보여준
   * 새 논문 + 이미 검토된 전부"로. 이름이 `allPaperIds`("전량")이던 시절에는 이 덮어쓰기가 필드의
   * 뜻을 바꾸는 의미 변조였고(위험 대장 R11 — 상한 회차에 "전량"으로 읽는 새 소비처가 조용히
   * 틀린다), E-Task 1 개명이 그 자리를 닫았다: 이름이 말하는 "이 회차 이후 기록할 기준선"은
   * 상한 전후 어느 쪽 값에도 참이라, 컴파일러가 새 소비처에게 처음부터 맞는 뜻을 준다.
   */
  target: EnrichTarget;
  /** 이번 회차에 발췌를 뽑을 논문 = LLM이 실제로 보는 것. 코드포인트 정렬. */
  shownPaperIds: string[];
  /** 못 보여준 **새 논문** 수 — 기준선 밖이라 다음 회차에 다시 온다(헤더의 두 갈래). */
  deferredNew: number;
  /** 못 보여준 **이미 검토된 논문** 수 — 기준선 안이라 다시 오지 않는다. */
  deferredSeen: number;
};

export function capEnrichTarget(
  target: EnrichTarget,
  max: number = ENRICH_MAX_PAPERS,
): CappedEnrichTarget {
  const all = target.baselinePaperIds; // 상한 전이라 아직 링크 전량과 같다(EnrichTarget 필드 도크)
  if (all.length <= max) return { target, shownPaperIds: all, deferredNew: 0, deferredSeen: 0 };

  const isNew = new Set(target.newPaperIds);
  const shown = new Set<string>();
  for (const id of all) { if (shown.size >= max) break; if (isNew.has(id)) shown.add(id); }
  for (const id of all) { if (shown.size >= max) break; if (!isNew.has(id)) shown.add(id); }

  // 정렬은 입력(all)의 순서를 그대로 물려받는다 — filter는 순서를 보존한다.
  const shownPaperIds = all.filter((id) => shown.has(id));
  const baseline = all.filter((id) => shown.has(id) || !isNew.has(id));

  return {
    target: {
      ...target,
      baselinePaperIds: baseline,
      newPaperIds: shownPaperIds.filter((id) => isNew.has(id)),
    },
    shownPaperIds,
    deferredNew: target.newPaperIds.filter((id) => !shown.has(id)).length,
    deferredSeen: all.filter((id) => !shown.has(id) && !isNew.has(id)).length,
  };
}

/** 진행 로그 한 줄(순수). 이월 두 칸을 각각 다른 문장으로 말한다 — 근거는 헤더의 마지막 문단. */
export function enrichStartLine(
  target: { kind: string; slug: string },
  capped: Pick<CappedEnrichTarget, "shownPaperIds" | "deferredNew" | "deferredSeen">,
  excerptCount: number,
): string {
  const parts = [`Pass D: ${target.kind}/${target.slug} — 논문 ${capped.shownPaperIds.length}편·발췌 ${excerptCount}건`];
  if (capped.deferredNew > 0) parts.push(`상한으로 새 논문 ${capped.deferredNew}편은 다음 회차로`);
  if (capped.deferredSeen > 0)
    parts.push(`이미 검토된 ${capped.deferredSeen}편은 이번에 안 보임(현행 버전으로는 다시 검토되지 않는다)`);
  return parts.join(" · ");
}

/**
 * kind별 도구 정책 — 값(어느 종에 어떤 도구)은 kind 디스패치 테이블에 산다(entity-kind-tables.ts
 * ENRICH_ALLOWED_TOOLS — E-Task 1에서 삼항을 테이블로. 정책의 근거도 그쪽 항목 주석에).
 *
 * 이 함수가 남아 있는 이유: 러너의 callLlm 람다는 scripts/라 테스트가 못 닿는다 — "어느 종에 어떤
 * 도구"라는 **판단**은 테스트가 닿는 이 층의 이름 있는 자리로 두고, 람다에는 값을 그대로 callProvider(공급자
 * 모듈 경유)로 넘기는 통과만 남긴다(claude-args.ts·src/jobs/scheduler.ts와 같은 관례).
 */
export function enrichAllowedTools(kind: EntityKind): readonly string[] | undefined {
  return ENRICH_ALLOWED_TOOLS[kind];
}

/**
 * 이 벤치마크에게 links·hfId 웹 검색을 시킬 것인가 — **채울 것이 남았을 때만**(10-04). 인입은 비어 있을 때만 채우므로
 * (ingest-enrich.ts — 사람 확인을 거친 값을 나중 LLM 출력이 덮지 않는다) 둘 다 찬 벤치마크의 검색 결과는 버려진다: 실측으로
 * 활성 벤치마크 137종 전부가 links를 갖고 있었고, 벤치마크 보강 140회 중 101회가 "안 채움"이었다. links·hfId의 웹 확인은
 * 벤치마크 검증기(verify.benchmark)가 생성 시점에 이미 한다.
 *
 * 남았다 = links가 비었다 ∨ (hfId가 비었다 ∧ (찾아본 적 없다 ∨ 찾아본 지 `BENCH_HF_RECHECK_DAYS`일이 지났다)). "찾아봤다"는
 * `benchmarks.hf_checked_at`(10-05 — 인입이 찍는다: 채웠든·답에 없었든·다른 벤치마크가 선점해 포기했든)이다. 이 칸이 없던 동안
 * links만 찬 벤치마크(실DB 44종)는 보강 때마다 같은 검색을 되풀이했다. links가 빈 벤치마크는 표지와 무관하게 항상 검색한다.
 * 행이 없으면(선별 뒤 사라짐) true — 종전 동작 그대로 두고 인입이 판단한다.
 */
export function benchmarkNeedsLinkSearch(
  row: { links: unknown[] | null; hfId: string | null; hfCheckedAt: Date | null } | undefined, now: Date,
): boolean {
  if (row === undefined || row.links == null) return true;
  if (row.hfId != null) return false;
  return row.hfCheckedAt == null || now.getTime() - row.hfCheckedAt.getTime() >= BENCH_HF_RECHECK_DAYS * 86_400_000;
}

/**
 * hfId를 못 찾은 벤치마크를 다시 찾아보는 간격(일). "HF에 없다"는 영구한 사실이 아니다 — 데이터셋이 나중에 HF에 올라오거나, 선점
 * 충돌이 병합으로 풀릴 수 있다. 다만 그 변화는 달 단위라 180일(반년)에 한 번이면 충분하고, 재확인은 어차피 그 벤치마크가 보강에
 * 뽑힌 회차(새 논문·버전 상향)에만 얹힌다 — 이 간격만으로 호출이 생기지 않는다.
 */
export const BENCH_HF_RECHECK_DAYS = 180;

export type EnrichDeps = {
  /** `claude -p` 호출. 러너가 호출 종류(절 보강 — "concept-sections")·모델·effort를 이미 닫아 넘긴다(여기는 프롬프트만 안다).
   *  `allowedTools`(Task 5)는 runEnrich가 `enrichAllowedTools`로 판단해 넘긴다 — undefined면 도구 플래그
   *  없음(기존 호출과 동일). 러너 람다는 이 값을 호출기(trackLlm — 종류를 붙여 callLlm으로)에 그대로 통과시키기만 한다. */
  // 잡 러너(src/jobs/runners/enrich.ts)의 CallLlm은 비동기다(LlmReply) — 동기 stub(기존 테스트)도 await로 그대로 산다.
  callLlm: (prompt: string, allowedTools?: readonly string[]) => string | Promise<string>;
  /** 어려우면 큰 모델로 다시(2026-11-26) — 잡 정책에 다시 물을 칸이 있을 때만 러너가 넘긴다(trackLlm callStrong). 못 읽은 답·한국어가 아닌
   *  절(enrichAnswerProblem)이면 같은 프롬프트·도구로 한 번 더 묻는다. 없으면 종전처럼 한 번. */
  callStrong?: (prompt: string, allowedTools?: readonly string[]) => Promise<string>;
  /** 진행 로그. LLM 호출 **전에** 찍는다 — 회차가 길어 어느 종에서 멈췄는지 보여야 한다. */
  log?: (msg: string) => void;
  /** 프롬프트 크기 상한(논문 수). 테스트가 작은 값으로 상한 경로를 태운다. */
  maxPapers?: number;
  /** 지금(테스트 주입) — 벤치마크 hfId 재확인 간격의 기준 시각. */
  now?: () => Date;
};

/**
 * runEnrich의 결과 — 인입 결과 + 빈 칸을 비운 채 끝난 칸(2026-12-02). `unanswered`가 비어 있지 않으면 **아무것도 기록하지 않았다**
 * (절·이력·기준선 0 — 일곱 칸은 0, benchmark null): 처음 쓰는 칸에 본문도 not_found도 없는 답은 못 읽은 답이라 검토 끝으로 남기지 않는다
 * (프로필 회차와 한 규칙 — section-write.ts unansweredEmptyKeys). 러너가 그 종을 잠시 건너뛰고(단위 억제) 다음에 다시 묻는다.
 */
export type RunEnrichResult = IngestEnrichResult & {
  unanswered: SectionKey[];
  /**
   * 마지막으로 쓴 답을 파서가 못 읽었다(JSON 고장 등 — 알아본 칸이 하나도 없다: enrichOutputReadable false). 큰 모델로 다시 물었으면 그 뒤에도 못 읽은 것이다 — 읽힌 답이 하나라도 있으면 그 답이 마지막이다.
   * 종류별 기록의 못 읽은 답(kind-tally.ts unreadable)이 이 값을 센다. 못 읽은 답은 처음 쓰는 칸이 있는 개념에서는 칸을 비운 답(unanswered)으로도, 글이 다 찬 개념에서는 전 절 unparsed로도
   * 나온다 — 읽힌 채 칸을 비운 답(no_change)이나 일부 절만 틀린 답(언어 문턱 포함)은 아니다.
   */
  unreadable: boolean;
};

/**
 * ⚠ `capEnrichTarget`이 돌려준 `target`·`shownPaperIds`를 **그대로** 넷 다에 넘겨야 한다(발췌·
 * 후보(collectRelatedConcepts)·프롬프트·인입). 하나라도 원본으로 되돌리면 그 회차는 조용히 틀린다:
 * 발췌·후보·프롬프트는 안 보여주기로 한 논문을 싣고(상한이 무의미), 인입은 기준선에 전량을 적어
 * LLM이 본 적 없는 논문을 "검토됨"으로 굳힌다.
 */
export async function runEnrich(db: Db, target: EnrichTarget, deps: EnrichDeps): Promise<RunEnrichResult> {
  const capped = capEnrichTarget(target, deps.maxPapers ?? ENRICH_MAX_PAPERS);
  const excerpts = await collectEnrichExcerpts(db, capped.target, capped.shownPaperIds);
  // related 후보도 **보여준 논문 집합**에서만 모은다(발췌와 같은 집합) — 상한에 걸려 LLM이 못 본
  // 논문에서 길어 온 개념을 "같은 논문에 함께 나온다"고 말하면 프롬프트가 거짓말을 한다.
  const related = await collectRelatedConcepts(db, capped.target, capped.shownPaperIds);
  deps.log?.(enrichStartLine(target, capped, excerpts.length));
  // 벤치마크의 links·hfId 웹 검색은 채울 것이 남았을 때만(benchmarkNeedsLinkSearch) — 아니면 그 지시 문단과 도구 없이 절만 묻는다.
  // 프롬프트(지시·스키마)와 도구는 같은 불리언을 본다: 한쪽만 빠지면 "검색하라는데 도구가 없다" 또는 "도구는 있는데 묻지 않는다"가 된다.
  const isBenchmark = capped.target.kind === "benchmark";
  const now = deps.now?.() ?? new Date();
  const linkSearch = isBenchmark && benchmarkNeedsLinkSearch(
    (await db.select({ links: benchmarks.links, hfId: benchmarks.hfId, hfCheckedAt: benchmarks.hfCheckedAt })
      .from(benchmarks).where(eq(benchmarks.id, capped.target.id)).limit(1))[0],
    now,
  );
  const prompt = buildEnrichPrompt({ target: capped.target, excerpts, related, benchmarkLinkSearch: linkSearch });
  const tools = isBenchmark && !linkSearch ? undefined : enrichAllowedTools(capped.target.kind);
  // 처음 쓰는 칸(빈 열린 절) — 프롬프트가 본문 | not_found로 물은 칸이다(buildEnrichPrompt와 같은 판정 section-write.ts emptyOpenSectionKeys).
  const emptyKeys = emptyOpenSectionKeys(capped.target.sections, PROMPT_SECTION_KEYS[capped.target.kind]);
  let raw = await deps.callLlm(prompt, tools);
  // 어려우면 큰 모델로 다시(2026-11-26) — 못 읽은 답·한국어가 아닌 절·빈 칸을 비운 답(2026-12-02)이면 큰 모델로 한 번 더.
  // 큰 모델의 답도 못 읽으면 앞 답(인입이 절마다 가른다).
  const problem = deps.callStrong ? enrichAnswerProblem(raw, capped.target.kind, emptyKeys) : null;
  if (problem != null && deps.callStrong) {
    deps.log?.(`큰 모델로 다시 ${target.kind}/${target.slug} — ${problem}`);
    const again = await deps.callStrong(prompt, tools);
    if (enrichOutputReadable(parseEnrichOutput(again, capped.target.kind), capped.target.kind)) raw = again;
  }
  // 마지막으로 쓰는 답을 파서가 못 읽었나(RunEnrichResult.unreadable) — 아래 두 갈래(빈 칸을 비운 답 · 인입) 어느 쪽으로 나가도 같은 사실이다.
  const unreadable = !enrichOutputReadable(parseEnrichOutput(raw, capped.target.kind), capped.target.kind);
  // 빈 칸을 비운 답은 기록하지 않는다(2026-12-02 — RunEnrichResult 도크). 기준선이 전진하지 않아 다음 선별에 그대로 남는다.
  const unanswered = enrichUnanswered(raw, capped.target.kind, emptyKeys);
  if (unanswered.length > 0) {
    return { created: 0, updated: 0, noChange: 0, notFound: 0, unparsed: 0, identical: 0, skippedLocked: 0, benchmark: null, unanswered, unreadable };
  }
  // 검색을 시킨 회차만 "hfId를 찾아봤다"를 찍는다(ingestEnrich opts.linkSearched) — 다음 보강이 같은 검색을 되풀이하지 않게.
  const result = await ingestEnrich(db, capped.target, raw, { linkSearched: linkSearch, now });
  // 묻지 않은 회차는 links·hfId 결과 칸을 비운다 — 완료 로그(enrichDoneLine)가 "안 채움"(찾아봤는데 못 채움)으로 읽히지 않게.
  return { ...(isBenchmark && !linkSearch ? { ...result, benchmark: null } : result), unanswered: [], unreadable };
}

/**
 * 회차 합계 — `job_runs.summary`에 그대로 실린다(키 이름이 계약이라 `NoteRunSummary`가 잡는다).
 *
 * `ingestEnrich`의 일곱 칸을 **합치지 않는 것**이 여기의 규율이다. 특히 `dUnparsed`(형식 고장)와
 * `dIdentical`(설계 §9 경보 — "매번 뭐라도 쓴다")은 뜻이 정반대라 한 숫자로 뭉개면 전면 고장이
 * "거절 100%"라는 건강한 숫자로 읽힌다. 실패도 논문(`failed`)과 단위가 달라 따로 센다.
 */
export type EnrichTally = {
  targetsD: number;
  doneD: number;
  failedD: number;
  dCreated: number;
  dUpdated: number;
  dNoChange: number;
  /** 찾을 수 없음(2026-12-02) — 빈 칸에 쓸 자료를 찾지 못했다는 답(절 단위 · 이력 not_found). */
  dNotFound: number;
  dUnparsed: number;
  dIdentical: number;
  dSkippedLocked: number;
  /** 빈 칸을 비운 답(2026-12-02 — 종 단위 · RunEnrichResult): 큰 모델로 다시 물어도 처음 쓰는 칸에 본문도 not_found도 없어 **기록하지 않은** 종.
   *  검증 잡의 vUnparsed와 같은 자리다 — 판정 없음 ≠ 실패라 회차는 ok, 러너가 그 종을 잠시 건너뛴다(단위 억제). doneD에 들지 않는다. */
  dUnanswered: number;
  /**
   * 일곱 칸의 합이 절 개수와 어긋난 종수 = 인입이 절을 조용히 흘렸다는 뜻. 지금은 도달 불가지만
   * (인입이 절마다 정확히 한 칸을 올린다) 크로스모듈 계약의 값싼 감시로 둔다.
   */
  dSectionSumMismatch: number;
};

export function emptyEnrichTally(targetsD: number): EnrichTally {
  return {
    targetsD, doneD: 0, failedD: 0,
    dCreated: 0, dUpdated: 0, dNoChange: 0, dNotFound: 0, dUnparsed: 0, dIdentical: 0, dSkippedLocked: 0, dUnanswered: 0,
    dSectionSumMismatch: 0,
  };
}

/**
 * 한 종의 결과를 합계에 더한다. 정합 검사도 여기서 한다 — 개별 결과와 회차 총계를 **함께 보는
 * 유일한 자리**이고, 러너에 두면(테스트가 못 닿는 파일이다) 검사를 지워도 아무도 모른다.
 */
export function addEnrichResult(t: EnrichTally, r: IngestEnrichResult): EnrichTally {
  const sum = r.created + r.updated + r.noChange + r.notFound + r.unparsed + r.identical + r.skippedLocked;
  return {
    ...t,
    doneD: t.doneD + 1,
    dCreated: t.dCreated + r.created,
    dUpdated: t.dUpdated + r.updated,
    dNoChange: t.dNoChange + r.noChange,
    dNotFound: t.dNotFound + r.notFound,
    dUnparsed: t.dUnparsed + r.unparsed,
    dIdentical: t.dIdentical + r.identical,
    dSkippedLocked: t.dSkippedLocked + r.skippedLocked,
    // 일곱 칸의 합 = **넘긴 절의 개수**(절 보강은 ENRICH_SECTION_KEYS 전량을 넘긴다 — ingest-enrich.ts). notFound는 빈 칸의 답(2026-12-02 —
    // 처음 쓰는 칸은 본문 | not_found)이라 이력에 not_found로 남고 합에 든다.
    dSectionSumMismatch: t.dSectionSumMismatch + (sum === ENRICH_SECTION_KEYS.length ? 0 : 1),
  };
}

/** 한 종이 빈 칸을 비운 답으로 끝났다(기록하지 않음 — RunEnrichResult). doneD가 아니다(검토가 끝나지 않았다). */
export function addEnrichUnanswered(t: EnrichTally): EnrichTally {
  return { ...t, dUnanswered: t.dUnanswered + 1 };
}

/** 한 종이 예외로 끝났다(개념 단위 격리 — 다음 종으로). */
export function addEnrichFailure(t: EnrichTally): EnrichTally {
  return { ...t, failedD: t.failedD + 1 };
}

/** 한 종의 결과 로그 — 일곱 칸을 그대로 노출한다(합치면 인입이 칸을 가른 일이 무효가 된다 · 찾을 수 없음은 2026-12-02).
 *  benchmark면 links·hfId 결과도 잇는다 — 이 필드는 EnrichTally(= job_runs.summary 계약)에 안 올라가므로
 *  (IngestEnrichResult 도크) 이 한 줄이 운영자가 채움·충돌을 보는 유일한 창이다. */
export function enrichDoneLine(target: { kind: string; slug: string }, r: IngestEnrichResult): string {
  const base = `완료(Pass D) ${target.kind}/${target.slug} — 생성 ${r.created}·갱신 ${r.updated}`
    + `·no_change ${r.noChange}·찾을 수 없음 ${r.notFound}·동일 ${r.identical}·파싱실패 ${r.unparsed}·잠김 ${r.skippedLocked}`;
  if (r.benchmark == null) return base;
  const hf = r.benchmark.hfIdConflict
    ? "hfId 충돌로 포기" // 다른 벤치마크가 선점 — 인입은 살았고 이 필드만 비었다(ingest-enrich.ts)
    : `hfId ${r.benchmark.hfIdFilled ? "채움" : "안 채움"}`;
  return `${base}·links ${r.benchmark.linksFilled ? "채움" : "안 채움"}·${hf}`;
}
