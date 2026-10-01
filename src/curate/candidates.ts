// 큐레이션 후보 선별 — LLM 앞의 **규칙 층**(스펙 §3.1). 개념 367개를 통째로 프롬프트에 넣지 않고
// "정리할 이유가 있는" 것만 골라 세 묶음으로 낸다:
//   (a) fresh  = 아직 **한 번도 카드에 안 실린** 개념(`curated_at is null`) — 자동 승인이 만든 것들이라 제일 거칠다
//   (b) single = 논문 1편에만 붙은 개념 중 이미 실린 적 있는 것 — 파편·오타·너무 좁은 개념의 온상
//   (c) pairs  = 임베딩이 가까운 쌍 — 규칙 dedup(이름 토큰)이 못 잡는 "다른 이름 같은 개념"
// 후보 0이면 호출도 0이다(§3.1 마지막 줄) — 그 판정은 호출자(T7 runCurate)가 이 결과의 합으로 한다.
//
// ── 굶김 방지(2026-09-21 사용자 결정) — 이 모듈이 두 번 고쳐진 이유 ──
// 첫 회차 실측(09-20)이 두 굶김을 한꺼번에 드러냈다. ① 상한 30이 **합산**이라 쌍 4 + 단일 26으로
// 꽉 찼고, 그 쌍 넷은 "다른 개념"으로 판정돼 원장에 아무것도 남지 않아 **매주 같은 자리를 다시
// 먹는다**(쌍이 30을 넘기는 날 새 개념·단일은 영영 못 들어온다). ② fresh가 "지난 ok 회차 이후
// 생성"이라, 그 주에 상한에 밀려 카드에 못 실린 새 개념은 다음 주엔 fresh가 아니게 되어 큐레이션에서
// **사라진다**. 그래서 둘 다 좌표를 바꿨다:
//   · 상한은 **묶음당** 30(`CURATE_BATCH_MAX`, 이름 유지·뜻 변경) — 호출도 묶음마다 하나씩 나간다(≤3).
//   · fresh의 기준은 생성 시각이 아니라 **노출 여부**(`methods.curated_at`) — 실릴 때까지 줄에 남는다.
//   · single의 정렬은 **가장 오래 안 보인 것부터**(`curated_at asc`) — 회차마다 같은 앞줄(slug 오름차순)을
//     다시 보여 주던 구 정렬이 뒤쪽 개념을 영영 굶겼다.
//   · 쌍은 `curate_pair_verdicts`의 distinct 기억을 **두 해시가 그대로일 때만** 믿고 제외한다(0050).
import { cmpStr } from "@/lib/cmp";
import { and, desc, eq, inArray } from "drizzle-orm";
import { curatePairVerdicts, methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";
import { cosine } from "./embed";

/** 쌍 후보의 코사인 문턱(스펙 §3.1). 이 값 **이상**이면 후보다(경계 포함). */
export const CURATE_PAIR_MIN_SIM = 0.86;
/** **묶음 하나**가 프롬프트에 싣는 후보 상한(구 합산 상한 — 위 머리주석의 굶김 ①). */
export const CURATE_BATCH_MAX = 30;
/**
 * 후보 카드 하나에 싣는 근거 논문 수 상한(코디네이터 판정 R3).
 * 프롬프트가 split 제안의 `paperIds`를 지어내지 않으려면 실제 링크 논문을 보여줘야 하는데, 링크가
 * 수십 편인 개념까지 전부 실으면 후보 30장 프롬프트가 폭발한다. 10편이면 "이 개념이 두 갈래로
 * 갈리는가"를 보기에 충분하고, 전체 규모는 `paperCount`가 따로 말해 준다.
 */
export const CURATE_PAPERS_PER_CANDIDATE = 10;

export type CandidateConcept = {
  id: string;
  slug: string;
  name: string;
  origin: string;
  paperCount: number;
  definition: string | null;
  /** 근거 논문(최신순 ≤ CURATE_PAPERS_PER_CANDIDATE) — T5 split 제안의 paperIds가 여기서만 나온다. */
  papers: { id: string; title: string | null }[];
};

export type CurateCandidates = {
  fresh: CandidateConcept[];
  single: CandidateConcept[];
  pairs: { a: CandidateConcept; b: CandidateConcept; sim: number }[];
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
 * 활성 개념에서 세 갈래 후보를 뽑아 **묶음마다** `CURATE_BATCH_MAX`까지 채운다.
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
 * 회차 내 배제(코디네이터 추가): 호출은 pairs → fresh → single 순서라 **쌍 카드에 선 개념은 뒤 묶음에
 * 싣지 않는다.** 같은 회차의 두 호출이 같은 개념을 두고 엇갈린 결정을 내면(앞이 병합해 죽인 것을
 * 뒤가 개명하려 드는 식) 뒤 결정은 어차피 버려지는데, 그 자리는 다른 후보가 썼어야 할 자리다.
 * fresh·single 사이에는 이 배제가 필요 없다 — `curated_at`의 null 여부로 두 묶음이 배타적이다.
 *
 * `excludeFromPairs`(embed-fix): 이번 회차 ①에서 임베딩 갱신이 **실패한** 개념. 쌍 비교는 해시를 보지 않고
 * 그 모델의 행이면 무엇이든 쓰므로, 실패한 개념의 행은 바뀌기 전 텍스트의 벡터다 — 새 정의를 옛 좌표로
 * 비교하게 된다. 그래서 쌍 재료(vecRows)에서만 뺀다. fresh·single 카드는 벡터를 안 쓰므로(본문은 절에서
 * 온다) 그대로 둔다 — "임베딩이 없는 개념도 fresh·single엔 뜬다"와 같은 규율이다.
 */
export async function collectCandidates(
  db: Db, model: string, opts: { excludeFromPairs?: ReadonlySet<string> } = {},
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
    })
    .from(methods)
    .where(eq(methods.status, "active"));
  if (rows.length === 0) return { fresh: [], single: [], pairs: [] };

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
    });
  }

  // ── (c) 쌍 — 먼저 만든다. 호출 순서가 pairs 먼저라 회차 내 배제의 기준이 여기서 나온다. ──
  // 활성 개념의 임베딩 전수 비교(브루트포스 JS). 개념 수가 수백이라 O(n²)로 충분하다
  // (topKSimilar의 같은 판단 — pgvector를 들이지 않는 이유도 같다: PGlite 테스트 호환).
  const vecRows = (await db
    .select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector, textHash: methodEmbeddings.textHash })
    .from(methodEmbeddings)
    .where(
      and(
        // 활성 개념만 — merged·discarded의 잔존 벡터를 배제(rows가 이미 status='active'다).
        inArray(methodEmbeddings.methodId, rows.map((r) => r.id)),
        // 다른 모델의 벡터는 좌표계가 달라 비교 자체가 성립하지 않는다(위 도크의 model 절).
        eq(methodEmbeddings.model, model),
      ),
    ))
    // 이번 회차에 갱신이 실패한 개념의 옛 벡터는 쌍 재료가 아니다(위 도크의 excludeFromPairs 절).
    .filter((v) => !opts.excludeFromPairs?.has(v.methodId));
  const hashById = new Map(vecRows.map((v) => [v.methodId, v.textHash]));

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

  // ── (a) fresh — 한 번도 안 실린 개념, **오래된 것부터**. 밀린 개념이 다음 회차에 앞줄에 선다. ──
  const fresh = rows
    .filter((r) => r.curatedAt === null && !shown.has(r.id))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || cmpStr(a.slug, b.slug))
    .map((r) => byId.get(r.id)!)
    .slice(0, CURATE_BATCH_MAX);

  // ── (b) single — 링크 1편 ∧ 이미 실린 적 있음, **가장 오래 안 보인 것부터**. ──
  // `curated_at is not null`이 구 코드의 "fresh에 든 것은 빼기"를 대신한다(두 묶음이 배타적이다).
  const single = rows
    .filter((r) => r.curatedAt !== null && !shown.has(r.id) && (countByMethod.get(r.id) ?? 0) === 1)
    .sort((a, b) => a.curatedAt!.getTime() - b.curatedAt!.getTime() || cmpStr(a.slug, b.slug))
    .map((r) => byId.get(r.id)!)
    .slice(0, CURATE_BATCH_MAX);

  return { fresh, single, pairs: cappedPairs };
}
