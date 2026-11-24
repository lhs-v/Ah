/**
 * 발췌는 항목의 제목을 싣는다(2026-11-24 — 인박스 인용 확인의 LLM "못 정함" 7쌍 실측: 6쌍이 발췌에 제목이 없어 판정하지 못했다).
 *   ① 실데이터 픽스처(tests/fixtures/citations/excerpt-unsure-pairs.json — 그 7쌍의 인용 논문 참고문헌 구역 앞부분(앵커 + 2500자) · 저장돼 있던 발췌 ·
 *      LLM 사유): 빌더와 같은 detectCitation 앵커에서 entryExcerpt가 그 항목의 제목을 싣고 이웃 항목을 싣지 않는다. 옛 발췌엔 제목이 없었다.
 *      7번째(ULMFiT — 서재 제목이 arXiv v1 제목 "Fine-tuned Language Models for Text Classification"이라 학회판 제목과 다를 뿐, 발췌는 온전)는 그대로다.
 *   ② 규칙별 손 예시: 줄바꿈 하이픈 · "and 1 others" · 앞 항목 꼬리("IEEE.") · 항목 안의 학회 연도 · 마침표식 번호(LNCS) · 우발 번호 토큰 ·
 *      빠진 번호 · 긴 항목 접기(머리 … 꼬리) · 연속 번호면 600자 밖 앵커도 · 연도-선행 양식의 긴 저자 목록
 *   ③ 빌더 끝까지(PGlite): 재구축이 쓰는 대기 행의 발췌 · refreshPendingExcerpts(셈은 쓰기 0 · 적용 · identityLlm 지움 · overruled 남김 · 가드)
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { authors, citations, paperAuthors, papers } from "@/db/schema";
import { EXCERPT_GAP, EXCERPT_MAX, entryExcerpt } from "@/citations/markers";
import { detectCitation, fingerprintIndexMap, type CorpusPaperKey } from "@/citations/detect";
import { normalizeFingerprint } from "@/citations/structure";
import { buildCitationsForCorpus, refreshPendingExcerpts } from "@/citations/build";

type Fixture = {
  citing: { id: string; title: string; arxivId: string | null };
  cited: CorpusPaperKey;
  at: number;
  matchKey: string;
  storedExcerpt: string;
  llmReason: string;
  refsFullLength: number;
  refsText: string;
};
const FIXTURES: Fixture[] = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests/fixtures/citations/excerpt-unsure-pairs.json"), "utf8"));
const fixture = (citingTitle: string): Fixture => {
  const f = FIXTURES.find((x) => x.citing.title.startsWith(citingTitle));
  if (!f) throw new Error(`픽스처 없음: ${citingTitle}`);
  return f;
};

/** 인용 논문 → 그 항목의 실제 제목(발췌에 있어야 한다) · 이웃 항목의 조각(없어야 한다) · 옛 발췌의 결함(storedFault — 제목 대신 담겨 있던 것:
 *  연도에서 끊김이면 그 제목이 없었고, EgoSelf는 앵커 항목 61 뒤에 제목 앞에서 끊긴 62가 붙어 LLM이 "잘린 Zhang 항목"을 판정하지 못했다). */
const CASES: { citing: string; title: string; notIn: string[]; startsWith: string; storedFault: (stored: string, title: string) => boolean }[] = [
  { citing: "SpeakerLM", title: "Fine-tune Before Structured Pruning: Towards Compact and Accurate Self-Supervised Models for Speaker Diarization",
    notIn: ["2025a", "Leveraging self-supervised", "IEEE.", "Hu, E. J."], startsWith: "Han, J.; Landini, F.", storedFault: (s, t) => !s.includes(t) },
  { citing: "GameWorld", title: "Qwen3-vl technical report", notIn: ["[9]", "Bowen Baker"], startsWith: "[8] Shuai Bai", storedFault: (s, t) => !s.includes(t) },
  { citing: "EgoSelf", title: "Egolife: Towards egocentric life assistant", notIn: ["60.", "Slowfast", "62.", "Long context transfer"], startsWith: "61. Yang, J.",
    storedFault: (s) => s.includes("62. Zhang, P.") && !s.includes("Long context transfer") },
  { citing: "Evaluating Memory Capability", title: "A-mem: Agentic memory for llm agents", notIn: ["Representations", "Longmemeval", "An Yang"],
    startsWith: "Wujiang Xu", storedFault: (s, t) => !s.includes(t) },
  { citing: "OP-Bench", title: "A-mem: Agentic memory for llm agents", notIn: ["Intelligent User Interfaces", "An Yang"], startsWith: "Wujiang Xu",
    storedFault: (s, t) => !s.includes(t) },
  { citing: "BenchPreS", title: "Qwen3 technical report", notIn: ["Bangkok", "RoleLLM", "Zhehao Zhang"], startsWith: "An Yang, Anfeng Li",
    storedFault: (s, t) => !s.includes(t) },
];

describe("실데이터 픽스처 — 인박스 인용 확인의 LLM '못 정함' 7쌍(2026-11-24)", () => {
  it("픽스처는 빌더의 앵커를 그대로 재현한다(detectCitation — 모두 퍼지 매칭)", () => {
    expect(FIXTURES).toHaveLength(7);
    for (const f of FIXTURES) {
      const r = detectCitation(f.cited, f.refsText, normalizeFingerprint(f.refsText), fingerprintIndexMap(f.refsText));
      expect(r, f.citing.title).toMatchObject({ hit: true, key: "fuzzy", certainty: "probable", at: f.at });
    }
  });

  it.each(CASES)("$citing — 발췌가 그 항목의 제목을 싣고 이웃 항목을 싣지 않는다(옛 발췌의 결함은 없어진다)", ({ citing, title, notIn, startsWith, storedFault }) => {
    const f = fixture(citing);
    const ex = entryExcerpt(f.refsText, f.at);
    expect(storedFault(f.storedExcerpt, title)).toBe(true);
    expect(storedFault(ex, title)).toBe(false);
    expect(ex).toContain(title);
    for (const s of notIn) expect(ex, s).not.toContain(s);
    expect(ex.startsWith(startsWith)).toBe(true);
    expect(ex.length).toBeLessThanOrEqual(EXCERPT_MAX);
  });

  it("저자 60명 항목(GameWorld [8])은 머리 … 꼬리로 접는다 — 라벨·첫 저자와 끝(제목·arXiv·연도)이 남는다", () => {
    const f = fixture("GameWorld");
    const ex = entryExcerpt(f.refsText, f.at);
    expect(ex).toContain(EXCERPT_GAP);
    expect(ex.endsWith("Qwen3-vl technical report. arXiv preprint arXiv:2511.21631, 2025.")).toBe(true);
    expect(ex).toContain("Jin Xu"); // 매칭된 성(금색 강조 자리)이 꼬리에 남는다
  });

  it("ULMFiT 쌍 — 발췌는 이미 온전하다(그대로) · 못 정함의 까닭은 서재 제목(arXiv v1)과 학회판 제목의 차이", () => {
    const f = fixture("Language Modelling for Speaker Diarization");
    expect(entryExcerpt(f.refsText, f.at)).toBe(f.storedExcerpt);
    expect(f.storedExcerpt).toContain("Universal language model fine-tuning for text clas- sification");
    expect(f.cited.title).toBe("Fine-tuned Language Models for Text Classification");
  });
});

describe("연도-선행 양식(ACL·AAAI) — 항목 끝을 바르게", () => {
  const aaai =
    "Gao, Z.; Zhang, S.; McLoughlin, I.; and Yan, Z. 2022.\nParaformer: Fast and Accurate Parallel Transformer. In\nProc. Interspeech, 2063–2067.\n" +
    "Han, J.; Landini, F.; Rohdin, J.; Silnova, A.; Diez, M.; and\nBurget, L. 2025a. Leveraging self-supervised learning for\nspeaker diarization. In IEEE International Conference on\nAcoustics, Speech and Signal Processing (ICASSP), 1–5.\nIEEE.\n" +
    "Han, J.; Landini, F.; Rohdin, J.; Silnova, A.; Diez, M.; Cer-\nnocky, J.; and Burget, L. 2025b. Fine-tune Before Structured\nPruning: Towards Compact and Accurate Self-Supervised\nModels for Speaker Diarization. Proc. Interspeech 2025.\n" +
    "Hu, E. J.; Shen, Y.; Wallis, P.; Allen-Zhu, Z.; Li, Y.; Wang,\nS.; Wang, L.; Chen, W.; et al. 2022. Lora: Low-rank adapta-\ntion of large language models. ICLR, 1(2): 3.\n";

  it("줄바꿈 하이픈(\"Cer-\\nnocky\")도 이름이다 — 연도에서 끊지 않고 제목까지 · 항목 안의 학회 연도(\"Interspeech 2025.\")는 다음 항목이 아니다", () => {
    const ex = entryExcerpt(aaai, aaai.lastIndexOf("Han, J."));
    expect(ex).toBe(
      "Han, J.; Landini, F.; Rohdin, J.; Silnova, A.; Diez, M.; Cer- nocky, J.; and Burget, L. 2025b. Fine-tune Before Structured " +
      "Pruning: Towards Compact and Accurate Self-Supervised Models for Speaker Diarization. Proc. Interspeech 2025.",
    );
  });

  it("앞 항목의 꼬리 한 낱말(\"IEEE.\")은 이름 목록이 아니다 — 발췌 머리에 붙지 않는다", () => {
    expect(entryExcerpt(aaai, aaai.lastIndexOf("Han, J.")).startsWith("Han, J.")).toBe(true);
  });

  it("ACL 선집의 줄임 \"and 1 others\"(줄바꿈이 끼어도)도 이름이다 — 다음 항목의 이름 목록 앞에서 끝난다", () => {
    const acl =
      "Huang, Jie Fu, and Junran Peng. 2024. RoleLLM: Benchmarking role-playing. In Findings of the Association for Computational Linguistics: ACL\n2024, pages 14743–14777, Bangkok, Thailand. As-\nsociation for Computational Linguistics.\n" +
      "An Yang, Anfeng Li, Baosong Yang, Beichen Zhang,\nBinyuan Hui, Bo Zheng, and 1 others.\n2025. Qwen3 technical report. arXiv preprint\narXiv:2505.09388.\n" +
      "Zhehao Zhang, Ryan A Rossi, Franck Dernon-\ncourt, Sungchul Kim, and 1\nothers. 2024. Personalization of large language mod-\nels: A survey. arXiv preprint arXiv:2411.00027.\n";
    expect(entryExcerpt(acl, acl.indexOf("Yang"))).toBe(
      "An Yang, Anfeng Li, Baosong Yang, Beichen Zhang, Binyuan Hui, Bo Zheng, and 1 others. 2025. Qwen3 technical report. arXiv preprint arXiv:2505.09388.",
    );
  });

  it("성 앞의 이름(\"Wujiang \")은 한 낱말이어도 이름 목록에 든다", () => {
    const acl =
      "Di Wu and Dong Yu. 2024. Longmemeval: Benchmarking chat assistants. In The Thirteenth International Con-\nference on Learning Representations.\n" +
      "Wujiang Xu, Zujie Liang, Kai Mei, Hang Gao, Jun-\ntao Tan, and Yongfeng Zhang. 2025. A-mem:\nAgentic memory for llm agents. arXiv preprint\narXiv:2502.12110.\n" +
      "An Yang, Anfeng Li, Bowen Yu, and Oth-\ners. 2025a. Qwen3 technical report. Preprint,\narXiv:2505.09388.\n";
    expect(entryExcerpt(acl, acl.indexOf("Xu,"))).toBe(
      "Wujiang Xu, Zujie Liang, Kai Mei, Hang Gao, Jun- tao Tan, and Yongfeng Zhang. 2025. A-mem: Agentic memory for llm agents. arXiv preprint arXiv:2502.12110.",
    );
  });

  it("저자 수십 명 목록 — 연도가 성에서 멀어도 연도-선행으로 읽고, 길면 연도를 품고 접는다(머리 … 마지막 저자 · 연도 · 제목)", () => {
    const names = Array.from({ length: 70 }, (_, i) => `Author${String.fromCharCode(65 + (i % 26))} Name${String.fromCharCode(65 + ((i * 7) % 26))}`).join(", ");
    const ref = `Prev Entry. 2023. Something else entirely. arXiv preprint.\nQiang Yang, ${names}, and Zed Last. 2025. Qwen9 technical report. arXiv preprint arXiv:2599.00001.\nNext Person and Other Person. 2024. Next title here. In Proc. Venue.\n`;
    const ex = entryExcerpt(ref, ref.indexOf("Yang"));
    expect(ex.startsWith("Qiang Yang, ")).toBe(true);
    expect(ex).toContain(EXCERPT_GAP);
    expect(ex).toContain("and Zed Last. 2025. Qwen9 technical report. arXiv preprint arXiv:2599.00001.");
    expect(ex).not.toContain("Next title");
    expect(ex.length).toBeLessThanOrEqual(EXCERPT_MAX);
  });
});

describe("마침표식 번호 서지(LNCS \"61. \")", () => {
  const lncs = [
    "1. Achiam, J., Adler, S.: Gpt-4 technical report. arXiv preprint arXiv:2303.08774 (2023)",
    "2. Brown, T., Mann, B.: Language models are few-shot learners. In: Advances in Neural Information Processing Systems 33. Curran Associates (2020)",
    "3. Chen, X., Fang, H.: Microsoft coco captions. arXiv preprint arXiv:1504.00325 (2015)",
    "4. de Campos, T.E., Murray, D.W.: Regression-based hand pose estimation. In: CVPR (2006)", // 소문자로 시작하는 성 — 번호 토큰으로 안 잡힌다
    "5. Deng, J., Dong, W.: Imagenet: A large-scale hierarchical image database. In: CVPR (2009)",
    "6. Xu, M., Gao, M.: Slowfast-llava: A strong training-free baseline for video large language models. arXiv preprint arXiv:2407.15841 (2024)",
    "7. Yang, J., Liu, S., Guo, H., Dong, Y., Zhang, X., Zhang, S., et al.: Egolife: Towards egocentric life assistant. In: Proceedings of\nthe Computer Vision and Pattern Recognition Conference. pp. 28885–28900 (2025)",
    "8. Zhang, P., Zhang, K., Li, B.: Long context transfer from language to vision. arXiv preprint arXiv:2406.16852 (2024)",
    "9. Zhao, Y., Misra, I.: Learning video representations from large language models. In: CVPR. pp. 6586–6597 (2023)",
  ].join("\n");

  it("앵커를 품은 번호 항목 하나 — 이웃 번호 항목이 섞이지 않는다(EgoSelf 실측의 모양)", () => {
    expect(entryExcerpt(lncs, lncs.indexOf("Zhang, X."))).toBe(
      "7. Yang, J., Liu, S., Guo, H., Dong, Y., Zhang, X., Zhang, S., et al.: Egolife: Towards egocentric life assistant. In: Proceedings of the Computer Vision and Pattern Recognition Conference. pp. 28885–28900 (2025)",
    );
  });

  it("항목 안의 우발 번호 토큰(\"Systems 33. Curran\")은 경계가 아니다", () => {
    expect(entryExcerpt(lncs, lncs.indexOf("Mann"))).toBe(
      "2. Brown, T., Mann, B.: Language models are few-shot learners. In: Advances in Neural Information Processing Systems 33. Curran Associates (2020)",
    );
  });

  it("토큰으로 안 잡힌 번호(\"4. de Campos\")가 있어도 뒤 항목들의 경계는 그대로다", () => {
    expect(entryExcerpt(lncs, lncs.indexOf("Deng"))).toBe(
      "5. Deng, J., Dong, W.: Imagenet: A large-scale hierarchical image database. In: CVPR (2009)",
    );
  });

  it("일련번호가 아닌 마침표 숫자(본문 목록·표 번호)는 서지로 읽지 않는다 — 종결 연도 경계(③)로 간다", () => {
    const ay = "Alpha, A. Other unrelated work. In ICML, 2024. 12. Wang, C. CodeT5 plus open code models. arXiv, 2023. 47. Echo, E. Third entry text. 2022.";
    const ex = entryExcerpt(ay, ay.indexOf("Wang"));
    expect(ex).toContain("CodeT5");
    expect(ex).not.toContain("Third");
  });
});

describe("대괄호 번호 — 긴 항목", () => {
  const authorsOf = (n: number) => Array.from({ length: n }, (_, i) => `Given${i} Family${i}`).join(", ");
  const refs = (n: number) =>
    `[7] Ann Prior. Prior title. In Venue, 2024.\n[8] ${authorsOf(n)}, Jin Xu, and Ke Zhu. Qwen3-vl technical report. arXiv preprint arXiv:2511.21631, 2025.\n` +
    "[9] Bowen Baker, Ilge Akkaya. Video pretraining (vpt). Advances in Neural Information Processing Systems, 35:24639–24654, 2022.\n";

  it("700자를 넘는 항목은 잘라 버리지 않고 머리 … 꼬리로 접는다 — 제목·연도가 남는다", () => {
    const r = refs(40);
    const ex = entryExcerpt(r, r.indexOf("Family3,"));
    expect(ex.startsWith("[8] Given0 Family0")).toBe(true);
    expect(ex).toContain(EXCERPT_GAP);
    expect(ex.endsWith("Qwen3-vl technical report. arXiv preprint arXiv:2511.21631, 2025.")).toBe(true);
    expect(ex).not.toContain("[9]");
    expect(ex.length).toBeLessThanOrEqual(EXCERPT_MAX);
  });

  it("앵커가 라벨에서 600자 넘게 떨어져도 다음 토큰이 바로 다음 번호면 그 항목이다(저자 수백 명)", () => {
    const r = refs(120);
    const at = r.indexOf("Jin Xu") + 4;
    expect(at - r.indexOf("[8]")).toBeGreaterThan(600);
    const ex = entryExcerpt(r, at);
    expect(ex.startsWith("[8] Given0 Family0")).toBe(true);
    expect(ex).toContain("Jin Xu, and Ke Zhu. Qwen3-vl technical report.");
    expect(ex).not.toContain("Bowen Baker");
  });

  it("짧은 항목은 종전 그대로(라벨부터 다음 토큰 직전까지 — 접지 않는다)", () => {
    const r = refs(3);
    expect(entryExcerpt(r, r.indexOf("Jin Xu") + 4)).toBe(
      "[8] Given0 Family0, Given1 Family1, Given2 Family2, Jin Xu, and Ke Zhu. Qwen3-vl technical report. arXiv preprint arXiv:2511.21631, 2025.",
    );
  });
});

// ── 빌더 끝까지 ─────────────────────────────────────────────────────────────────────────────────────
const CITING = "11111111-1111-1111-1111-111111111111";
const CITED = "22222222-2222-2222-2222-222222222222";

/** GameWorld 픽스처를 인용 논문 본문으로, Qwen3-Omni(1저자 성 Xu · 2025)를 피인용 논문으로 — 실제 재구축 경로 그대로. */
async function gameWorldCorpus(): Promise<TestDb> {
  const f = fixture("GameWorld");
  const db = await createTestDb();
  await db.insert(papers).values([
    { id: CITING, title: f.citing.title, publicationDate: "2026-03-01", status: "ready", fullText: `Body text.\nReferences${f.refsText}` },
    { id: CITED, title: f.cited.title, arxivId: f.cited.arxivId, publicationDate: "2025-09-22", status: "ready" },
  ]);
  const [au] = await db.insert(authors).values({ name: "Jin Xu", slug: "jin-xu" }).returning();
  await db.insert(paperAuthors).values({ paperId: CITED, authorId: au.id, position: 0 });
  return db;
}
const pair = async (db: TestDb) => (await db.select().from(citations).where(and(eq(citations.citingId, CITING), eq(citations.citedId, CITED))))[0];
const sigOf = (r: { signals: unknown }) => r.signals as Record<string, unknown>;

describe("빌더 — 재구축이 쓰는 대기 행 · 대기 쌍 발췌 다시 만들기(refreshPendingExcerpts)", () => {
  it("재구축이 대기(pending) 행에 제목이 든 발췌를 쓴다", async () => {
    const db = await gameWorldCorpus();
    await buildCitationsForCorpus(db);
    const r = await pair(db);
    expect(r.status).toBe("pending");
    expect(sigOf(r).excerpt).toContain("Qwen3-vl technical report");
  });

  it("셈은 쓰기 0 · 적용은 발췌 한 칸 + LLM 판정 기록을 지운다(검증기가 다시 본다) · 다시 돌리면 그대로", async () => {
    const db = await gameWorldCorpus();
    await buildCitationsForCorpus(db);
    const fresh = sigOf(await pair(db)).excerpt as string;
    const old = fixture("GameWorld").storedExcerpt;
    const llm = { verdict: "unsure", reason: "저자 목록 도중에 잘림", at: "2026-11-20T00:00:00.000Z", excerptHash: "h", attempts: 1 };
    await db.update(citations).set({ signals: { ...sigOf(await pair(db)), excerpt: old, identityLlm: llm } });
    const before = await pair(db);

    const dry = await refreshPendingExcerpts(db);
    expect(dry).toMatchObject({ apply: false, pending: 1, same: 0, notProbable: 0, written: 0 });
    expect(dry.changed).toEqual([expect.objectContaining({ citingId: CITING, citedId: CITED, before: old, after: fresh, llmVerdict: "unsure" })]);
    expect(await pair(db)).toEqual(before);

    const applied = await refreshPendingExcerpts(db, { apply: true });
    expect(applied.written).toBe(1);
    const after = await pair(db);
    expect(after.status).toBe("pending");
    expect(sigOf(after).excerpt).toBe(fresh);
    expect(sigOf(after).identityLlm).toBeUndefined();
    expect(sigOf(after).matchEvidence).toEqual(sigOf(before).matchEvidence); // 다른 칸은 그대로
    expect(after.tier).toBe(before.tier);

    expect(await refreshPendingExcerpts(db, { apply: true })).toMatchObject({ changed: [], same: 1, written: 0 });
  });

  it("사람이 LLM 판정을 뒤집은 표지(overruled)는 남긴다 — 재구축의 잇기 규칙 그대로", async () => {
    const db = await gameWorldCorpus();
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ signals: { ...sigOf(await pair(db)), excerpt: "옛 발췌", identityLlm: { verdict: "same", overruled: true, attempts: 1 } } });
    await refreshPendingExcerpts(db, { apply: true });
    expect(sigOf(await pair(db)).identityLlm).toEqual({ overruled: true });
  });

  it("대기가 아닌 행(사람이 판정함)은 건드리지 않는다", async () => {
    const db = await gameWorldCorpus();
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ status: "approved", signals: { ...sigOf(await pair(db)), excerpt: "옛 발췌" } });
    expect(await refreshPendingExcerpts(db, { apply: true })).toMatchObject({ pending: 0, written: 0 });
    expect(sigOf(await pair(db)).excerpt).toBe("옛 발췌");
  });

  it.each([
    ["사람이 그 사이 판정했다", { status: "approved" as const }],
    ["재구축이 그 사이 발췌를 바꿨다", { excerpt: "그 사이 재구축이 쓴 발췌" }],
  ])("가드 — 읽은 뒤 쓰기 전에 %s → 쓰지 않는다(0행)", async (_why, change) => {
    const db = await gameWorldCorpus();
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ signals: { ...sigOf(await pair(db)), excerpt: "옛 발췌" } });
    const racing = beforeFirstUpdate(db, async () => {
      const cur = await pair(db);
      await db.update(citations).set(
        "status" in change ? { status: change.status } : { signals: { ...sigOf(cur), excerpt: change.excerpt } },
      );
    });
    const r = await refreshPendingExcerpts(racing, { apply: true });
    expect(r.changed).toHaveLength(1);
    expect(r.written).toBe(0);
    expect(sigOf(await pair(db)).excerpt).toBe("excerpt" in change ? change.excerpt : "옛 발췌");
  });
});

/** db.update(...) 문장이 처음 실행되기 직전에 effect를 한 번 돌리는 db — 읽기와 쓰기 사이의 경합 재현(build-identity-llm.test.ts와 같은 수). */
function beforeFirstUpdate(db: TestDb, effect: () => Promise<unknown>): TestDb {
  let fired = false;
  const wrap = (b: object): object => new Proxy(b, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (p === "then" && typeof v === "function") {
        return (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
          (async () => { if (!fired) { fired = true; await effect(); } })()
            .then(() => (v as (a: unknown, b: unknown) => Promise<unknown>).call(t, res, rej), rej);
      }
      if (typeof v !== "function") return v;
      return (...a: unknown[]) => {
        const out = (v as (...x: unknown[]) => unknown).apply(t, a);
        return out && typeof out === "object" ? wrap(out) : out;
      };
    },
  });
  return new Proxy(db, {
    get(t, p, r) {
      const v = Reflect.get(t, p, r) as unknown;
      if (p === "update" && typeof v === "function") return (...a: unknown[]) => wrap((v as (...x: unknown[]) => object).apply(t, a));
      return typeof v === "function" ? (v as (...x: unknown[]) => unknown).bind(t) : v;
    },
  }) as TestDb;
}
