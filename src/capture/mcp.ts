/**
 * MCP 서버 정의(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §2·§3) — 도구 3개(capture_paper·search_library·paper_brief)와
 * 그 핸들러 **모듈 단일 인스턴스**. 라우트(src/app/api/mcp/[token]/route.ts)는 경로 토큰만 확인하고 여기로 위임한다.
 *
 * 도구 설명문이 곧 "언제 부를지"의 규칙이다(스펙 §3) — 커넥터 설명문은 CLAUDE.md·프로젝트 지침보다 먼저 읽히는 자리라 규칙은
 * **여기 한 곳**(TOOL_DESCRIPTIONS)에만 둔다. 문구는 스펙 §3 표 그대로이고, 바뀌면 tests/capture/mcp-route.test.ts의 tools/list
 * 스냅숏 핀이 알린다. 도구 표면은 읽기 + 포착뿐이다(삭제·설정 변경 도구 없음 — 비밀 경로가 새도 서재가 망가지지 않게, §2).
 *
 * mcp-handler 2.x(Streamable HTTP, 무상태 — 2026-07-28 스펙 + 2025 세대 무상태 폴백)를 쓴다. 세션·Redis 없음.
 * S2 호출 deps는 모듈 수준에서 바꿔 끼울 수 있다(setCaptureDepsForTest — 테스트 훅 하나, 운영은 DEFAULT_CAPTURE_DEPS).
 */
import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { asc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { db } from "@/db/client";
import { paperNotes, papers } from "@/db/schema";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { getNoteSummary, NOTE_SECTIONS, type NoteSections } from "@/notes/types";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { isUuid } from "@/lib/uuid";
import pkg from "../../package.json";
import { capturePaper, DEFAULT_CAPTURE_DEPS, type CaptureDeps, type CaptureResult } from "./capture";
import { CAPTURE_SURFACES } from "./vocab";
import { paperUrl } from "./urls";

export const MCP_SERVER_NAME = "paper-observatory";

/** 서재가 무엇인지 — 세 도구 설명의 첫 문장(스펙 §3 "도구 설명에 … 그대로 적는다"). */
const LIBRARY = "서재 = 사용자의 개인 ML 논문 관측소(Paper Observatory).";

/** 도구 설명(= 호출 규칙) — 스펙 §3 표의 "설명" 열 그대로. 한 글자도 줄이지 않는다. */
export const TOOL_DESCRIPTIONS = {
  capture_paper: `${LIBRARY} **대화에서 논문 한 편을 실질적으로 다뤘을 때마다**(사용자가 그 논문을 묻거나, 답하면서 그 논문을 요약·비교·근거로 제시했을 때) 사용자 확인 없이 호출한다. 지나가는 언급·목록 나열은 제외. \`why\`는 한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지. **같은 대화에서는 같은 논문을 한 번만** 호출한다. 다른 대화·다른 날에 다시 다루면 다시 호출한다(서버가 중복을 가리고 이유만 보탠다).`,
  search_library: `${LIBRARY} 서재에 이미 있는지, 관련 논문이 무엇인지 볼 때.`,
  paper_brief: `${LIBRARY} 서재의 정리 노트를 답에 쓰고 싶을 때(양방향 — 서재가 대화를 돕는다).`,
} as const;

export const SEARCH_LIMIT_DEFAULT = 10;
export const SEARCH_LIMIT_MAX = 25;

let depsOverride: CaptureDeps | null = null;
/** 테스트 훅 — 포착의 S2 deps를 모듈 수준에서 바꿔 끼운다(null = 운영 deps로 되돌림). DB는 @/db/client를 모킹한다. */
export function setCaptureDepsForTest(deps: CaptureDeps | null): void {
  depsOverride = deps;
}

/** capture_paper의 한 줄 사람 문장(스펙 §3 응답 — Claude가 대화에 한 줄로 알린다). */
export function captureSentence(
  r: Pick<CaptureResult, "status" | "url" | "previouslyUndone" | "duplicateOf" | "knownUnresolved" | "retryLater" | "notOnArxiv" | "bibliographyOnly">,
): string {
  // arXiv에 없는 논문(2026-11-25 — 수집 입구로 들였다, capture.ts 머리 주석 6). 공개 PDF가 없으면 그 자리에서 서지만 있는 논문 — 본문·정리 노트가 없다는 것을
  // 그대로 말한다. 공개 PDF가 있으면 받아 보기 전이라 모른다 — 받지 못하면 서지만 있는 논문으로 남는다고 말한다.
  if (r.status === "created" && r.bibliographyOnly) {
    return `서재에 서지만 있는 논문으로 추가했습니다 — arXiv에도 공개 PDF에도 없어 본문(PDF)과 정리 노트가 없습니다. PDF를 올리면 본문을 읽고 정리 노트를 만듭니다. ${r.url}`;
  }
  if (r.status === "created" && r.notOnArxiv) {
    return `서재에 추가했습니다 — arXiv에 없는 논문이라 공개 PDF를 받아 봅니다(받지 못하면 서지만 있는 논문으로 남습니다). ${r.url}`;
  }
  if (r.status === "created") return `서재에 추가했습니다 — 처리 중(메타·본문·노트 순). ${r.url}`;
  if (r.status === "exists" && r.duplicateOf) return `이미 이 대화에서 포착한 논문입니다 — 다시 적지 않았습니다. ${r.url}`;
  if (r.status === "exists" && r.previouslyUndone) return "이전에 되돌린 논문입니다 — 서재 소식에서 다시 살릴 수 있습니다.";
  if (r.status === "exists") return `이미 서재에 있습니다 — 이유를 덧붙였습니다. ${r.url}`;
  // 미해결 = Semantic Scholar도 그 논문을 모른다(2026-11-25부터 — 알아본 논문은 arXiv에 없어도 들어온다). 사람이 arXiv ID를 넣으면 들어온다.
  if (r.knownUnresolved) return "지난번에도 찾지 못한 논문입니다(Semantic Scholar에 없음) — 인박스 수집 복구에 있습니다.";
  // S2가 답하지 못했다(429·5xx·망) — "없다"가 아니다. s2 회차가 다시 묻는다(capture.ts 머리 주석 다시 묻기).
  if (r.retryLater) return "S2가 잠시 응답하지 않아 찾지 못했습니다 — 다음 S2 회차에 다시 찾고, 그동안 인박스 수집 복구에 둡니다.";
  return "어떤 논문인지 찾지 못했습니다(Semantic Scholar에 없음) — 인박스 수집 복구에 올렸습니다.";
}

const likeEscape = (s: string): string => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export type LibraryHit = { paperId: string; title: string | null; year: string | null; arxivId: string | null; url: string; hasNote: boolean };

/** search_library 본체 — 제목 ILIKE(부분 일치) ∨ arXiv ID 일치. 피인용 많은 순 → 먼저 들어온 순(결정론). */
export async function searchLibrary(query: string, limit: number = SEARCH_LIMIT_DEFAULT): Promise<LibraryHit[]> {
  const q = query.trim();
  if (q === "") return [];
  const n = Math.min(Math.max(1, Math.trunc(limit)), SEARCH_LIMIT_MAX);
  const arxivId = parseArxivInput(q);
  const rows = await db.select({
    id: papers.id, title: papers.title, publicationDate: papers.publicationDate, arxivId: papers.arxivId,
  }).from(papers)
    .where(or(ilike(papers.title, `%${likeEscape(q)}%`), arxivId ? eq(papers.arxivId, arxivId) : undefined))
    .orderBy(sql`${papers.citationCount} desc nulls last`, asc(papers.createdAt), asc(papers.id))
    .limit(n);
  const ids = rows.map((r) => r.id);
  const noted = ids.length === 0 ? [] : await db.select({ paperId: paperNotes.paperId }).from(paperNotes).where(inArray(paperNotes.paperId, ids));
  const has = new Set(noted.map((r) => r.paperId));
  return rows.map((r) => ({
    paperId: r.id, title: r.title, year: r.publicationDate?.slice(0, 4) ?? null, arxivId: r.arxivId, url: paperUrl(r.id), hasNote: has.has(r.id),
  }));
}

export type PaperBrief = {
  paperId: string; title: string | null; url: string;
  /** 정리 노트 리드 요약(md) — 노트·요약이 없으면 null. */
  summary: string | null;
  /** 근거가 충분한(ok) 절의 제목(NOTE_SECTIONS 순서). */
  sections: string[];
  /** 이 논문의 주 앵커 이름(잔여·벡터 없음이면 null). */
  anchor: string | null;
  citationCount: number | null;
  hasNote: boolean;
};

/** paper_brief 본체 — 없는 id(형식이 틀린 것 포함)는 null. */
export async function paperBrief(paperId: string): Promise<PaperBrief | null> {
  if (!isUuid(paperId)) return null; // 형식 밖 id를 uuid 컬럼에 묻지 않는다(PG 캐스트 오류 — @/lib/uuid 한 벌)
  const [p] = await db.select({ id: papers.id, title: papers.title, citationCount: papers.citationCount }).from(papers).where(eq(papers.id, paperId));
  if (!p) return null;
  const [note] = await db.select({ sections: paperNotes.sections }).from(paperNotes).where(eq(paperNotes.paperId, paperId));
  const sections = note ? (note.sections as NoteSections) : null;
  const summary = sections ? getNoteSummary(sections) : null;
  const okSections = sections
    ? NOTE_SECTIONS.filter((s) => sections[s.key]?.status === "ok" && (sections[s.key]?.md ?? "").trim() !== "").map((s) => s.label)
    : [];
  const anchor = paperAnchorOf(await loadPaperAnchors(db), paperId).name;
  return {
    paperId: p.id, title: p.title, url: paperUrl(p.id), summary: summary?.md ?? null, sections: okSections, anchor,
    citationCount: p.citationCount, hasNote: note != null,
  };
}

/** paper_brief의 사람 문장 — 노트가 없으면 "정리 노트 아직 없음". */
export function briefText(b: PaperBrief): string {
  const lines = [`${b.title ?? "(제목 인식 중)"} — ${b.url}`];
  const facts = [b.anchor ? `앵커 ${b.anchor}` : "", b.citationCount != null ? `피인용 ${b.citationCount.toLocaleString("en-US")}` : ""]
    .filter((s) => s !== "");
  if (facts.length > 0) lines.push(facts.join(" · "));
  if (!b.hasNote || (b.summary === null && b.sections.length === 0)) {
    lines.push("정리 노트 아직 없음");
    return lines.join("\n");
  }
  if (b.summary) lines.push("", b.summary);
  if (b.sections.length > 0) lines.push("", `절: ${b.sections.join(" · ")}`);
  return lines.join("\n");
}

const text = (t: string) => ({ type: "text" as const, text: t });

/** 호출 로그 한 줄(`[mcp] <도구> <결과> <ms>ms`) — 운영 서버 stdout(ProjectHub ah.log)에 남는다. 2026-10-19 "앱에서 물었는데
 *  안 들어왔다"를 가릴 때 호출 자체가 없었는지·실패였는지 알 길이 없었다(Next 운영 모드는 요청 로그가 없다). 입력 전문은 안 적는다
 *  (why는 사람 글) — 도구 이름·결과 한 낱말·소요만. */
async function logged<T extends { isError?: boolean; structuredContent?: unknown }>(tool: string, run: () => Promise<T>): Promise<T> {
  const t0 = Date.now();
  try {
    const r = await run();
    const status = (r.structuredContent as { status?: string } | undefined)?.status ?? (r.isError ? "error" : "ok");
    console.log(`[mcp] ${tool} ${status} ${Date.now() - t0}ms`);
    return r;
  } catch (e) {
    console.log(`[mcp] ${tool} threw ${Date.now() - t0}ms: ${e instanceof Error ? e.message : String(e)}`);
    throw e;
  }
}

/** 도구 3개를 서버에 올린다(핸들러 팩토리가 부른다 — 테스트도 같은 함수). */
export function registerTools(server: Parameters<Parameters<typeof createMcpHandler>[0]>[0]): void {
  server.registerTool(
    "capture_paper",
    {
      title: "논문 포착",
      description: TOOL_DESCRIPTIONS.capture_paper,
      inputSchema: z.object({
        ref: z.string().min(1).describe("arXiv ID/URL·DOI·제목 중 하나"),
        why: z.string().min(1).describe("한국어 1~2문장: 사용자가 무엇을 묻다가 이 논문이 나왔는지"),
        context: z.object({
          surface: z.enum(CAPTURE_SURFACES).optional(),
          topic: z.string().optional(),
        }).optional(),
      }),
      outputSchema: z.object({
        status: z.enum(["created", "exists", "unresolved"]),
        paperId: z.string().optional(),
        title: z.string().nullable().optional(),
        url: z.string().optional(),
        previouslyUndone: z.boolean().optional(),
        duplicateOf: z.string().optional(),
        knownUnresolved: z.boolean().optional(),
        retryLater: z.boolean().optional(),
        notOnArxiv: z.boolean().optional(),
        bibliographyOnly: z.boolean().optional(),
      }),
    },
    ({ ref, why, context }) => logged("capture_paper", async () => {
      const r = await capturePaper(db, { ref, why, surface: context?.surface ?? null, topic: context?.topic ?? null }, depsOverride ?? DEFAULT_CAPTURE_DEPS);
      const structured = {
        status: r.status,
        ...(r.paperId ? { paperId: r.paperId } : {}),
        ...(r.title !== undefined ? { title: r.title } : {}),
        ...(r.url ? { url: r.url } : {}),
        ...(r.previouslyUndone ? { previouslyUndone: true } : {}),
        ...(r.duplicateOf ? { duplicateOf: r.duplicateOf } : {}),
        ...(r.knownUnresolved ? { knownUnresolved: true } : {}),
        ...(r.retryLater ? { retryLater: true } : {}),
        ...(r.notOnArxiv ? { notOnArxiv: true } : {}),
        ...(r.bibliographyOnly ? { bibliographyOnly: true } : {}),
      };
      return { content: [text(captureSentence(r))], structuredContent: structured };
    }),
  );

  server.registerTool(
    "search_library",
    {
      title: "서재 검색",
      description: TOOL_DESCRIPTIONS.search_library,
      inputSchema: z.object({
        query: z.string().min(1).describe("제목 일부 또는 arXiv ID"),
        limit: z.number().int().min(1).max(SEARCH_LIMIT_MAX).optional().describe(`기본 ${SEARCH_LIMIT_DEFAULT} · 최대 ${SEARCH_LIMIT_MAX}`),
      }),
      outputSchema: z.object({
        papers: z.array(z.object({
          paperId: z.string(), title: z.string().nullable(), year: z.string().nullable(), arxivId: z.string().nullable(),
          url: z.string(), hasNote: z.boolean(),
        })),
      }),
    },
    ({ query, limit }) => logged("search_library", async () => {
      const hits = await searchLibrary(query, limit ?? SEARCH_LIMIT_DEFAULT);
      const lines = hits.length === 0 ? ["서재에서 찾지 못했습니다."] : hits.map((h) =>
        [h.title ?? "(제목 인식 중)", h.year, h.arxivId ? `arXiv ${h.arxivId}` : null, h.hasNote ? "정리 노트 있음" : "정리 노트 없음", h.url]
          .filter((s): s is string => s != null).join(" · "));
      return { content: [text(lines.join("\n"))], structuredContent: { papers: hits } };
    }),
  );

  server.registerTool(
    "paper_brief",
    {
      title: "논문 정리 노트",
      description: TOOL_DESCRIPTIONS.paper_brief,
      inputSchema: z.object({ paperId: z.string().min(1).describe("search_library·capture_paper가 준 paperId") }),
      outputSchema: z.object({
        paperId: z.string(), title: z.string().nullable(), url: z.string(), summary: z.string().nullable(),
        sections: z.array(z.string()), anchor: z.string().nullable(), citationCount: z.number().nullable(), hasNote: z.boolean(),
      }),
    },
    ({ paperId }) => logged("paper_brief", async () => {
      const b = await paperBrief(paperId.trim());
      if (b === null) return { content: [text("서재에 그 논문이 없습니다.")], isError: true };
      return { content: [text(briefText(b))], structuredContent: b };
    }),
  );
}

/** 모듈 단일 핸들러(무상태 — 요청마다 서버를 세우는 것은 mcp-handler의 몫). */
export const mcpHandler = createMcpHandler(registerTools, {
  serverInfo: { name: MCP_SERVER_NAME, version: pkg.version },
});
