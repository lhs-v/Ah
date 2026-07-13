// S2 응답 일회성 탐침 (DB 결함 진단용, 2026-07-13). 사용: node scripts/s2-probe.mjs "<graph/v1 경로>"
// .env.local의 S2_API_KEY를 앱과 동일하게(따옴표·CRLF 정리) 읽어 조회, 429면 65초 후 1회 재시도.
import fs from "node:fs";

const line = fs.readFileSync(".env.local", "utf8").split(/\r?\n/).find((l) => l.startsWith("S2_API_KEY="));
let key = line ? line.slice("S2_API_KEY=".length).trim() : "";
if (key.startsWith('"') && key.endsWith('"')) key = key.slice(1, -1);

const path = process.argv[2];
if (!path) throw new Error("경로 인자 필요");
const url = `https://api.semanticscholar.org/graph/v1${path}`;

for (let attempt = 0; attempt < 2; attempt++) {
  const res = await fetch(url, { headers: key ? { "x-api-key": key } : {} });
  const text = await res.text();
  if (res.status === 429 && attempt === 0) {
    console.log("429 — 65초 대기 후 재시도");
    await new Promise((r) => setTimeout(r, 65_000));
    continue;
  }
  console.log("status:", res.status);
  try {
    const j = JSON.parse(text);
    if (Array.isArray(j.data)) console.log("data_len:", j.data.length, "next:", j.next ?? null);
  } catch {}
  console.log(text.slice(0, 400));
  break;
}
