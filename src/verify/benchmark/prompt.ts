/**
 * 벤치마크 검증 프롬프트(검증 라인 스펙 §4 — V-Task 3). `Verifier.buildPrompt`의 구현체 재료 —
 * **호출 직전에** DB를 읽는다(verifier.ts 계약): 어휘(active 벤치마크 전체)·로컬 증거를 select 시점이
 * 아니라 지금 읽어야, 같은 회차 순차 처리에서 직전 생성이 다음 판정의 foldInto 후보에 실린다
 * (wmt-14-en-de 생성 → wmt-2014-en-de가 접힘 — 스펙 §4 순차 계약).
 *
 * 반환이 문자열이 아니라 `{ prompt, vocabSlugs }`인 이유: 파서의 foldInto 화이트리스트는 **프롬프트에
 * 실린 어휘와 같은 원천**이어야 한다(플랜 V-Task 3 지침). run-verify(V-Task 5)가 조립할 때 vocabSlugs를
 * parseBenchmarkVerdict의 ctx로 넘기고, 계약 시그니처(buildPrompt→string)로는 prompt만 어댑트한다.
 *
 * 컨텍스트 4조각(스펙 §4): ① 카드 발췌(최대 MAX_CARD_EXCERPTS장 — reason·quotes·출처 논문 제목·연도)
 * ② 로컬 후보(원문 각주 URL·참고문헌 매칭 — "원문이 제시한 후보" 출처 표기) ③ 기존 어휘 전체
 * ④ 질문·규율(로컬 우선·추측 URL 금지·보수적 foldInto)·출력 스키마.
 */
import { asc, eq, inArray } from "drizzle-orm";
import { BENCHMARK_LINK_KINDS, benchmarks, paperReferences, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { labelFromSlug } from "@/notes/label-from-slug";
// E-Task 3 이사: 벤치마크 형상의 로컬 증거(kind 선분류·참고문헌 매칭)는 benchmark/local-evidence.ts —
// 범용 조각(표기 창 URL 추출)은 그 모듈이 ../local-evidence에서 합성해 온다.
import {
  extractBenchmarkFootnoteUrls,
  matchReferenceCandidates,
  type FootnoteUrlCandidate,
  type ReferenceCandidate,
} from "./local-evidence";
import { BENCHMARK_VERDICTS } from "./parse";
import type { BenchmarkTarget } from "./select";

/** 카드 발췌 상한(스펙 §4 프롬프트 ① "최대 5장 발췌") — 총량은 머리에 정직 표기(숨김 없음). */
export const MAX_CARD_EXCERPTS = 5;

/** 링크 kind → 프롬프트 라벨 — prompts.ts BENCHMARK_LINK_KIND_LABEL과 같은 규율(Record라 SSOT에
 *  kind가 늘면 tsc가 여기서 빨개진다). 그쪽을 import하지 않는 이유: module-private이고, Pass D 프롬프트
 *  파일과 검증 프롬프트가 서로를 물면 개념·분야 프롬프트 바이트 불변 계약의 감사 범위가 번진다. */
const LINK_KIND_LABEL: Record<(typeof BENCHMARK_LINK_KINDS)[number], string> = {
  official: "공식 페이지", hf: "Hugging Face dataset", github: "GitHub 저장소", paper: "원 논문",
};

export type BenchmarkVerifyPromptResult = { prompt: string; vocabSlugs: string[] };

/** publicationDate("2023-05-01"류 text)에서 연도만 — 형식 밖이면 미상(원문 그대로 싣지 않는다). */
function yearOf(publicationDate: string | null): string {
  const m = publicationDate?.match(/^(\d{4})/);
  return m ? m[1] : "연도 미상";
}

export async function buildBenchmarkVerifyPrompt(db: Db, target: BenchmarkTarget): Promise<BenchmarkVerifyPromptResult> {
  // 표기(spellings)는 name·slug 양쪽(local-evidence 헤더 ⚠ — 원문은 "HumanEval"이지 "humaneval"이
  // 아니다). 카드에는 slug만 있으므로 표시명은 labelFromSlug로 세운다(approve-suggestion 생성 관례와
  // 같은 함수라, 이 표기가 곧 생성 시 기본 name이기도 하다).
  const displayName = labelFromSlug(target.slug);
  // 하이픈 제거 표기를 셋째로 — 원문 관례는 붙임 표기(TruthfulQA·HumanEval·LongBench)인데 slug는
  // kebab이라 표시명("Truthful Qa")·slug("truthful-qa") 어느 쪽도 원문에 못 닿는다(리뷰 확정 1 —
  // tsx 실증: 붙임 표기 원문에서 각주 후보 빈손). 매칭이 대소문자 무시라 소문자 붙임(truthfulqa)이
  // 원문 대문자 혼합 표기에 닿는다. 참고문헌 채널은 tokensOf가 하이픈을 무(無) 처리해 이 폴백이
  // 불요 — 각주 채널 전용 구멍 메움. Set이라 하이픈 없는 slug(mmlu류)의 중복은 무해.
  const spellings = [...new Set([displayName, target.slug, target.slug.replace(/-/g, "")])];

  // 출처 논문(카드 순서 보존·중복 제거) — 발췌는 카드 상한을 따르지만 로컬 증거는 전 출처에서 캔다
  // (증거 수집은 결정론·저비용이고, 발췌 상한은 프롬프트 지면의 문제다).
  const paperIds = [...new Set(target.cards.map((c) => c.paperId))];
  const paperRows = paperIds.length === 0 ? [] : await db
    .select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate, fullText: papers.fullText, pages: papers.pages })
    .from(papers)
    .where(inArray(papers.id, paperIds));
  const paperById = new Map(paperRows.map((p) => [p.id, p] as const));

  // 원문 각주 URL — fullText 우선, 없으면 pages 합류. buildPaperContext(papers/context.ts) 선례와
  // 방향이 반대인 이유: 그쪽은 프롬프트 본문용이라 pages 우선([p.N] 마커)·60k 절단인데, 여기는 URL
  // 정규식 스캔이라 마커가 소음이고 절단이 치명적이다 — 각주·참고문헌은 문서 꼬리에 몰려 있어
  // 앞에서 자르면 제일 먼저 잃는 것이 바로 이 후보들이다.
  const footnotes: FootnoteUrlCandidate[] = [];
  const seenUrls = new Set<string>();
  for (const id of paperIds) {
    const p = paperById.get(id);
    if (!p) continue;
    const text = p.fullText != null && p.fullText !== ""
      ? p.fullText
      : p.pages?.some((pg) => pg.trim()) ? p.pages.join("\n\n") : null;
    for (const cand of extractBenchmarkFootnoteUrls(text, spellings)) {
      if (seenUrls.has(cand.url)) continue;
      seenUrls.add(cand.url);
      footnotes.push(cand);
    }
  }

  // 참고문헌 매칭 — 전 출처의 refs를 논문 순서대로 합쳐 한 번에(상한·중복 접기는 matchReference가 담당).
  const refRows = paperIds.length === 0 ? [] : await db
    .select({ paperId: paperReferences.paperId, citedTitle: paperReferences.citedTitle, citedArxivId: paperReferences.citedArxivId, citedS2Id: paperReferences.citedS2Id })
    .from(paperReferences)
    .where(inArray(paperReferences.paperId, paperIds))
    .orderBy(asc(paperReferences.createdAt), asc(paperReferences.id));
  const orderedRefs = paperIds.flatMap((id) => refRows.filter((r) => r.paperId === id));
  const refCandidates = matchReferenceCandidates(orderedRefs, spellings);

  // 어휘 재독(호출 직전) — active 전체(slug·name·aliases). 반환 vocabSlugs가 파서 화이트리스트의 원천.
  const vocab = await db
    .select({ slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
    .from(benchmarks)
    .where(eq(benchmarks.status, "active"))
    .orderBy(asc(benchmarks.slug));

  const excerpted = target.cards.slice(0, MAX_CARD_EXCERPTS);
  const cardBlock = excerpted
    .map((c, i) => {
      const p = paperById.get(c.paperId);
      const title = p?.title?.trim() ? p.title : "(제목 없음)";
      const lines = [`[${i + 1}] 논문: ${title} (${yearOf(p?.publicationDate ?? null)}) — 근거: ${c.reason || "(없음)"}`];
      for (const q of c.quotes) lines.push(`    인용: "${q}"`);
      return lines.join("\n");
    })
    .join("\n");

  const footnoteBlock = footnotes.length === 0
    ? "(없음)"
    : footnotes.map((f) => `- [${f.kind}·${LINK_KIND_LABEL[f.kind]} 후보] ${f.url}`).join("\n");
  const refBlock = refCandidates.length === 0
    ? "(없음)"
    : refCandidates
        .map((r: ReferenceCandidate) =>
          r.paperUrl != null
            ? `- "${r.title}" — arXiv ${r.arxivId} → ${r.paperUrl}${r.s2Id ? ` (S2: ${r.s2Id})` : ""}`
            : `- "${r.title}" — arXiv 없음${r.s2Id ? ` · S2: ${r.s2Id}` : ""} (제목·S2 id로 웹에서 실체를 확인하라 — URL을 지어내지 마라)`,
        )
        .join("\n");
  const localEmpty = footnotes.length === 0 && refCandidates.length === 0;

  const vocabBlock = vocab.length === 0
    ? "(없음 — 어휘가 비어 있다. foldInto는 항상 null이다.)"
    : vocab
        .map((b) => `- ${b.slug} — ${b.name}${(b.aliases ?? []).length > 0 ? ` (aliases: ${(b.aliases ?? []).join(", ")})` : ""}`)
        .join("\n");

  const kindVocab = BENCHMARK_LINK_KINDS.join("|");
  const prompt = [
    "너는 개인 논문 서재의 벤치마크 어휘를 관리한다. 노트 파이프라인이 신규 벤치마크로 제안한 후보 하나를 검증하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).",
    [
      "## 후보",
      `- slug: ${target.slug} · 표시명 후보: ${displayName}`,
      `- 제안 카드 ${target.cards.length}장 중 ${excerpted.length}장 발췌:`,
      cardBlock,
    ].join("\n"),
    [
      "## 원문이 제시한 후보(로컬 증거 — 출처 논문에서 결정론으로 캔 것)",
      "### 원문 각주 URL — 본문에서 벤치마크 명칭 주변에 실려 있던 URL(각주 관례)",
      footnoteBlock,
      "### 참고문헌 매칭 — 명칭이 제목에 닿은 서지(원 논문 링크의 결정론 후보)",
      refBlock,
      ...(localEmpty
        ? ["(로컬 후보가 하나도 없다 — 명칭이 원 논문 제목과 무관한 부류(GSM8K·HumanEval류)가 흔한 경우다. 이때는 웹검색이 주가 된다.)"]
        : []),
    ].join("\n"),
    ["## 기존 벤치마크 어휘(foldInto 후보 — active 전체)", vocabBlock].join("\n"),
    [
      "## 판정 규칙",
      "- 게이트는 공개 URL 하나뿐이다: 웹에서 실제 공개 실체(공식 페이지·Hugging Face·GitHub·논문 중 하나 이상의 실 URL)가 확인되면 verdict=public. 서재에서 몇 편이 쓰는지는 조건이 아니다.",
      "- 예외: 공개 실체를 못 찾았어도 위 출처 논문 자체가 이 벤치마크·데이터셋을 만든 원 논문이면 verdict=origin_paper(그 논문이 곧 실체다). 둘 다 아니면 verdict=not_found.",
      "- 로컬 후보를 우선 검증하고(위 \"원문이 제시한 후보\"), 빠진 것(공식 페이지·HF id 등 원문에 없는 실체)만 웹에서 보완하라. 로컬 후보가 없으면 웹검색이 주가 된다. reason과 links의 각 reason에 출처(원문 각주/참고문헌인지 웹 확인인지)를 남겨라.",
      "- 기존 어휘 중 **같은 벤치마크**의 표기 변형이면 foldInto에 그 slug를 지목하라 — 위 어휘 목록의 slug만 허용되고 목록 밖 slug는 버려진다. 확신이 없으면 foldInto 대신 신규다 — 접기 근거는 강한 것만(같은 HF id·같은 공식명). 파편은 나중에 병합할 수 있지만 오접은 되돌리기 어렵다. -hard/-verified/-v2류 접미는 대개 별개 벤치마크다.",
      `- links 규율: kind는 ${BENCHMARK_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만 쓴다. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason은 한국어 한 줄 필수 — reason 없는 항목은 버려진다. 하나도 못 찾으면 links는 빈 배열이다.`,
      '- Hugging Face dataset을 찾았으면 hfId에 그 dataset id(예: "openai/humaneval")를 적고, 못 찾았으면 null로 두라.',
      "- name은 정식 표기(원문·공식 페이지 기준), slug 교정이 필요하면 소문자 kebab으로, aliases에는 확인한 표기 변형을 담아라.",
    ].join("\n"),
    `출력 형식(JSON): {"verdict": "${BENCHMARK_VERDICTS.join("|")}", "name": "정식 표기", "slug": "교정 slug(소문자 kebab) 또는 null", "aliases": ["표기 변형"], "foldInto": "기존-slug 또는 null", "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "…"}], "hfId": "org/name 또는 null", "reason": "판정 근거 한 문장(출처 표기)"}`,
  ].join("\n\n");

  return { prompt, vocabSlugs: vocab.map((b) => b.slug) };
}
