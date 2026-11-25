import { describe, it, expect, vi, afterEach } from "vitest";
import {
  s2ByArxivId,
  s2MatchByTitle,
  toPaperMeta,
  s2CitationContexts,
  toReferenceItem,
  makeRateGate,
  retryDelayMs,
  s2AuthorDetails,
  s2AuthorsBatch,
  s2AuthorHarvest,
  chunkAuthorsForBatch,
  S2_AUTHOR_BATCH_MAX,
  S2_AUTHOR_BATCH_PAPER_BUDGET,
  toAuthorPaperSnap,
  s2RetryCount,
  resetS2RetryCount,
  S2_MIN_INTERVAL_MS,
  S2_MAX_INTERVAL_MS,
  nextS2Interval,
  s2Interval,
  resetS2Interval,
  setS2GateForTest,
  s2RecommendForPaper,
  s2PaperForRecommend,
  s2SearchRecent,
  s2CitationCountsBatch,
  toBatchFacts,
  S2_BATCH_MAX,
} from "@/ingest/semantic-scholar";

describe("makeRateGate — 전역 S2 레이트 게이트 (키 계약: 전 엔드포인트 합산 1rps)", () => {
  it("동시 호출을 직렬화해 최소 간격을 강제한다", async () => {
    const gate = makeRateGate(60);
    const t0 = Date.now();
    const stamps: number[] = [];
    await Promise.all([1, 2, 3].map(async () => { await gate(); stamps.push(Date.now() - t0); }));
    stamps.sort((a, b) => a - b);
    expect(stamps[1] - stamps[0]).toBeGreaterThanOrEqual(50); // 타이머 오차 마진 10ms
    expect(stamps[2] - stamps[1]).toBeGreaterThanOrEqual(50);
  });
  it("간격이 이미 지난 뒤의 호출은 대기 없이 통과한다", async () => {
    const gate = makeRateGate(30);
    await gate();
    await new Promise((r) => setTimeout(r, 45));
    const t = Date.now();
    await gate();
    expect(Date.now() - t).toBeLessThan(25);
  });
});

// 2026-10-19 잡 실패 조사 B3 — S2 키 한도 1초 1건: 호출 **사이**(앞 응답이 온 뒤 → 다음 요청) 최소 S2_MIN_INTERVAL_MS. 최근 2주 s2·authors
// 회차가 429로 partial이었다. 가짜 fetch가 응답에 300ms 걸려도(옛 시작-시작 관문이면 둘째 요청이 첫 응답 800ms 뒤에 나간다) 1초를 지킨다.
describe("s2Get 호출 간격 — 모듈 단일 큐(B3)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("상수 1000ms · 동시에 부른 두 호출도 한 번에 하나, 둘째 요청은 첫 응답 뒤 ≥ 1000ms에 나간다", async () => {
    expect(S2_MIN_INTERVAL_MS).toBe(1000);
    const spans: { start: number; end: number }[] = [];
    vi.stubGlobal("fetch", vi.fn(async () => {
      const span = { start: Date.now(), end: 0 };
      spans.push(span);
      await new Promise((r) => setTimeout(r, 300));
      span.end = Date.now();
      return new Response(JSON.stringify(S2_PAPER));
    }));
    await Promise.all([s2ByArxivId("1706.03762"), s2ByArxivId("1706.03762")]);
    expect(spans).toHaveLength(2);
    expect(spans[1].start - spans[0].end).toBeGreaterThanOrEqual(S2_MIN_INTERVAL_MS);
  });
});

const S2_PAPER = {
  paperId: "abc123",
  title: "Attention Is All You Need",
  abstract: "The dominant sequence transduction models...",
  venue: "Neural Information Processing Systems",
  publicationDate: "2017-06-12",
  externalIds: { ArXiv: "1706.03762" },
  authors: [
    { name: "Ashish Vaswani", affiliations: ["Google Brain"] },
    { name: "Noam Shazeer", affiliations: [] },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetS2Interval(); // 한 테스트의 429가 늘린 간격이 다음 테스트의 대기로 새지 않게
  setS2GateForTest(null);
});

// 2026-11-25 — S2가 키 사용자도 부하로 조인다(실측: 3초에 한 번씩 보내도 200·429가 번갈아). 간격이 S2를 따라간다(nextS2Interval).
describe("S2 간격이 S2를 따라간다 — 429면 두 배, 성공이면 1초로 돌아간다", () => {
  it("nextS2Interval — 429 두 배(상한 16초) · 성공·404 0.8배(하한 1초) · 5xx·망은 그대로", () => {
    expect(S2_MAX_INTERVAL_MS).toBe(16_000);
    expect([1000, 2000, 8000, 16_000].map((c) => nextS2Interval(c, 429))).toEqual([2000, 4000, 16_000, 16_000]);
    expect([8000, 1200, 1000].map((c) => nextS2Interval(c, 200))).toEqual([6400, 1000, 1000]);
    expect(nextS2Interval(4000, 404)).toBe(3200);
    expect([nextS2Interval(4000, 503), nextS2Interval(4000, null), nextS2Interval(4000, 400)]).toEqual([4000, 4000, 4000]);
  });

  it("연속 429(첫 요청 + 재시도 2) 뒤 간격 8초 · 다음 성공 뒤 6.4초 — 다음 요청은 그만큼 뒤에 나간다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      let n = 0;
      vi.stubGlobal("fetch", vi.fn(async () => (n++ < 3 ? new Response("slow down", { status: 429 }) : new Response(JSON.stringify(S2_PAPER)))));
      const first = s2ByArxivId("2401.00001").catch((e: unknown) => String(e));
      await vi.runAllTimersAsync();
      expect(await first).toContain("Semantic Scholar 429");
      expect(s2Interval()).toBe(8000);
      const second = s2ByArxivId("1706.03762");
      await vi.runAllTimersAsync();
      expect((await second)?.title).toBe("Attention Is All You Need");
      expect(s2Interval()).toBe(6400);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("프로세스 사이 관문(s2-gate) — 쥐고 보내고, 값은 바로 넘기고, 간격 뒤에 놓는다", () => {
  it("순서: 잠금 → 요청 → (부른 쪽은 값을 받는다) → 간격 → 놓기 · 다음 요청은 놓은 뒤에", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const events: string[] = [];
      setS2GateForTest(async () => {
        events.push("잠금");
        return { release: async () => { events.push("놓기"); } };
      });
      vi.stubGlobal("fetch", vi.fn(async () => { events.push("요청"); return new Response(JSON.stringify(S2_PAPER)); }));
      const a = s2ByArxivId("1706.03762");
      const b = s2ByArxivId("1706.03762");
      await vi.advanceTimersByTimeAsync(0);
      expect((await a)?.title).toBe("Attention Is All You Need");
      expect(events).toEqual(["잠금", "요청"]); // 값은 이미 넘겼다 — 잠금은 간격 동안 더 쥔다
      await vi.runAllTimersAsync();
      await b;
      expect(events).toEqual(["잠금", "요청", "놓기", "잠금", "요청", "놓기"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("잠금을 못 쥐면(null — 테스트·DB 없음) 프로세스 안 줄만으로 간다", async () => {
    setS2GateForTest(async () => null);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(S2_PAPER))));
    expect((await s2ByArxivId("1706.03762"))?.title).toBe("Attention Is All You Need");
  });
});

describe("s2ByArxivId", () => {
  it("arXiv ID로 논문을 조회해 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(S2_PAPER))));
    const meta = await s2ByArxivId("1706.03762");
    expect(meta?.title).toBe("Attention Is All You Need");
    expect(meta?.authors[0]).toEqual({ name: "Ashish Vaswani", affiliation: "Google Brain", affiliations: ["Google Brain"], authorId: null });
  });

  it("404면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not found", { status: 404 })));
    expect(await s2ByArxivId("0000.00000")).toBeNull();
  });
});

describe("s2MatchByTitle", () => {
  it("타이틀 매치 결과의 첫 항목을 매핑한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ data: [{ ...S2_PAPER, matchScore: 180 }] }))),
    );
    const meta = await s2MatchByTitle("Attention Is All You Need");
    expect(meta?.s2Id).toBe("abc123");
    expect(meta?.arxivId).toBe("1706.03762");
  });

  it("매치 없음(404)이면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    expect(await s2MatchByTitle("nonexistent paper xyz")).toBeNull();
  });
});

describe("toPaperMeta", () => {
  it("venue/abstract가 없어도 동작한다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [] });
    expect(meta?.venue).toBeNull();
    expect(meta?.publicationDate).toBeNull();
  });

  it("title이 없으면 null (needs_review로 흘러가야 함)", () => {
    expect(toPaperMeta({ paperId: "x", authors: [] })).toBeNull();
  });

  it("openAccessPdf.url이 빈 문자열(S2 CLOSED 꼴)이면 null — 논문 메타·참고문헌 항목 둘 다(2026-10-21: 빈 문자열이 추천 수집 경로로 읽혀 3,555행)", () => {
    expect(toPaperMeta({ paperId: "x", title: "T", authors: [], openAccessPdf: { url: "", status: "CLOSED" } })?.openAccessPdfUrl).toBeNull();
    expect(toPaperMeta({ paperId: "x", title: "T", authors: [], openAccessPdf: { url: "https://a/b.pdf" } })?.openAccessPdfUrl).toBe("https://a/b.pdf");
    const ref = toReferenceItem({ citedPaper: { paperId: "y", title: "R", openAccessPdf: { url: "" } } });
    expect(ref?.citedOpenAccessPdfUrl).toBeNull();
  });

  it("name 없는 저자는 걸러낸다", () => {
    const meta = toPaperMeta({ paperId: "x", title: "T", authors: [{ name: null }, { name: "Kim", affiliations: [] }] });
    expect(meta?.authors).toEqual([{ name: "Kim", affiliation: null, affiliations: [], authorId: null }]);
  });

  it("affiliations 전체 목록(기관 후속 ⑤) — 문자열만·trim·빈 값 제외·중복 제거(첫 등장 순서) · affiliation = 첫 항목", () => {
    const meta = toPaperMeta({
      paperId: "x", title: "T",
      authors: [
        { name: "Kim", affiliations: ["  ", " MIT ", 7, null, "Google", "MIT"] },
        { name: "Lee" }, // affiliations 부재
      ],
    });
    expect(meta?.authors).toEqual([
      { name: "Kim", affiliation: "MIT", affiliations: ["MIT", "Google"], authorId: null },
      { name: "Lee", affiliation: null, affiliations: [], authorId: null },
    ]);
  });
});

describe("s2CitationContexts", () => {
  const CITATIONS = {
    data: [
      {
        isInfluential: false,
        contexts: ["Later work [3] built on this."],
        intents: ["background"],
        citingPaper: { paperId: "s2-b", title: "Follow-up B", externalIds: { ArXiv: "2001.00002" } },
      },
      {
        isInfluential: true,
        contexts: ["We adopt the attention mechanism of [1].", "Our method extends [1]."],
        intents: ["methodology"],
        citingPaper: { paperId: "s2-a", title: "Follow-up A", externalIds: { ArXiv: "2001.00001" } },
      },
    ],
  };

  it("영향력 있는 인용을 앞세워 컨텍스트를 평탄화한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(CITATIONS))));
    const items = await s2CitationContexts("abc123", 10);
    expect(items[0]).toEqual({
      source: "s2_context",
      text: "We adopt the attention mechanism of [1].",
      intent: "methodology",
      isInfluential: true,
      citingTitle: "Follow-up A",
      citingS2Id: "s2-a",
      citingArxivId: "2001.00001",
      url: "https://arxiv.org/abs/2001.00001",
    });
    expect(items).toHaveLength(3);
    expect(items[2].citingTitle).toBe("Follow-up B");
  });

  it("limit으로 자른다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(CITATIONS))));
    expect(await s2CitationContexts("abc123", 1)).toHaveLength(1);
  });

  it("404면 빈 배열", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2CitationContexts("x", 10)).toEqual([]);
  });

  it("S2_API_KEY가 있으면 x-api-key 헤더를 붙인다", async () => {
    vi.stubEnv("S2_API_KEY", "key123");
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [] })));
    vi.stubGlobal("fetch", fetchMock);
    await s2CitationContexts("abc123", 10);
    const [, init] = fetchMock.mock.calls[0] as unknown as [unknown, RequestInit];
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe("key123");
  });

  it("citing 논문의 s2Id/arxivId를 매핑한다 (인용 엣지 노드 조인용)", async () => {
    const withIds = {
      data: [
        {
          isInfluential: true,
          contexts: ["We adopt [1]."],
          intents: ["methodology"],
          citingPaper: { paperId: "s2-citing-1", title: "Follow-up A", externalIds: { ArXiv: "2001.00001" } },
        },
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(withIds))));
    const items = await s2CitationContexts("abc123", 10);
    expect(items[0].citingS2Id).toBe("s2-citing-1");
    expect(items[0].citingArxivId).toBe("2001.00001");
  });

  it("citing paperId가 없으면 null (조인 불가 항목도 컨텍스트는 보존)", async () => {
    const noId = {
      data: [{ isInfluential: true, contexts: ["c"], intents: [], citingPaper: { title: "X" } }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(noId))));
    const items = await s2CitationContexts("abc123", 10);
    expect(items[0].citingS2Id).toBeNull();
    expect(items[0].citingArxivId).toBeNull();
  });
});

describe("toPaperMeta — 계량·tldr·doi·authorId 확장 (§2.1·§2.2)", () => {
  it("toPaperMeta가 계량·tldr·doi·openAccessPdf·authorId를 매핑한다 (§2.1·§2.2)", () => {
    const meta = toPaperMeta({
      paperId: "s2x", title: "T", citationCount: 120000, influentialCitationCount: 9000,
      referenceCount: 40, fieldsOfStudy: ["Computer Science"], tldr: { text: "한줄" },
      externalIds: { ArXiv: "1706.03762", DOI: "10.1/x" }, openAccessPdf: { url: "https://x/pdf" },
      authors: [{ authorId: "1741101", name: "Ashish Vaswani", affiliations: [] }],
    })!;
    expect(meta.citationCount).toBe(120000);
    expect(meta.tldr).toBe("한줄");
    expect(meta.doi).toBe("10.1/x");
    expect(meta.openAccessPdfUrl).toBe("https://x/pdf");
    expect(meta.authors[0].authorId).toBe("1741101");
  });

  it("toPaperMeta는 계량 부재 시 null·빈 배열로 안전하다", () => {
    const meta = toPaperMeta({ paperId: "a", title: "T" })!;
    expect(meta.citationCount).toBeNull();
    expect(meta.fieldsOfStudy).toEqual([]);
    expect(meta.authors).toEqual([]);
  });
});

describe("toReferenceItem — cited 실체 매핑 (§2.3)", () => {
  it("toReferenceItem이 cited 실체 필드를 매핑한다 (§2.3)", () => {
    const r = toReferenceItem({
      intents: ["methodology"], isInfluential: true,
      citedPaper: { paperId: "p1", title: "LayerNorm", year: 2016, citationCount: 30000,
        authors: [{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }],
        openAccessPdf: { url: "https://oa/p1" }, externalIds: { ArXiv: "1607.06450", DOI: "10.2/y" } },
    })!;
    expect(r.citedTitle).toBe("LayerNorm");
    expect(r.citedYear).toBe(2016);
    expect(r.citedAuthors).toEqual(["A", "B", "C"]); // 표시용 상위 3인
    expect(r.citedCitationCount).toBe(30000);
    expect(r.citedOpenAccessPdfUrl).toBe("https://oa/p1");
  });
});

describe("retryDelayMs — 429/5xx 지수 백오프 곡선", () => {
  it("5s에서 배증해 60s에 캡된다 (공식 클라이언트와 동일)", () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(retryDelayMs)).toEqual([
      5000, 10000, 20000, 40000, 60000, 60000, 60000,
    ]);
  });
});

describe("s2Get 재시도 — 상한 2회(5 + 10초)·30초 시간 상한·재시도 수 눈금(10-04: 요청 하나가 데몬을 오래 붙잡지 않게)", () => {
  afterEach(() => { vi.useRealTimers(); });
  /** 실 클라이언트를 부르고 백오프(setTimeout)를 가짜 시계로 소진시킨다. setTimeout만 가짜로 — Date까지 가짜면 전역 레이트
   *  게이트(lastAt)가 미래 시각을 기억해 뒤 테스트가 그만큼 실제로 기다린다. */
  async function settle<T>(call: () => Promise<T>): Promise<{ value?: T; error?: string }> {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const out: { value?: T; error?: string } = {};
    const p = call().then((v) => { out.value = v; }, (e: unknown) => { out.error = String(e); });
    await vi.runAllTimersAsync();
    await p;
    return out;
  }
  it("429가 이어지면 3번 두드리고(첫 요청 + 재시도 2) 던진다 — 재시도 수 2", async () => {
    const fetchMock = vi.fn(async () => new Response("slow down", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    resetS2RetryCount();
    const out = await settle(() => s2ByArxivId("2401.00001"));
    expect(out.error).toBe("Error: Semantic Scholar 429: slow down");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(s2RetryCount()).toBe(2);
  });
  it("5xx 한 번 뒤 성공 — 값을 돌려주고 재시도 수 1 · 리셋하면 0", async () => {
    let n = 0;
    vi.stubGlobal("fetch", vi.fn(async () =>
      n++ === 0 ? new Response("unavailable", { status: 503 }) : new Response(JSON.stringify(S2_PAPER))));
    resetS2RetryCount();
    const out = await settle(() => s2ByArxivId("1706.03762"));
    expect(out.value?.title).toBe("Attention Is All You Need");
    expect(s2RetryCount()).toBe(1);
    resetS2RetryCount();
    expect(s2RetryCount()).toBe(0);
  });
  it("fetch가 던지면(시간 초과·연결 실패) 재시도하고, 소진되면 받은 예외 그대로 던진다", async () => {
    const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const fetchMock = vi.fn(async () => { throw timeout(); });
    vi.stubGlobal("fetch", fetchMock);
    resetS2RetryCount();
    const out = await settle(() => s2ByArxivId("2401.00001"));
    expect(out.error).toBe("TimeoutError: The operation was aborted due to timeout");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(s2RetryCount()).toBe(2);
  });
  it("요청마다 시간 상한 신호를 싣는다 · 404·그 밖의 4xx는 재시도하지 않는다", async () => {
    const fetchMock = vi.fn(async () => new Response("bad", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    resetS2RetryCount();
    await expect(s2ByArxivId("2401.00001")).rejects.toThrow("Semantic Scholar 400");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(s2RetryCount()).toBe(0);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("s2AuthorDetails — fields 확장(§8.1: affiliations·homepage — S2 프로필 값, 표시만 · 기관 스펙 §15.1)", () => {
  it("affiliations·homepage를 fields에 싣고 매핑한다(문자열 아닌 항목은 버림)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      authorId: "A1", hIndex: 74, paperCount: 120, citationCount: 300000,
      affiliations: ["OpenAI", 7, null, "Google"], homepage: "https://example.org/ilya",
    })));
    vi.stubGlobal("fetch", fetchMock);
    const d = await s2AuthorDetails("A1");
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain("/author/A1?fields=hIndex,paperCount,citationCount,affiliations,homepage");
    expect(d).toEqual({
      hIndex: 74, paperCount: 120, citationCount: 300000,
      affiliations: ["OpenAI", "Google"], homepage: "https://example.org/ilya",
    });
  });
  it("affiliations·homepage 부재 시 []·null — 404면 null", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ authorId: "A1" }))));
    expect(await s2AuthorDetails("A1")).toEqual({
      hIndex: null, paperCount: null, citationCount: null, affiliations: [], homepage: null,
    });
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2AuthorDetails("A1")).toBeNull();
  });
});

describe("toAuthorPaperSnap — 저자 논문 1건 순수 매핑(§8.1 — toReferenceItem 관례)", () => {
  it("paperId·title 필수, 나머지는 null 안전·arxivId는 externalIds.ArXiv", () => {
    expect(toAuthorPaperSnap({
      paperId: "p1", title: "T1", year: 2024, venue: "NeurIPS", citationCount: 12,
      externalIds: { ArXiv: "2401.00001", DOI: "10.1/x" },
    })).toEqual({ s2Id: "p1", arxivId: "2401.00001", title: "T1", year: 2024, venue: "NeurIPS", citationCount: 12 });
    expect(toAuthorPaperSnap({ paperId: "p2", title: "T2", year: "2024", venue: "", citationCount: "9" }))
      .toEqual({ s2Id: "p2", arxivId: null, title: "T2", year: null, venue: null, citationCount: null });
  });
  it("paperId 또는 title이 없으면 null(던지지 않는다)", () => {
    expect(toAuthorPaperSnap({ title: "T" })).toBeNull();
    expect(toAuthorPaperSnap({ paperId: "p" })).toBeNull();
    expect(toAuthorPaperSnap(null)).toBeNull();
  });
});

// 2026-11-25 — 저자마다 프로필·논문 목록 두 번이던 것을 묶음 한 번으로(S2 429). 실측: 논문 634편 저자도 634편 그대로 · 쪽 한도 없음.
describe("s2AuthorsBatch — POST /author/batch 한 번에 프로필 + 논문 목록", () => {
  it("fields(프로필 칸 + papers.하위 칸)와 ids를 싣고 · 요청 순서로 지도 · S2가 모르는 id(null)는 빠진다 · 매핑 실패 논문은 버린다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([
      { authorId: "A1", hIndex: 7, paperCount: 2, citationCount: 90, affiliations: ["OpenAI", 3], homepage: "",
        papers: [{ paperId: "p1", title: "T1", year: 2024, venue: "ICLR", citationCount: 3, externalIds: {} }, { title: "no id" }] },
      null,
    ])));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2AuthorsBatch(["A1", "GONE"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/author/batch?fields=hIndex,paperCount,citationCount,affiliations,homepage,papers.paperId,papers.title,papers.year,papers.venue,papers.citationCount,papers.externalIds");
    expect([init.method, JSON.parse(String(init.body))]).toEqual(["POST", { ids: ["A1", "GONE"] }]);
    expect([...got.keys()]).toEqual(["A1"]);
    expect(got.get("A1")).toEqual({
      details: { hIndex: 7, paperCount: 2, citationCount: 90, affiliations: ["OpenAI"], homepage: null },
      items: [{ s2Id: "p1", arxivId: null, title: "T1", year: 2024, venue: "ICLR", citationCount: 3 }],
      truncated: false, // 응답 목록 2건 = paperCount 2(매핑 실패로 버린 건은 잘림이 아니다)
    });
  });

  it("truncated = 받은 목록이 S2가 말한 논문 수보다 짧다(꼬리가 빠졌을 수 있다) · 같거나 많으면 false · 논문 수를 모르면 false", async () => {
    const papers = (n: number) => Array.from({ length: n }, (_, i) => ({ paperId: `p${i}`, title: `T${i}` }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([
      { authorId: "A", paperCount: 634, papers: papers(634) },
      { authorId: "B", paperCount: 700, papers: papers(634) },
      { authorId: "C", papers: papers(3) },
    ]))));
    const got = await s2AuthorsBatch(["A", "B", "C"]);
    expect(["A", "B", "C"].map((id) => [got.get(id)?.items.length, got.get(id)?.truncated])).toEqual([[634, false], [634, true], [3, false]]);
  });

  it("빈 ids는 부르지 않는다 · 응답이 배열이 아니면 던진다(전부 '답 없음'으로 읽지 않는다)", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "x" })));
    vi.stubGlobal("fetch", fetchMock);
    expect((await s2AuthorsBatch([])).size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(s2AuthorsBatch(["A"])).rejects.toThrow("배열이 아니다");
  });

  it("chunkAuthorsForBatch — 묶음마다 id ≤ 100 · 아는 논문 수 합 ≤ 15,000(모르면 1,000으로 센다) · 혼자 넘는 저자는 혼자 · 순서 그대로", () => {
    expect([S2_AUTHOR_BATCH_MAX, S2_AUTHOR_BATCH_PAPER_BUDGET]).toEqual([100, 15_000]);
    const ids = (cs: { id: string }[][]) => cs.map((c) => c.map((x) => x.id));
    expect(ids(chunkAuthorsForBatch([{ id: "a", paperCount: 8000 }, { id: "b", paperCount: 8000 }, { id: "c", paperCount: 7000 }]))).toEqual([["a"], ["b", "c"]]);
    expect(ids(chunkAuthorsForBatch([{ id: "huge", paperCount: 40_000 }, { id: "s", paperCount: 10 }]))).toEqual([["huge"], ["s"]]);
    const many = Array.from({ length: 230 }, (_, i) => ({ id: `x${i}`, paperCount: 10 }));
    expect(chunkAuthorsForBatch(many).map((c) => c.length)).toEqual([100, 100, 30]);
    expect(chunkAuthorsForBatch(Array.from({ length: 16 }, (_, i) => ({ id: `u${i}`, paperCount: null }))).map((c) => c.length)).toEqual([15, 1]);
    expect(chunkAuthorsForBatch([])).toEqual([]);
  });
});

// 묶음이 답하지 못한 id(합쳐진 옛 저자 id — 11-25 실측 75명 중 2명)만 한 명씩. 논문 목록은 /papers limit=1000(한 명 조회에 끼워 받으면 500편에서 자른다).
describe("s2AuthorHarvest — 상세 → 논문 목록(limit=1000) · 404면 목록을 안 부른다 · 묶음과 같은 매핑·잘림 규칙", () => {
  it("두 요청(상세 fields · /papers fields·limit=1000)으로 묶음 원소와 같은 모양 · 잘림 = 받은 목록 < 논문 수", async () => {
    const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/papers?")
      ? { data: [{ paperId: "p1", title: "T1", year: 2024, venue: "ICLR", citationCount: 3, externalIds: {} }, { title: "no id" }] }
      : { authorId: "MERGED", hIndex: 46, paperCount: 3, citationCount: 6617, affiliations: [], homepage: null })));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2AuthorHarvest("OLD");
    const urls = fetchMock.mock.calls.map((c) => String(c[0]));
    expect(urls[0]).toContain("/author/OLD?fields=hIndex,paperCount,citationCount,affiliations,homepage");
    expect(urls[1]).toContain("/author/OLD/papers?fields=paperId,title,year,venue,citationCount,externalIds&limit=1000");
    expect(got).toEqual({
      details: { hIndex: 46, paperCount: 3, citationCount: 6617, affiliations: [], homepage: null },
      items: [{ s2Id: "p1", arxivId: null, title: "T1", year: 2024, venue: "ICLR", citationCount: 3 }],
      truncated: true, // 받은 목록 2건 < 논문 수 3
    });
  });
  it("상세가 404면 null — 논문 목록은 부르지 않는다(S2가 정말 모른다)", async () => {
    const fetchMock = vi.fn(async () => new Response("nf", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await s2AuthorHarvest("GONE")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

// 추천 후보(2026-10-21 추천 스펙 §2) — 추천 API는 경로 묶음이 달라도(`/recommendations/v1`) 같은 관문·재시도를 탄다.
describe("s2RecommendForPaper · s2PaperForRecommend", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  it("추천 API 주소·limit·fields를 싣고 recommendedPapers를 후보 서지로 · 404면 빈 목록", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      recommendedPapers: [{ paperId: "r1", title: "R", year: 2025, citationCount: 4, externalIds: { ArXiv: "2501.00001" }, authors: [{ name: "Kim" }] }, { title: "no id" }],
    })));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2RecommendForPaper("SEED", 20);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.semanticscholar.org/recommendations/v1/papers/forpaper/SEED?limit=20&fields=paperId,title,year,citationCount,externalIds,authors,openAccessPdf");
    expect(got).toEqual([{ s2Id: "r1", title: "R", abstract: null, year: 2025, citationCount: 4, arxivId: "2501.00001", firstAuthor: "Kim", openAccessPdfUrl: null }]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2RecommendForPaper("SEED", 20)).toEqual([]);
  });
  it("상세는 Graph API /paper/{id} — 초록·1저자, 응답에 paperId가 없어도 요청 id로", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      title: "T", abstract: "A", year: 2024, citationCount: 9, externalIds: {}, authors: [], openAccessPdf: { url: "https://x.org/p.pdf", status: "GREEN" },
    })));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2PaperForRecommend("P1");
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe("https://api.semanticscholar.org/graph/v1/paper/P1?fields=title,abstract,year,citationCount,externalIds,authors,openAccessPdf");
    expect(got).toEqual({ s2Id: "P1", title: "T", abstract: "A", year: 2024, citationCount: 9, arxivId: null, firstAuthor: null, openAccessPdfUrl: "https://x.org/p.pdf" });
  });
  // 2묶음 A — 탐색 원천 "검색"(스펙 §5b): 과제 이름 · 최근 2년 · 초록이 응답에 온다(상세 호출 없이 임베딩).
  it("s2SearchRecent — /paper/search 주소(이름 인코딩·year 범위·fields·limit 20) · data를 후보 서지로 · 404면 빈 목록", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      total: 2, data: [{ paperId: "q1", title: "Q", abstract: "Abs", year: 2026, citationCount: 12, externalIds: { ArXiv: "2601.00001" } }, { title: "no id" }],
    })));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2SearchRecent("공간 오디오 & spatial", 2025);
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe(
      "https://api.semanticscholar.org/graph/v1/paper/search?query=%EA%B3%B5%EA%B0%84%20%EC%98%A4%EB%94%94%EC%98%A4%20%26%20spatial&year=2025-2026"
      + "&fields=paperId,title,year,citationCount,externalIds,abstract,openAccessPdf&limit=20",
    );
    expect(got).toEqual([{ s2Id: "q1", title: "Q", abstract: "Abs", year: 2026, citationCount: 12, arxivId: "2601.00001", firstAuthor: null, openAccessPdfUrl: null }]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await s2SearchRecent("x", 2025)).toEqual([]);
  });
  // 2묶음 D — 인용 수 묶음(POST /paper/batch). 같은 관문·재시도·키를 탄다(s2Post).
  // 혜성 3묶음(2026-10-23) — 같은 호출에 영향력 인용 수(인용 수 스냅숏 잡이 papers.influential_citation_count에 쓴다).
  it("s2CitationCountsBatch — POST /paper/batch?fields=citationCount,influentialCitationCount,externalIds,openAccessPdf {ids} · 응답 순서로 요청 id에 적는다(null·빈 편은 빠진다) · 500 넘으면 던진다", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([
      { paperId: "a", citationCount: 12, influentialCitationCount: 4, externalIds: { ArXiv: "2501.00001" }, openAccessPdf: { url: "https://x.org/a.pdf" } },
      null,
      { paperId: "canon-c", citationCount: 3, externalIds: {}, openAccessPdf: null },
      { paperId: "d" },
      { paperId: "e", citationCount: "x", openAccessPdf: { url: "https://x.org/e.pdf" } }, // 인용 수가 숫자 아님 — 공개 PDF만
      { paperId: "f", influentialCitationCount: 2 }, // 영향력 인용 수만 — 그것도 사실이라 남긴다
    ])));
    vi.stubGlobal("fetch", fetchMock);
    const got = await s2CitationCountsBatch(["a", "b", "c", "d", "e", "f"]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.semanticscholar.org/graph/v1/paper/batch?fields=citationCount,influentialCitationCount,externalIds,openAccessPdf");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual({ ids: ["a", "b", "c", "d", "e", "f"] });
    expect((init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect([...got]).toEqual([
      ["a", { citationCount: 12, influentialCitationCount: 4, arxivId: "2501.00001", openAccessPdfUrl: "https://x.org/a.pdf" }],
      ["c", { citationCount: 3, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: null }],
      ["e", { citationCount: null, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: "https://x.org/e.pdf" }],
      ["f", { citationCount: null, influentialCitationCount: 2, arxivId: null, openAccessPdfUrl: null }],
    ]);
    // 매퍼 — 요청 id보다 긴 응답의 꼬리는 버린다
    expect([...toBatchFacts([{ citationCount: 1 }, { citationCount: 2 }], ["only"])])
      .toEqual([["only", { citationCount: 1, influentialCitationCount: null, arxivId: null, openAccessPdfUrl: null }]]);
    expect(S2_BATCH_MAX).toBe(500);
    await expect(s2CitationCountsBatch(Array.from({ length: 501 }, (_, i) => `x${i}`))).rejects.toThrow("500");
    expect(fetchMock).toHaveBeenCalledTimes(1); // 빈손·초과는 부르지 않는다
    expect(await s2CitationCountsBatch([])).toEqual(new Map());
  });
});
