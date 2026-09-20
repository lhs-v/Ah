const DEFAULT_MODEL = "mxbai-embed-large";

/**
 * 이 프로세스가 쓸 임베딩 모델 이름 — **순수**(네트워크 없음·부수효과 없음).
 *
 * 이름만 필요한 자리가 셋이다: 실 호출(embed 아래), 개념 임베딩 행의 `model` 컬럼과 그 행을 골라
 * 읽는 쿼리(curate/run.ts → refreshMethodEmbedding·collectCandidates), 논문 임베딩 upsert
 * (ingest/steps.ts). 셋이 각자 `process.env.OLLAMA_EMBED_MODEL ?? "mxbai-…"`를 적고 있으면
 * 기본값 하나를 바꿀 때 한 곳이 남아 **저장은 되는데 아무도 못 읽는** 행이 생긴다(쌍 후보 0).
 * 그래서 값의 출처를 이 함수 하나로 모은다. 순수라서 "실 embed 호출은 러너만"이라는 규율과도
 * 어긋나지 않는다 — 부르는 쪽이 이 함수를 써도 Ollama에 아무것도 안 나간다.
 */
export function embedModelName(): string {
  return process.env.OLLAMA_EMBED_MODEL ?? DEFAULT_MODEL;
}

/** Ollama /api/embeddings로 텍스트 하나를 임베딩한다. */
export async function embed(text: string): Promise<number[]> {
  const model = embedModelName();
  const base = process.env.OLLAMA_BASE_URL ?? "http://localhost:11434";
  const res = await fetch(`${base}/api/embeddings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ model, prompt: text }),
  });
  if (!res.ok) throw new Error(`ollama embed ${res.status}: ${await res.text()}`);
  const json = await res.json();
  const vec = json.embedding;
  if (!Array.isArray(vec) || vec.length === 0) throw new Error("빈 임베딩 응답");
  return vec;
}

/** 코사인 유사도. 영벡터는 0. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}
