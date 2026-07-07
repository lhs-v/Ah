import { eq, inArray, and, desc } from "drizzle-orm";
import { papers, paperReception, wikiPages, wikiLinks, activityLog } from "@/db/schema";
import type { Db } from "@/db/client";
import { getProvider } from "@/llm";
import type { LlmProvider } from "@/llm/types";
import { buildPaperContext, MAX_CONTEXT_CHARS } from "@/papers/context";
import { slugify, parseWikiLinks } from "./slug";
import { WIKI_SCHEMA_DOC } from "./schema-doc";

const MAX_CONCEPT_PAGES = 10;
const MAX_CANDIDATE_CHARS = 4_000; // 후보 기존 페이지 1개당 프롬프트에 넣는 상한

const CONCEPTS_FORMAT = {
  type: "object",
  properties: {
    pages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          slug: { type: "string" },
          title: { type: "string" },
          type: { type: "string", enum: ["concept", "entity"] },
          content: { type: "string" },
        },
        required: ["slug", "title", "type", "content"],
      },
    },
  },
  required: ["pages"],
};

type GeneratedPage = { slug: string; title: string; type: "concept" | "entity"; content: string };

function stripJsonFences(text: string): string {
  return text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
}

async function upsertPage(
  db: Db,
  input: { slug: string; type: "paper" | "concept" | "entity"; title: string; content: string; paperId: string | null },
  note: string,
  existingId?: string, // paper 페이지: paperId로 이미 찾은 기존 행. slug가 달라도 이 행을 rename.
) {
  const [bySlug] = await db.select().from(wikiPages).where(eq(wikiPages.slug, input.slug));
  const existing =
    existingId != null
      ? (await db.select().from(wikiPages).where(eq(wikiPages.id, existingId)))[0]
      : bySlug;
  const oldSlug = existing?.slug;
  const entry = { at: new Date().toISOString(), note };
  if (existing) {
    await db
      .update(wikiPages)
      .set({
        slug: input.slug,
        title: input.title,
        content: input.content,
        // 재수집 반복으로 무한히 자라지 않도록 최근 50개만 유지
        history: [...existing.history, entry].slice(-50),
        updatedAt: new Date(),
      })
      .where(eq(wikiPages.id, existing.id));
  } else {
    await db.insert(wikiPages).values({ ...input, history: [entry] });
  }
  // [[링크]] → wiki_links 재구축. slug가 바뀌었으면 옛 slug의 링크도 정리한다.
  if (oldSlug && oldSlug !== input.slug) {
    await db.delete(wikiLinks).where(eq(wikiLinks.fromSlug, oldSlug));
  }
  await db.delete(wikiLinks).where(eq(wikiLinks.fromSlug, input.slug));
  const targets = parseWikiLinks(input.content);
  if (targets.length > 0) {
    await db.insert(wikiLinks).values(targets.map((toSlug) => ({ fromSlug: input.slug, toSlug })));
  }
}

export async function generateWiki(
  db: Db,
  paperId: string,
  provider: LlmProvider = getProvider("wiki"),
): Promise<void> {
  const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
  if (!paper) throw new Error(`paper ${paperId} not found`);

  const reception = await db.select().from(paperReception).where(eq(paperReception.paperId, paperId));
  const receptionBlock =
    reception.length > 0
      ? reception.map((r) => `- ${r.text}${r.citingTitle ? ` (출처: ${r.citingTitle})` : ""}`).join("\n")
      : "(아직 수집된 평가 자료 없음)";

  const paperSlug = `paper-${slugify(paper.title ?? paperId)}`;
  // paper 페이지는 paperId로 조회 — 제목 변경(예: 이정표 실물화)으로 slug가 바뀌어도
  // 기존 페이지를 찾아 갱신·rename한다(중복 paper 페이지 방지).
  const [existingPaperPage] = await db
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.paperId, paperId), eq(wikiPages.type, "paper")))
    .orderBy(desc(wikiPages.updatedAt))
    .limit(1);

  // 전체 프롬프트를 60K 예산 안에 맞춘다 — 본문 캡만 60K면 인용 블록·기존 페이지가 얹혀
  // ollama num_ctx를 넘고, 서버가 앞(본문 서두)부터 잘라먹는다 (플랜 2 E2E에서 실측된 버그 계열)
  const PROMPT_OVERHEAD_CHARS = 3_000; // 스키마 문서 + 지시문 여유분
  const bodyBudget = Math.max(
    10_000,
    MAX_CONTEXT_CHARS - receptionBlock.length - (existingPaperPage?.content.length ?? 0) - PROMPT_OVERHEAD_CHARS,
  );

  // 호출 A: 논문 페이지 마크다운
  const callA = await provider({
    system: WIKI_SCHEMA_DOC,
    prompt: [
      `논문 "${paper.title ?? "제목 미상"}"의 위키 페이지를 작성하라.`,
      existingPaperPage ? `기존 페이지(보존·통합할 것):\n${existingPaperPage.content}` : "",
      `## 논문 본문\n${buildPaperContext(paper, bodyBudget)}`,
      `## 인용 컨텍스트(후속 연구의 언급)\n${receptionBlock}`,
      `섹션(## TL;DR / ## 핵심 기여 / ## 방법 / ## 한계 / ## 평가와 반향)을 지키고, 관련 개념·인물·기관은 [[링크]]로 표시하라. 마크다운 본문만 출력하라.`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    maxTokens: 2048,
  });
  if (!callA.text?.trim()) throw new Error("위키 논문 페이지 빈 응답");
  // 로컬 모델이 섹션 구조를 무시하는 사례 실측(E2E) — 미준수는 throw해서 큐 재시도로 다시 뽑는다
  const REQUIRED_SECTIONS = ["## TL;DR", "## 평가와 반향"];
  const missing = REQUIRED_SECTIONS.filter((s) => !callA.text.includes(s));
  if (missing.length > 0) throw new Error(`위키 논문 페이지 섹션 누락: ${missing.join(", ")}`);
  await upsertPage(
    db,
    { slug: paperSlug, type: "paper", title: paper.title ?? "(제목 미상)", content: callA.text.trim(), paperId },
    `논문 ingestion (${callA.provider}/${callA.model})`,
    existingPaperPage?.id,
  );

  // 호출 B: 논문 페이지가 링크한 개념/엔티티 중 갱신·생성할 페이지 (기존 후보 내용 포함)
  const linked = parseWikiLinks(callA.text);
  const candidates =
    linked.length > 0
      ? await db.select().from(wikiPages).where(inArray(wikiPages.slug, linked))
      : [];
  const candidateBlock =
    candidates.length > 0
      ? candidates
          .map((c) => `### ${c.slug} (${c.type})\n${c.content.slice(0, MAX_CANDIDATE_CHARS)}`)
          .join("\n\n")
      : "(없음)";

  const callB = await provider({
    system: WIKI_SCHEMA_DOC,
    prompt: [
      `아래 논문 페이지가 링크한 개념/엔티티 페이지를 생성·갱신하라. 최대 ${MAX_CONCEPT_PAGES}개.`,
      `## 논문 페이지\n${callA.text}`,
      `## 이미 존재하는 페이지(갱신 시 내용 보존·통합)\n${candidateBlock}`,
      `slug는 소문자-대시 형식. JSON만 출력하라.`,
    ].join("\n\n"),
    maxTokens: 4096,
    format: CONCEPTS_FORMAT,
  });
  let parsed: { pages: GeneratedPage[] };
  try {
    // claude는 format을 지시로만 강제하므로 ```json 펜스가 섞여 나올 수 있다
    parsed = JSON.parse(stripJsonFences(callB.text));
  } catch {
    throw new Error(`위키 개념 호출 JSON 파싱 실패: ${callB.text.slice(0, 120)}`);
  }
  const pages = (parsed.pages ?? [])
    .filter((p) => p?.slug && p?.title && p?.content && (p.type === "concept" || p.type === "entity"))
    .slice(0, MAX_CONCEPT_PAGES);
  for (const p of pages) {
    await upsertPage(
      db,
      { slug: slugify(p.slug), type: p.type, title: p.title, content: p.content, paperId: null },
      `"${paper.title ?? paperId}" ingestion (${callB.provider}/${callB.model})`,
    );
  }

  await db.insert(activityLog).values({
    action: "wiki_update",
    detail: `논문 페이지 1개 + 개념/엔티티 ${pages.length}개 갱신 (${callA.provider}/${callA.model})`,
    paperId,
  });
}
