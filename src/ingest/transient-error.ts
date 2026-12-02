/**
 * 일시 실패(다시 하면 될 수 있는 실패)인가 — 수확의 한 판정(2026-12-02 runners/harvest.ts에서 옮김). 소비자 둘:
 *  · 러너(src/jobs/runners/harvest.ts partialReason) — 일시 실패가 있으면 회차가 partial.
 *  · 수확 반복문(src/ingest/harvest.ts s2RoundRetry를 쓰는 harvestBatch) — S2가 거절한 논문만 회차 끝에 한 번 더(결정적 실패는 다시 보내도 같다).
 */

/** HTTP 상태 토큰 — 실 클라이언트가 던지는 형식에 고정한다: s2Get `Semantic Scholar <status>: <body>`,
 *  cwcGet `CWC <status>: <body>`, conferences getJson `HTTP <status> <url>`. 응답 본문(body)에 섞인 숫자·
 *  "rate limit" 같은 말로 판정이 흔들리지 않게, 상태 토큰이 있으면 **그 상태만** 본다(429·5xx — 520~529 포함). */
const STATUS_TOKEN = /(?:Semantic Scholar|CWC|HTTP) (\d{3})\b/;
/** 상태 토큰이 없는 실패(연결 자체가 안 됨)의 네트워크 어휘 — undici `fetch failed`·Node 소켓 오류 코드·타임아웃. */
const NETWORK = /fetch failed|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|UND_ERR_[A-Z_]+|socket hang up|TimeoutError|timed out/;
export function isTransientHarvestError(msg: string): boolean {
  const status = STATUS_TOKEN.exec(msg);
  if (status) {
    const code = Number(status[1]);
    return code === 429 || (code >= 500 && code <= 599);
  }
  return NETWORK.test(msg);
}
