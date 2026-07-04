// 임시 벤치마크: DB의 논문 전문 일부를 컨텍스트로 넣고 Ollama 응답 속도 측정
import postgres from "postgres";

const model = process.argv[2] ?? "qwen3.5:9b";
const sql = postgres(process.env.DATABASE_URL);
const [row] = await sql`SELECT title, left(full_text, 15000) AS ctx FROM papers WHERE status = 'ready' LIMIT 1`;
await sql.end();

const prompt = `다음은 논문 "${row.title}"의 본문 일부다:\n\n${row.ctx}\n\n---\n질문: 이 논문에서 multi-head attention을 쓰는 이유를 한국어 2문장으로 설명해줘.`;

const t0 = Date.now();
const res = await fetch("http://localhost:11434/api/generate", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ model, prompt, stream: false, think: false }),
});
const j = await res.json();
const wall = (Date.now() - t0) / 1000;

console.log("--- 응답 ---");
console.log(j.response?.trim());
console.log("--- 성능 ---");
console.log(
  `model=${model} | wall=${wall.toFixed(1)}s | prefill=${j.prompt_eval_count} tok @ ${(j.prompt_eval_count / (j.prompt_eval_duration / 1e9)).toFixed(0)} tok/s | gen=${j.eval_count} tok @ ${(j.eval_count / (j.eval_duration / 1e9)).toFixed(1)} tok/s`,
);
