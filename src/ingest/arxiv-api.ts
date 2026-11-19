/**
 * arXiv Atom API 클라이언트 — 메타 해소 사슬(resolve.ts) **2단**의 유일한 출처.
 *
 * 존재 이유(2026-09-20 사용자 결정): S2가 모르는 논문(Gemini 기술 보고서 arXiv:2312.11805 → S2 404)이
 * 영영 needs_review에 갇히던 경로를 끊는다. arXiv는 자기 논문의 제목·초록·저자·날짜를 항상 안다 —
 * 계량(피인용·영향력)과 venue만 없다. 그래서 여기서 만든 PaperMeta는 **S2 칸이 전부 null**이고,
 * s2 잡의 fillS2ForFallbackPapers가 나중에 S2 쪽을 채운다(harvest.ts).
 *
 * XML 파서를 들이지 않는다 — 필요한 건 <entry> 한 건의 6칸(title·summary·author·published·doi·
 * primary_category)뿐이라 정규식이 의존성보다 싸다. 대신 파서를 순수 함수(parseArxivAtom)로 떼어
 * 실제 응답 문자열 픽스처로 못박는다(tests/ingest/arxiv-api.test.ts).
 */
import { makeRateGate, type PaperMeta } from "./semantic-scholar";

const ARXIV_QUERY = "https://export.arxiv.org/api/query?id_list=";
const TIMEOUT_MS = 15_000;

/** arXiv 권고(API 이용 약관): 호출 간 3초 이상. S2의 s2Gate와 같은 문법 — 프로세스 전역 단일 관문이라
 *  업로드 파이프라인과 수확 잡이 겹쳐도 합산 간격이 지켜진다. 테스트는 deps.gate로 우회한다.
 *  소속 읽기 잡의 v1 첫 쪽 받기(fetch-pdf.ts fetchArxivVersionPdf — 기관 스펙 §16)도 이 관문 하나를 같이 탄다(둘째 관문을 두지 않는다). */
export const arxivGate = makeRateGate(3000);

/** Atom <entry> 한 건에서 뽑은 원시 6칸(표시·저장은 toArxivMeta가 PaperMeta로 옮긴다). */
export type ArxivEntry = {
  title: string;
  summary: string | null;
  authors: string[];
  /** YYYY-MM-DD(원문은 ISO 타임스탬프) */
  published: string | null;
  doi: string | null;
  primaryCategory: string | null;
};

/** Atom이 쓰는 5개 명명 엔티티 + 숫자 참조. &amp;는 **마지막**(먼저 풀면 &amp;lt;가 <로 둔갑). */
function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, "&");
}

/** 줄바꿈·들여쓰기로 접힌 값을 한 줄로 — arXiv는 제목·초록을 80칸에서 접어 보낸다. */
function fold(s: string): string {
  return decodeXml(s).replace(/\s+/g, " ").trim();
}

function tagText(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`));
  const v = m ? fold(m[1]) : "";
  return v ? v : null;
}

/**
 * Atom 피드 → 엔트리 1건. 다음은 전부 null(호출부는 사슬 다음 단으로 내려간다):
 *  · <entry> 없음(결과 0건) · 제목이 "Error"(잘못된 ID — arXiv는 이것도 **200**으로 준다) · 제목 없음.
 * 피드 자체의 <title>("ArXiv Query: …")에 걸리지 않도록 반드시 <entry> 안에서만 읽는다.
 */
export function parseArxivAtom(xml: string): ArxivEntry | null {
  const entryMatch = xml.match(/<entry\b[^>]*>([\s\S]*?)<\/entry>/);
  if (!entryMatch) return null;
  const entry = entryMatch[1];

  const title = tagText(entry, "title");
  if (!title || title === "Error") return null;

  const authors: string[] = [];
  for (const m of entry.matchAll(/<author\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name>/g)) {
    const name = fold(m[1]);
    if (name) authors.push(name);
  }

  const publishedRaw = tagText(entry, "published");
  const primary = entry.match(/<arxiv:primary_category\b[^>]*\bterm="([^"]*)"/);

  return {
    title,
    summary: tagText(entry, "summary"),
    authors,
    published: publishedRaw ? publishedRaw.slice(0, 10) : null,
    doi: tagText(entry, "arxiv:doi"),
    primaryCategory: primary ? decodeXml(primary[1]) : null,
  };
}

/** 엔트리 + 질의한 ID → PaperMeta. S2 칸(s2Id·계량 3·tldr·venue·publicationVenue)은 전부 null이고,
 *  fieldsOfStudy는 arXiv 1차 분류 1개(예 ["cs.CL"]), pdf는 arXiv 정본 URL이다. */
export function toArxivMeta(entry: ArxivEntry, arxivId: string): PaperMeta {
  return {
    s2Id: null,
    title: entry.title,
    abstract: entry.summary,
    venue: null,
    publicationDate: entry.published,
    arxivId,
    citationCount: null,
    influentialCitationCount: null,
    referenceCount: null,
    fieldsOfStudy: entry.primaryCategory ? [entry.primaryCategory] : [],
    tldr: null,
    doi: entry.doi,
    dblpKey: null, // S2 칸 — arXiv API는 DBLP 키를 주지 않는다
    openAccessPdfUrl: `https://arxiv.org/pdf/${arxivId}`,
    publicationVenue: null,
    authors: entry.authors.map((name) => ({ name, affiliation: null, affiliations: [], authorId: null })),
  };
}

export type ArxivDeps = {
  /** 테스트 목 주입점(실 네트워크 금지) */
  fetch?: typeof fetch;
  /** 3초 전역 스로틀 우회용(테스트) */
  gate?: () => Promise<void>;
  timeoutMs?: number;
};

/**
 * arXiv ID 1건 조회. **절대 던지지 않는다** — 비200·타임아웃(15s)·파싱 실패는 전부 null이고
 * 사슬(resolve.ts)이 다음 단(PDF 추정)으로 내려간다. S2의 s2Get과 달리 재시도도 하지 않는다:
 * 여기는 이미 폴백 경로라 한 번 더 두드리는 값보다 사람을 기다리게 하지 않는 값이 크다.
 */
export async function arxivById(id: string, deps: ArxivDeps = {}): Promise<PaperMeta | null> {
  const doFetch = deps.fetch ?? fetch;
  const gate = deps.gate ?? arxivGate;
  await gate();
  try {
    const res = await doFetch(`${ARXIV_QUERY}${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(deps.timeoutMs ?? TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const entry = parseArxivAtom(await res.text());
    return entry ? toArxivMeta(entry, id) : null;
  } catch {
    return null;
  }
}
