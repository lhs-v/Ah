const DEFAULT_MODEL = "mxbai-embed-large";

/** Ollama /api/embeddings로 텍스트 하나를 임베딩한다. */
export async function embed(text: string): Promise<number[]> {
  const model = process.env.OLLAMA_EMBED_MODEL ?? DEFAULT_MODEL;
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
