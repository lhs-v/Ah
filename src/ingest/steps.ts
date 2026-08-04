import fs from "node:fs/promises";
import path from "node:path";
import { eq, and, ne, or } from "drizzle-orm";
import { papers, paperAuthors, ingestJobs, paperReception, paperReferences, paperTasks } from "@/db/schema";
import type { Db } from "@/db/client";
import { extractPdfText, stripNul } from "./extract";
import { resolveMetadata } from "./resolve";
import { s2CitationContexts, s2References, type ReceptionItem, type ReferenceItem } from "./semantic-scholar";
import type { PaperMeta } from "./semantic-scholar";
import { parseBibliography } from "@/citations/parse-references";
import { resolveAuthor } from "./authors";
import { mergePaperPair } from "@/corpus/dedupe";
import { embed as embedText } from "@/embeddings/model";
import { upsertEmbedding } from "@/embeddings/store";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { arxivMonthDate } from "./arxiv-date";
import { fetchArxivPdf, fetchPdfFromUrl } from "./fetch-pdf";
import { harvestCwcPaper } from "./harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount } from "./cwc";
import { resolveVenueForPaper, hfFilterArxiv } from "./conferences";
import { applyS2Venue } from "./venues";
import { proposeForPaper } from "@/classify/my-areas";

type StepDeps = {
  extractPdf: typeof extractPdfText;
  resolve: (firstPage: string, arxivHint?: string | null) => Promise<PaperMeta | null>;
  citations: (s2Id: string, limit: number) => Promise<ReceptionItem[]>;
  references: (s2Id: string) => Promise<ReferenceItem[]>;
  embed: (text: string) => Promise<number[]>;
  fetchPdf: (arxivId: string) => Promise<Uint8Array>;
  fetchPdfUrl: (url: string) => Promise<Uint8Array>;
  storageDir: string;
  cwcPaper?: typeof cwcPaperByArxiv;
  /** §9 업로드 단건 venue 조인(테스트 목 주입용) — 미주입 시 실 datasets-server /filter. */
  confFilter?: (hfDataset: string, arxivId: string) => Promise<import("./conferences").ConfRow | null>;
};

const RECEPTION_LIMIT = 30; // S2 무료 레이트리밋과 프롬프트 크기의 균형 (영향력 인용 우선 상위 N)

export function makeSteps(
  deps: StepDeps = {
    extractPdf: extractPdfText,
    // arxivHint를 3번째 인자 위치로 넘기려면 래핑(resolveMetadata의 2번째는 deps).
    resolve: (firstPage: string, arxivHint?: string | null) => resolveMetadata(firstPage, undefined, arxivHint),
    citations: s2CitationContexts,
    references: s2References,
    embed: embedText,
    fetchPdf: fetchArxivPdf,
    fetchPdfUrl: fetchPdfFromUrl,
    storageDir: process.env.STORAGE_DIR ?? path.join(process.cwd(), "storage", "pdfs"),
    cwcPaper: cwcPaperByArxiv,
  },
) {
  return {
    async fetch_pdf(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 이미 실물화됨 — 다운로드 스킵(재부팅/중복 잡 idempotent). 곧바로 extract로.
      if (!paper.pdfPath) {
        let bytes: Uint8Array;
        if (paper.arxivId) {
          // arXiv 우선 — openAccessPdfUrl이 있어도 arXiv 정본을 쓴다
          bytes = await deps.fetchPdf(paper.arxivId);
        } else if (paper.openAccessPdfUrl) {
          // 비-arXiv 수집(§3.2): S2 openAccessPdf URL 폴백
          bytes = await deps.fetchPdfUrl(paper.openAccessPdfUrl);
        } else {
          throw new Error(`paper ${paperId} has no arxivId or openAccessPdfUrl to fetch`);
        }
        await fs.mkdir(deps.storageDir, { recursive: true });
        const pdfPath = path.join(deps.storageDir, `${paperId}.pdf`);
        await fs.writeFile(pdfPath, bytes);
        // 이정표는 seed 시 status="ready"였다 — 실물화 파이프라인이 도는 동안은 processing으로
        // 되돌려 UI가 "완료"로 오표시하지 않게 한다(수동 attachPdfToPaper와 동일 처리).
        await db.update(papers).set({ pdfPath, status: "processing" }).where(eq(papers.id, paperId));
      }
      // 반드시 이 스텝의 마지막 문장 — 재시도 시 extract 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "extract" });
    },

    async extract(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper?.pdfPath) throw new Error(`paper ${paperId} has no pdfPath`);
      const buf = await fs.readFile(paper.pdfPath);
      const { firstPage, fullText, pages } = await deps.extractPdf(new Uint8Array(buf));
      // 일부 PDF(Neural ODE·NeRF 실측)의 추출 텍스트에 NUL(U+0000)이 섞인다 — Postgres text가
      // 거부(22021)하므로 저장 직전에 정화한다. 추출기 구현과 무관하게 이 경계에서 방어.
      await db
        .update(papers)
        .set({ firstPage: stripNul(firstPage), fullText: stripNul(fullText), pages: pages.map(stripNul) })
        .where(eq(papers.id, paperId));
      // Must remain the LAST statement of this step: retry safety depends on it.
      // If any statement ran after this enqueue and threw, a retry would enqueue a duplicate metadata job.
      await db.insert(ingestJobs).values({ paperId, step: "metadata" });
    },

    async metadata(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // arxivId 힌트: needs_review 재개 시 사용자가 수동 지정한 arxivId(본문 추출 실패 폴백).
      const meta = await deps.resolve(paper.firstPage ?? "", paper.arxivId);
      if (!meta) {
        await db.update(papers).set({ status: "needs_review" }).where(eq(papers.id, paperId));
        return;
      }
      // 중복 승격 병합 (§2.6): arxivId ∨ s2Id 일치 — 비-arXiv 논문(S2만 아는 경우) 방어 추가.
      // 새 행(지금 처리 중)을 기존 행으로 흡수하고 파이프라인을 여기서 끝낸다.
      // (기존 행은 이미 완주한 논문 — 후속 스텝 불필요.
      //  이 잡 행은 papers cascade로 함께 사라지고, runNextJob의 done 업데이트는 0행 no-op이라 무해.)
      const dupWhere = meta.arxivId
        ? and(ne(papers.id, paperId), or(eq(papers.arxivId, meta.arxivId), eq(papers.s2Id, meta.s2Id)))
        : and(ne(papers.id, paperId), eq(papers.s2Id, meta.s2Id));
      const [dup] = await db.select({ id: papers.id }).from(papers).where(dupWhere);
      if (dup) {
        await mergePaperPair(db, dup.id, paperId);
        return;
      }
      await db
        .update(papers)
        .set({
          status: "ready",
          title: meta.title,
          abstract: meta.abstract,
          venue: meta.venue,
          publicationDate: meta.publicationDate ?? arxivMonthDate(meta.arxivId ?? paper.arxivId ?? null),
          arxivId: meta.arxivId,
          s2Id: meta.s2Id,
          // §2.1 계량 저장 — 업로드 파이프라인에서 수집 가능한 값을 즉시 저장.
          // (citationYears는 07-14 수집 제외 → 07-17 컬럼·스파크라인 완전 철거.)
          citationCount: meta.citationCount,
          influentialCitationCount: meta.influentialCitationCount,
          referenceCount: meta.referenceCount,
          fieldsOfStudy: meta.fieldsOfStudy,
          tldr: meta.tldr,
          doi: meta.doi,
          openAccessPdfUrl: meta.openAccessPdfUrl,
          s2FetchedAt: new Date(),
        })
        .where(eq(papers.id, paperId));
      // §9 venue 정본 — S2 publicationVenue를 단일 관문으로 적용(arXiv.org 가드 내장, source s2).
      await applyS2Venue(db, paperId, meta.publicationVenue);
      // §2.2 저자 정체성 해소 — s2AuthorId 우선(name unique 해제로 구 upsert는 파손). 전량 교체:
      // 해당 논문 paperAuthors 삭제 후 재삽입해 재수확 시 position·소속 갱신을 보장한다.
      const authorIds: string[] = [];
      for (const a of meta.authors) authorIds.push(await resolveAuthor(db, { name: a.name, authorId: a.authorId }));
      await db.delete(paperAuthors).where(eq(paperAuthors.paperId, paperId));
      for (const [i, a] of meta.authors.entries()) {
        await db
          .insert(paperAuthors)
          .values({ paperId, authorId: authorIds[i], position: i, affiliation: a.affiliation })
          .onConflictDoNothing(); // 동일 저자 중복 표기 방어(같은 논문에 두 번)
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 embed·cwc 잡 중복 생성 방지.
      // embed·cwc는 metadata 완료 후 병렬 분기(단선 cwc는 체인 말단). 단일 insert로 원자화.
      await db.insert(ingestJobs).values([{ paperId, step: "embed" }, { paperId, step: "cwc" }]);
    },

    async reception(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      if (paper.s2Id) {
        const items = await deps.citations(paper.s2Id, RECEPTION_LIMIT);
        // 재실행 안전: 전량 교체
        await db.delete(paperReception).where(eq(paperReception.paperId, paperId));
        if (items.length > 0) {
          await db.insert(paperReception).values(items.map((i) => ({ ...i, paperId })));
        }
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 references 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "references" });
    },

    async references(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 규약(Task 3): S2 성공(1건 이상) 시 전량 교체(source:"s2") — 재수확으로 S2가 나중에 채우면
      // 이 분기가 다시 타 PDF 폴백분을 s2로 갈아치운다. S2가 0건이면(또는 s2Id 미확정) PDF 서지
      // 파싱(parseBibliography, Task 2 재사용)으로 폴백해 source:"pdf"로 채운다. fullText도 없어
      // 폴백분마저 없으면 no-op — 기존 행을 지우지 않는다(데이터 손실 방지, 재시도 안전).
      const items = paper.s2Id ? await deps.references(paper.s2Id) : [];
      if (items.length > 0) {
        await db.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
        await db.insert(paperReferences).values(items.map((i) => ({ ...i, paperId, source: "s2" as const })));
      } else {
        const parsed = parseBibliography(paper.fullText ?? "");
        if (parsed.length > 0) {
          await db.delete(paperReferences).where(eq(paperReferences.paperId, paperId));
          await db.insert(paperReferences).values(parsed.map((i) => ({ ...i, paperId, source: "pdf" as const })));
        }
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 graph 잡 중복 생성 방지
      // (여기서 크래시하면 재시도가 graph 잡을 하나 더 만들 수 있다 — graph는 idempotent라 무해)
      await db.insert(ingestJobs).values({ paperId, step: "graph" });
    },

    async embed(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 초록이 있으면 초록 우선(밀도 높음), 없으면 본문 앞부분. 임베딩 입력은 8K자로 절단.
      const source = (paper.abstract?.trim() || paper.fullText?.trim() || "").slice(0, 8_000);
      if (source) {
        const vec = await deps.embed(source);
        await upsertEmbedding(db, paperId, process.env.OLLAMA_EMBED_MODEL ?? "mxbai-embed-large", vec);
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 reception 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "reception" });
    },

    async graph(db: Db, paperId: string) {
      await rebuildEdgesForPaper(db, paperId);
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 wiki 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "wiki" });
    },

    async wiki(db: Db, paperId: string) {
      // 위키 동결(2026-07-13, 사용자 지시) — 이 스텝은 이제 이름만 "wiki"이고 위키를 만들지 않는다.
      // 동결 직전 개념·엔티티 780페이지·wiki_links 3137·wiki 엣지 291을 삭제했고 백업은
      // storage/backup-wiki-relations-2026-07-13.sql.
      //
      // 08-04 정리로 사실관계가 바뀌었다: 이 주석이 설명하던 "generateWiki 호출 차단"의 대상
      // src/wiki/generate.ts 자체가 삭제됐고, wiki 엣지 종류도 edges.type enum에서 사라졌다.
      // 그래서 남은 동작은 rebuildEdgesForPaper(=semantic 엣지 재계산) 하나뿐이다.
      //
      // 사슬(queue.ts CHAIN_NEXT의 graph→wiki, ingestJobs.step enum)은 일부러 그대로 뒀다 —
      // 사슬 변경은 인제스트 동작 변경이라 이번 정리(죽은 읽기 제거)와 별건이다. 다만 바로 위
      // graph 스텝이 이미 rebuildEdgesForPaper를 부르므로 이 호출은 같은 논문에 대한 두 번째
      // 재계산이다(멱등이라 결과는 같고 낭비만 있다). 사슬을 손볼 때 함께 정리할 것.
      //
      // 부활 = 개념 층을 methods/tasks 위에 새로 세우고 이 스텝을 그 생성기로 교체할 때.
      // 옛 generate.ts의 복원이 아니다(git 이력 b69048d 이전 참조).
      await rebuildEdgesForPaper(db, paperId);
    },

    async cwc(db: Db, paperId: string) {
      // arXiv 기반 — arxivId 없으면 스킵(에러 아님). CWC는 arXiv 논문만 커버.
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      if (!paper.arxivId) return; // 비-arXiv 논문 — 정상 스킵

      await harvestCwcPaper(db, {
        paper: deps.cwcPaper ?? cwcPaperByArxiv,
        // 벤치 성적(07-17): 실 API일 때만 evaluations 동반 수확(테스트 목 주입 시 생략 — 계약 불변).
        ...(deps.cwcPaper ? {} : { evalsByPaper: cwcEvalsByPaper, leaderboardCount: cwcLeaderboardCount }),
      }, paperId);

      // 태스크가 0이면 미분류 인박스 제안 (멱등 — 중복 방지 내장)
      const taskRows = await db
        .select({ taskId: paperTasks.taskId })
        .from(paperTasks)
        .where(eq(paperTasks.paperId, paperId));
      if (taskRows.length === 0) {
        await proposeForPaper(db, paperId);
      }
      // §9 venue 단건 조인 — 별도 스텝 대신 외부수확 스텝 말단에 동승(체인 변경 최소화).
      // conference_syncs가 비면 즉시 no-op(테스트 무영향), 실패는 무해 — 주간 conferences가 안전망.
      try {
        await resolveVenueForPaper(db, deps.confFilter ?? hfFilterArxiv, paperId);
      } catch {
        // 개별 실패 무시
      }
      // 체인 말단 — 후속 잡 인큐 없음
    },
  };
}

export const steps = makeSteps();
