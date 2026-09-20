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
import { eq } from "drizzle-orm";
import { methodEmbeddings, methods } from "@/db/schema";
import type { Db } from "@/db/client";
// entity_sections는 직접 select하지 않는다 — 단일 진입점 loadEntitySections를 거치는 것이
// 그 모듈의 계약이다(entity-description.ts 헤더 · 코디네이터 판정 R17).
import { loadEntitySections } from "@/classify/entity-description";

// 코사인은 논문 임베딩(cosineSimilarity)과 같은 계산이다 — 두 벌로 두면 문턱(0.86) 판정이
// 저장소마다 갈라진다. 계산은 그대로 쓰고 이 층의 계약 이름만 붙인다.
export { cosineSimilarity as cosine } from "@/embeddings/model";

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
  deps: { embed: (t: string) => Promise<number[]> },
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

  const [existing] = await db.select().from(methodEmbeddings).where(eq(methodEmbeddings.methodId, methodId));
  if (existing?.textHash === textHash) return "unchanged";

  const vector = await deps.embed(text);
  // 모델 이름의 원천은 embed 구현과 같은 환경변수다(ingest/steps.ts:238과 같은 식).
  const model = process.env.OLLAMA_EMBED_MODEL ?? "mxbai-embed-large";
  // ⚠ defaultNow()는 insert 전용 — upsert의 update 쪽은 손으로 채워야 실제로 갱신된다
  // (이 리포의 알려진 함정: schema.ts entity_sections updatedAt 주석).
  const updatedAt = new Date();
  await db
    .insert(methodEmbeddings)
    .values({ methodId, model, vector, textHash, updatedAt })
    .onConflictDoUpdate({ target: methodEmbeddings.methodId, set: { model, vector, textHash, updatedAt } });
  return "updated";
}
