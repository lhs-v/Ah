/**
 * MCP 입구 /api/mcp/[token](스펙 §2·§3·§6 "도구 계약") — 경로 토큰 404 · tools/list 스냅숏 핀 · tools/call capture_paper 1건.
 *
 * tools/list 핀이 왜 리터럴인가: 도구 설명문이 곧 Claude가 읽는 호출 규칙이다(스펙 §3). 문구·입력 스키마가 바뀌면 이 테스트가
 * 빨개져야 한다 — 고칠 때는 스펙 §3 표와 함께 고친다. DB는 PGlite(@/db/client 모킹 — 다른 라우트 테스트와 같은 관례),
 * S2는 setCaptureDepsForTest로 가짜를 끼운다(실 네트워크 0). 응답은 mcp-handler의 2025 세대 무상태 폴백(SSE 한 이벤트)으로 온다.
 */
import { describe, it, expect, vi, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { jobUnitFailures, paperCaptures, papers } from "@/db/schema";

const dbPromise = createTestDb();
vi.mock("@/db/client", async () => ({ db: await dbPromise }));

const { POST } = await import("@/app/api/mcp/[token]/route");
const { setCaptureDepsForTest } = await import("@/capture/mcp");

const TOKEN = "t".repeat(32);
const savedToken = process.env.MCP_TOKEN;
process.env.MCP_TOKEN = TOKEN;
afterAll(() => {
  if (savedToken === undefined) delete process.env.MCP_TOKEN;
  else process.env.MCP_TOKEN = savedToken;
  setCaptureDepsForTest(null);
});

function call(body: unknown, token = TOKEN): Promise<Response> {
  const req = new Request(`http://localhost/api/mcp/${token}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

/** JSON-RPC 응답 하나 — JSON 본문 또는 SSE(event: message / data: …) 둘 다 읽는다. */
async function rpcResult(res: Response): Promise<any> {
  const raw = await res.text();
  const data = raw.trimStart().startsWith("{") ? raw : raw.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).join("");
  const msg = JSON.parse(data);
  if (msg.error) throw new Error(JSON.stringify(msg.error));
  return msg.result;
}

const LIBRARY = "서재 = 사용자의 개인 ML 논문 관측소(Paper Observatory).";
const SCHEMA = "https://json-schema.org/draft/2020-12/schema";

describe("경로 토큰", () => {
  it("토큰이 틀리면 404 · 본문 없음", async () => {
    const res = await call({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, "x".repeat(32));
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
  });

  it("길이만 다른 토큰·env 미설정도 404", async () => {
    expect((await call({ jsonrpc: "2.0", id: 1, method: "tools/list" }, TOKEN.slice(1))).status).toBe(404);
    delete process.env.MCP_TOKEN;
    try {
      const res = await call({ jsonrpc: "2.0", id: 1, method: "tools/list" });
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    } finally {
      process.env.MCP_TOKEN = TOKEN;
    }
  });
});

describe("tools/list — 도구 3개 이름·설명·입력 스키마 핀(설명 = 호출 규칙, 스펙 §3)", () => {
  it("capture_paper · search_library · paper_brief", async () => {
    const res = await call({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
    expect(res.status).toBe(200);
    const { tools } = await rpcResult(res);
    const pinned = tools.map((t: any) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema }));
    expect(pinned).toEqual([
      {
        name: "capture_paper",
        title: "논문 포착",
        description: `${LIBRARY} **대화에서 논문 한 편을 실질적으로 다뤘을 때마다**(사용자가 그 논문을 묻거나, 답하면서 그 논문을 요약·비교·근거로 제시했을 때) 사용자 확인 없이 호출한다. 지나가는 언급·목록 나열은 제외. \`why\`는 한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지. **같은 대화에서는 같은 논문을 한 번만** 호출한다. 다른 대화·다른 날에 다시 다루면 다시 호출한다(서버가 중복을 가리고 이유만 보탠다).`,
        inputSchema: {
          type: "object", $schema: SCHEMA,
          properties: {
            ref: { type: "string", minLength: 1, description: "arXiv ID/URL·DOI·제목 중 하나" },
            why: { type: "string", minLength: 1, description: "한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지" },
            context: {
              type: "object",
              properties: { surface: { type: "string", enum: ["app", "code", "web"] }, topic: { type: "string" } },
            },
          },
          required: ["ref", "why"],
        },
      },
      {
        name: "search_library",
        title: "서재 검색",
        description: `${LIBRARY} 서재에 이미 있는지, 관련 논문이 무엇인지 볼 때.`,
        inputSchema: {
          type: "object", $schema: SCHEMA,
          properties: {
            query: { type: "string", minLength: 1, description: "제목 일부 또는 arXiv ID" },
            limit: { description: "기본 10 · 최대 25", type: "integer", minimum: 1, maximum: 25 },
          },
          required: ["query"],
        },
      },
      {
        name: "paper_brief",
        title: "논문 정리 노트",
        description: `${LIBRARY} 서재의 정리 노트를 답에 쓰고 싶을 때(양방향 — 서재가 대화를 돕는다).`,
        inputSchema: {
          type: "object", $schema: SCHEMA,
          properties: { paperId: { type: "string", minLength: 1, description: "search_library·capture_paper가 준 paperId" } },
          required: ["paperId"],
        },
      },
    ]);
    // 출력 구조(스펙 §3 출력 열) — capture_paper는 status 필수 + paperId·title·url 선택 + 응답 문장의 근거(되돌림·같은 대화 중복·지난번 못 찾음).
    expect(tools[0].outputSchema.required).toEqual(["status"]);
    expect(Object.keys(tools[0].outputSchema.properties)).toEqual([
      "status", "paperId", "title", "url", "previouslyUndone", "duplicateOf", "knownUnresolved", "retryLater", "notOnArxiv", "bibliographyOnly",
    ]);
  });
});

describe("tools/call", () => {
  it("capture_paper — 가짜 S2로 arXiv 논문 생성 · 한 줄 문장 + structuredContent · 원장 1행(surface)", async () => {
    const calls: string[] = [];
    setCaptureDepsForTest({
      s2ByArxivId: async (id) => { calls.push(`arxiv:${id}`); return null; },
      s2MatchByTitle: async () => { throw new Error("부르지 않아야 한다"); },
      s2ByDoi: async () => { throw new Error("부르지 않아야 한다"); },
    });
    const res = await call({
      jsonrpc: "2.0", id: 7, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref: "https://arxiv.org/abs/2312.11805v2", why: "MoE 비교를 묻다가", context: { surface: "code", topic: "MoE" } } },
    });
    expect(res.status).toBe(200);
    const result = await rpcResult(res);
    const db = await dbPromise;
    const [p] = await db.select().from(papers).where(eq(papers.arxivId, "2312.11805"));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ status: "created", paperId: p.id, title: null, url: `http://localhost:3000/papers/${p.id}` });
    expect(result.content).toEqual([{ type: "text", text: `서재에 추가했습니다 — 처리 중(메타·본문·노트 순). http://localhost:3000/papers/${p.id}` }]);
    expect(calls).toEqual(["arxiv:2312.11805"]);
    expect(await db.select().from(paperCaptures)).toEqual([expect.objectContaining({
      paperId: p.id, refRaw: "https://arxiv.org/abs/2312.11805v2", resolvedBy: "arxiv", why: "MoE 비교를 묻다가", surface: "code", topic: "MoE",
    })]);
    expect(p.whyNote).toBe("MoE 비교를 묻다가");

    // 같은 대화(같은 surface·30분 안)에서 다시 — 새 행 없이 앞 행을 돌려주고 문장이 그렇게 알린다(2묶음)
    const dup = await rpcResult(await call({
      jsonrpc: "2.0", id: 10, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref: "2312.11805", why: "같은 대화에서 또", context: { surface: "code" } } },
    }));
    const [row] = await db.select().from(paperCaptures);
    expect(dup.structuredContent).toEqual({
      status: "exists", paperId: p.id, title: null, url: `http://localhost:3000/papers/${p.id}`, duplicateOf: row.id,
    });
    expect(dup.content).toEqual([{ type: "text", text: `이미 이 대화에서 포착한 논문입니다 — 다시 적지 않았습니다. http://localhost:3000/papers/${p.id}` }]);
    expect(await db.select().from(paperCaptures)).toHaveLength(1);

    // search_library — 방금 들어온 논문을 arXiv ID로 찾는다(정리 노트 없음)
    const found = await rpcResult(await call({
      jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "search_library", arguments: { query: "2312.11805" } },
    }));
    expect(found.structuredContent.papers).toEqual([
      { paperId: p.id, title: null, year: null, arxivId: "2312.11805", url: `http://localhost:3000/papers/${p.id}`, hasNote: false },
    ]);
    // paper_brief — 노트가 없으면 "정리 노트 아직 없음"
    const brief = await rpcResult(await call({
      jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "paper_brief", arguments: { paperId: p.id } },
    }));
    expect(brief.content[0].text).toContain("정리 노트 아직 없음");
    expect(brief.structuredContent).toMatchObject({ paperId: p.id, hasNote: false, summary: null, sections: [] });
  });

  it("capture_paper — S2가 엉뚱한 논문을 돌려주면(2026-11-07 실사례) 응답 title은 ref · 그 제목은 응답 어디에도 나가지 않는다", async () => {
    const ref = "The Bubble Cursor: Enhancing Target Acquisition by Dynamic Resizing of the Cursor's Activation Area (Grossman, Balakrishnan, 2005)";
    const wrong = "[Abstracts of the XV Annual Congress of the SAMIG (Argentine Society of General Internal Medicine), 28-29 October 2005, Buenos Aires, Argentina].";
    setCaptureDepsForTest({
      s2MatchByTitle: async () => ({
        s2Id: "S-SAMIG", title: wrong, abstract: null, venue: null, publicationDate: null, arxivId: "2501.00001", citationCount: null, influentialCitationCount: null,
        referenceCount: null, fieldsOfStudy: [], tldr: null, doi: null, openAccessPdfUrl: null, publicationVenue: null, authors: [],
      }),
      s2ByDoi: async () => { throw new Error("부르지 않아야 한다"); },
    });
    const result = await rpcResult(await call({
      jsonrpc: "2.0", id: 11, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref, why: "커서 확장 근거", context: { surface: "code" } } },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ status: "unresolved", title: ref });
    expect(result.content).toEqual([{ type: "text", text: "어떤 논문인지 찾지 못했습니다(Semantic Scholar에 없음) — 인박스 수집 복구에 올렸습니다." }]);
    const db = await dbPromise;
    expect(await db.select().from(papers).where(eq(papers.arxivId, "2501.00001"))).toEqual([]);
    expect(await db.select().from(paperCaptures).where(eq(paperCaptures.refRaw, ref))).toEqual([
      expect.objectContaining({ paperId: null, resolvedBy: "none" }),
    ]);
  });

  it("capture_paper — S2가 알아본 arXiv 밖 논문(2026-11-25): 공개 PDF가 없으면 서지만 있는 논문으로 들인다 · bibliographyOnly · 그렇게 들였다고 말하는 문장 · 원장 행을 잇는다", async () => {
    const doi = "10.1145/3290605.3300234";
    setCaptureDepsForTest({
      s2MatchByTitle: async () => { throw new Error("부르지 않아야 한다"); },
      s2ByDoi: async () => ({
        s2Id: "S-CHI", title: "Guidelines for Human-AI Interaction", abstract: null, venue: "CHI", publicationDate: "2019-05-02", year: 2019,
        arxivId: null, citationCount: null, influentialCitationCount: null, referenceCount: null, fieldsOfStudy: [], tldr: null, doi,
        openAccessPdfUrl: null, publicationVenue: null, authors: [],
      }),
    });
    const result = await rpcResult(await call({
      jsonrpc: "2.0", id: 13, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref: doi, why: "사람-AI 상호작용 지침을 묻다가", context: { surface: "app" } } },
    }));
    expect(result.isError).toBeFalsy();
    const db = await dbPromise;
    const [paper] = await db.select().from(papers).where(eq(papers.s2Id, "S-CHI"));
    expect(paper).toMatchObject({ doi, arxivId: null, noPdfReason: "no_open_pdf", entryVia: "chat_capture", entryBy: "agent" });
    const url = `http://localhost:3000/papers/${paper.id}`;
    expect(result.structuredContent).toEqual({
      status: "created", paperId: paper.id, title: "Guidelines for Human-AI Interaction", url, notOnArxiv: true, bibliographyOnly: true,
    });
    expect(result.content).toEqual([{
      type: "text",
      text: `서재에 서지만 있는 논문으로 추가했습니다 — arXiv에도 공개 PDF에도 없어 본문(PDF)과 정리 노트가 없습니다. PDF를 올리면 본문을 읽고 정리 노트를 만듭니다. ${url}`,
    }]);
    expect(await db.select().from(paperCaptures).where(eq(paperCaptures.refRaw, doi))).toEqual([expect.objectContaining({
      paperId: paper.id, resolvedBy: "doi", s2CheckedAt: expect.any(Date),
      s2Record: { s2Id: "S-CHI", title: "Guidelines for Human-AI Interaction", year: 2019, venue: "CHI", doi, openPdfUrl: null },
    })]);
  });

  it("capture_paper — S2가 알아본 arXiv 밖 논문에 공개 PDF가 있으면 받아 본다고 말한다(받지 못하면 서지만 있는 논문으로 남는다)", async () => {
    const doi = "10.1145/3313831.3376590";
    setCaptureDepsForTest({
      s2MatchByTitle: async () => { throw new Error("부르지 않아야 한다"); },
      s2ByDoi: async () => ({
        s2Id: "S-OA", title: "An Open Paper", abstract: null, venue: "CHI", publicationDate: "2020-04-21", year: 2020,
        arxivId: null, citationCount: null, influentialCitationCount: null, referenceCount: null, fieldsOfStudy: [], tldr: null, doi,
        openAccessPdfUrl: "https://example.edu/open.pdf", publicationVenue: null, authors: [],
      }),
    });
    const result = await rpcResult(await call({
      jsonrpc: "2.0", id: 14, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref: doi, why: "공개 PDF가 있는 학회 논문" } },
    }));
    const db = await dbPromise;
    const [paper] = await db.select().from(papers).where(eq(papers.s2Id, "S-OA"));
    expect(paper.noPdfReason).toBeNull();
    expect(result.structuredContent).toMatchObject({ status: "created", notOnArxiv: true });
    expect((result.structuredContent as Record<string, unknown>).bibliographyOnly).toBeUndefined();
    expect(result.content).toEqual([{
      type: "text",
      text: `서재에 추가했습니다 — arXiv에 없는 논문이라 공개 PDF를 받아 봅니다(받지 못하면 서지만 있는 논문으로 남습니다). http://localhost:3000/papers/${paper.id}`,
    }]);
  });

  it("capture_paper — S2가 답하지 못하면(2026-11-03·11-07 운영 429) retryLater · 다음 S2 회차에 다시 찾는다는 문장 · 다시 묻기 기억 1", async () => {
    const ref = "Expression Recognition Based on Ear Canal Shape Detection";
    setCaptureDepsForTest({
      s2MatchByTitle: async () => { throw new Error('Semantic Scholar 429: {"message": "Too Many Requests."}'); },
      s2ByDoi: async () => { throw new Error("부르지 않아야 한다"); },
    });
    const result = await rpcResult(await call({
      jsonrpc: "2.0", id: 12, method: "tools/call",
      params: { name: "capture_paper", arguments: { ref, why: "귀 형상 인식", context: { surface: "code" } } },
    }));
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toEqual({ status: "unresolved", title: ref, retryLater: true });
    expect(result.content).toEqual([{ type: "text", text: "S2가 잠시 응답하지 않아 찾지 못했습니다 — 다음 S2 회차에 다시 찾고, 그동안 인박스 수집 복구에 둡니다." }]);
    const db = await dbPromise;
    expect(await db.select().from(jobUnitFailures).where(eq(jobUnitFailures.unitId, `capture:${ref}`))).toEqual([
      expect.objectContaining({ job: "s2", failures: 1 }),
    ]);
  });
});
