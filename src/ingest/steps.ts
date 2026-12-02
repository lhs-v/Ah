import fs from "node:fs/promises";
import { eq, and, ne, or } from "drizzle-orm";
import { papers, ingestJobs, paperReception, paperReferences } from "@/db/schema";
import type { Db } from "@/db/client";
import { extractPdfText, stripNul } from "./extract";
import { resolveMetadataWithSource, type KnownIdentity, type ResolvedMeta } from "./resolve";
import { s2CitationContexts, s2References, type ReceptionItem, type ReferenceItem } from "./semantic-scholar";
import { parseBibliography } from "@/citations/parse-references";
import { writeS2Authors } from "./paper-authors";
import { mergePaperPair, recordAbsorbedDuplicate } from "@/corpus/dedupe";
import { embed as embedText, embedModelName } from "@/embeddings/model";
import { upsertEmbedding } from "@/embeddings/store";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { buildCitationsForPaper } from "@/citations/build";
import { arxivMonthDate } from "./arxiv-date";
import { recordCitationCount } from "./citation-history";
import { receptionWanted, RECEPTION_LIMIT } from "./harvest";
import { fetchArxivPdf, fetchPdfFromUrl, NoPdfError } from "./fetch-pdf";
import { pdfSourceOf } from "./collect-rule";
import { isBibliographyOnly, type NoPdfReason } from "@/papers/no-pdf";
import { harvestCwcPaper } from "./harvest-cwc";
import { cwcPaperByArxiv, cwcEvalsByPaper, cwcLeaderboardCount } from "./cwc";
import { resolveVenueForPaper, hfFilterArxivOnce } from "./conferences";
import { applyS2Venue } from "./venues";
import { linkUnresolvedCaptures } from "@/capture/link";
import { localPdfPath, paperPdfFile, pdfStorageDir } from "@/papers/pdf-file";
import type { StepContext } from "./queue";

type StepDeps = {
  extractPdf: typeof extractPdfText;
  /** 인박스 여정 §4.B — 메타와 함께 **경로**(arxiv_id|title_match|manual|s2_id…)를 돌려준다.
   *  opts.override는 "[다른 논문]" 재해소(사람이 준 arXiv ID 우선). opts.known은 수집 입구가 이미 아는 S2 신원(2026-11-25 — arXiv ID 없는 수집·포착
   *  논문: 그 신원으로만 묻는다 — 본문이 없어도 서지가 붙고, 제목 검색을 타지 않는다. resolve.ts 0단). */
  resolve: (
    firstPage: string,
    arxivHint?: string | null,
    opts?: { override?: boolean; known?: KnownIdentity },
  ) => Promise<ResolvedMeta | null>;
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


export function makeSteps(
  deps: StepDeps = {
    extractPdf: extractPdfText,
    // arxivHint·opts를 3·4번째 인자 위치로 넘기려면 래핑(resolveMetadataWithSource의 2번째는 deps).
    resolve: (firstPage: string, arxivHint?: string | null, opts?: { override?: boolean; known?: KnownIdentity }) =>
      resolveMetadataWithSource(firstPage, undefined, arxivHint, opts),
    citations: s2CitationContexts,
    references: s2References,
    embed: embedText,
    fetchPdf: fetchArxivPdf,
    fetchPdfUrl: fetchPdfFromUrl,
    storageDir: pdfStorageDir(),
    cwcPaper: cwcPaperByArxiv,
  },
) {
  return {
    async fetch_pdf(db: Db, paperId: string, ctx?: StepContext) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 이미 실물화됨 — 다운로드 스킵(재부팅/중복 잡 idempotent). 곧바로 extract로.
      if (!paper.pdfPath) {
        // 받을 곳(collect-rule pdfSourceOf — 수집 입구와 같은 순서): arXiv 정본 → S2 공개 PDF 주소(비-arXiv 수집 §3.2) → 없음.
        // 공개 PDF를 얻지 못하면(받을 곳이 없다 · 주소가 PDF를 주지 않았다 — 다시 해도 같은 거절) 실패가 아니라 **서지만 있는 논문**이다
        // (2026-11-25 — src/papers/no-pdf.ts): 그 사실을 적고 서지(metadata — S2 신원으로)로 잇는다. 잠깐의 실패(시간 초과·5xx·429)는 던져 재시도한다 —
        // 큐의 마지막 시도에서도 그러면 그 사이트는 자동 내려받기에 PDF를 주지 않는 것이다(blocked). 고장(failed — 수집 복구 카드)으로 남기면 사람에게
        // 할 일이 없는 카드가 선다(WRIST 실례: 대학 저장소가 세 번 다 503·시간 초과). arXiv 정본은 이 갈래가 아니다 — arXiv가 안 되면 그것은 고장이다.
        const source = pdfSourceOf(paper);
        const noPdf = async (reason: NoPdfReason) => {
          await db.update(papers).set({ noPdfReason: reason, noPdfAt: new Date() }).where(eq(papers.id, paperId));
          // 반드시 이 갈래의 마지막 문장 — 재시도 시 metadata 잡 중복 생성 방지(extract 갈래와 같은 규율)
          await db.insert(ingestJobs).values({ paperId, step: "metadata" });
        };
        if (source === null) return noPdf("no_open_pdf");
        let bytes: Uint8Array;
        if (source === "arxiv") {
          // arXiv 우선 — openAccessPdfUrl이 있어도 arXiv 정본을 쓴다
          bytes = await deps.fetchPdf(paper.arxivId!);
        } else {
          try {
            bytes = await deps.fetchPdfUrl(paper.openAccessPdfUrl!);
          } catch (e) {
            if (e instanceof NoPdfError) return noPdf(e.reason);
            if (ctx?.lastTry) return noPdf("blocked");
            throw e;
          }
        }
        await fs.mkdir(deps.storageDir, { recursive: true });
        const pdfPath = paperPdfFile(paperId, deps.storageDir);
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
      const buf = await fs.readFile(localPdfPath(paper.pdfPath, { storageDir: deps.storageDir })); // 다른 OS에서 쓴 경로 대비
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
      // override 래치(여정 §4.B): requeueMetadata(override:true)가 meta_source='manual' ∧
      // meta_confirmed_at=null로 세워 둔 요청이다. ingest_jobs에 payload 칸이 없고 새 컬럼도 금지라
      // 이미 있는 두 칸으로 전달한다 — 정상 여정에서 'manual'은 언제나 확인 완료와 함께 오므로
      // ('manual' 성공 시 아래에서 둘을 같이 쓴다) "manual ∧ 미확인"은 빈 조합 = 충돌 없는 1회용 래치다.
      const override = paper.metaSource === "manual" && paper.metaConfirmedAt === null;
      // 수집 입구가 이미 아는 S2 신원(2026-11-25): S2 id·DOI가 있고 서지가 아직 없거나 그 신원으로 붙은 논문 — 그 신원으로 묻는다
      // (본문이 없어도 서지가 붙는다 · 제목 검색을 타지 않아 도착 확인 카드가 서지 않는다 · 나중에 PDF를 붙여도 같은 길). arXiv 논문도 같다: S2가 그 arXiv ID를
      // 모르는 논문이 있다(EarDynamic 실사고 — 대화 포착이 DOI로 알아본 IMWUT 논문을 첫 쪽 제목 검색이 같은 연구진의 다른 논문에 붙였다). 업로드·시드는
      // S2 id 없이 들어와 여기 해당하지 않고, 제목 검색으로 붙었던 논문(title_match)·사람이 고친 논문(manual)은 종전 길이다.
      const known: KnownIdentity | null = !override && (paper.metaSource == null || paper.metaSource === "s2_id") && (paper.s2Id || paper.doi)
        ? { s2Id: paper.s2Id, doi: paper.doi }
        : null;
      // arxivId 힌트: needs_review 재개 시 사용자가 수동 지정한 arxivId(본문 추출 실패 폴백).
      const resolved = await deps.resolve(
        paper.firstPage ?? "",
        paper.arxivId,
        override ? { override: true } : known ? { known } : undefined,
      );
      if (!resolved) {
        await db.update(papers).set({ status: "needs_review" }).where(eq(papers.id, paperId));
        return;
      }
      const { meta, source } = resolved;
      // 서지만 있는 논문인데 S2가 이제 arXiv ID를 준다(그 사이 arXiv 판이 생겼거나 공개 PDF가 arXiv 주소다 — semantic-scholar s2ArxivIdOf) → arXiv 논문이 된다:
      // 까닭을 지우고 arXiv PDF를 받으러 간다(fetch_pdf → extract → metadata — 그때부터 보통 arXiv 논문의 길).
      const toArxiv = isBibliographyOnly(paper) && meta.arxivId != null;
      // 중복 승격 병합 (§2.6): arxivId ∨ s2Id 일치 — 비-arXiv 논문(S2만 아는 경우) 방어 추가.
      // 새 행(지금 처리 중)을 기존 행으로 흡수하고 파이프라인을 여기서 끝낸다.
      // (기존 행은 이미 완주한 논문 — 후속 스텝 불필요.
      //  이 잡 행은 papers cascade로 함께 사라지고, runNextJob의 done 업데이트는 0행 no-op이라 무해.)
      // 사슬 2·3단(arxiv_api·pdf_only)은 s2Id가 null이다 — 조건을 **조립**한다(or()에 undefined를
      // 넣지 말 것). 식별자가 하나도 없으면(pdf_only ∧ arxivId 없음) 중복 검사 자체를 생략한다:
      // "NULL = NULL"로 서로 무관한 미확인 논문들을 한 편으로 합치는 것이 최악의 결과다.
      const idMatches = [
        meta.arxivId ? eq(papers.arxivId, meta.arxivId) : null,
        meta.s2Id ? eq(papers.s2Id, meta.s2Id) : null,
      ].filter((c): c is NonNullable<typeof c> => c !== null);
      const dupWhere = idMatches.length > 0 ? and(ne(papers.id, paperId), or(...idMatches)) : null;
      const [dup] = dupWhere
        ? await db.select({ id: papers.id }).from(papers).where(dupWhere)
        : [];
      if (dup) {
        // 흡수는 무음이 아니다(§0 D3 — 알림 한 줄). 반드시 병합 **전**: 뒤에 부르면 패자가 이미 없다.
        await recordAbsorbedDuplicate(db, dup.id, {
          uploadedAt: paper.createdAt,
          via: meta.arxivId ? "arxiv_id" : "s2_id",
        });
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
          // 날짜가 없으면 arXiv 달 → S2 해(2026-11-25 — arXiv에 없는 옛 논문은 S2에 해만 있는 일이 많다: 해가 없으면 지도 시간 축에 자리가 없다).
          publicationDate: meta.publicationDate ?? arxivMonthDate(meta.arxivId ?? paper.arxivId ?? null) ?? (meta.year != null ? String(meta.year) : null),
          // S2 레코드가 arXiv ID를 몰라도 이미 아는 arXiv ID는 지우지 않는다 — PDF를 그 ID로 받았다(EarDynamic 실사고: 제목 검색 레코드가 빈 값으로 덮었다).
          arxivId: meta.arxivId ?? paper.arxivId,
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
          // 여정 §3.2 — 어느 경로로 붙었나. T4 도착 확인 카드는 'title_match'일 때만 사람에게 묻는다.
          metaSource: source,
          // 사람이 지정한 메타(override 재해소)는 확인 절차가 이미 끝난 것이다(§4.B) — 카드를 다시
          // 띄우지 않고, 동시에 override 래치를 소진시킨다.
          ...(source === "manual" ? { metaConfirmedAt: new Date() } : {}),
          // S2를 실제로 읽은 경로에서만 찍는다 — 폴백(arxiv_api·pdf_only)은 null로 남겨 두어야
          // s2 잡의 fillS2ForFallbackPapers(harvest.ts)가 "아직 S2 없음"을 알아본다.
          ...(meta.s2Id ? { s2FetchedAt: new Date() } : {}),
          ...(toArxiv ? { noPdfReason: null, noPdfAt: null, status: "processing" as const } : {}),
        })
        .where(eq(papers.id, paperId));
      await recordCitationCount(db, paperId, meta.citationCount); // 인용 속도 재료(0072 — 인용 수가 없으면 점 없음)
      // 제목 확정 직후 — 같은 제목으로 온 unresolved 대화 포착 행을 이 논문에 잇는다(2026-10-19 실사고: 제목 포착이 unresolved로
      // 남은 뒤 같은 논문이 arXiv ID로 들어왔다). 실패는 인입을 막지 않는다 — 행은 인박스 수집 복구 카드에 그대로 남아 사람이 잇는다.
      try {
        await linkUnresolvedCaptures(db, paperId, meta.title);
      } catch (e) {
        console.warn(`[ingest] 포착 자동 연결 실패(${paperId}): ${e instanceof Error ? e.message : String(e)}`);
      }
      // §9 venue 정본 — S2 publicationVenue를 단일 관문으로 적용(arXiv.org 가드 내장, source s2 · 실린 해는 DBLP 키에서 — venues.ts dblpVenueYear).
      await applyS2Venue(db, paperId, { ...meta, arxivId: meta.arxivId ?? paper.arxivId });
      // §2.2 저자 정체성 해소 — s2AuthorId 우선(name unique 해제로 구 upsert는 파손). 전량 교체(writeS2Authors — 재수확과 한 벌):
      // 팀·기관 이름 자리는 빼고 팀 이름이 붙어 온 사람은 뒤 부분 이름으로 푼다(저자 스펙 §17.7) · position은 이번 목록(남은 사람)으로 다시 쓰고
      // 소속은 같은 저자의 첫 쪽 값을 옮긴다 — S2 소속 문자열은 paper_authors에 쓰지 않는다(기관 스펙 §15.1).
      await writeS2Authors(db, paperId, meta.authors);
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 embed·cwc 잡 중복 생성 방지.
      // embed·cwc는 metadata 완료 후 병렬 분기(단선 cwc는 체인 말단). 단일 insert로 원자화. arXiv 논문이 된 서지만 논문은 PDF부터(위 toArxiv).
      if (toArxiv) await db.insert(ingestJobs).values({ paperId, step: "fetch_pdf" });
      else await db.insert(ingestJobs).values([{ paperId, step: "embed" }, { paperId, step: "cwc" }]);
    },

    async reception(db: Db, paperId: string) {
      const [paper] = await db.select().from(papers).where(eq(papers.id, paperId));
      if (!paper) throw new Error(`paper ${paperId} not found`);
      // 물을 때인지는 재수확과 한 규칙(harvest.ts receptionWanted) — 새 논문이라 지난 값·저장 행이 없다: 피인용 0편이면 묻지 않는다.
      if (paper.s2Id && receptionWanted({ citations: paper.citationCount, prevCitations: null, stored: 0, storedAt: null })) {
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
      // 물은 시각 — 0건이어도 찍는다(재수확이 S2가 목록을 비워 준 논문을 30일에 한 번만 다시 묻는 기준 — harvest.ts referencesWanted).
      if (paper.s2Id) await db.update(papers).set({ s2ReferencesAskedAt: new Date() }).where(eq(papers.id, paperId));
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
      // 초록이 있으면 초록 우선(밀도 높음), 없으면 본문 앞부분, 둘 다 없으면 제목(2026-11-25 — 초록도 본문도 없는 서지만 있는 논문: 벡터가 없으면
      // 앵커에 들지 못해 지도에서 잔여로 떨어진다 · 본문이 있는 논문은 이 갈래에 오지 않는다). 8K자 절단은 요청 크기 상한일 뿐이다 —
      // 모델이 실제로 읽는 것은 앞 512토큰(embed의 truncate:true — embeddings/model.ts 머리주석)이라
      // 초록 우선 순서가 곧 벡터의 내용이다.
      const source = (paper.abstract?.trim() || paper.fullText?.trim() || paper.title?.trim() || "").slice(0, 8_000);
      if (source) {
        const vec = await deps.embed(source);
        await upsertEmbedding(db, paperId, embedModelName(), vec);
      }
      // 반드시 이 스텝의 마지막 문장이어야 한다 — 재시도 시 reception 잡 중복 생성 방지
      await db.insert(ingestJobs).values({ paperId, step: "reception" });
    },

    async graph(db: Db, paperId: string) {
      // 사슬 말단(S-Task B2, 08-22) — 후속 잡 인큐 없음.
      // (구 wiki 스텝은 여기서 인큐되던 다음 스텝이었으나 제거 — 2026-07-13 위키 동결 후
      //  이름만 남아 방금 이 스텝이 돌린 rebuildEdgesForPaper를 논문마다 한 번 더 반복할 뿐이었다
      //  (멱등이라 결과 동일·순수 낭비). 과거 step='wiki' 원장 행·잔존 pending 처치는 queue.ts,
      //  enum 존치 근거는 schema.ts ingestJobs 주석. 위키 부활 = 개념 층을 methods/tasks 위에
      //  새로 세울 때 새 스텝으로(옛 generate.ts 복원 아님 — git 이력 b69048d 이전 참조).
      //  동결 백업: storage/backup-wiki-relations-2026-07-13.sql.)
      // semantic 엣지가 먼저 — edges는 citations에 기대지 않고 이 단계가 유일한 생산처라, 뒤의 인용 계산이
      // 던져도 엣지는 이미 남는다(재시도는 둘 다 다시 돌고, 둘 다 멱등).
      await rebuildEdgesForPaper(db, paperId);
      // 서재 안 인용 쌍(그 논문이 인용하거나 인용받는 쌍)을 여기서 증분 계산한다 — references 단계가 참고문헌을,
      // 앞 단계가 본문을 갖춰 둔 뒤라 지금이 첫 기회다(전엔 rebuild 잡이 돌 때까지 지도·중심 논문에 안 보였다).
      // 멱등이라 재시도에 안전하고, 전 쌍 재구축(rebuild 잡)은 s2 재수확·규칙 변경을 받는 안전망으로 남는다.
      await buildCitationsForPaper(db, paperId);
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

      // (구 "태스크 0이면 미분류 인박스 제안"은 2026-09-20 결정으로 폐지 — 주 태스크는 수확이
      //  붙인 첫 태스크, 없으면 노트 연결 제안의 첫 태스크가 자동으로 맡는다. 추정 후보를 인박스에
      //  쌓아 사람에게 묻지 않는다.)
      // §9 venue 단건 조인 — 별도 스텝 대신 외부수확 스텝 말단에 동승(체인 변경 최소화).
      // conference_syncs가 비면 즉시 no-op(테스트 무영향), 실패는 무해 — conferences 잡(14일)·verify.venue가 안전망.
      // 2026-10-19: 재시도 없는 단건 조회(hfFilterArxivOnce)·연도 후보·60초 예산 — 인입 워커는 직렬이라 여기서 오래 붙잡히면 뒤 논문이 선다.
      try {
        await resolveVenueForPaper(db, deps.confFilter ?? hfFilterArxivOnce, paperId);
      } catch {
        // 개별 실패 무시
      }
      // 체인 말단 — 후속 잡 인큐 없음
    },
  };
}

export const steps = makeSteps();
