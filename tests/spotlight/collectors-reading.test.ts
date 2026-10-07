/**
 * 수집기 — 읽을 거리 3종(2026-10-07 시안 C · 스펙 §3 reading 3행). 지도 위(map_status=active) 논문의 내용이 카드다.
 *   paper_claim      리드 요약 첫 문장(마크다운 기호 제거·160자) + 첫 앵커(요약 → principles → experiments) · 키 = 요약 해시(요약이 바뀌면 새 카드)
 *   paper_reception  논문당 한 건 — citing_title ∧ 60~300자 ∧ 코드·표 조각 아님, 영향력 → 의도 → 150자 근접 · 맞는 행 없으면 카드 없음
 *   bench_contrast   같은 리더보드(dataset·task·metric)에 둘 이상이면 rank 1·2위 짝(동률은 제목순) · total · 우리 slug면 /benchmarks/<slug>·benchmark 대상
 * 세 종류 모두 actor system · verify 1 · 반감기 없음(occurredAt = 노트 갱신 시각 · 인용 행 시각 · 회차 시각).
 */
import { describe, it, expect } from "vitest";
import { createTestDb, type TestDb } from "../helpers/db";
import { benchmarks, paperNotes, paperReception, papers } from "@/db/schema";
import { SUMMARY_KEY } from "@/notes/types";
import { buildCollectCtx } from "@/spotlight/collectors/ctx";
import {
  CLAIM_MAX_CHARS, CLAIM_QUOTE_MAX_CHARS, READING_COLLECTORS, RECEPTION_MAX_CHARS, RECEPTION_MIN_CHARS, benchSlug, isReadableReception,
  leadSentence, summaryHash,
} from "@/spotlight/collectors/reading";
import { filterDrafts } from "@/spotlight/filters";
import { KIND_META, type KindId } from "@/spotlight/kinds";
import type { CardDraft, PayloadOf } from "@/spotlight/types";

const NOW = new Date("2026-10-07T03:00:00Z");

async function collect(db: TestDb): Promise<CardDraft[]> {
  const ctx = await buildCollectCtx(db, NOW);
  const out: CardDraft[] = [];
  for (const c of READING_COLLECTORS) out.push(...(await c.collect(ctx)));
  return out;
}
const only = (ds: CardDraft[], kind: KindId) => ds.filter((d) => d.kind === kind);

async function paper(db: TestDb, title: string | null, over: Partial<typeof papers.$inferInsert> = {}) {
  const [p] = await db.insert(papers).values({ title, mapStatus: "active", ...over }).returning();
  return p;
}
const SUMMARY_MD = "이 논문은 **Latent Diffusion Model(LDM)** 으로 3.5B 규모의 비용 문제를 푼다. 둘째 문장은 카드에 없다.\n\n셋째 문단.";
const QUOTE = "To enable DM training on limited computational resources, we apply them in the latent space of pretrained autoencoders.";
/** 노트 한 벌 — 요약(선택)·principles·experiments 절의 앵커(선택). */
function note(paperId: string, opts: { summary?: { md: string; anchors?: { quote: string; page: number | null }[] }; principles?: string[]; experiments?: string[] }) {
  const sec = (quotes: string[] | undefined) => ({ md: "", anchors: (quotes ?? []).map((q) => ({ quote: q, page: null, verified: false })), status: "ok" });
  const sections: Record<string, unknown> = { principles: sec(opts.principles), experiments: sec(opts.experiments) };
  if (opts.summary) {
    sections[SUMMARY_KEY] = { md: opts.summary.md, anchors: (opts.summary.anchors ?? []).map((a) => ({ ...a, verified: true })), status: "ok" };
  }
  return { paperId, sections, signals: {}, contextSnapshot: {}, model: "m", promptVersion: "v", sourceHash: `h-${paperId}` };
}

describe("leadSentence — 리드 요약의 첫 문장(마크다운 기호 제거)", () => {
  it("강조·링크·머리표·목록을 벗기고 첫 줄의 첫 마침표(뒤에 공백·끝)까지 — 소수점(3.5B)은 문장 끝이 아니다", () => {
    expect(leadSentence(SUMMARY_MD)).toBe("이 논문은 Latent Diffusion Model(LDM) 으로 3.5B 규모의 비용 문제를 푼다.");
    expect(leadSentence("## 제목\n- 첫 항목이다. 둘째.")).toBe("첫 항목이다.");
    expect(leadSentence("[링크](http://x) 뒤 `코드` 와 ![그림](a.png) 끝")).toBe("링크 뒤 코드 와 끝");
    expect(leadSentence("일본어 문장。다음")).toBe("일본어 문장。");
    expect(leadSentence("1. 번호 목록 __굵게__ 문장 e.g. 예시다. 다음")).toBe("번호 목록 굵게 문장 e.g.");
    expect(leadSentence("마침표 없는 한 줄\n둘째 줄.")).toBe("마침표 없는 한 줄");
    expect(leadSentence("   \n\n")).toBe("");
  });
  it("summaryHash — 같은 요약은 같은 8자, 다른 요약은 다른 값", () => {
    expect(summaryHash(SUMMARY_MD)).toMatch(/^[0-9a-f]{8}$/);
    expect(summaryHash(SUMMARY_MD)).toBe(summaryHash(SUMMARY_MD));
    expect(summaryHash(SUMMARY_MD)).not.toBe(summaryHash(`${SUMMARY_MD} `));
  });
});

describe("paper_claim — 요약 첫 문장 + 첫 앵커 인용", () => {
  it("요약·앵커가 있는 지도 위 논문만 · 160자·120자 clip · 키 = 요약 해시 · occurredAt = 노트 갱신 시각 · 거르기 통과", async () => {
    const db = await createTestDb();
    const p = await paper(db, "LDM Paper");
    const longMd = `${"가".repeat(200)}. 끝`;
    const long = await paper(db, "Long Lead");
    const noSummary = await paper(db, "No Summary");
    const noAnchor = await paper(db, "No Anchor");
    const shelved = await paper(db, "Shelved", { mapStatus: "shelved" });
    const untitled = await paper(db, null);
    const updatedAt = new Date("2026-10-01T00:00:00Z");
    await db.insert(paperNotes).values([
      { ...note(p.id, { summary: { md: SUMMARY_MD, anchors: [{ quote: "   ", page: 9 }, { quote: QUOTE, page: 1 }] } }), updatedAt },
      note(long.id, { summary: { md: longMd, anchors: [{ quote: "q".repeat(200), page: null }] } }),
      note(noSummary.id, { principles: ["p-quote"] }),
      note(noAnchor.id, { summary: { md: "요약은 있다." } }),
      note(shelved.id, { summary: { md: "지도 밖.", anchors: [{ quote: "x", page: 1 }] } }),
      note(untitled.id, { summary: { md: "제목 없음.", anchors: [{ quote: "x", page: 1 }] } }),
    ]);
    const ds = only(await collect(db), "paper_claim");
    expect(ds.map((d) => d.subjectId).sort()).toEqual([p.id, long.id].sort());
    const main = ds.find((d) => d.subjectId === p.id)!;
    expect(main).toMatchObject({
      key: `paper_claim:${p.id}:${summaryHash(SUMMARY_MD)}`, subjectKind: "paper", href: `/papers/${p.id}`, occurredAt: updatedAt,
      // 빈 인용 앵커는 건너뛰고 다음 앵커(쪽 1)
      payload: { title: "LDM Paper", summary: "이 논문은 Latent Diffusion Model(LDM) 으로 3.5B 규모의 비용 문제를 푼다.", quote: QUOTE, page: 1 },
      verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    });
    const lp = ds.find((d) => d.subjectId === long.id)!.payload as PayloadOf["paper_claim"];
    expect([...lp.summary]).toHaveLength(CLAIM_MAX_CHARS + 1); // 160자 + "…"
    expect(lp.summary.endsWith("…")).toBe(true);
    expect([...lp.quote]).toHaveLength(CLAIM_QUOTE_MAX_CHARS + 1);
    expect(lp.page).toBeNull();
    // 크기 = 문장 길이 ÷ 160(상한 1) — 긴 요약 1.0, 짧은 요약은 그 비율
    expect(ds.find((d) => d.subjectId === long.id)!.magnitudeRaw).toBe(1);
    expect(main.magnitudeRaw).toBeCloseTo([...(main.payload as PayloadOf["paper_claim"]).summary].length / CLAIM_MAX_CHARS, 6);
    expect(filterDrafts(ds).kept).toHaveLength(2);
  });

  it("요약에 앵커가 없으면 principles → experiments 절의 첫 앵커 · 요약이 다시 생성되면 키가 바뀐다(옛 키는 expireMissing 몫)", async () => {
    const db = await createTestDb();
    const p = await paper(db, "Fallback");
    await db.insert(paperNotes).values(note(p.id, { summary: { md: "요약 문장." }, principles: ["", "원리 인용"], experiments: ["실험 인용"] }));
    const first = only(await collect(db), "paper_claim");
    expect(first).toHaveLength(1);
    expect((first[0].payload as PayloadOf["paper_claim"]).quote).toBe("원리 인용");
    const q = await paper(db, "Exp Only");
    await db.insert(paperNotes).values(note(q.id, { summary: { md: "요약." }, experiments: ["실험만"] }));
    expect((only(await collect(db), "paper_claim").find((d) => d.subjectId === q.id)!.payload as PayloadOf["paper_claim"]).quote).toBe("실험만");
    // 요약 재생성 → 다른 해시 → 다른 키(같은 논문의 새 카드)
    await db.update(paperNotes).set({ sections: note(p.id, { summary: { md: "새 요약 문장." }, principles: ["원리 인용"] }).sections });
    const again = only(await collect(db), "paper_claim").find((d) => d.subjectId === p.id)!;
    expect(again.key).not.toBe(first[0].key);
    expect(again.key).toBe(`paper_claim:${p.id}:${summaryHash("새 요약 문장.")}`);
  });
});

describe("paper_reception — 논문당 한 건의 인용 문장", () => {
  const OK = "They used traditional machine learning models along with a transfer learning approach called ULMFiT to classify incident reports.";
  it("isReadableReception — 길이 창(60~300) · 코드·표·URL 조각 · 영문자+공백 비율 0.8", () => {
    expect(isReadableReception(OK)).toBe(true);
    expect(isReadableReception("short sentence here.")).toBe(false);
    expect(isReadableReception("a".repeat(RECEPTION_MIN_CHARS))).toBe(true);
    expect(isReadableReception("a".repeat(RECEPTION_MAX_CHARS + 1))).toBe(false);
    for (const mark of ["// comment", "{ x }", "a; b", "col | col", "see http://x"]) {
      expect(isReadableReception(`${OK} ${mark}`)).toBe(false);
    }
    expect(isReadableReception(`${"x = 1 + 2 * (3 - 4) / 5 ^ 6 % 7 & 8 # 9 @ 0 ".repeat(2)}words`)).toBe(false); // 기호 밀도
  });

  it("citing_title ∧ 읽을 만한 본문 중 영향력 → 의도 → 150자 근접 → id · 맞는 행 없으면 카드 없음 · 지도 밖 논문 제외", async () => {
    const db = await createTestDb();
    const p = await paper(db, "ULMFiT");
    const bare = await paper(db, "Only Fragments");
    const shelved = await paper(db, "Shelved", { mapStatus: "pending_entry" });
    const near150 = `${OK} ${"and more words ".repeat(2)}`.slice(0, 150); // 150자
    const rows = await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: `${OK} plain one`, citingTitle: "Plain A", intent: null, isInfluential: false },
      { paperId: p.id, source: "s2_context", text: near150, citingTitle: "Influential no intent", intent: null, isInfluential: true },
      { paperId: p.id, source: "s2_context", text: `${OK} ${"x".repeat(100)}`, citingTitle: "Influential far", intent: "methodology", isInfluential: true },
      { paperId: p.id, source: "s2_context", text: OK, citingTitle: " Influential near ", intent: "background", isInfluential: true },
      { paperId: p.id, source: "s2_context", text: `${OK} ${OK}`, citingTitle: null, intent: "result", isInfluential: true }, // 제목 없음
      { paperId: p.id, source: "s2_context", text: `${OK} { code }`, citingTitle: "Code", intent: "result", isInfluential: true }, // 코드 조각
      { paperId: bare.id, source: "s2_context", text: "see [6].", citingTitle: "Too short", intent: null, isInfluential: true },
      { paperId: shelved.id, source: "s2_context", text: OK, citingTitle: "Shelved citer", intent: null, isInfluential: true },
    ]).returning();
    const ds = only(await collect(db), "paper_reception");
    expect(ds).toHaveLength(1);
    const pick = rows.find((r) => r.citingTitle === " Influential near ")!; // 영향력 ∧ 의도 있음 ∧ |len−150| 최소
    expect(ds[0]).toMatchObject({
      key: `paper_reception:${p.id}:${pick.id}`, subjectKind: "paper", subjectId: p.id, href: `/papers/${p.id}`, occurredAt: pick.createdAt,
      payload: { title: "ULMFiT", citingTitle: "Influential near", intent: "background", text: OK, influential: true },
      magnitudeRaw: 1, verify: 1, actor: "system", subjectAlive: true, paperIds: [p.id],
    });
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("영향력 인용이 없으면 의도 있는 행, 그것도 없으면 150자에 가장 가까운 행 — 크기는 0.6", async () => {
    const db = await createTestDb();
    const p = await paper(db, "P");
    const rows = await db.insert(paperReception).values([
      { paperId: p.id, source: "s2_context", text: `${OK} ${"word ".repeat(20)}`.slice(0, 220), citingTitle: "far", intent: null, isInfluential: false },
      { paperId: p.id, source: "s2_context", text: `${OK} ${"word ".repeat(5)}`.slice(0, 152), citingTitle: "near", intent: null, isInfluential: false },
    ]).returning();
    const [d] = only(await collect(db), "paper_reception");
    expect(d.key).toBe(`paper_reception:${p.id}:${rows.find((r) => r.citingTitle === "near")!.id}`);
    expect(d.magnitudeRaw).toBe(0.6);
    await db.insert(paperReception).values({ paperId: p.id, source: "s2_context", text: `${OK} ${"word ".repeat(20)}`.slice(0, 240), citingTitle: "intent", intent: "result", isInfluential: false });
    expect((only(await collect(db), "paper_reception")[0].payload as PayloadOf["paper_reception"]).citingTitle).toBe("intent");
  });
});

describe("bench_contrast — 같은 리더보드의 순위 1·2위 짝", () => {
  const ev = (dataset: string, task: string | null, metric: string, rank: number, value: string | null, total?: number | null) =>
    ({ datasetId: null, taskId: null, dataset, datasetSlug: null, task, rank, metric, value, model: null, additionalData: false, evaluatedOn: null, total });

  it("benchSlug — harvest-cwc benchmarkSlug 동형(소문자·비영숫자 → 대시·양끝 정리)", () => {
    expect(benchSlug("AIME 2024")).toBe("aime-2024");
    expect(benchSlug("Imagenet-1k (ILSVRC-2012)")).toBe("imagenet-1k-ilsvrc-2012");
    expect(benchSlug("---")).toBe("");
  });

  it("둘 이상인 리더보드마다 한 장 — a = 최고 rank · b = 그다음(동률은 제목순) · total = 항목 수 · 값은 원문 그대로 · 논문당 최고 rank 하나", async () => {
    const db = await createTestDb();
    const a = await paper(db, "Alpha", { benchEvals: [ev("MMLU", "World Knowledge", "Accuracy", 12, "80.1", 199), ev("MMLU", "World Knowledge", "Accuracy", 3, "86.4", 199), ev("Solo", "T", "F1", 1, "9")] });
    const b = await paper(db, "Beta", { benchEvals: [ev("MMLU", "World Knowledge", "Accuracy", 148, "43.9", null), ev("GSM8k", "Mathematics", "Accuracy", 16, "92.0", 244)] });
    const c = await paper(db, "Gamma", { benchEvals: [ev("MMLU", "World Knowledge", "Accuracy", 148, "43.9", 199), ev("GSM8k", "Mathematics", "Accuracy", 40, null, 244)] });
    await paper(db, "Shelved", { mapStatus: "shelved", benchEvals: [ev("GSM8k", "Mathematics", "Accuracy", 1, "99", 244)] });
    await paper(db, "No evals");
    const ds = only(await collect(db), "bench_contrast");
    expect(ds).toHaveLength(1); // MMLU만 — GSM8k는 Gamma의 값이 없어 한 편, Solo는 한 편, 지도 밖은 안 센다
    expect(ds[0]).toMatchObject({
      key: `bench_contrast:mmlu|world-knowledge|accuracy:${a.id}:${b.id}`, subjectKind: "paper", subjectId: a.id, href: `/papers/${a.id}`,
      payload: {
        dataset: "MMLU", task: "World Knowledge", metric: "Accuracy", slug: null,
        a: { title: "Alpha", paperId: a.id, value: "86.4", rank: 3 }, b: { title: "Beta", paperId: b.id, value: "43.9", rank: 148 }, total: 199,
      },
      occurredAt: NOW, verify: 1, actor: "system", subjectAlive: true, paperIds: [a.id, b.id],
    });
    expect(ds[0].magnitudeRaw).toBeCloseTo((148 - 3) / 199, 6);
    expect(c.id).not.toBe(b.id);
    expect(filterDrafts(ds).kept).toHaveLength(1);
  });

  it("우리 벤치마크(활성, 이름·별칭이 맞는 행)가 있으면 목적지는 /benchmarks/<slug>·대상은 benchmark · 리더보드 조각은 정규화해 묶는다", async () => {
    const db = await createTestDb();
    const [bench] = await db.insert(benchmarks).values({ name: "AIME 2024", slug: "aime-2024", origin: "cwc", aliases: ["AIME24"] }).returning();
    await db.insert(benchmarks).values({ name: "Old", slug: "old-board", origin: "cwc", status: "merged", aliases: ["Merged Board"] });
    const a = await paper(db, "A", { benchEvals: [ev("AIME24", "Mathematics", "Accuracy", 2, "90", 216), ev("Merged Board", null, "Acc", 1, "1", 5)] });
    const b = await paper(db, "B", { benchEvals: [ev("aime24", "MATHEMATICS", "accuracy", 152, "12", 216), ev("Merged Board", null, "Acc", 2, "2", 5)] });
    const ds = only(await collect(db), "bench_contrast");
    const aime = ds.find((d) => (d.payload as PayloadOf["bench_contrast"]).dataset === "AIME24")!;
    expect(aime).toMatchObject({
      key: `bench_contrast:aime24|mathematics|accuracy:${a.id}:${b.id}`, subjectKind: "benchmark", subjectId: bench.id, href: "/benchmarks/aime-2024",
      payload: { slug: "aime-2024", a: { paperId: a.id, rank: 2 }, b: { paperId: b.id, rank: 152 } },
    });
    // 병합(비활성)된 행은 별칭이 맞아도 목적지가 아니다 — 그 리더보드는 a 논문으로
    const merged = ds.find((d) => (d.payload as PayloadOf["bench_contrast"]).dataset === "Merged Board")!;
    expect(merged).toMatchObject({ subjectKind: "paper", subjectId: a.id, href: `/papers/${a.id}`, payload: { slug: null, task: "" } });
    expect(merged.magnitudeRaw).toBeCloseTo((2 - 1) / 5, 6);
  });

  it("total이 없으면 크기 분모는 b.rank · 깨진 항목(배열 아님·필드 없음)은 던지지 않고 건너뛴다", async () => {
    const db = await createTestDb();
    const a = await paper(db, "A", { benchEvals: [ev("D", "T", "M", 1, "1", null), { junk: true }] });
    await paper(db, "B", { benchEvals: [ev("D", "T", "M", 5, "5", null)] });
    await paper(db, "C", { benchEvals: { not: "array" } });
    const [d] = only(await collect(db), "bench_contrast");
    expect(d.subjectId).toBe(a.id);
    expect(d.magnitudeRaw).toBeCloseTo((5 - 1) / 5, 6);
    expect((d.payload as PayloadOf["bench_contrast"]).total).toBeNull();
  });
});

describe("READING_COLLECTORS", () => {
  it("세 수집기 · 종류마다 하나(실패 격리) · 전부 읽을 거리 갈래", () => {
    expect(READING_COLLECTORS.map((c) => [c.name, c.kinds])).toEqual([
      ["paper_claim", ["paper_claim"]], ["paper_reception", ["paper_reception"]], ["bench_contrast", ["bench_contrast"]],
    ]);
    for (const c of READING_COLLECTORS) for (const k of c.kinds) expect(KIND_META[k].family).toBe("reading");
  });
});
