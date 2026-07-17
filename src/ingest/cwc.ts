// 새 CWC(paperswithcode.co — HF 재구축) 연동. semantic-scholar.ts와 동형 책임:
// 게이트+백오프 cwcGet / 순수 매핑 / API 함수. 스펙 §2 필드만 — 응답의 나머지는 비저장.

import { makeRateGate, retryDelayMs } from "./semantic-scholar";

// ─── 타입 ───────────────────────────────────────────────────────────────────

export type CwcRepo = {
  url: string; owner: string | null; name: string | null;
  stars: number | null; isOfficial: boolean; trendingScore: number | null;
};
export type CwcArtifact = { kind: string; hfId: string | null; url: string | null; raw: unknown };
export type CwcRef = { cwcId: string; name: string; slug: string };
export type CwcPaper = {
  cwcId: string; arxivId: string | null; title: string; abstract: string | null;
  tldr: string | null; published: string | null; thumbnailUrl: string | null;
  trendingScore: number | null; bestRank: number | null; bestMetric: string | null;
  benchmarkDataset: string | null; semanticScholarId: string | null; urlPdf: string | null;
  repos: CwcRepo[]; tasks: CwcRef[]; methods: CwcRef[]; artifacts: CwcArtifact[];
  // §1.9 보강 3필드 — 원문 배열 보존
  organizations: unknown[]; leaderboardRanks: unknown[];
  predecessors: unknown[]; successors: unknown[];
};

export type CwcArea = { cwcId: string; name: string; description: string | null };
export type CwcTask = {
  cwcId: string; name: string; slug: string; description: string | null;
  areaCwcId: string | null; parentCwcId: string | null; level: number; cwcPaperCount: number | null;
};
export type CwcMethod = {
  cwcId: string; name: string; slug: string; fullName: string | null; description: string | null;
  areaCwcId: string | null; introducedYear: number | null; sourcePaperArxivId: string | null;
  codeSnippetUrl: string | null; imageUrl: string | null;
};

// ─── 유틸 ───────────────────────────────────────────────────────────────────

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ─── 순수 매핑 함수 ──────────────────────────────────────────────────────────

/** hf_models/hf_datasets/hf_spaces(07-15 실측 최상위 키) → 아티팩트.
 * 항목이 문자열이든 객체든 수용. */
export function toCwcArtifacts(raw: any): CwcArtifact[] {
  const out: CwcArtifact[] = [];
  const prefix = (kind: string) => (kind === "dataset" ? "datasets/" : kind === "space" ? "spaces/" : "");
  const push = (xs: unknown, kind: string) => {
    if (!Array.isArray(xs)) return;
    for (const a of xs) {
      // 실측(07-17): 문자열 항목이 대개 완전한 URL — ID 취급해 접두를 또 붙이면 이중 접두 404(실사고).
      const val: unknown =
        typeof a === "string" ? a : (a?.url ?? a?.hf_id ?? a?.repo_id ?? a?.name ?? a?.id ?? null);
      let hfId: string | null = null;
      let url: string | null = null;
      if (typeof val === "string" && /^https?:\/\//.test(val)) {
        url = val;
        // HF URL이면 id 추출(datasets/·spaces/ 접두 제거), 타 도메인이면 id 없음(url만).
        const stripped = val.replace(/^https?:\/\/huggingface\.co\//, "");
        hfId = stripped !== val ? stripped.replace(/^(datasets|spaces)\//, "") || null : null;
      } else if (val != null) {
        hfId = String(val);
        url = `https://huggingface.co/${prefix(kind)}${hfId}`;
      }
      out.push({ kind, hfId, url, raw: a });
    }
  };
  push(raw?.hf_models, "model");
  push(raw?.hf_datasets, "dataset");
  push(raw?.hf_spaces, "space");
  return out;
}

/** leaderboard_ranks 원문 jsonb → 표시용 행(07-17). 실측 구조: {best_rank, best_metric, dataset_name}.
 * rank 없는 항목은 생략, rank 오름차순 정렬. 허브 벤치 블록이 "어떤 데이터셋에서 몇 위"를 전량 표시. */
export type LeaderboardRow = { dataset: string | null; rank: number; metric: string | null };
export function parseLeaderboard(raw: unknown): LeaderboardRow[] {
  if (!Array.isArray(raw)) return [];
  const out: LeaderboardRow[] = [];
  for (const r of raw as any[]) {
    const rank = num(r?.best_rank);
    if (rank == null) continue;
    out.push({ dataset: typeof r?.dataset_name === "string" ? r.dataset_name : null, rank, metric: typeof r?.best_metric === "string" ? r.best_metric : null });
  }
  out.sort((a, b) => a.rank - b.rank || (a.dataset ?? "").localeCompare(b.dataset ?? ""));
  return out;
}

/** /evaluations 항목 → 벤치 성적 행(07-17). 실측 구조: metrics 객체 + best_rank/best_metric +
 * dataset/task 이름·id. rank 없으면 null(리더보드 항목 아님). value = metrics[best_metric] 문자열. */
export type BenchEval = {
  datasetId: string | null; taskId: string | null; dataset: string | null; datasetSlug: string | null; task: string | null;
  rank: number; metric: string | null; value: string | null; model: string | null;
  additionalData: boolean; evaluatedOn: string | null;
  /** 같은 (dataset,task) 리더보드의 총 항목 수 — 수확기가 별도 count 조회로 채움("N중 #rank"). */
  total?: number | null;
};
export function toBenchEval(raw: any): BenchEval | null {
  const rank = num(raw?.best_rank);
  if (rank == null) return null;
  const metric = typeof raw?.best_metric === "string" ? raw.best_metric : null;
  const metrics = raw?.metrics && typeof raw.metrics === "object" ? raw.metrics : {};
  const value = metric != null && typeof metrics[metric] === "string" ? metrics[metric] : null;
  return {
    datasetId: raw?.dataset_id != null ? String(raw.dataset_id) : null,
    taskId: raw?.task_id != null ? String(raw.task_id) : null,
    dataset: typeof raw?.dataset_name === "string" ? raw.dataset_name : null,
    datasetSlug: typeof raw?.dataset_slug === "string" ? raw.dataset_slug : null, // CWC 데이터셋 페이지 링크(/dataset/{slug})
    task: typeof raw?.task_name === "string" ? raw.task_name : null,
    rank, metric, value,
    model: typeof raw?.model_name === "string" ? raw.model_name : null,
    additionalData: !!raw?.uses_additional_data,
    evaluatedOn: typeof raw?.evaluated_on === "string" ? raw.evaluated_on : null,
  };
}

export function toCwcPaper(raw: any): CwcPaper | null {
  if (!raw?.id || !raw?.title) return null;
  const repos: CwcRepo[] = (raw.repositories ?? [])
    .filter((r: any) => r?.url)
    .map((r: any) => ({
      url: r.url,
      owner: r.owner ?? null,
      name: r.name ?? null,
      stars: num(r.num_stars),
      isOfficial: !!r.is_official,
      trendingScore: num(r.trending_score),
    }));
  const refs = (xs: any[]): CwcRef[] =>
    (xs ?? []).filter((t: any) => t?.id && t?.slug).map((t: any) => ({
      cwcId: String(t.id),
      name: t.name ?? t.slug,
      slug: t.slug,
    }));
  return {
    cwcId: String(raw.id),
    arxivId: raw.arxiv_id ?? null,
    title: raw.title,
    abstract: raw.abstract ?? null,
    tldr: raw.tldr ?? null,
    published: raw.published ?? null,
    thumbnailUrl: raw.thumbnail_url ?? null,
    trendingScore: num(raw.trending_score),
    ...(() => {
      const topRank = num(raw.best_rank);
      if (topRank !== null) {
        return {
          bestRank: topRank,
          bestMetric: raw.best_metric ?? null,
          benchmarkDataset: raw.dataset_name ?? raw.dataset_slug ?? null,
        };
      }
      // 최상위 null → leaderboard_ranks 배열에서 best_rank 최솟값 항목으로 폴백
      const ranks: any[] = Array.isArray(raw.leaderboard_ranks) ? raw.leaderboard_ranks : [];
      const best = ranks.reduce<any>((acc, item) => {
        const r = num(item?.best_rank);
        if (r === null) return acc;
        if (acc === null || r < acc._rank) return { _rank: r, item };
        return acc;
      }, null);
      if (best === null) {
        return { bestRank: null, bestMetric: null, benchmarkDataset: null };
      }
      return {
        bestRank: best._rank,
        bestMetric: best.item.best_metric ?? null,
        benchmarkDataset: best.item.dataset_name ?? best.item.dataset_slug ?? null,
      };
    })(),
    semanticScholarId: raw.semantic_scholar_id ?? null,
    urlPdf: raw.url_pdf ?? null,
    repos,
    tasks: refs(raw.tasks),
    methods: refs(raw.methods),
    artifacts: toCwcArtifacts(raw),
    // §1.9 보강 3필드 — 원문 그대로 보존
    organizations: Array.isArray(raw.organizations) ? raw.organizations : [],
    leaderboardRanks: Array.isArray(raw.leaderboard_ranks) ? raw.leaderboard_ranks : [],
    predecessors: Array.isArray(raw.predecessor_papers) ? raw.predecessor_papers : [],
    successors: Array.isArray(raw.successor_papers) ? raw.successor_papers : [],
  };
}

export function toCwcTaxonomy(raw: any): { areas: CwcArea[]; tasks: CwcTask[] } {
  const areas: CwcArea[] = [];
  const tasks: CwcTask[] = [];
  for (const a of raw?.results ?? []) {
    if (!a?.id || !a?.name) continue;
    areas.push({ cwcId: String(a.id), name: a.name, description: a.description ?? null });
    for (const t of a.tasks ?? []) {
      if (!t?.id || !t?.slug) continue;
      tasks.push({
        cwcId: String(t.id),
        name: t.name ?? t.slug,
        slug: t.slug,
        description: t.description ?? null,
        areaCwcId: t.area_id != null ? String(t.area_id) : String(a.id),
        parentCwcId: t.parent_id != null ? String(t.parent_id) : null,
        level: typeof t.level === "number" ? t.level : 0,
        cwcPaperCount: typeof t.paper_count === "number" ? t.paper_count : null,
      });
    }
  }
  return { areas, tasks };
}

export function arxivIdFromSourceUrl(sourceUrl: string | null | undefined): string | null {
  const m = sourceUrl?.match(/^\/paper\/(\d{4}\.\d{4,5})(v\d+)?$/);
  return m ? m[1] : null;
}

export function toCwcMethod(raw: any): CwcMethod | null {
  if (!raw?.id || !raw?.slug) return null;
  return {
    cwcId: String(raw.id),
    name: raw.name ?? raw.slug,
    slug: raw.slug,
    fullName: raw.full_name ?? null,
    description: raw.description ?? null,
    areaCwcId: raw.area_id != null ? String(raw.area_id) : null,
    introducedYear: typeof raw.introduced_year === "number" ? raw.introduced_year : null,
    sourcePaperArxivId: arxivIdFromSourceUrl(raw.source_url),
    codeSnippetUrl: raw.code_snippet_url ?? null,
    imageUrl: raw.image_url ?? null,
  };
}

// ─── HTTP 게이트 ─────────────────────────────────────────────────────────────

const CWC_BASE = "https://paperswithcode.co/api/v1";
// 기본 curl UA는 403, 식별 UA는 통과(07-15 실측) — 정직하게 식별한다.
const CWC_UA = "PaperWiki/0.1 (personal research library)";
// 문서화된 리밋 없음 — 예의상 ~3rps + 429/5xx 백오프(S2 곡선 재사용).
const cwcGate = makeRateGate(350); // 350ms ≈ 2.8rps 상한
const CWC_MAX_RETRIES = 5;

/** 내부 CWC HTTP 게이트:
 * - 404 → null (미등록 — 정상)
 * - 403 → 즉시 throw (UA 문제 — 재시도 무의미)
 * - 429/5xx → 지수 백오프 최대 5회
 * - 나머지 4xx → 즉시 throw */
async function cwcGet(path: string): Promise<any | null> {
  for (let attempt = 0; ; attempt++) {
    await cwcGate();
    const res = await fetch(`${CWC_BASE}${path}`, { headers: { "User-Agent": CWC_UA } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    const body = await res.text().catch(() => "");
    if ((res.status === 429 || res.status >= 500) && attempt < CWC_MAX_RETRIES) {
      await new Promise((r) => setTimeout(r, retryDelayMs(attempt)));
      continue;
    }
    throw new Error(`CWC ${res.status}: ${body.slice(0, 200)}`);
  }
}

// ─── API 함수 ────────────────────────────────────────────────────────────────

export async function cwcPaperByArxiv(arxivId: string): Promise<CwcPaper | null> {
  const raw = await cwcGet(`/papers/arxiv/${encodeURIComponent(arxivId)}?include_resources=true`);
  return raw ? toCwcPaper(raw) : null;
}

/** 논문의 벤치 성적 전량(07-17): /evaluations/?paper_id — 100건 페이지(코퍼스 논문엔 충분·페이지 추적 생략).
 * rank 없는 항목은 생략(toBenchEval null). */
export async function cwcEvalsByPaper(cwcId: string): Promise<BenchEval[]> {
  const raw = await cwcGet(`/evaluations/?paper_id=${encodeURIComponent(cwcId)}&page_size=100`);
  const rows = ((raw?.results ?? []) as any[]).map(toBenchEval).filter((r): r is BenchEval => r != null);
  return rows;
}

/** (dataset,task) 리더보드 총 항목 수(07-17): page_size=1 조회의 count — "N중 #rank"의 N. */
export async function cwcLeaderboardCount(datasetId: string, taskId: string): Promise<number | null> {
  const raw = await cwcGet(`/evaluations/?dataset_id=${encodeURIComponent(datasetId)}&task_id=${encodeURIComponent(taskId)}&page_size=1`);
  const c = raw?.count;
  return typeof c === "number" && Number.isFinite(c) ? c : null;
}

export async function cwcAreasWithTasks(): Promise<{ areas: CwcArea[]; tasks: CwcTask[] }> {
  const raw = await cwcGet(`/areas/with-tasks/`);
  return toCwcTaxonomy(raw ?? {});
}

export async function cwcMethodsPage(
  page: number,
): Promise<{ methods: CwcMethod[]; nextPage: number | null }> {
  const raw = await cwcGet(`/methods/?page=${page}&page_size=100`);
  const methods = ((raw?.results ?? []) as any[])
    .map(toCwcMethod)
    .filter((m): m is CwcMethod => m !== null);
  return {
    methods,
    nextPage: typeof raw?.next_page === "number" ? raw.next_page : null,
  };
}
