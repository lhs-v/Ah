/**
 * 큐레이터 한 회차(개념 층 설계 §3.1·§3.2) — 임베딩 최신화 → 규칙 후보 → **묶음별** LLM 판정 → 적용.
 * ①에는 태스크 앵커의 정의 임베딩(앵커 묶음 §2)도 함께 든다 — 웹이 Ollama를 못 부르는 자리를 러너가 채운다.
 *
 * 호출이 회차당 1회에서 **묶음당 1회**로 갈린 이유(2026-09-21 사용자 결정): 한 장으로 합치면
 * 상한 30이 세 묶음의 경쟁이 되고, 09-20 첫 회차 실측처럼 쌍 4 + 단일 26이 자리를 다 먹으면 새 개념은
 * 한 장도 못 들어간다. 묶음을 갈라야 각자의 30이 보장된다. 순서는 pairs → fresh → recheck이고,
 * 앞 호출의 카드에 선 개념은 뒤 묶음에서 이미 빠져 있다(collectCandidates의 회차 내 배제).
 * recheck(다시 볼 개념 — 구 single)도 30종을 넘으면 **여러 장**이다(10-05 — 편수 조건이 빠지면서. 안전판 CURATE_RECHECK_MAX_BATCHES).
 * fresh는 백로그가 한 장(30종)을 넘으면 **여러 장**이다(10-04 — 장 수는 candidates.ts freshBatchesFor가 백로그와 개념의 나이에서
 * 계산: 규모와 무관하게 약 5회차(5주)에 한 바퀴, 안전판 CURATE_FRESH_MAX_BATCHES) — 고정 "회차당 1장"으로는 안 본 개념이 주기만으로 줄지 않았다.
 *
 * 왜 별도 모듈인가: 부르는 입구가 둘(데몬의 주기 틱 · 사람의 [지금 큐레이션])인데 데몬 파일
 * (scripts/note-run.ts)은 import하면 프로세스가 도는 파일이라 테스트가 못 닿는다 — run-enrich·
 * run-enrich와 같은 자리다. LLM과 임베딩은 **주입**받는다: 이 파일은 CLI도 Ollama도 모른다
 * (실 호출은 러너만이라는 규율 — 웹이 이 함수를 부르게 되는 일이 없게 하는 방벽이기도 하다).
 */
import { asc, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { curatePairVerdicts, methodEmbeddings, methods } from "@/db/schema";
import { embedModelName } from "@/embeddings/model";
import { embedFailureGuard, refreshMethodEmbedding, refreshTaskAnchorDefs, type EmbedFailure } from "./embed";
import { CURATE_BATCH_MAX, CURATE_FRESH_MAX_BATCHES, CURATE_RECHECK_MAX_BATCHES, collectCandidates, countFreshBacklog, pairVerdictKey, type CurateCandidates } from "./candidates";
import { buildCuratePrompt } from "./prompt";
import { parseCurateOutput, type CurateParse } from "./parse";
import { applyCurateDecision } from "./apply";

/** 그대로 job_runs.summary가 된다(호출부 curate 잡 러너 → run-record closeRound) — 소비자는 /status 이력의 summarizeRun. */
export type CurateRunSummary = {
  /** 이 회차가 LLM에 보낸 후보 수(세 묶음 합계 — 쌍은 1건이 1). 0이면 called=false. */
  candidates: number;
  called: boolean;
  /** 실제로 나간 LLM 호출 수 = **비어 있지 않은 묶음 수**(pairs 한 장 + fresh 여러 장 ≤ CURATE_FRESH_MAX_BATCHES + recheck 여러 장 ≤ CURATE_RECHECK_MAX_BATCHES).
   *  둘을 함께 싣는 이유: 후보 수만으로는 "한 묶음이 30을 채웠나, 세 묶음이 10씩 나눠 가졌나"를
   *  이력에서 못 읽는데, 그 차이가 곧 다음 주에 무엇이 굶는가다.
   *
   *  ⚠ `called === (calls > 0)`은 **이 함수의 요약 경로에서만** 참인 불변식이다. 한도로 막힌 회차는
   *  러너(scripts/note-run.ts drainCurate)가 `{called: true, calls: 0}`을 직접 쌓는다 — 부르다 막힌
   *  것이지 안 부른 게 아니고(그 구분이 `called`의 존재 이유다), 몇 번째 묶음에서 벽을 만났는지는
   *  예외에 실려 오지 않아 0으로 닫는다(`candidates: 0`과 같은 규율). */
  calls: number;
  /** 출력을 **못 읽은** 묶음 수(파서 `unreadable`). 그 묶음은 노출 도장도 "다르다" 기억도 남기지
   *  않으므로 다음 회차가 같은 후보를 그대로 다시 본다 — 이 값이 계속 0이 아니면 공급자·프롬프트
   *  쪽을 의심하라는 신호다(빈 답과는 다른 사실이다 — parse.ts 머리주석). */
  unreadable: number;
  merged: number;
  renamed: number;
  proposed: number;
  /** 이번 회차가 **손대지 않은** 건수 — 중복(round_duplicate)·부재(missing)·실패(merge_failed…)다(m6).
   *  안전장치에 걸린 강등분은 여기가 아니라 `proposed`가 센다(그쪽은 제안 행을 실제로 남긴다).
   *  사유 목록은 싣지 않는다 — 사람이 읽는 자리는 /status 제안 카드이고, 이 칸은 회차 이력의 숫자다. */
  skipped: number;
  /** 회차 ①에서 임베딩 갱신에 **실패해 건너뛴** 건수(개념 + 태스크 앵커 — embed-fix). 그 개념은 이번 회차
   *  쌍 후보에서 빠지고(옛 텍스트의 벡터라서) 다음 회차가 다시 시도한다. 이름·사유는 이 칸이 아니라
   *  `CurateDeps.onEmbedFailure`로 나간다(러너가 로그와 회차 lastError 칸에 싣는다 — 이 타입은 숫자 칸만). */
  embedFailed: number;
  /** 회차가 끝난 시점에 **아직 한 번도 카드에 안 실린** 활성 개념 수(fresh 백로그 — candidates.ts countFreshBacklog, 10-04).
   *  0이 아닌 값이 회차마다 줄지 않으면 안 본 개념이 밀리고 있다는 신호다(이력 줄 "안 본 개념 남음 N"). */
  freshRemaining: number;
};

export type CurateDeps = {
  /** mxbai 임베딩(Ollama). 러너가 @/embeddings/model의 embed를 그대로 넘긴다. */
  embed: (t: string) => Promise<number[]>;
  /** 정책 공급자 1회 호출(claude -p | codex). 러너가 모델·effort·폴백을 이미 닫아 넘긴다. */
  callLlm: (prompt: string) => Promise<string>;
  /** 종료 요청 훅(러너가 `() => stopping`을 넘긴다) — 아래 ① 전수 스윕이 종료 대기 상한(§7.6)을
   *  먹지 않게 한다. 활성 개념이 수백이고 바뀐 것이 많은 회차면 이 루프만으로 수 분이 걸린다.
   *  멈춰도 회차는 그대로 이어 간다(후보 0이면 곧 끝난다) — 다음 회차가 남은 개념을 잇는다. */
  shouldStop?: () => boolean;
  /** ①에서 한 건을 건너뛸 때마다 부른다(개념·태스크 앵커 — 이름과 사유). 러너가 로그 한 줄로 남긴다. */
  onEmbedFailure?: (f: EmbedFailure) => void;
  /** 회차 로그 한 줄(러너가 ctx.log를 넘긴다) — 지금은 fresh·recheck 장 수가 안전판에 잘렸을 때만 쓴다. */
  log?: (line: string) => void;
};

/** 후보 묶음 전체의 id 집합 — 파서가 미지 id를 드롭하는 기준(§3.2). */
function knownIdsOf(c: CurateCandidates): Set<string> {
  const ids = new Set<string>();
  for (const m of c.fresh) ids.add(m.id);
  for (const m of c.recheck) ids.add(m.id);
  for (const p of c.pairs) { ids.add(p.a.id); ids.add(p.b.id); }
  return ids;
}

/** 후보 묶음 전체가 나열한 논문 id 집합(R3) — split 제안의 `paperIds`가 그 후보의 `papers`
 *  목록(collectCandidates가 이미 ≤`CURATE_PAPERS_PER_CANDIDATE`로 자른 것) 밖으로 못 나가게
 *  파서가 거르는 기준. knownIdsOf와 자리를 나누는 이유: 하나는 개념 id, 하나는 논문 id로
 *  어휘가 달라 한 Set에 섞으면 파서가 무엇을 걸렀는지(개념인지 논문인지) 구분이 안 된다. */
function knownPaperIdsOf(c: CurateCandidates): Set<string> {
  const ids = new Set<string>();
  for (const m of c.fresh) for (const p of m.papers) ids.add(p.id);
  for (const m of c.recheck) for (const p of m.papers) ids.add(p.id);
  for (const { a, b } of c.pairs) {
    for (const p of a.papers) ids.add(p.id);
    for (const p of b.papers) ids.add(p.id);
  }
  return ids;
}

export async function runCurate(db: Db, deps: CurateDeps): Promise<CurateRunSummary> {
  // 이 회차가 쓰는 임베딩 모델 — 회차 시작에서 **한 번** 읽어 아래 두 소비자에게 같은 값을 넘긴다.
  const model = embedModelName();

  // ① 임베딩 최신화 — 이웃 쌍 후보(§3.1 c)의 재료다. 전수를 훑되 실제 호출은 "없거나 해시가 다른"
  //    것만 나간다(판정은 refreshMethodEmbedding 안에 있다 — 여기서 해시를 다시 비교하면 규칙이
  //    두 벌이 된다). 순차인 이유: 뒤의 호출 1회와 달리 이쪽은 로컬 Ollama라 동시성을 올리면
  //    그 프로세스가 회차 내내 점유된다(러너는 같은 모델로 논문 임베딩도 돌린다).
  //
  //    왜 개념 생성·절 갱신 시점 훅이 아니라 여기 전수 스캔인가(스펙 §3.1과의 의도적 차이, R13
  //    확정): 훅을 여러 웹 경로(인입·절 저장)에 박으면 그 경로들이 Ollama를 직접 불러야 하는데,
  //    실 호출은 러너만이라는 규율(파일 머리 도크)이 깨진다. 대신 훑는 비용은 "전수 select 1회
  //    + 활성 개념 수(현재 147+)번의 해시 비교"뿐이다 — 해시가 같으면 embed는 안 나가므로, 회차마다
  //    실제 Ollama 호출은 그 주기 동안 이름·설명·정의가 **바뀐** 개념 수로 수렴한다(7일 주기라
  //    한 틱의 변경분은 전체의 일부다).
  //
  //    실패 격리(embed-fix, 2026-10): 개념 한 건의 실패는 **그 개념만** 건너뛴다 — 09-27부터 "Fine-tuning"
  //    하나의 500이 회차 전체를 버렸다. 연속 실패가 상한(CURATE_EMBED_MAX_STREAK)에 닿으면(서버가 죽음)
  //    guard가 원래 예외를 던져 회차는 종전처럼 실패한다. guard 한 벌을 ①'(태스크 앵커)와 같이 쓴다.
  const guard = embedFailureGuard(deps.onEmbedFailure);
  // id 오름 — 순서가 곧 "연속"의 순서라 결정론이어야 한다(정렬 없는 select는 행 순서를 약속하지 않는다).
  const actives = await db.select({ id: methods.id, name: methods.name }).from(methods)
    .where(eq(methods.status, "active")).orderBy(asc(methods.id));
  for (const m of actives) {
    if (deps.shouldStop?.()) break; // 종료 요청 — 남은 개념은 다음 회차가 잇는다(drainBatch의 enrich 루프와 같은 규율)
    let r: Awaited<ReturnType<typeof refreshMethodEmbedding>>;
    // try는 embed 호출만이 아니라 refreshMethodEmbedding의 DB 읽기·쓰기 오류도 같은 "건너뜀"으로 센다(연속 상한도 같이).
    try {
      r = await refreshMethodEmbedding(db, m.id, { embed: deps.embed, model });
    } catch (e) {
      guard.failed({ kind: "method", id: m.id, name: m.name }, e);
      continue;
    }
    if (r === "updated") guard.succeeded(); // unchanged·missing은 embed를 안 불렀다 — 연속을 건드리지 않는다
  }
  // ①' 태스크 앵커의 정의 임베딩(앵커 묶음 §2) — 대상은 def 없음·모델 다름뿐이라 보통 0회 호출이다.
  //    개념 앵커는 위 루프가 갱신한 method_embeddings를 로더가 그대로 읽으므로 여기 대상이 아니다.
  //    종료 요청이 이미 왔으면 건너뛴다(① 루프가 멈춘 회차에 새 스윕을 시작하지 않는다).
  if (!deps.shouldStop?.()) {
    await refreshTaskAnchorDefs(db, { embed: deps.embed, model, shouldStop: deps.shouldStop, guard });
  }
  const embedFailed = guard.failures.length;

  // ② 규칙 후보(LLM 전). 묶음별 상한(CURATE_BATCH_MAX)은 collectCandidates가 이미 적용해 돌려준다.
  //    구 ②단계였던 `lastOkOf(db, "curate")` 조회는 **없앴다** — fresh가 "지난 ok 회차 이후 생성"에서
  //    "한 번도 카드에 안 실림"(methods.curated_at)으로 바뀌면서 후보가 job_runs를 읽지 않는다.
  //    주기 판정은 데몬 잡 상태(src/jobs/state.ts — periodic curate)가 한다.
  //    ①에서 실패한 개념은 쌍 재료에서 뺀다 — 그 행은 바뀌기 전 텍스트의 벡터다(candidates.ts 도크).
  const excludeFromPairs = new Set(guard.failures.filter((f) => f.kind === "method").map((f) => f.id));
  const candidates = await collectCandidates(db, model, { excludeFromPairs });
  const n = candidates.fresh.length + candidates.recheck.length + candidates.pairs.length;
  if (candidates.freshCapped) {
    deps.log?.(`안 본 개념 묶음이 안전판 ${CURATE_FRESH_MAX_BATCHES}장에 잘렸다 — 이번 회차는 ${candidates.fresh.length}종만 싣는다(배선 점검: curated_at 도장)`);
  }
  if (candidates.recheckDeferred) {
    deps.log?.(`다시 볼 개념 묶음이 안전판 ${CURATE_RECHECK_MAX_BATCHES}장에 잘렸다 — 이번 회차는 ${candidates.recheck.length}종만 싣고 ${candidates.recheckDeferred}종은 다음 회차로 넘긴다`);
  }

  // ③ 후보 0이면 호출하지 않는다(§3.1 — 시계가 아니라 일감이 호출 수를 정한다).
  if (n === 0) {
    return {
      candidates: 0, called: false, calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0, embedFailed,
      freshRemaining: await countFreshBacklog(db),
    };
  }

  // ④ 묶음마다 프롬프트 1장·호출 1회. 순서는 pairs → fresh → recheck(머리주석) — 쌍이 가장 수확이
  //    크고, 앞 호출이 병합한 개념이 뒤 호출 카드에 남아 있어도 적용 층이 거절한다(merge는 mergeMethod,
  //    나머지는 not_active 가드). 빈 묶음은 아예 부르지 않는다.
  //    fresh는 한 장(CURATE_BATCH_MAX)씩 잘라 장마다 호출한다 — 몇 장 분량을 실을지는 collectCandidates가 백로그에서 이미 정했다.
  //    recheck도 같은 방식이다 — 있는 만큼(안전판까지) collectCandidates가 돌려준 것을 한 장씩 자른다.
  const freshBatches: CurateCandidates[] = [];
  for (let i = 0; i < candidates.fresh.length; i += CURATE_BATCH_MAX) {
    freshBatches.push({ fresh: candidates.fresh.slice(i, i + CURATE_BATCH_MAX), recheck: [], pairs: [] });
  }
  const recheckBatches: CurateCandidates[] = [];
  for (let i = 0; i < candidates.recheck.length; i += CURATE_BATCH_MAX) {
    recheckBatches.push({ fresh: [], recheck: candidates.recheck.slice(i, i + CURATE_BATCH_MAX), pairs: [] });
  }
  const buckets: CurateCandidates[] = [
    { fresh: [], recheck: [], pairs: candidates.pairs },
    ...freshBatches,
    ...recheckBatches,
  ].filter((b) => b.fresh.length + b.recheck.length + b.pairs.length > 0);

  const total = { calls: 0, unreadable: 0, merged: 0, renamed: 0, proposed: 0, skipped: 0 };
  for (const bucket of buckets) {
    // 판정 → 파싱(미지 id·자기 병합·순환 드롭) → 적용(merge·rename 자동, split·discard는 제안).
    // 문지기 집합은 **그 호출의 묶음**만 안다 — 다른 묶음의 id를 이 호출이 건드리면 그것은 환각이다.
    const raw = await deps.callLlm(buildCuratePrompt(bucket));
    const parsed = parseCurateOutput(raw, knownIdsOf(bucket), knownPaperIdsOf(bucket));
    total.calls++;

    // 못 읽은 출력은 **묻지 못한 묶음**이다(수정 라운드 1 C) — 도장도 기억도 남기지 않고 넘어간다.
    // 빈 답과 갈라야 하는 이유: 도장을 찍으면 그 개념들이 다음 회차 fresh 앞줄에서 사라지고, 쌍이면
    // "다르다"가 박제돼 이름·정의가 바뀔 때까지 영영 안 돌아온다. 둘 다 LLM이 아무 말도 못 한
    // 회차의 결론으로 삼기엔 너무 무겁다. 적용도 건너뛴다(결정이 비어 있어 어차피 무동작이다).
    if (parsed.unreadable) { total.unreadable++; continue; }

    // 카드에 선 개념은 **호출이 성공한 순간** 노출로 친다(적용 결과와 무관하다 — 카드에 실렸다는
    // 사실 자체가 fresh·recheck의 좌표다). 적용이 터져도 이 도장은 남아야 같은 개념이 다음 회차의
    // 앞줄을 다시 차지하지 않는다. 개별 카드(fresh·recheck)는 본문 지문도 함께 적는다 — recheck가 "변한 것만" 다시 싣는 근거다.
    await markCurated(db, bucket);
    // 쌍 묶음이면 "다르다"를 기억한다 — 이 호출에서 병합 얘기가 **한 번도 안 나온** 쌍이 대상이다(0050).
    if (bucket.pairs.length > 0) await rememberDistinctPairs(db, bucket.pairs, parsed);

    const report = await applyCurateDecision(db, parsed.decision);
    total.merged += report.merged;
    total.renamed += report.renamed;
    total.proposed += report.proposed;
    total.skipped += report.skipped.length;
  }

  // ⑤ 요약은 호출들의 합. skipped는 **건수**만 — 사유 목록은 이력 jsonb에 담기엔 길고, 사람이 읽는
  //    자리는 따로 있다(/status 제안 카드). freshRemaining은 도장을 다 찍은 뒤의 실제 수다(못 읽은 묶음은 도장이 없어 그대로 남는다).
  return { candidates: n, called: total.calls > 0, ...total, embedFailed, freshRemaining: await countFreshBacklog(db) };
}

/**
 * 카드에 실린 개념에 노출 도장을 찍는다(0050·0066) — fresh·recheck 정의의 좌표다.
 *   · **개별 카드**(fresh·recheck)에 선 개념: `curated_at` + `curated_text_hash`(그 카드가 보여 준 본문의 지문).
 *   · **쌍 카드**에만 선 개념: `curated_at`만. 쌍 카드는 "이 둘이 같은가"만 묻고 개념 하나(이름·좁음·파편)는 보지 않으므로
 *     개별 기록을 남기지 않는다 — 그래서 쌍으로만 실린 개념이 다음 회차 recheck에 한 번 선다(candidates.ts "변화가 있을 때만").
 * 지문은 후보가 실어 온 값(`CandidateConcept.textHash`)을 그대로 쓴다. 여기서 method_embeddings를 다시 읽으면 후보 선별과 도장 사이에
 * 재임베딩된 본문을 "본 것"으로 적게 된다(rememberDistinctPairs가 지금 값을 읽는 것과 일부러 다르다 — 저쪽은 회차 ① 직후의 쌍 호출이
 * 대상이고, 이쪽은 본문을 바꾸는 보강 잡이 도는 동안 fresh 여러 장을 지나온 뒤일 수 있다).
 */
async function markCurated(db: Db, bucket: CurateCandidates): Promise<void> {
  const now = new Date();
  // 지문별로 묶어 지문 하나에 UPDATE 하나 — 한 묶음이 ≤ CURATE_BATCH_MAX라 많아야 30번이다.
  const idsByHash = new Map<string, string[]>();
  const individual = new Set<string>();
  for (const m of [...bucket.fresh, ...bucket.recheck]) {
    if (individual.has(m.id)) continue;
    individual.add(m.id);
    idsByHash.set(m.textHash, [...(idsByHash.get(m.textHash) ?? []), m.id]);
  }
  for (const [curatedTextHash, ids] of idsByHash) {
    await db.update(methods).set({ curatedAt: now, curatedTextHash }).where(inArray(methods.id, ids));
  }
  // 같은 묶음에서 개별 카드로도 선 개념은 위에서 이미 찍었다(runCurate의 묶음은 한 갈래뿐이라 지금은 겹치지 않는다).
  const pairOnly = Array.from(new Set(bucket.pairs.flatMap((p) => [p.a.id, p.b.id]))).filter((id) => !individual.has(id));
  if (pairOnly.length > 0) await db.update(methods).set({ curatedAt: now }).where(inArray(methods.id, pairOnly));
}

/**
 * 쌍 호출에서 **병합 얘기가 한 번도 안 나온** 쌍을 distinct로 적는다(0050).
 *
 * 억제 집합은 `decision.merge` ∪ `droppedMergePairs`다(수정 라운드 1 M1). 파서가 버린 쌍까지 보는
 * 이유: 순환(A→B ∧ B→A)은 LLM이 둘을 **같다고** 말한 것이고 방향만 애매했을 뿐인데, 살아남은
 * 결정만 보면 "병합 제안 없음"으로 읽혀 그 쌍이 distinct로 박제된다(그리고 이름·정의가 바뀔
 * 때까지 다시 안 올라온다 — 되돌릴 화면도 없다). 애매하면 기억하지 않는 쪽이 옳다.
 *
 * 방향은 무관하다 — a→b든 b→a든 "그 둘은 같은 것"이라는 답이다(정규화는 pairVerdictKey 한 벌).
 * 판정 기준을 **적용 리포트가 아니라 결정**으로 삼는 이유도 같다: 안전장치로 제안에 그친 병합도
 * "다르다"는 아니다(사람이 누르면 합쳐진다). 그런 쌍은 already_proposed가 재상정을 억제한다.
 *
 * 해시는 **지금** method_embeddings에 있는 값이다(회차 ①이 이미 최신화했다). 벡터 행이 없는 개념은
 * 적지 않는다 — 비교할 해시가 없으면 다음 회차가 이 판정을 믿을 근거도 없다(둘 다 같아야 제외).
 */
async function rememberDistinctPairs(
  db: Db,
  pairs: CurateCandidates["pairs"],
  parsed: Pick<CurateParse, "decision" | "droppedMergePairs">,
): Promise<void> {
  const mergedPairs = new Set(
    [...parsed.decision.merge, ...parsed.droppedMergePairs].map((m) => pairVerdictKey(m.from, m.to).join("|")),
  );
  const ids = Array.from(new Set(pairs.flatMap((p) => [p.a.id, p.b.id])));
  const hashById = new Map((await db
    .select({ methodId: methodEmbeddings.methodId, textHash: methodEmbeddings.textHash })
    .from(methodEmbeddings)
    .where(inArray(methodEmbeddings.methodId, ids))).map((v) => [v.methodId, v.textHash]));

  const now = new Date();
  for (const p of pairs) {
    const [aId, bId] = pairVerdictKey(p.a.id, p.b.id);
    if (mergedPairs.has(`${aId}|${bId}`)) continue;
    const textHashA = hashById.get(aId);
    const textHashB = hashById.get(bId);
    if (textHashA === undefined || textHashB === undefined) continue;
    await db
      .insert(curatePairVerdicts)
      .values({ aId, bId, textHashA, textHashB, verdict: "distinct", createdAt: now })
      // 판정을 **덮어쓴다** — 행이 이미 있다는 것은 해시가 바뀌어 재상정됐다는 뜻이고(안 바뀌었으면
      // 후보에 오르지도 않았다), 그러면 이번 답이 최신 텍스트에 대한 판정이다.
      .onConflictDoUpdate({
        target: [curatePairVerdicts.aId, curatePairVerdicts.bId],
        set: { textHashA, textHashB, verdict: "distinct", createdAt: now },
      });
  }
}

