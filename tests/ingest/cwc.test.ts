import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { toCwcPaper, toCwcTaxonomy, toCwcMethod, arxivIdFromSourceUrl, toCwcArtifacts, parseLeaderboard, toBenchEval } from "@/ingest/cwc";

const fx = (f: string) =>
  JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/cwc", f), "utf8"));

describe("toCwcPaper — §1.9 보강 3필드", () => {
  it("organizations·predecessor/successor·leaderboard_ranks 원문을 보존한다 (§1.9)", () => {
    const p = toCwcPaper(fx("paper-attention.json"))!;
    expect(Array.isArray(p.organizations)).toBe(true);
    expect(Array.isArray(p.leaderboardRanks)).toBe(true);
    expect(p.leaderboardRanks.length).toBeGreaterThan(0);
    expect(Array.isArray(p.predecessors)).toBe(true);
    expect(Array.isArray(p.successors)).toBe(true);
  });
});

describe("parseLeaderboard — leaderboard_ranks 표시용 파싱 (07-17)", () => {
  it("데이터셋별 순위를 rank 오름차순으로 뽑는다(실측 구조: best_rank·best_metric·dataset_name)", () => {
    const rows = parseLeaderboard([
      { best_rank: 2, best_metric: "Accuracy", dataset_name: "CIFAR-100", dataset_slug: "cifar-100" },
      { best_rank: 1, best_metric: "Accuracy", dataset_name: "CIFAR-10", dataset_slug: "cifar-10" },
    ]);
    expect(rows).toEqual([
      { dataset: "CIFAR-10", rank: 1, metric: "Accuracy" },
      { dataset: "CIFAR-100", rank: 2, metric: "Accuracy" },
    ]);
  });
  it("비배열·결손 항목은 조용히 생략(원문 jsonb 방어)", () => {
    expect(parseLeaderboard(null)).toEqual([]);
    expect(parseLeaderboard("junk")).toEqual([]);
    expect(parseLeaderboard([{ dataset_name: "X" }, { best_rank: 3, dataset_name: null, best_metric: null }]))
      .toEqual([{ dataset: null, rank: 3, metric: null }]);
  });
});

describe("toBenchEval — /evaluations 항목 매핑 (07-17 실측 구조)", () => {
  it("데이터셋·태스크·순위·지표·값·모델을 뽑는다", () => {
    const row = toBenchEval({
      id: "502", paper_id: "4415", task_id: "1", dataset_id: "228",
      model_name: "ViT-H/14", metrics: { Accuracy: "77.63" },
      best_rank: 2, best_metric: "Accuracy", uses_additional_data: true,
      task_slug: "image-classification", task_name: "Image Classification",
      dataset_name: "VTAB (19 tasks)", dataset_slug: "vtab-19-tasks", evaluated_on: null,
    });
    expect(row).toEqual({
      datasetId: "228", taskId: "1", dataset: "VTAB (19 tasks)", datasetSlug: "vtab-19-tasks", task: "Image Classification",
      rank: 2, metric: "Accuracy", value: "77.63", model: "ViT-H/14",
      additionalData: true, evaluatedOn: null,
    });
  });
  it("rank 없는 항목은 null(호출부가 생략)·metrics에서 best_metric 값이 없으면 value null", () => {
    expect(toBenchEval({ dataset_name: "X" })).toBeNull();
    const row = toBenchEval({ best_rank: 3, best_metric: "F1", metrics: { Accuracy: "9" }, dataset_id: "1", task_id: "2" });
    expect(row!.value).toBeNull();
    expect(row!.metric).toBe("F1");
  });
});

describe("toCwcPaper — 실응답 매핑 (E-1 §2)", () => {
  it("Attention 픽스처에서 계량·저장소·태스크·메서드를 뽑는다", () => {
    const p = toCwcPaper(fx("paper-attention.json"))!;
    expect(p.cwcId).toBe("755");
    expect(p.arxivId).toBe("1706.03762");
    expect(p.title).toBe("Attention Is All You Need");
    expect(p.repos.length).toBeGreaterThan(0);
    const t2t = p.repos.find((r) => r.name === "tensor2tensor")!;
    expect(t2t.stars).toBeGreaterThan(10000);
    expect(t2t.isOfficial).toBe(true);
    expect(p.tasks.map((t) => t.slug)).toContain("machine-translation");
    expect(p.methods.length).toBeGreaterThan(0);
    expect(p.thumbnailUrl).toBeTruthy();
    expect(p.semanticScholarId).toBeTruthy();
  });
  it("paperId 없으면 null", () => {
    expect(toCwcPaper({ title: "x" })).toBeNull();
  });
  it("최상위 best_*가 비면 leaderboard_ranks에서 최상 순위 항목으로 폴백한다", () => {
    const p = toCwcPaper(fx("paper-attention.json"))!;
    expect(p.bestRank).toBe(1);
    expect(p.bestMetric).toBe("F1");
    expect(p.benchmarkDataset).toBe("Penn Treebank (WSJ Section 23)");
  });
  it("폴백 시 여러 항목 중 best_rank 최솟값을 고른다 (07-19 하드닝)", () => {
    const p = toCwcPaper({
      id: "x", title: "T", best_rank: null,
      leaderboard_ranks: [
        { best_rank: 5, best_metric: "Acc", dataset_name: "D5" },
        { best_rank: 2, best_metric: "F1", dataset_name: "D2" }, // 최소 → 채택
        { best_rank: null, dataset_name: "Dnull" }, // 결손은 무시
      ],
    })!;
    expect(p.bestRank).toBe(2);
    expect(p.bestMetric).toBe("F1");
    expect(p.benchmarkDataset).toBe("D2");
  });
  it("leaderboard_ranks 전 항목의 best_rank가 결손이면 전부 null 폴백 (07-19 하드닝 — 미도달 분기)", () => {
    const p = toCwcPaper({
      id: "x", title: "T", best_rank: null,
      leaderboard_ranks: [{ dataset_name: "D" }, { best_rank: null, best_metric: "X" }],
    })!;
    expect(p.bestRank).toBeNull();
    expect(p.bestMetric).toBeNull();
    expect(p.benchmarkDataset).toBeNull();
  });
});

describe("toCwcArtifacts — hf_models/hf_datasets/hf_spaces (07-15 실측 키)", () => {
  it("문자열 항목·객체 항목 모두 수용하고 kind를 부여한다", () => {
    const arts = toCwcArtifacts({
      hf_models: ["org/model-a", { id: "org/model-b", url: "https://huggingface.co/org/model-b" }],
      hf_datasets: [{ name: "org/ds-c" }],
      hf_spaces: [],
    });
    expect(arts).toHaveLength(3);
    expect(arts[0]).toMatchObject({ kind: "model", hfId: "org/model-a" });
    expect(arts[1]).toMatchObject({ kind: "model", hfId: "org/model-b" });
    expect(arts[2]).toMatchObject({ kind: "dataset", hfId: "org/ds-c" });
    expect(arts[0].url).toBe("https://huggingface.co/org/model-a");
  });
  it("완전한 URL 문자열 항목은 그대로 url로 쓰고 hfId만 추출한다(07-17 이중 접두 404 실사고)", () => {
    // CWC 실응답: hf_models가 전체 URL 문자열 — 구 매퍼가 ID 취급해 접두를 또 붙여
    // huggingface.co/https://huggingface.co/... 404를 만들었다.
    const arts = toCwcArtifacts({
      hf_models: ["https://huggingface.co/openai/whisper-large-v3"],
      hf_datasets: ["https://huggingface.co/datasets/mozilla-foundation/common_voice_11_0"],
      hf_spaces: [],
    });
    expect(arts[0].url).toBe("https://huggingface.co/openai/whisper-large-v3");
    expect(arts[0].hfId).toBe("openai/whisper-large-v3");
    expect(arts[1].url).toBe("https://huggingface.co/datasets/mozilla-foundation/common_voice_11_0");
    expect(arts[1].hfId).toBe("mozilla-foundation/common_voice_11_0");
  });
  it("Attention 픽스처(빈 배열)는 빈 결과", () => {
    expect(toCwcArtifacts(fx("paper-attention.json"))).toEqual([]);
  });
});

describe("toCwcTaxonomy", () => {
  it("areas 픽스처에서 area·task 평탄 리스트를 만든다", () => {
    const { areas, tasks } = toCwcTaxonomy(fx("areas.json"));
    expect(areas.length).toBeGreaterThan(3);
    const audio = areas.find((a) => a.name === "Audio")!;
    expect(audio.cwcId).toBe("6");
    const ac = tasks.find((t) => t.slug === "audio-classification")!;
    expect(ac.areaCwcId).toBe("6");
    expect(typeof ac.cwcPaperCount).toBe("number");
  });
});

describe("toCwcMethod·arxivIdFromSourceUrl", () => {
  it("methods 픽스처 첫 페이지를 매핑한다", () => {
    const page = fx("methods-p1.json");
    const m = toCwcMethod(page.results[0])!;
    expect(m.cwcId).toBeTruthy();
    expect(m.slug).toBeTruthy();
  });
  it("source_url에서 arXiv ID를 뽑는다", () => {
    expect(arxivIdFromSourceUrl("/paper/1312.4400")).toBe("1312.4400");
    expect(arxivIdFromSourceUrl(null)).toBeNull();
    expect(arxivIdFromSourceUrl("/paper/some-slug-name")).toBeNull();
  });
});

import { vi, afterEach } from "vitest";
import { cwcPaperByArxiv, cwcAreasWithTasks, cwcMethodsPage } from "@/ingest/cwc";

afterEach(() => vi.unstubAllGlobals());

describe("cwcGet 계열 — UA·404·경로", () => {
  it("cwcPaperByArxiv가 UA를 붙이고 매핑해 돌려준다", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify(fx("paper-attention.json"))));
    vi.stubGlobal("fetch", fetchMock);
    const p = await cwcPaperByArxiv("1706.03762");
    expect(p?.cwcId).toBe("755");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("/papers/arxiv/1706.03762?include_resources=true");
    expect((init.headers as Record<string, string>)["User-Agent"]).toContain("PaperWiki");
  });
  it("404면 null (CWC 미등록 — 정상 상태)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nf", { status: 404 })));
    expect(await cwcPaperByArxiv("0000.00000")).toBeNull();
  });
  it("403은 즉시 throw (UA 문제 — 재시도 무의미)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("forbidden", { status: 403 })));
    await expect(cwcPaperByArxiv("1706.03762")).rejects.toThrow("CWC 403");
  });
  it("cwcMethodsPage가 페이지를 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx("methods-p1.json")))));
    const page = await cwcMethodsPage(1);
    expect(page.methods.length).toBeGreaterThan(0);
    expect(page.nextPage === null || typeof page.nextPage === "number").toBe(true);
  });
  it("cwcAreasWithTasks가 계층을 매핑한다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(fx("areas.json")))));
    const { areas, tasks } = await cwcAreasWithTasks();
    expect(areas.length).toBeGreaterThan(0);
    expect(tasks.length).toBeGreaterThan(0);
  });
});
