// 개념 임베딩 — 큐레이터가 "이름이 다른 같은 개념"(스펙 §3.1 c)을 LLM 앞의 **규칙**으로 좁히기 위한
// 벡터 저장소. 논문 임베딩(src/embeddings/store.ts)과 표를 나누는 이유는 셋이다: 키가 다르고
// (method_id가 pk), 입력이 다르고(이름 + 정의 절 — 절이 갱신되면 다시 임베딩해야 한다), 수명이
// 다르다(개념이 병합·폐기로 사라지면 cascade로 같이 사라진다).
//
// 재임베딩 판정은 `text_hash` 한 컬럼이다. 러너가 매 회차 활성 개념을 전수로 훑기 때문에(훅을
// 개념 생성·절 저장 지점에 달지 않는 이유는 아래) 해시 비교가 없으면 회차마다 개념 수만큼
// Ollama를 부른다(실측 147회).
//
// ⚠ 실 `embed` 호출은 **러너만** 한다(플랜 Global Constraints). 그래서 이 모듈은 임베딩 함수를
// import하지 않고 `deps.embed`로 주입받는다 — 웹 요청 경로가 실수로 이 파일을 부르면 목이 없어
// 컴파일에서 막힌다. 갱신 훅도 인입(autoApproveConcept)·절 저장에 달지 않고 T7 runCurate 시작부의
// "임베딩 없는·해시 다른 활성 개념 전수 갱신" 한 곳으로 모은다.
import { createHash } from "node:crypto";
import { and, eq, inArray, ne } from "drizzle-orm";
import { methodEmbeddings, methods, tasks } from "@/db/schema";
// anchors 표는 저장소 한 입구로만 읽고 쓴다(앵커 묶음 — store.ts 머리 계약).
import { listAnchors, setTaskAnchorDef } from "@/anchors/store";
import type { Db } from "@/db/client";
// entity_sections는 직접 select하지 않는다 — 단일 진입점 loadEntitySections를 거치는 것이
// 그 모듈의 계약이다(entity-description.ts 헤더 · 코디네이터 판정 R17).
import { loadEntitySections } from "@/classify/entity-description";

// 코사인은 논문 임베딩(cosineSimilarity)과 같은 계산이다 — 두 벌로 두면 문턱(0.86) 판정이
// 저장소마다 갈라진다. 계산은 그대로 쓰고 이 층의 계약 이름만 붙인다.
export { cosineSimilarity as cosine } from "@/embeddings/model";
import { cosineSimilarity } from "@/embeddings/model";

/**
 * 임베딩 입력 텍스트. 이름 + 정의 절(우리 층), 정의 절이 없으면 이름 + CWC description.
 *
 * 이름만 넣지 않는 이유: 큐레이터가 찾는 것은 표기 변형이 아니라 **같은 것을 가리키는 다른 이름**이라
 * 이름만으로는 규칙 dedup(resolveNewConcepts의 토큰 집합)이 이미 잡은 것만 다시 잡는다.
 * 본문이 공백뿐이면 없는 것으로 본다(entity-description.ts hasContent와 같은 잣대).
 */
export function embeddingTextFor(m: { name: string; description: string | null; definition: string | null }): string {
  const body = m.definition?.trim() || m.description?.trim() || "";
  return body ? `${m.name}\n\n${body}` : m.name;
}

/**
 * 태스크 앵커의 정의 임베딩 입력(앵커 묶음 §2) — 개념의 `embeddingTextFor`와 **같은 규칙**(이름 + 본문,
 * 공백 본문은 없는 것으로)이고 정의 절 자리만 비운다: 스펙이 정한 재료가 이름 + CWC description이다.
 * 한 벌을 그대로 부르는 이유는 두 임베딩이 같은 텍스트 문법이어야 개념 앵커·태스크 앵커의 중심이 같은
 * 척도에서 비교되기 때문이다.
 */
export function taskEmbeddingText(t: { name: string; description: string | null }): string {
  return embeddingTextFor({ name: t.name, description: t.description, definition: null });
}

/**
 * 회차 ①의 **연속** 임베딩 실패 상한 — 이만큼 연달아 실패하면 회차를 실패로 던진다(embed-fix, 2026-10).
 *
 * 한 건의 실패는 그 건만 건너뛴다: 09-27부터 정의 절 1,092자인 "Fine-tuning" 하나가 Ollama 0.35의 500에
 * 걸려 ① 루프가 회차 전체를 버렸다(태스크 앵커 def도 그 뒤라 전부 null로 남았다). 그런데 Ollama가 꺼져
 * 있으면(`fetch failed`) **모든** 건이 실패한다 — 그때 활성 개념 수(147+)만큼 두드리고 "건너뜀 147"로
 * 회차를 성공시키면 고장이 이력에서 사라진다. 둘을 가르는 신호가 "연속"이다: 한 개념만 문제면 다음
 * 건이 성공해 연속이 끊기고, 서버가 죽었으면 끊기지 않는다. 3인 이유: 우연히 문제 개념 둘이 이어져도
 * 회차를 버리지 않을 만큼 크고, 서버가 죽었을 때 헛호출을 몇 번으로 묶을 만큼 작다.
 */
export const CURATE_EMBED_MAX_STREAK = 3;

/** 회차 ①에서 건너뛴 한 건 — `kind`는 method(개념 임베딩) | task(태스크 앵커 정의). 사유는 예외 메시지. */
export type EmbedFailure = { kind: "method" | "task"; id: string; name: string; error: string };

/**
 * 회차 하나의 임베딩 실패 격리기 — 개념 루프와 태스크 앵커가 **한 벌을 같이** 쓴다(연속을 함께 센다:
 * 서버가 개념 루프 끝에서 죽으면 앵커 쪽 첫 실패가 그 연속을 잇는다).
 * - `succeeded()` = embed가 실제로 나가서 저장까지 됐다 → 연속을 끊는다. 해시가 같아 부르지 않은 건
 *   (unchanged)은 서버 상태에 대해 아무것도 말하지 않으므로 끊지도 늘리지도 않는다.
 * - `failed(target, e)` = 실패를 적고(onFailure로 알리고) 연속이 상한에 닿으면 **원래 예외를 그대로** 던진다 —
 *   회차 실패의 사유가 종전과 같은 문구(`fetch failed`·`ollama embed …`)로 남는다.
 */
export type EmbedFailureGuard = {
  readonly failures: readonly EmbedFailure[];
  succeeded(): void;
  failed(target: Omit<EmbedFailure, "error">, e: unknown): void;
};

export function embedFailureGuard(onFailure?: (f: EmbedFailure) => void): EmbedFailureGuard {
  const failures: EmbedFailure[] = [];
  let streak = 0;
  return {
    failures,
    succeeded() { streak = 0; },
    failed(target, e) {
      const f: EmbedFailure = { ...target, error: e instanceof Error ? e.message : String(e) };
      failures.push(f);
      onFailure?.(f);
      if (++streak >= CURATE_EMBED_MAX_STREAK) throw e;
    },
  };
}

/**
 * 태스크 앵커의 `def_vector`를 채운다 — 대상은 kind='task' ∧ (def 없음 ∨ def_model이 회차 모델과 다름).
 * 웹(앵커 지정 API)은 Ollama를 부르지 않으므로 지정 시점엔 null이고, 그 사이 로더의 중심은 링크 합뿐이다
 * (스펙 §1 A'≈C). 모델 조건은 로더가 def_model = 현재 모델일 때만 def를 쓰기 때문이다(R12 — `refreshMethodEmbedding`의
 * 해시∧모델 조건과 같은 이유). 태스크 행이 없는 앵커(FK 없음 — 판정 R1)는 건너뛴다(로더가 noMaterial로 그린다).
 * 읽기는 listAnchors, 쓰기는 setTaskAnchorDef — anchors 표를 여기서 직접 만지지 않는다. 반환 = 갱신한 행 수.
 * 개념 앵커는 대상이 아니다(method_embeddings — 위 ① 루프가 갱신한다).
 *
 * 한 앵커의 실패는 그 앵커만 건너뛴다(`guard` — 위 CURATE_EMBED_MAX_STREAK). 호출자(runCurate)는 개념 루프와
 * 같은 guard를 넘겨 연속을 한 벌로 센다. guard가 **필수**인 이유: 기본값을 두면 실패가 아무도 안 읽는 목록에
 * 조용히 삼켜진다(건너뜀 수·사유가 회차 요약에서 사라진다).
 */
export async function refreshTaskAnchorDefs(
  db: Db,
  deps: { embed: (t: string) => Promise<number[]>; model: string; shouldStop?: () => boolean; guard: EmbedFailureGuard },
): Promise<number> {
  const rows = (await listAnchors(db)).filter((r) => r.kind === "task"); // position asc
  if (rows.length === 0) return 0;
  const taskRows = await db.select({ id: tasks.id, name: tasks.name, description: tasks.description })
    .from(tasks).where(inArray(tasks.id, rows.map((r) => r.entityId)));
  const taskById = new Map(taskRows.map((t) => [t.id, t]));
  const { guard } = deps;
  let updated = 0;
  for (const r of rows) {
    if (deps.shouldStop?.()) break; // 남은 행은 다음 회차가 잇는다(① 루프와 같은 규율)
    const t = taskById.get(r.entityId);
    if (!t) continue;
    if (r.defVector != null && r.defModel === deps.model) continue;
    // try는 embed 호출만이 아니라 setTaskAnchorDef의 DB 쓰기 오류도 같은 "건너뜀"으로 센다(연속 상한도 같이).
    try {
      const vector = await deps.embed(taskEmbeddingText(t));
      // 빈 벡터는 저장하지 않는다 — refreshMethodEmbedding의 같은 가드(영벡터는 조용히 "재료 있음"이 된다).
      if (vector.length === 0) throw new Error(`빈 임베딩 응답(task anchor ${r.id})`);
      await setTaskAnchorDef(db, r.id, vector, deps.model);
    } catch (e) {
      // 그 앵커의 def는 이전 값 그대로(보통 null — 로더는 링크 합 중심으로 그린다). 다음 회차가 다시 시도한다.
      guard.failed({ kind: "task", id: r.entityId, name: t.name }, e);
      continue;
    }
    guard.succeeded();
    updated++;
  }
  return updated;
}

/** 임베딩 입력 텍스트의 sha256(hex). 재임베딩 여부를 가르는 유일한 잣대. */
function textHashOf(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * 개념 하나의 임베딩을 최신으로 만든다.
 *
 * - `missing` = 그 개념 행이 없다(병합·삭제 경합) — 호출자는 조용히 넘어간다.
 * - `unchanged` = 입력 텍스트 해시가 같다 — **embed를 부르지 않는다**(전수 스캔을 싸게 만드는 지점).
 * - `updated` = 임베딩해서 upsert했다.
 *
 * status는 보지 않는다 — 활성 개념만 훑는 것은 호출자(T7 runCurate)의 판단이고, 여기는
 * "이 개념의 벡터를 맞춰라"는 원자 기계다(merge-method.ts가 트리거를 모르는 것과 같은 층 나눔).
 */
export async function refreshMethodEmbedding(
  db: Db,
  methodId: string,
  deps: { embed: (t: string) => Promise<number[]>; model: string },
): Promise<"updated" | "unchanged" | "missing"> {
  const [m] = await db.select().from(methods).where(eq(methods.id, methodId));
  if (!m) return "missing";

  // entity_sections는 다형(kind 없는 select는 다른 kind와 섞일 위험)이라 직접 select하지 않고
  // 단일 진입점 loadEntitySections를 거친다(entity-description.ts 헤더의 모듈 계약 · R17).
  // 호출 1편이라 배열 인자(`[methodId]`)를 쓰는 비용은 없다 — candidates.ts collectCandidates가
  // 여러 개념을 한 번에 로드하는 것과 같은 함수, 다른 크기의 입력일 뿐이다.
  const sections = await loadEntitySections(db, "method", [methodId]);
  const definition = sections.get(methodId)?.definition?.text ?? null;

  const text = embeddingTextFor({ name: m.name, description: m.description, definition });
  const textHash = textHashOf(text);

  const model = deps.model;
  const [existing] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, methodId));
  // 해시 **와** 모델이 둘 다 같아야 건너뛴다. 해시만 보면 모델을 갈아 끼운 회차에 옛 벡터가
  // 새 모델 이름 없이 그대로 남고(텍스트는 안 바뀌었으니 영원히 unchanged), 쌍 비교가 서로 다른
  // 모델의 좌표계를 섞는다 — 0.86 문턱이 뜻을 잃는 지점이다(schema.ts methodEmbeddings.model 주석).
  if (existing?.textHash === textHash && existing.model === model) return "unchanged";

  const vector = await deps.embed(text);
  // 빈 벡터는 저장하지 않는다 — cosine이 영벡터에 0을 돌려주므로 조용히 "아무와도 안 닮은 개념"이
  // 되어 후보에서 사라진다(model.ts embed의 같은 가드가 여기까지 닿지 않는다: 목 주입 경로가 있다).
  if (vector.length === 0) throw new Error(`빈 임베딩 응답(method ${methodId})`);
  // ⚠ defaultNow()는 insert 전용 — upsert의 update 쪽은 손으로 채워야 실제로 갱신된다
  // (이 리포의 알려진 함정: schema.ts entity_sections updatedAt 주석).
  const updatedAt = new Date();
  await db
    .insert(methodEmbeddings)
    .values({ methodId, model, vector, textHash, updatedAt })
    .onConflictDoUpdate({ target: methodEmbeddings.methodId, set: { model, vector, textHash, updatedAt } });
  return "updated";
}

/**
 * 개념 페이지 ⑤ 관련 개념 한 줄 — 유사도는 화면에서 %로 표기한다.
 *
 * 이름이 `RelatedConcept`가 아닌 이유(R18): T8이 `@/classify/enrich-neighbors`에 **공유 논문** 기준
 * 이웃 `NeighborConcept = { slug; name; sharedPapers }`를 둔다. 둘 다 화면에선 "관련 개념"이지만
 * 술어가 달라(임베딩 코사인 ↔ 같은 논문에 함께 등장) 같은 이름을 쓰면 import 한 줄로 형상이 바뀐다.
 */
export type EmbeddingNeighbor = { id: string; slug: string; name: string; sim: number };

/**
 * 임베딩 이웃 상위 N(스펙 §4 ⑤). 문턱이 없는 것이 `collectCandidates`와의 차이다(저쪽은
 * CURATE_PAIR_MIN_SIM 위 쌍만 — 판정에 올릴 후보라서). 여기는 "가장 가까운 다섯"을 그대로 보인다.
 *
 * 같은 `model` 행만 비교한다: 모델이 섞이면 차원 불일치로 코사인이 NaN이 되거나(길이 다름) 척도가
 * 달라 순위가 거짓이 된다. 정렬은 유사도 내림 → slug 오름(동점 결정론 — 이 리포 관례).
 * 전량 로드 후 메모리 정렬인 이유: 개념 147종 규모에서 pgvector 없이 SQL로 코사인을 돌릴 이유가
 * 없다. 바꿔야 하는 조건은 개념이 수천 종에 닿을 때다(그때는 pgvector + ivfflat).
 */
export async function loadRelatedConcepts(db: Db, methodId: string, limit = 5): Promise<EmbeddingNeighbor[]> {
  const [mine] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, methodId));
  if (!mine) return [];

  const rows = await db.select({
    id: methods.id, slug: methods.slug, name: methods.name, vector: methodEmbeddings.vector,
  })
    .from(methodEmbeddings)
    .innerJoin(methods, eq(methods.id, methodEmbeddings.methodId))
    .where(and(
      eq(methodEmbeddings.model, mine.model),
      eq(methods.status, "active"),
      ne(methods.id, methodId),
    ));

  return rows
    // 위에서 `cosine`이라는 계약 이름으로 재수출하는 바로 그 계산이다(재수출은 지역 바인딩을 만들지
    // 않아 여기서는 원래 이름으로 부른다 — 두 벌이 아니라 한 벌의 두 이름).
    .map((r) => ({ id: r.id, slug: r.slug, name: r.name, sim: cosineSimilarity(mine.vector, r.vector) }))
    .sort((a, b) => b.sim - a.sim || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, limit);
}
