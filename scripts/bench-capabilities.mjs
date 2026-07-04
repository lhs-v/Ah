// 확장성 테스트: (1) JSON 구조화 출력(개념 태깅), (2) 네이티브 툴 콜링
// 사용법: node scripts/bench-capabilities.mjs <model>
const model = process.argv[2] ?? "qwen3.5:9b";
const BASE = "http://localhost:11434";

// --- 테스트 1: 구조화 출력 (플랜 3~4의 개념/기관 태깅 시나리오) ---
const abstract =
  "The dominant sequence transduction models are based on complex recurrent or convolutional neural networks. " +
  "We propose the Transformer, based solely on attention mechanisms. Experiments on WMT 2014 machine translation " +
  "show superior quality. Work performed at Google Brain and Google Research.";

const schema = {
  type: "object",
  properties: {
    concepts: { type: "array", items: { type: "string" }, description: "핵심 기술 개념 (한국어 또는 원어)" },
    organizations: { type: "array", items: { type: "string" } },
    one_line_summary_ko: { type: "string" },
  },
  required: ["concepts", "organizations", "one_line_summary_ko"],
};

const t1 = Date.now();
const r1 = await fetch(`${BASE}/api/generate`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    model,
    prompt: `다음 논문 초록에서 핵심 개념과 관련 기관을 추출하고 한 줄 요약을 만들어라:\n\n${abstract}`,
    stream: false,
    think: false,
    format: schema,
  }),
});
const j1 = await r1.json();
let parsed = null;
try {
  parsed = JSON.parse(j1.response);
} catch {}
console.log(`--- [1] 구조화 출력 (${((Date.now() - t1) / 1000).toFixed(1)}s) ---`);
console.log(parsed ? JSON.stringify(parsed, null, 2) : `JSON 파싱 실패: ${j1.response?.slice(0, 200)}`);

// --- 테스트 2: 툴 콜링 (미래 위키 에이전트 시나리오) ---
const t2 = Date.now();
const r2 = await fetch(`${BASE}/api/chat`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    model,
    messages: [
      { role: "user", content: "내 라이브러리에서 attention 메커니즘을 다루는 논문을 찾아서 그 중 가장 오래된 것의 위키 페이지를 갱신해줘." },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "search_library",
          description: "라이브러리에서 논문을 검색한다",
          parameters: {
            type: "object",
            properties: { query: { type: "string" }, sort: { type: "string", enum: ["newest", "oldest", "relevance"] } },
            required: ["query"],
          },
        },
      },
      {
        type: "function",
        function: {
          name: "update_wiki_page",
          description: "논문의 위키 페이지를 갱신한다",
          parameters: {
            type: "object",
            properties: { paper_id: { type: "string" } },
            required: ["paper_id"],
          },
        },
      },
    ],
    stream: false,
    think: false,
  }),
});
const j2 = await r2.json();
const calls = j2.message?.tool_calls;
console.log(`--- [2] 툴 콜링 (${((Date.now() - t2) / 1000).toFixed(1)}s) ---`);
if (calls?.length) {
  for (const c of calls) console.log(`호출: ${c.function.name}(${JSON.stringify(c.function.arguments)})`);
} else {
  console.log(`tool_calls 없음. 텍스트 응답: ${j2.message?.content?.slice(0, 150)}`);
}
