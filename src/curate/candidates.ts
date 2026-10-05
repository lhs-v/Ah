// 큐레이션 후보 선별 — LLM 앞의 **규칙 층**(스펙 §3.1). 개념 367개를 통째로 프롬프트에 넣지 않고
// "정리할 이유가 있는" 것만 골라 세 묶음으로 낸다:
//   (a) fresh  = 아직 **한 번도 카드에 안 실린** 개념(`curated_at is null`) — 자동 승인이 만든 것들이라 제일 거칠다
//   (b) recheck = 다시 볼 개념: 이미 실린 적 있고 **아직 개별로 안 봤거나 그 뒤 본문이 바뀐** 것 — 논문 편수와 무관하다
//                (`curated_text_hash` — 아래 "변화가 있을 때만"·"편수가 아니라 변화"). 구 이름 single(논문 1편짜리 개념).
//   (c) pairs  = 임베딩이 가까운 쌍 — 규칙 dedup(이름 토큰)이 못 잡는 "다른 이름 같은 개념"
// 후보 0이면 호출도 0이다(§3.1 마지막 줄) — 그 판정은 호출자(T7 runCurate)가 이 결과의 합으로 한다.
//
// ── 굶김 방지(2026-09-21 사용자 결정) — 이 모듈이 두 번 고쳐진 이유 ──
// 첫 회차 실측(09-20)이 두 굶김을 한꺼번에 드러냈다. ① 상한 30이 **합산**이라 쌍 4 + 단일 26으로
// 꽉 찼고, 그 쌍 넷은 "다른 개념"으로 판정돼 원장에 아무것도 남지 않아 **매주 같은 자리를 다시
// 먹는다**(쌍이 30을 넘기는 날 새 개념·단일은 영영 못 들어온다). ② fresh가 "지난 ok 회차 이후
// 생성"이라, 그 주에 상한에 밀려 카드에 못 실린 새 개념은 다음 주엔 fresh가 아니게 되어 큐레이션에서
// **사라진다**. 그래서 둘 다 좌표를 바꿨다:
//   · 상한은 **묶음당** 30(`CURATE_BATCH_MAX`, 이름 유지·뜻 변경) — 호출도 묶음마다 하나씩 나간다.
//   · fresh의 기준은 생성 시각이 아니라 **노출 여부**(`methods.curated_at`) — 실릴 때까지 줄에 남는다.
//   · 단일 묶음(구 single — 지금의 recheck)의 정렬은 **가장 오래 안 보인 것부터**(`curated_at asc`) — 회차마다 같은
//     앞줄(slug 오름차순)을 다시 보여 주던 구 정렬이 뒤쪽 개념을 영영 굶겼다.
//   · 쌍은 `curate_pair_verdicts`의 distinct 기억을 **두 해시가 그대로일 때만** 믿고 제외한다(0050).
//
// ── 밀림 방지(2026-10-04) — fresh 묶음 수를 백로그에서 계산한다 ──
// fresh가 실릴 때까지 줄에 남게 한 뒤에도 회차당 fresh **한 장(30종)**·주기 7일이라, 백로그 269종(10-04 실측)이 주기만으로는
// 9주가 걸렸고 그 사이 새 개념이 계속 생겼다. 고정 "회차당 1장"을 대상 수에서 계산한다(`freshBatchesFor` —
// src/jobs/coverage.ts roundSizeFor와 같은 생각: 고정 숫자 대신 대상 ÷ 목표). 한 장의 크기 30은 프롬프트 크기 제약이라 그대로다.
//
// ── 규모와 무관하게 5회차(5주)에 한 바퀴(2026-10-05 사용자 결정) ──
// 10-04의 식은 장 수를 회차 호출 상한 6으로 잘라, 백로그가 커질수록 소진 회차 수가 늘었다(269종 4회차, 1,000종이면 더). 상한을 풀고
// "남은 것의 1/N"만 실으면 이번엔 등비수열이라 끝나지 않는다. 그래서 몫을 **개념의 나이**에서 계산한다: 개념마다
// "기한(생성 + 35일)까지 남은 회차 수" r(5→1)을 구해 1/r씩 싣는다 — 한꺼번에 생긴 백로그는 1/5 · 남은 것의 1/4 · 1/3 · 1/2 · 전부로
// 정확히 다섯 회차에 끝나고, 기억할 상태가 없다(`methods.created_at`만 본다 — 회차가 밀리거나 주기가 바뀌어도 기한은 그대로다).
//
// ── 이미 본 개념은 변화가 있을 때만 다시 싣는다(2026-10-05 감사 결론: 답이 바뀔 수 없으면 다시 묻지 않는다) ──
// 종전 단일 묶음(single)은 "논문 1편 ∧ 이미 실림"을 `curated_at asc`로 30종씩 돌려, 변한 것이 없어도 같은 개념을 매주 다시 물었다(fresh
// 백로그가 소화되면 약 200종이 영원히 회전). 그렇다고 그 묶음을 없애면 네 구멍이 생긴다: ① 쌍 카드로만 실린 개념(쌍 도장도 `curated_at`을
// 찍어 fresh가 아니게 되는데, 쌍 카드는 "이 둘이 같은가"만 묻는다) ② 보강이 본문을 다시 쓴 개념 ③ 임베딩이 없어 쌍에 못 드는 개념
// ④ 이 기록이 생기기 전에 실린 개념. 그래서 **개별 카드(fresh·recheck)로 실렸을 때의 본문 지문**을 `methods.curated_text_hash`에 기억하고,
// 그것이 없거나(null) 지금 지문과 다를 때만 싣는다. 지문 = `method_embeddings.text_hash`(쌍 기억과 같은 좌표), 임베딩 행이 없으면
// `NO_TEXT_HASH`("") — 그래서 임베딩 없는 개념도 한 번 서고 조용해지며, 나중에 임베딩이 생기면("" → 값) 한 번 더 선다.
// 도장은 runCurate가 **후보를 고를 때 읽은 지문**(`CandidateConcept.textHash`)으로 찍는다 — 쌍 도장은 이 칸을 건드리지 않는다.
//
// ── 다시 보는 계기는 편수가 아니라 변화(2026-10-05 레퍼런스 조사 — 사용자 결정) ──
// 위 묶음은 처음에 "논문 1편"이라는 조건을 그대로 물려받았다. 레퍼런스 조사(LLM wiki·GraphRAG·Graphiti·Mem0·위키백과)의 결론은
// "다시 보는 계기는 근거 수가 아니라 내용의 변화"였다 — 그래서 편수 조건을 뺐고, 이름도 single에서 **recheck**(다시 볼 개념)로 바꿨다.
// 이것으로 남은 구멍 둘도 닫힌다: 논문 0편·2편 이상인 개념이 쌍 카드로만 실리면 개별 판정을 영영 못 받던 것.
// 편수가 풀리면서 한 장(30종)으로는 모자라게 됐다(처음 적용 때 이미 본 개념 약 98종이 한꺼번에 선다). fresh처럼 **30종씩 여러 장**을
// 순서대로 호출하고, 안전판은 `CURATE_RECHECK_MAX_BATCHES`장 — 넘친 것은 다음 회차로 간다(가장 오래 안 본 순이라 굶지 않는다).
import { cmpStr } from "@/lib/cmp";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { curatePairVerdicts, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";
import { cosine } from "./embed";

/** 쌍 후보의 코사인 문턱(스펙 §3.1). 이 값 **이상**이면 후보다(경계 포함). */
export const CURATE_PAIR_MIN_SIM = 0.86;
/** **묶음 하나**가 프롬프트에 싣는 후보 상한(구 합산 상한 — 위 머리주석의 굶김 ①). */
export const CURATE_BATCH_MAX = 30;
/**
 * 새 개념이 생긴 뒤 처음 카드에 실리기까지의 **목표 최대 나이**(일)와 그 안에 나눠 싣는 회차 수 — 사용자 결정(10-05) "규모에 상관없이
 * 약 5회차(주기 7일이면 5주)에 한 바퀴". 한 걸음(35 ÷ 5 = 7일)이 curate 잡의 기본 주기와 같다. 주기를 바꿔도 기한(35일)은 그대로다 —
 * 주기가 길면 회차당 몫이 커지고(남은 회차 수가 빨리 준다), 짧으면 같은 몫을 더 자주 실어 일찍 끝난다.
 */
export const CURATE_FRESH_TARGET_DAYS = 35;
export const CURATE_FRESH_TARGET_ROUNDS = 5;
/**
 * 이 장 수 이하의 백로그는 나누지 않고 그 회차에 전부 싣는다 — 평소 한 주에 생기는 새 개념 수십 종을 다섯 주에 걸쳐 볼 이유가 없다
 * (나눠 봐야 회차마다 한 장이라 호출 수는 같고 기다림만 는다).
 */
export const CURATE_FRESH_ALL_AT_ONCE_BATCHES = 2;
/**
 * 회차당 fresh 장 수의 **안전판**(배선 고장 방어 — 평소에는 닿지 않는다). 40장 = 1,200종을 한 회차에 싣는다는 것은 한꺼번에 생긴 백로그가
 * 6,000종이거나(서재 전체 개념의 여러 배) `curated_at` 도장이 안 찍히고 있다는 뜻이다. 닿으면 그 회차는 40장만 싣고 로그 한 줄을 남긴다
 * (runCurate — 나머지는 요약의 "안 본 개념 남음"으로 보인다). 장 한 장이 후보 30장짜리 LLM 호출 하나라 회차 길이가 장 수에 비례한다.
 */
export const CURATE_FRESH_MAX_BATCHES = 40;
/**
 * 회차당 "다시 볼 개념"(recheck) 장 수의 **안전판**. 평소 다시 볼 개념은 그 주에 본문이 바뀐 것과 쌍 카드로만 실린 것뿐이라 한두 장이다.
 * 10장 = 300종에 닿는 것은 전체 점검이 필요해진 때다 — 보강 프롬프트 버전이 올라 전 개념의 본문이 다시 쓰이면 이미 본 개념 전부가
 * 한 번씩 다시 선다. 그 점검은 급하지 않아(이미 한 번 본 개념들이다) 여러 회차에 나뉘어도 된다 — fresh의 40장보다 작게 둔 이유다.
 * 닿으면 그 회차는 10장만 싣고 로그 한 줄을 남기며(runCurate), 넘친 것은 다음 회차 앞줄에 선다(`curated_at asc` — 실린 것은 도장이 새로
 * 찍혀 뒤로 가고 조용해지므로 굶지 않는다).
 */
export const CURATE_RECHECK_MAX_BATCHES = 10;

const DAY_MS = 86_400_000;

/**
 * 이번 회차의 fresh 묶음 수(머리주석 "규모와 무관하게 5회차에 한 바퀴"). 입력은 fresh 개념들의 생성 시각(순서 무관)과 지금.
 *   · 백로그가 `CURATE_FRESH_ALL_AT_ONCE_BATCHES`장 이하면 전부.
 *   · 그보다 크면 개념마다 기한까지 남은 회차 수 r = ⌈(35일 − 나이) ÷ 7일⌉(1~5)을 구해 몫 Σ 1/r 을 장 단위로 올림한다
 *     (기한이 지난 개념은 r = 1 — 전부 싣는다. 싣는 순서가 오래된 것부터라 r = 1인 개념은 반드시 이 회차에 든다).
 *   · 안전판 `CURATE_FRESH_MAX_BATCHES`에 닿으면 `capped`.
 * fresh가 없으면 0장.
 */
export function freshBatchesFor(createdAts: readonly Date[], now: Date): { batches: number; capped: boolean } {
  if (createdAts.length === 0) return { batches: 0, capped: false };
  const all = Math.ceil(createdAts.length / CURATE_BATCH_MAX);
  let wanted = all;
  if (all > CURATE_FRESH_ALL_AT_ONCE_BATCHES) {
    const stepMs = (CURATE_FRESH_TARGET_DAYS / CURATE_FRESH_TARGET_ROUNDS) * DAY_MS;
    let share = 0;
    for (const at of createdAts) {
      const leftMs = CURATE_FRESH_TARGET_DAYS * DAY_MS - (now.getTime() - at.getTime());
      share += 1 / Math.min(CURATE_FRESH_TARGET_ROUNDS, Math.max(1, Math.ceil(leftMs / stepMs)));
    }
    // 부동소수 합의 꼬리(1/3·1/5의 합이 정수 장 경계를 살짝 넘는 경우)가 장을 하나 더 만들지 않게 반올림 뒤 올림한다.
    wanted = Math.min(all, Math.max(1, Math.ceil(Math.round(share * 1e6) / 1e6 / CURATE_BATCH_MAX)));
  }
  return wanted > CURATE_FRESH_MAX_BATCHES
    ? { batches: CURATE_FRESH_MAX_BATCHES, capped: true }
    : { batches: wanted, capped: false };
}

/** 회차를 굴려 보는 걸음 상한(안전판) — 안전판 40장에 걸린 거대한 백로그도 이 안에 끝나지 않으면 "그 이상"으로 답한다. */
const FRESH_CYCLE_MAX_ROUNDS = 200;

/**
 * 지금의 fresh 백로그가 **몇 회차에 다 실리는가** — `freshBatchesFor`를 주기(intervalDays)마다 실제로 굴려 센다(오래된 것부터 실린다 —
 * collectCandidates의 정렬). 운영 화면의 "한 바퀴" 줄이 읽는다(src/jobs/view.ts) — 회차 선별과 **같은 함수**라 화면과 실제가 갈리지 않는다.
 * batches = 지금 회차를 돌리면 싣는 장 수, rounds = 다 실릴 때까지의 회차 수(새 개념 유입은 모른다 — 지금 있는 것만). fresh가 없으면 둘 다 0.
 * 쌍 카드에 선 개념의 회차 내 배제(collectCandidates)는 반영하지 않는다 — 그 개념은 쌍 호출로 이미 실린 것이라 수가 줄 뿐이다.
 */
export function freshCyclePlan(
  createdAts: readonly Date[], now: Date, intervalDays: number,
): { batches: number; rounds: number; capped: boolean } {
  let left = [...createdAts].sort((a, b) => a.getTime() - b.getTime());
  const batches = freshBatchesFor(left, now).batches;
  let rounds = 0;
  while (left.length > 0 && rounds < FRESH_CYCLE_MAX_ROUNDS) {
    const at = new Date(now.getTime() + rounds * intervalDays * DAY_MS);
    left = left.slice(freshBatchesFor(left, at).batches * CURATE_BATCH_MAX);
    rounds++;
  }
  return { batches, rounds, capped: left.length > 0 };
}

/** fresh 백로그 개념들의 생성 시각 — 한 칸짜리 읽기 한 번(운영 화면의 "한 바퀴" 줄 재료 — freshCyclePlan). */
export async function loadFreshCreatedAts(db: Db): Promise<Date[]> {
  const rows = await db.select({ at: methods.createdAt }).from(methods)
    .where(and(eq(methods.status, "active"), isNull(methods.curatedAt)));
  return rows.map((r) => r.at);
}

/** 아직 한 번도 카드에 안 실린 활성 개념 수(fresh 백로그) — 회차 요약의 "안 본 개념 남음" 재료(src/curate/run.ts). */
export async function countFreshBacklog(db: Db): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(methods)
    .where(and(eq(methods.status, "active"), isNull(methods.curatedAt)));
  return n;
}

/**
 * 지금 "다시 볼 개념" 수 — 활성 ∧ 이미 실림 ∧ (개별 기록 없음 ∨ 개별로 본 지문 ≠ 지금 지문). 운영 화면 "소요" 줄의 재료(src/jobs/view.ts).
 * collectCandidates의 recheck 조건과 **같은 식**을 SQL 한 방으로 센다(`is distinct from`이 null = 개별 기록 없음까지 한 번에 가른다,
 * 임베딩 행이 없으면 `NO_TEXT_HASH`). 다른 점 하나: 그 회차 쌍 카드에 서느라 빠지는 개념은 모른다(쌍 계산은 임베딩 전수 비교라 화면이
 * 치를 값이 아니다) — 그 개념들은 다음 회차에 서므로 "다시 볼 개념" 수로는 맞다.
 */
export async function countRecheckBacklog(db: Db): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(methods)
    .leftJoin(methodEmbeddings, eq(methodEmbeddings.methodId, methods.id))
    .where(and(
      eq(methods.status, "active"),
      isNotNull(methods.curatedAt),
      sql`${methods.curatedTextHash} is distinct from coalesce(${methodEmbeddings.textHash}, ${NO_TEXT_HASH})`,
    ));
  return n;
}
/**
 * 후보 카드 하나에 싣는 근거 논문 수 상한(코디네이터 판정 R3).
 * 프롬프트가 split 제안의 `paperIds`를 지어내지 않으려면 실제 링크 논문을 보여줘야 하는데, 링크가
 * 수십 편인 개념까지 전부 실으면 후보 30장 프롬프트가 폭발한다. 10편이면 "이 개념이 두 갈래로
 * 갈리는가"를 보기에 충분하고, 전체 규모는 `paperCount`가 따로 말해 준다.
 */
export const CURATE_PAPERS_PER_CANDIDATE = 10;
/**
 * 임베딩 행이 없는 개념의 본문 지문 — "지문 없음"을 값으로 적는다(머리주석 "변화가 있을 때만"). `curated_text_hash`의 null("아직 개별
 * 기록 없음")과 **다른 사실**이다: 이 값으로 도장이 찍힌 개념은 "임베딩 없이 개별로 봤다"이고, 임베딩이 생기면 지문이 달라져 한 번 더 선다.
 * sha256 hex(`method_embeddings.text_hash`)는 빈 문자열이 될 수 없어 실제 지문과 겹치지 않는다.
 */
export const NO_TEXT_HASH = "";

export type CandidateConcept = {
  id: string;
  slug: string;
  name: string;
  origin: string;
  paperCount: number;
  definition: string | null;
  /** 근거 논문(최신순 ≤ CURATE_PAPERS_PER_CANDIDATE) — T5 split 제안의 paperIds가 여기서만 나온다. */
  papers: { id: string; title: string | null }[];
  /** 후보를 고를 때 읽은 본문 지문(`method_embeddings.text_hash`, 없으면 `NO_TEXT_HASH`) — 프롬프트에는 안 실린다. runCurate가 개별 카드
   *  도장(`methods.curated_text_hash`)에 **이 값 그대로** 적는다: 도장 시점에 다시 읽으면 그 사이 재임베딩된 본문을 "본 것"으로 적게 된다. */
  textHash: string;
};

export type CurateCandidates = {
  /** collectCandidates의 반환에서는 **여러 장 분량**일 수 있다(≤ freshBatchesFor × CURATE_BATCH_MAX) — 호출 한 장으로 자르는 것은
   *  runCurate다. 프롬프트에 넘기는 묶음에서는 한 장(≤ CURATE_BATCH_MAX). */
  fresh: CandidateConcept[];
  /** 다시 볼 개념(구 single). fresh와 같이 collectCandidates의 반환에서는 **여러 장 분량**일 수 있고
   *  (≤ CURATE_RECHECK_MAX_BATCHES × CURATE_BATCH_MAX), 호출 한 장으로 자르는 것은 runCurate다. */
  recheck: CandidateConcept[];
  pairs: { a: CandidateConcept; b: CandidateConcept; sim: number }[];
  /** fresh 장 수가 안전판(`CURATE_FRESH_MAX_BATCHES`)에 잘렸을 때만 실린다 — runCurate가 로그 한 줄로 남긴다. */
  freshCapped?: true;
  /** 다시 볼 개념이 안전판(`CURATE_RECHECK_MAX_BATCHES`)에 잘렸을 때만 실린다 — 값은 이번 회차에 못 실어 **다음 회차로 넘긴 수**. */
  recheckDeferred?: number;
};

/**
 * 쌍 판정 원장의 키 방향 — **id 문자열 순서**다(a_id < b_id). 후보 표기 순서(slug)와 일부러 다르고,
 * 그 이유는 schema.ts `curatePairVerdicts` 도크에 있다(slug는 개명으로 바뀐다). 읽는 쪽(여기)과
 * 쓰는 쪽(T7 runCurate)이 같은 함수를 쓴다 — 방향이 갈리면 기억한 쌍을 못 찾아 제외가 조용히 죽는다.
 */
export function pairVerdictKey(idA: string, idB: string): [string, string] {
  return idA < idB ? [idA, idB] : [idB, idA];
}

/**
 * 활성 개념에서 세 갈래 후보를 뽑는다 — 쌍은 한 장(`CURATE_BATCH_MAX`), fresh는 백로그 크기에 따라 여러 장 분량
 * (`freshBatchesFor` — 머리주석 "밀림 방지"), recheck는 있는 만큼(안전판 `CURATE_RECHECK_MAX_BATCHES`장)이고, 장으로 나누는 것은
 * 호출자(runCurate)다.
 *
 * `model` = **지금 쓰는 임베딩 모델 이름**. 이 값과 다른 모델로 만들어진 `method_embeddings` 행은
 * 쌍 비교에서 뺀다(schema.ts `methodEmbeddings.model` 주석의 "이 값이 다르면 이웃 쌍에서 뺀다").
 * 모델이 다르면 벡터가 다른 좌표계에 있어 코사인 0.86이 같은 뜻을 갖지 않는다 — 섞으면 문턱이
 * 조용히 무의미해진다. 이름의 원천(환경변수)은 호출자(T7 runCurate)가 읽고 `refreshMethodEmbedding`과
 * 여기에 **같은 값**을 넘긴다 — 이 모듈도 `process.env`를 읽지 않는다.
 *
 * 구 시그니처의 `since`(지난 ok 회차)는 **없앴다**: fresh가 노출 여부로 바뀌면서 job_runs를 읽을
 * 이유가 사라졌다(주기 판정은 데몬 잡 상태 — src/jobs/state.ts — 가 한다). 인자로 남겨 두면 "이 값이
 * 후보를 바꾼다"는 거짓 신호가 된다.
 *
 * 회차 내 배제(코디네이터 추가): 호출은 pairs → fresh → recheck 순서라 **쌍 카드에 선 개념은 뒤 묶음에
 * 싣지 않는다.** 같은 회차의 두 호출이 같은 개념을 두고 엇갈린 결정을 내면(앞이 병합해 죽인 것을
 * 뒤가 개명하려 드는 식) 뒤 결정은 어차피 버려지는데, 그 자리는 다른 후보가 썼어야 할 자리다.
 * fresh·recheck 사이에는 이 배제가 필요 없다 — `curated_at`의 null 여부로 두 묶음이 배타적이다.
 * 쌍 카드에 서느라 recheck에서 빠진 개념은 `curated_text_hash`가 그대로라, 개별로 볼 이유가 남아 있으면 다음 회차 recheck에 선다.
 *
 * `excludeFromPairs`(embed-fix): 이번 회차 ①에서 임베딩 갱신이 **실패한** 개념. 쌍 비교는 해시를 보지 않고
 * 그 모델의 행이면 무엇이든 쓰므로, 실패한 개념의 행은 바뀌기 전 텍스트의 벡터다 — 새 정의를 옛 좌표로
 * 비교하게 된다. 그래서 쌍 재료(vecRows)에서만 뺀다. fresh·recheck 카드는 벡터를 안 쓰므로(본문은 절에서
 * 온다) 그대로 둔다 — "임베딩이 없는 개념도 fresh·recheck엔 뜬다"와 같은 규율이다.
 */
export async function collectCandidates(
  db: Db, model: string, opts: { excludeFromPairs?: ReadonlySet<string>; now?: Date } = {},
): Promise<CurateCandidates> {
  const rows = await db
    .select({
      id: methods.id,
      slug: methods.slug,
      name: methods.name,
      origin: methods.origin,
      description: methods.description,
      createdAt: methods.createdAt,
      curatedAt: methods.curatedAt,
      curatedTextHash: methods.curatedTextHash,
    })
    .from(methods)
    .where(eq(methods.status, "active"));
  if (rows.length === 0) return { fresh: [], recheck: [], pairs: [] };

  // 절은 반드시 단일 진입점을 거친다(entity-description.ts 모듈 계약 — 다형 저장소라 kind 필터가
  // 참조 무결성 자체다). 후보 카드의 본문은 화면과 같은 해석("우리 층 우선, 없으면 CWC")을 쓴다.
  const sections = await loadEntitySections(db, "method", rows.map((r) => r.id));

  // 링크를 한 번에 가져와 개수와 근거 논문을 같이 만든다(개념마다 조회하면 N+1). 정렬은 DB에서
  // 한 번만 — `papers.createdAt` 내림차순이 "최신순"의 유일한 좌표다(paper_methods에 시각이 없다).
  const linkRows = await db
    .select({ methodId: paperMethods.methodId, paperId: papers.id, title: papers.title })
    .from(paperMethods)
    .innerJoin(papers, eq(papers.id, paperMethods.paperId))
    .orderBy(desc(papers.createdAt), papers.id);

  const countByMethod = new Map<string, number>();
  const papersByMethod = new Map<string, { id: string; title: string | null }[]>();
  for (const l of linkRows) {
    countByMethod.set(l.methodId, (countByMethod.get(l.methodId) ?? 0) + 1); // 상한 이전의 전체 수
    const list = papersByMethod.get(l.methodId) ?? [];
    if (list.length < CURATE_PAPERS_PER_CANDIDATE) list.push({ id: l.paperId, title: l.title });
    papersByMethod.set(l.methodId, list);
  }

  // 임베딩 행은 개념당 하나다(method_id가 pk). 본문 지문(text_hash)은 **모델·실패 여부와 무관하게** 전부 읽고, 쌍 재료(vecRows)만
  // 아래에서 거른다 — 지문은 "그 행이 어떤 본문으로 만들어졌나"라는 사실이라 좌표계(모델)와 상관이 없고, 이번 회차 갱신이 실패한 개념을
  // 지문 없음으로 치면 그 실패 한 번이 recheck 재노출 두 번(없음으로 한 번, 다음 회차 값이 생겨 또 한 번)을 만든다.
  const embRows = await db
    .select({
      methodId: methodEmbeddings.methodId, model: methodEmbeddings.model,
      vector: methodEmbeddings.vector, textHash: methodEmbeddings.textHash,
    })
    .from(methodEmbeddings)
    // 활성 개념만 — merged·discarded의 잔존 벡터를 배제(rows가 이미 status='active'다).
    .where(inArray(methodEmbeddings.methodId, rows.map((r) => r.id)));
  /** 개념의 지금 본문 지문 — 쌍 "다르다" 기억과 recheck 판정이 같은 좌표를 쓴다. */
  const hashById = new Map(embRows.map((v) => [v.methodId, v.textHash]));

  const byId = new Map<string, CandidateConcept>();
  for (const r of rows) {
    byId.set(r.id, {
      id: r.id,
      slug: r.slug,
      name: r.name,
      origin: r.origin,
      paperCount: countByMethod.get(r.id) ?? 0,
      definition: descriptionFromSections({ description: r.description }, sections.get(r.id)).text,
      papers: papersByMethod.get(r.id) ?? [],
      textHash: hashById.get(r.id) ?? NO_TEXT_HASH,
    });
  }

  // ── (c) 쌍 — 먼저 만든다. 호출 순서가 pairs 먼저라 회차 내 배제의 기준이 여기서 나온다. ──
  // 활성 개념의 임베딩 전수 비교(브루트포스 JS). 개념 수가 수백이라 O(n²)로 충분하다
  // (topKSimilar의 같은 판단 — pgvector를 들이지 않는 이유도 같다: PGlite 테스트 호환).
  const vecRows = embRows
    // 다른 모델의 벡터는 좌표계가 달라 비교 자체가 성립하지 않는다(위 도크의 model 절).
    .filter((v) => v.model === model)
    // 이번 회차에 갱신이 실패한 개념의 옛 벡터는 쌍 재료가 아니다(위 도크의 excludeFromPairs 절).
    .filter((v) => !opts.excludeFromPairs?.has(v.methodId));

  // "다르다" 기억(0050) — 두 해시가 **둘 다** 판정 시점과 같은 쌍만 제외한다. 하나라도 바뀌었으면
  // 판정의 근거였던 텍스트가 아니므로 다시 묻는다(text_hash를 재임베딩 게이트로 쓰는 것과 같은 좌표).
  const verdicts = await db
    .select({ aId: curatePairVerdicts.aId, bId: curatePairVerdicts.bId, hashA: curatePairVerdicts.textHashA, hashB: curatePairVerdicts.textHashB })
    .from(curatePairVerdicts)
    .where(eq(curatePairVerdicts.verdict, "distinct"));
  const settled = new Set<string>();
  for (const v of verdicts) {
    if (hashById.get(v.aId) === v.hashA && hashById.get(v.bId) === v.hashB) settled.add(`${v.aId}|${v.bId}`);
  }

  const pairs: CurateCandidates["pairs"] = [];
  for (let i = 0; i < vecRows.length; i++) {
    for (let j = i + 1; j < vecRows.length; j++) {
      const sim = cosine(vecRows[i].vector, vecRows[j].vector);
      // `!(sim >= T)`이지 `sim < T`가 아니다 — 길이가 다른 벡터(모델 교체 잔재)나 손상된 jsonb는
      // cosine에서 NaN을 낼 수 있는데, NaN은 `<` 비교가 **거짓**이라 `sim < T`로 쓰면 문턱을 통과해
      // 버린다. 부정형은 NaN을 확실히 떨어뜨린다. 경계(0.86)는 포함이다.
      if (!(sim >= CURATE_PAIR_MIN_SIM)) continue;
      const [lo, hi] = pairVerdictKey(vecRows[i].methodId, vecRows[j].methodId);
      if (settled.has(`${lo}|${hi}`)) continue; // 지난 회차가 "다른 개념"이라고 답했고 텍스트도 그대로다
      // 무방향 쌍의 **표기** 방향은 slug로 고정한다(edges의 orderedPair와 같은 관례, 비교도 같은 `<`,
      // 키만 다르다) — 화면·프롬프트에서 같은 쌍이 두 표기로 갈라지지 않게. id가 아니라 slug인 이유:
      // `methods.id`는 defaultRandom()이라 id로 정렬하면 같은 데이터에서도 회차마다 방향이 뒤집혀
      // 프롬프트·기대값이 재현되지 않는다. (원장 pk의 방향은 이와 별개로 id다 — pairVerdictKey 도크.)
      const ci = byId.get(vecRows[i].methodId)!;
      const cj = byId.get(vecRows[j].methodId)!;
      const [a, b] = ci.slug < cj.slug ? [ci, cj] : [cj, ci];
      pairs.push({ a, b, sim });
    }
  }
  // 유사도 내림차순(상한을 먹는 순서 = 수확 기대값 순서). 동점은 slug로 갈라 결과를 결정적으로 만든다.
  pairs.sort(
    (p, q) => q.sim - p.sim || cmpStr(p.a.slug, q.a.slug) || cmpStr(p.b.slug, q.b.slug),
  );
  const cappedPairs = pairs.slice(0, CURATE_BATCH_MAX);

  // 회차 내 배제의 기준 — **잘린 뒤의** 쌍만 센다(카드에 실제로 서는 것이 배제의 근거다).
  const shown = new Set<string>();
  for (const p of cappedPairs) { shown.add(p.a.id); shown.add(p.b.id); }

  // ── (b) recheck — 이미 실린 적 있음 ∧ **개별로 안 봤거나 그 뒤 본문이 바뀜**, 가장 오래 안 보인 것부터. 논문 편수는 조건이 아니다. ──
  // `curated_at is not null`이 구 코드의 "fresh에 든 것은 빼기"를 대신한다(두 묶음이 배타적이다).
  // 마지막 조건이 "변화가 있을 때만"(머리주석)이다: `curated_text_hash`가 null(개별 기록 없음 — 쌍 카드로만 실렸거나 이 칸 이전의 행)이면
  // 한 번 싣고, 값이 있으면 지금 지문과 다를 때만 싣는다(임베딩 없음 `NO_TEXT_HASH`도 값이다 — `byId`의 textHash가 이미 그렇게 읽었다).
  // 같은 식을 세기만 하는 쪽이 countRecheckBacklog다(운영 화면) — 조건을 바꾸면 둘을 같이 바꾼다.
  const recheckAll = rows
    .filter((r) => r.curatedAt !== null && !shown.has(r.id) && r.curatedTextHash !== byId.get(r.id)!.textHash)
    .sort((a, b) => a.curatedAt!.getTime() - b.curatedAt!.getTime() || cmpStr(a.slug, b.slug));
  // 있는 만큼 여러 장(장으로 자르는 것은 runCurate) — 안전판을 넘친 뒷줄은 다음 회차에 앞줄이 된다.
  const recheckMax = CURATE_RECHECK_MAX_BATCHES * CURATE_BATCH_MAX;
  const recheck = recheckAll.slice(0, recheckMax).map((r) => byId.get(r.id)!);
  const recheckDeferred = recheckAll.length - recheck.length;

  // ── (a) fresh — 한 번도 안 실린 개념, **오래된 것부터**. 밀린 개념이 다음 회차에 앞줄에 선다. ──
  // 장 수는 백로그와 개념의 나이에서 계산한다(freshBatchesFor) — 백로그가 크면 한 회차가 여러 장을 싣는다.
  const freshAll = rows
    .filter((r) => r.curatedAt === null && !shown.has(r.id))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || cmpStr(a.slug, b.slug));
  const plan = freshBatchesFor(freshAll.map((r) => r.createdAt), opts.now ?? new Date());
  const fresh = freshAll
    .slice(0, plan.batches * CURATE_BATCH_MAX)
    .map((r) => byId.get(r.id)!);

  return {
    fresh, recheck, pairs: cappedPairs,
    ...(plan.capped ? { freshCapped: true as const } : {}),
    ...(recheckDeferred > 0 ? { recheckDeferred } : {}),
  };
}
