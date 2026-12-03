/**
 * 인입 PDF 받기(fetchArxivPdf — 인입 fetch_pdf 단계가 인자 하나로 부른다)는 기본으로 arXiv 전역 관문(arxiv-api.ts arxivGate — 호출 간 3초,
 * 메타 API·판 PDF·정본 PDF와 같은 관문 하나)을 지난다. 2026-12-03 새 설치 리허설에서 이 경로만 관문 없이 돌아 50편을 17초에 받았다.
 * 관문을 바꿔 끼우는 deps 없이 부르는 길(인입 단계 그대로)을 본다 — 그래서 모듈째 바꾼 관문으로 센다.
 */
import { describe, it, expect, vi } from "vitest";

const gateCalls = vi.hoisted(() => ({ n: 0 }));
vi.mock("@/ingest/arxiv-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ingest/arxiv-api")>()),
  arxivGate: async () => { gateCalls.n++; },
}));

import { fetchArxivPdf } from "@/ingest/fetch-pdf";

describe("fetchArxivPdf — 기본 관문", () => {
  it("deps 없이 부르면(인입 fetch_pdf) arXiv 전역 관문을 한 번 지난다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer, { status: 200, headers: { "content-type": "application/pdf" } })));
    try {
      await fetchArxivPdf("2005.14165");
      expect(gateCalls.n).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
