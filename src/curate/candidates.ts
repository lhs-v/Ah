// 큐레이션 후보 선별 — LLM 앞의 **규칙 층**(스펙 §3.1). 개념 147개를 통째로 프롬프트에 넣지 않고
// "정리할 이유가 있는" 것만 골라 회차당 호출을 1회로 묶는다. 세 갈래:
//   (a) fresh  = 지난 회차(since) 이후 생긴 개념 — 자동 승인이 만든 것들이라 제일 거칠다
//   (b) single = 논문 1편에만 붙은 개념 — 파편·오타·너무 좁은 개념의 온상
//   (c) pairs  = 임베딩이 가까운 쌍 — 규칙 dedup(이름 토큰)이 못 잡는 "다른 이름 같은 개념"
// 후보 0이면 호출도 0이다(§3.1 마지막 줄) — 그 판정은 호출자(T7 runCurate)가 이 결과의 합으로 한다.
import { and, desc, eq, inArray } from "drizzle-orm";
import { methodEmbeddings, methods, paperMethods, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { descriptionFromSections, loadEntitySections } from "@/classify/entity-description";
import { cosine } from "./embed";

/** 쌍 후보의 코사인 문턱(스펙 §3.1). 이 값 **이상**이면 후보다(경계 포함). */
export const CURATE_PAIR_MIN_SIM = 0.86;
/** 한 회차 프롬프트에 싣는 후보(개념 + 쌍) 합산 상한(스펙 §3.1). */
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
 * 활성 개념에서 세 갈래 후보를 뽑아 상한 `CURATE_BATCH_MAX`까지 채운다.
 *
 * `since` = 지난 성공 큐레이션 시각(`job_runs`의 마지막 curate ok).
 * `model` = **지금 쓰는 임베딩 모델 이름**. 이 값과 다른 모델로 만들어진 `method_embeddings` 행은
 * 쌍 비교에서 뺀다(schema.ts `methodEmbeddings.model` 주석의 "이 값이 다르면 이웃 쌍에서 뺀다").
 * 모델이 다르면 벡터가 다른 좌표계에 있어 코사인 0.86이 같은 뜻을 갖지 않는다 — 섞으면 문턱이
 * 조용히 무의미해진다. 이름의 원천(환경변수)은 호출자(T7 runCurate)가 읽고 `refreshMethodEmbedding`과
 * 여기에 **같은 값**을 넘긴다 — 이 모듈도 `process.env`를 읽지 않는다.
 *
 * ⚠ `since === null`(첫 큐레이션)이면 **fresh는 빈 배열**이다(코디네이터 판정 R4). 기존 147개념의
 * `created_at`은 백필 근거가 없어 0049 적용 시각을 통째로 받으므로, "전부 fresh"로 읽으면 첫 회차가
 * 이주 시각이라는 사실만으로 카탈로그 전체를 새 개념으로 신고하게 된다(상한 30을 의미 없는 후보로
 * 채우고, 정작 수확이 되는 쌍·단일을 밀어낸다). 첫 회차는 single·pairs만으로 돈다 — fresh는
 * **이 배포 이후 실제로 생긴** 개념부터 의미를 갖는다.
 *
 * 상한을 **쌍부터** 채우는 이유: 병합은 자동 적용이 허용된(되돌릴 수 있는) 유일한 큰 수확이라
 * 회차당 기대 수확이 가장 크다. fresh·single은 이번에 잘려도 다음 회차에 같은 조건으로 다시 뽑힌다
 * (fresh는 since가 실패 회차에는 전진하지 않고, single은 링크가 늘기 전까지 계속 single이다).
 */
export async function collectCandidates(db: Db, since: Date | null, model: string): Promise<CurateCandidates> {
  const rows = await db
    .select({
      id: methods.id,
      slug: methods.slug,
      name: methods.name,
      origin: methods.origin,
      description: methods.description,
      createdAt: methods.createdAt,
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

  // 첫 회차(since=null)는 fresh를 아예 내지 않는다 — 위 도크의 R4. "전부"가 아니라 "없음"인 쪽이
  // 옳은 이유: 이 갈래가 답하려는 질문은 "지난 회차 이후 **생긴** 것"인데 첫 회차에는 그 답이 없다.
  const fresh: CandidateConcept[] =
    since === null
      ? [] // 위 타입 주석이 없으면 빈 배열이 never[]로 추론돼 아래 map·slice가 유니온에서 막힌다
      : rows
          .filter((r) => r.createdAt > since)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.slug.localeCompare(b.slug))
          .map((r) => byId.get(r.id)!);

  // fresh에 이미 든 개념은 single에서 뺀다 — 새 개념은 거의 항상 링크가 1편이라 빼지 않으면
  // single이 fresh의 사본이 되고 상한 30을 두 번 먹는다.
  const freshIds = new Set(fresh.map((c) => c.id));
  const single = rows
    .filter((r) => !freshIds.has(r.id) && (countByMethod.get(r.id) ?? 0) === 1)
    .map((r) => byId.get(r.id)!)
    .sort((a, b) => a.slug.localeCompare(b.slug));

  // 쌍은 활성 개념의 임베딩 전수 비교(브루트포스 JS). 개념 수가 수백이라 O(n²)로 충분하다
  // (topKSimilar의 같은 판단 — pgvector를 들이지 않는 이유도 같다: PGlite 테스트 호환).
  const vecRows = await db
    .select({ methodId: methodEmbeddings.methodId, vector: methodEmbeddings.vector })
    .from(methodEmbeddings)
    .where(
      and(
        // 활성 개념만 — merged·discarded의 잔존 벡터를 배제(rows가 이미 status='active'다).
        inArray(methodEmbeddings.methodId, rows.map((r) => r.id)),
        // 다른 모델의 벡터는 좌표계가 달라 비교 자체가 성립하지 않는다(위 도크의 model 절).
        eq(methodEmbeddings.model, model),
      ),
    );

  const pairs: CurateCandidates["pairs"] = [];
  for (let i = 0; i < vecRows.length; i++) {
    for (let j = i + 1; j < vecRows.length; j++) {
      const sim = cosine(vecRows[i].vector, vecRows[j].vector);
      // `!(sim >= T)`이지 `sim < T`가 아니다 — 길이가 다른 벡터(모델 교체 잔재)나 손상된 jsonb는
      // cosine에서 NaN을 낼 수 있는데, NaN은 `<` 비교가 **거짓**이라 `sim < T`로 쓰면 문턱을 통과해
      // 버린다. 부정형은 NaN을 확실히 떨어뜨린다. 경계(0.86)는 포함이다.
      if (!(sim >= CURATE_PAIR_MIN_SIM)) continue;
      // 무방향 쌍의 방향을 **slug**로 고정한다(edges의 orderedPair와 같은 관례, 비교도 같은 `<`,
      // 키만 다르다) — 화면·프롬프트·원장에서 같은 쌍이 두 표기로 갈라지지 않게. id가 아니라
      // slug인 이유: `methods.id`는 defaultRandom()이라 id로 정렬하면 같은 데이터에서도 회차마다
      // 방향이 뒤집혀 프롬프트·기대값이 재현되지 않는다. slug는 notNull·unique라 id와 똑같이
      // 전순서를 주면서 난수가 아니다.
      const ci = byId.get(vecRows[i].methodId)!;
      const cj = byId.get(vecRows[j].methodId)!;
      const [a, b] = ci.slug < cj.slug ? [ci, cj] : [cj, ci];
      pairs.push({ a, b, sim });
    }
  }
  // 유사도 내림차순(상한을 먹는 순서 = 수확 기대값 순서). 동점은 slug로 갈라 결과를 결정적으로 만든다.
  pairs.sort(
    (p, q) => q.sim - p.sim || p.a.slug.localeCompare(q.a.slug) || p.b.slug.localeCompare(q.b.slug),
  );

  // 상한은 쌍 → fresh → single 순으로 먹는다(위 도크의 이유).
  let budget = CURATE_BATCH_MAX;
  const cappedPairs = pairs.slice(0, budget);
  budget -= cappedPairs.length;
  const cappedFresh = fresh.slice(0, budget);
  budget -= cappedFresh.length;
  const cappedSingle = single.slice(0, budget);

  return { fresh: cappedFresh, single: cappedSingle, pairs: cappedPairs };
}
