import { describe, it, expect } from "vitest";
import { createTestDb } from "../helpers/db";
import { buildCitationsForCorpus, buildCitationsForPaper, surnameFromName } from "@/citations/build";
import { rebuildEdgesForPaper } from "@/graph/edges";
import { loadGraph2 } from "@/graph/query2";
import { papers, citations, citationMentions, paperReferences, authors, paperAuthors, edges } from "@/db/schema";
import { eq, and } from "drizzle-orm";
import { arxivMonthDate } from "@/ingest/arxiv-date";

const A = "11111111-1111-1111-1111-111111111111"; // 신논문 (인용자)
const B = "22222222-2222-2222-2222-222222222222"; // 구논문 (피인용)
const bodyA = [
  "1 Introduction",
  "Prior art exists.",
  "3 Method",
  "We adopt the attention of [2]. It scales.",
  "References",
  "[1] Someone. Other work. 2015.",
  "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
].join("\n");

describe("surnameFromName — 다어절 성(입자) 도출 (인계 1)", () => {
  it("소문자 입자가 선행하면 입자부터 끝까지 조인한다", () => {
    expect(surnameFromName("Laurens van der Maaten")).toBe("van der Maaten");
  });
  it("일반 이름은 마지막 토큰", () => {
    expect(surnameFromName("Ilya Sutskever")).toBe("Sutskever");
    expect(surnameFromName("I. Sutskever")).toBe("Sutskever");
  });
});

describe("buildCitationsForCorpus — 탐지→기록→마커→티어 (§2.1~2.4)", () => {
  it("arXiv ID 1층 키로 auto 확정 + 멘션·티어를 쓴다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    const report = await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row).toMatchObject({ status: "auto", origin: "local", tier: "load" }); // method 섹션 멘션 → 하중
    const mentions = await db.select().from(citationMentions).where(eq(citationMentions.citingId, A));
    expect(mentions.length).toBeGreaterThan(0);
    expect(mentions[0].section).toBe("method");
    expect(report.auto).toBe(1);
  });

  it("S2 신호(isInfluential)가 로컬 미탐이어도 s2 origin으로 병합된다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: "no refs here" },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", s2Id: "s2B", arxivId: "1706.03762", status: "ready" },
    ]);
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intents: ["methodology"], isInfluential: true });
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row).toMatchObject({ origin: "s2", tier: "load", status: "auto" });
  });

  it("§8 v2 — s2-origin 쌍도 refs 분리 성공 시 본문 멘션을 수집한다 (TÜLU형 사각 해소)", async () => {
    const db = await createTestDb();
    // 로컬 탐지는 실패(refs에 B의 지문·ID 없음)하되 S2 참조로 쌍이 성립하는 시나리오 —
    // 본문의 저자-연도 마커 "(Vaswani et al., 2017)"가 s2 쌍에도 수집돼야 한다.
    const body = [
      "1 Introduction",
      "We follow the transformer recipe (Vaswani et al., 2017) throughout.",
      "References",
      "[1] Unrelated entry one. 2010.",
      "[2] Another unrelated entry. 2012.",
    ].join("\n");
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: body },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", s2Id: "s2B", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
    await db.insert(paperReferences).values({ paperId: A, citedS2Id: "s2B", intents: [], isInfluential: false });

    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.origin).toBe("s2");
    expect((row.signals as Record<string, unknown>).mentionCount).toBe(1);
    const mentions = await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)));
    expect(mentions).toHaveLength(1);
    expect(mentions[0].sentence).toContain("transformer recipe");
  });

  it("동월 쌍은 방향 미상 — citations를 만들지 않는다 (기존 원칙 유지)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "Same Month A", publicationDate: "2020-06", status: "ready", fullText: "References\n[1] Same Month B. arXiv:9999.00001, 2020." },
      { id: B, title: "Same Month B", publicationDate: "2020-06", arxivId: "9999.00001", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    expect(await db.select().from(citations)).toHaveLength(0);
  });

  it("재실행은 idempotent — 사용자 판정(approved/rejected)을 덮지 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ status: "rejected" }).where(eq(citations.citingId, A));
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row.status).toBe("rejected"); // 거절 영구 억제 (§2.2)
  });

  it("auto/pending으로 갱신되는 행은 decided_at을 null로 정리한다 (07-19 무결성 — pending∧decided 모순 차단)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    // 모순 상태를 인위로 심는다: auto인데 decided_at 채워짐(과거 판정→pending 복귀 잔재 재현).
    await db.update(citations).set({ decidedAt: new Date() }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.status).toBe("auto");
    expect(row.decidedAt).toBeNull(); // 재구축이 decided_at을 정리
  });

  it("퍼지(3층) 매치는 pending으로 적립된다 — 제안 큐 관통 (§2.2)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready",
        fullText: "References\nVaswani, A., et al. Attentlon is a1l you need (OCR). 2017." },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", status: "ready" },
    ]);
    // 1저자 성 시드 — 퍼지 3층은 성+연도 동반 필수
    const [au] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
    const report = await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(eq(citations.citingId, A));
    expect(row).toMatchObject({ status: "pending", origin: "local" });
    expect((row.signals as Record<string, unknown>).matchKey).toBe("fuzzy");
    expect((row.signals as any).excerpt).toBeTruthy();
    // 07-18 대조 UI — 매칭 근거가 signals로 관통(성·연도·제목 토큰)
    const ev = (row.signals as any).matchEvidence;
    expect(ev).toMatchObject({ surname: "Vaswani", year: 2017 });
    expect(ev.titleTokensTotal).toBeGreaterThan(0);
    expect(report.pending).toBe(1);
  });

  it("발췌 앵커가 매칭 항목을 담는다 — 무관 앞 항목이 아니라 성 위치 기준 (§2.2·S-2)", async () => {
    const db = await createTestDb();
    // 앞에 무관 항목(NumPy)을 두고, 진짜 매칭 항목은 뒤에. 구앵커(indexOf 성)는 성 첫등장이라
    // 여기선 문제없지만, 발췌가 매칭 항목의 왜곡 제목 조각을 담는지로 앵커 정확성을 본다.
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready",
        // 앞 [1] 항목은 현실적 길이(>150자) — 그 고유 토큰 NumPy가 매칭 성에서 100자 이상 앞에 오게 해
        // 100자 전방 창이 [1]의 식별부까지 넘지 않음을 확인한다(현실 항목 150~400자 가정).
        fullText: "References\n[1] S. van der Walt, S. C. Colbert, and G. Varoquaux. The NumPy array: a structure for efficient numerical computation on large multidimensional arrays. Computing in Science and Engineering, volume 13, pages 22 to 30, 2011.\n[2] A. Vaswani et al. Attentlon Is All You Need transformer. In NeurIPS, 2017." },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const excerpt = (row.signals as any).excerpt as string;
    expect(excerpt).toContain("Vaswani"); // 매칭 항목([2])을 담아야 한다
    expect(excerpt).not.toContain("NumPy"); // 무관 [1] 항목이 아님
  });

  it("§8 G2 — tier/grade 변동이 리포트에 집계된다 (07-18 리뷰: 가드레일 무테스트 해소)", async () => {
    const db = await createTestDb();
    const vacuumBody = "Nothing cited inline.\nReferences\n[1] Other. 2015.\n[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.";
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: vacuumBody },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    const r1 = await buildCitationsForCorpus(db);
    expect(r1.tierChanged).toBe(0); // 신규 쌍은 diff 아님
    // 본문에 method§ 멘션이 생기게 교체 → nominal→load 전환이 diff에 잡혀야 한다
    await db.update(papers).set({ fullText: bodyA }).where(eq(papers.id, A));
    const r2 = await buildCitationsForCorpus(db);
    expect(r2.tierChanged).toBe(1);
    expect(r2.gradeChanged).toBe(1);
  });

  it("§8 감지기 — 로컬 쌍 5+·전 쌍 멘션 0이면 unrecognizedStyle에 오른다", async () => {
    const db = await createTestDb();
    const citedIds = ["c1", "c2", "c3", "c4", "c5"].map((_, i) => `cccccccc-cccc-cccc-cccc-00000000000${i}`);
    const refs = citedIds.map((_, i) => `[${i + 1}] Cited paper ${i}. arXiv:150${i}.0000${i}, 2015.`).join("\n");
    await db.insert(papers).values([
      // 본문에 마커가 전혀 없는 미인식 스타일 시뮬레이션(본문 숫자 마커 0 → 번호 후보 미생성)
      { id: A, title: "Unknown Style Paper", publicationDate: "2020-06", status: "ready", fullText: `Prose without any markers.\nReferences\n${refs}` },
      ...citedIds.map((id, i) => ({ id, title: `Cited paper ${i}`, publicationDate: "2015-01", arxivId: `150${i}.0000${i}`, status: "ready" as const })),
    ]);
    const report = await buildCitationsForCorpus(db);
    expect(report.unrecognizedStyle).toContain("Unknown Style Paper");
  });

  it("§8 v2.2 — approved 행도 멘션·신호를 재수집한다(신원 판정만 불변, 07-18 리뷰)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    await db.update(citations).set({ status: "approved" }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    // 멘션을 지워 동결이 아님을 검증 — 재구축이 다시 채워야 한다
    await db.delete(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)));

    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.status).toBe("approved"); // 신원 판정 불변
    expect(row.tier).toBe("load"); // 성격은 신호가 계속 결정
    expect((row.signals as Record<string, unknown>).mentionCount).toBeGreaterThan(0);
    const mentions = await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)));
    expect(mentions.length).toBeGreaterThan(0); // 멘션 동결 해제
  });

  it("사용자 성격 확정(userTier)은 재구축이 존중 — 신호 진공이어도 load 유지(07-18 결정 2형)", async () => {
    const db = await createTestDb();
    const vacuumBody = "Intro only.\nReferences\n[1] Other. 2015.\n[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.";
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: vacuumBody },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    // 사용자가 B 섹션에서 "하중으로 확정"한 상태 재현(decide tier 모드 결과)
    const [before] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    await db.update(citations).set({
      status: "approved", tier: "load",
      signals: { ...(before.signals as object), needsLlm: false, userTier: "load" },
    }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));

    await buildCitationsForCorpus(db);
    const [after] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(after.status).toBe("approved");
    expect(after.tier).toBe("load"); // 신호 진공(decideTier=nominal)이어도 사용자 판정 우선
    expect((after.signals as Record<string, unknown>).userTier).toBe("load");
  });

  it("스테일 정리: 재발견 안 되는 auto·pending 행+멘션 삭제, approved는 보존, removedStale 집계 (§2.8·S-3)", async () => {
    const db = await createTestDb();
    const C = "33333333-3333-3333-3333-333333333333"; // 별도 인용자 — pending 발생용
    const D = "44444444-4444-4444-4444-444444444444"; // 별도 피인용 — 승인 보존 확인용
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA }, // A→B auto(arXiv)
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
      { id: C, title: "Another Paper", publicationDate: "2021-06", status: "ready",
        fullText: "References\nVaswani, A., et al. Attentlon is a1l you need (OCR). 2017." }, // C→B pending(퍼지)
      { id: D, title: "Old Base", publicationDate: "2010-01", arxivId: "1000.00001", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "Ashish Vaswani", slug: "ashish-vaswani" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });

    await buildCitationsForCorpus(db);
    // A→B(auto), C→B(pending) 존재 확인 + 멘션 시드
    const aToB0 = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const cToB0 = await db.select().from(citations).where(and(eq(citations.citingId, C), eq(citations.citedId, B)));
    expect(aToB0[0].status).toBe("auto");
    expect(cToB0[0].status).toBe("pending");

    // 사용자 판정 행을 직접 심는다(A→D approved) — 이 쌍은 코퍼스에서 탐지되지 않지만 절대 보존돼야 한다.
    await db.insert(citations).values({ citingId: A, citedId: D, tier: "nominal", grade: 0, signals: {}, origin: "local", status: "approved" });
    await db.insert(citationMentions).values({ citingId: A, citedId: D, ord: 0, sentence: "kept", section: "other" });

    // 코퍼스 변형: A·C의 fullText를 인용 근거 없는 텍스트로 교체 → A→B, C→B가 더는 탐지 안 됨.
    await db.update(papers).set({ fullText: "References\n[1] Totally unrelated work. 1999." }).where(eq(papers.id, A));
    await db.update(papers).set({ fullText: "no references here at all" }).where(eq(papers.id, C));

    const report = await buildCitationsForCorpus(db);

    // 스테일 auto·pending 삭제됨
    expect(await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)))).toHaveLength(0);
    expect(await db.select().from(citations).where(and(eq(citations.citingId, C), eq(citations.citedId, B)))).toHaveLength(0);
    // 멘션도 함께 삭제
    expect(await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)))).toHaveLength(0);
    // approved는 보존 (재발견 여부 무관)
    const kept = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, D)));
    expect(kept).toHaveLength(1);
    expect(kept[0].status).toBe("approved");
    expect(await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, D)))).toHaveLength(1);
    // removedStale 집계: A→B, C→B 두 건
    expect(report.removedStale).toBe(2);
  });

  it("스테일 정리 경합 가드: 스냅숏 뒤(쓰기 트랜잭션 전) 사용자가 승인한 스테일 행은 멘션과 함께 남는다(최종 리뷰 S9)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: "no references here at all" },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    // 지난 재구축이 남긴 pending 쌍 — 이번 탐지에는 없으므로 스냅숏 기준 스테일 후보다.
    await db.insert(citations).values({ citingId: A, citedId: B, tier: "nominal", grade: 0, signals: {}, origin: "local", status: "pending" });
    await db.insert(citationMentions).values({ citingId: A, citedId: B, ord: 0, sentence: "kept", section: "other" });
    const pair = and(eq(citations.citingId, A), eq(citations.citedId, B));
    // 경합 재현: 빌더가 스냅숏을 읽은 뒤 쓰기 트랜잭션을 열기 직전에 사용자가 그 쌍을 승인한다(인박스 맞다).
    const raced = new Proxy(db, {
      get(t, p) {
        if (p === "transaction") {
          return async (...args: Parameters<typeof db.transaction>) => {
            await t.update(citations).set({ status: "approved", decidedAt: new Date() }).where(pair);
            return t.transaction(...args);
          };
        }
        const v = Reflect.get(t, p);
        return typeof v === "function" ? v.bind(t) : v;
      },
    });
    const report = await buildCitationsForCorpus(raced);
    const [row] = await db.select().from(citations).where(pair);
    expect(row?.status).toBe("approved");
    expect(await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)))).toHaveLength(1);
    expect(report.removedStale).toBe(0);
  });
});

// ── C1 회귀: build가 구 judge 확정(2026-09-24 은퇴 — 이력 50행)을 되돌리면 안 됨 ─────────────────
// 구 judge 잡이 남긴 행 모양(llmJudged·llmTier·llmConfidence·needsLlm)을 직접 심어 재현한다(판정기는 사라졌다).
describe("C1 — 구 judge 이력 행의 llmJudged 확정 보호(build 재구축)", () => {
  it("판정이 적용된(llmJudged=true·needsLlm=false) auto 행은 재구축 후에도 tier·signals.llm*·needsLlm 보존", async () => {
    const db = await createTestDb();
    // 재현 시나리오: arXiv 1층 auto 쌍 — needsLlm=true(삼각형 없음, 신호 없음)가 될 수 있게 단순 2논문
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);

    // ① 1차 build
    await buildCitationsForCorpus(db);
    const [before] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(before.status).toBe("auto");

    // ② 구 judge가 conf≥0.7 load를 적용한 행 모양: tier='load', llmJudged=true, needsLlm=false
    await db.update(citations).set({
      tier: "load",
      signals: { ...(before.signals as object), needsLlm: false, llmJudged: true, llmTier: "load", llmConfidence: 0.9 },
    }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));

    // ③ 2차 build — llmJudged auto 행을 덮어쓰면 안 됨
    await buildCitationsForCorpus(db);
    const [after2] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const sig2 = after2.signals as Record<string, unknown>;

    // tier·status는 구 판정이 확정한 값 유지
    expect(after2.tier).toBe("load");
    expect(after2.status).toBe("auto");
    // llmJudged=true·needsLlm=false 유지(재구축이 지우면 안 됨)
    expect(sig2.llmJudged).toBe(true);
    expect(sig2.needsLlm).toBe(false);
  });

  it("§8 G3 개정 — pending 승격 행도 새 신호(grade≥1)가 성립하면 신호가 이긴다(구 정책 07-18 폐지)", async () => {
    // 구 정책: judge가 pending 승격한 행은 rebuild가 절대 안 건드림.
    // 신 정책(§8 G3): llmJudged는 "신호 부재 시 보조 판정" — 신호가 성립하면 실효(이력만 보존).
    // bodyA는 method§ 멘션이 있어 멘션 추출 v2에서 grade 1이 성립하는 시나리오다.
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: bodyA },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);

    await buildCitationsForCorpus(db);
    // 구 judge가 load conf<0.7로 pending 승격한 행 모양: status pending · needsLlm true · llmJudged true(미적용)
    const [before] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    await db.update(citations).set({
      status: "pending",
      signals: { ...(before.signals as object), needsLlm: true, llmJudged: true, llmTier: "load", llmConfidence: 0.4 },
    }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));

    // 2차 build — 신호(멘션 method§) 성립 → 신호 우선: auto 복귀·신호 티어·판정은 이력 보존
    await buildCitationsForCorpus(db);
    const [after2] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const sig2 = after2.signals as Record<string, unknown>;

    expect(after2.status).toBe("auto"); // 신원 certain + 신호 성립 → 회색지대 해소
    expect(after2.tier).toBe("load"); // 신호 티어(grade 1)가 결정한다
    expect(sig2.llmJudged).toBe(true); // 판정 이력 보존
    expect(sig2.llmTier).toBe("load");
    expect(sig2.llmConfidence).toBe(0.4);
    expect(sig2.needsLlm).toBe(false);
  });

  it("§8 G3 보존 절반 — 신호 진공(grade 0)인 llmJudged 행은 v1대로 보존 + G2 zeroMentionPairs 집계", async () => {
    const db = await createTestDb();
    // 본문에 마커가 전혀 없는 신호 진공 시나리오 — arXiv 1층(certain)이라 연결은 성립.
    const vacuumBody =
      "Intro text only, nothing cited inline here.\nReferences\n[1] Other work. 2015.\n[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.";
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: vacuumBody },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);

    const report1 = await buildCitationsForCorpus(db);
    expect(report1.zeroMentionPairs).toBe(1); // G2 추적 지표 배선 확인

    const [before] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    // 구 judge가 load conf<0.7로 pending 승격한 행 모양
    await db.update(citations).set({
      status: "pending",
      signals: { ...(before.signals as object), needsLlm: true, llmJudged: true, llmTier: "load", llmConfidence: 0.4 },
    }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));

    // 2차 build — 신호 여전히 진공(grade 0) → 구 승격 보존(강등 금지)
    await buildCitationsForCorpus(db);
    const [after2] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(after2.status).toBe("pending");
    expect(after2.tier).toBe("nominal"); // 미적용 load 판정은 컬럼에 안 오른다
    expect((after2.signals as Record<string, unknown>).llmJudged).toBe(true);
    expect((after2.signals as Record<string, unknown>).needsLlm).toBe(true);
  });

  it("2026-09-24 진공 쌍 — 하중 신호도 명목 증거도 없으면 needsLlm=true(규칙 미판정)로 nominal·auto에 둔다(구 judge 후보 표지 = /reconcile 중요도 덱 공급원)", async () => {
    const db = await createTestDb();
    const vacuumBody =
      "Intro text only, nothing cited inline here.\nReferences\n[1] Other work. 2015.\n[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.";
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: vacuumBody },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.status).toBe("auto");
    expect(row.tier).toBe("nominal");
    expect((row.signals as Record<string, unknown>).needsLlm).toBe(true);
  });

  it("2026-09-24 규칙 갈래 — intro 절에만 언급된 쌍은 build가 명목 확정(needsLlm=false)한다", async () => {
    const db = await createTestDb();
    const introOnlyBody = [
      "1 Introduction",
      "Prior work [2] popularized attention.",
      "3 Method",
      "We use a plain MLP.",
      "References",
      "[1] Someone. Other work. 2015.",
      "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
    ].join("\n");
    await db.insert(papers).values([
      { id: A, title: "New LLM", publicationDate: "2020-06", status: "ready", fullText: introOnlyBody },
      { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
    ]);
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const sig = row.signals as Record<string, unknown>;
    expect(row.tier).toBe("nominal");
    expect(row.status).toBe("auto");
    expect(sig.mentionCount).toBe(1);
    expect(sig.sections).toEqual(["intro"]);
    expect(sig.needsLlm).toBe(false);
  });
});

// ── 2026-09-24 마커 후속 ①② — 진공 25쌍의 실제 원인 둘(기관 저자 마커 누락 · 짧은 제목 오매칭) ─────────
describe("마커 후속(2026-09-24)", () => {
  it("① 기관 저자: DB 1저자 'OpenAI Josh Achiam'(성 Achiam)이어도 항목 선두 토큰 OpenAI로 '(OpenAI, 2023)' 언급을 잡는다 — Llama 2→GPT-4 실측", async () => {
    const db = await createTestDb();
    const body = [
      "1 Introduction",
      "Closed models such as GPT-4 (OpenAI, 2023) set the bar.",
      "3 Method",
      "We train on public data only.",
      "References",
      "Josh Achiam and Steven Adler. Some other paper. 2022.",
      "OpenAI. GPT-4 technical report. CoRR, abs/2303.08774, 2023.",
    ].join("\n");
    await db.insert(papers).values([
      { id: A, title: "Llama 2: Open Foundation Models", publicationDate: "2023-07", status: "ready", fullText: body },
      { id: B, title: "GPT-4 Technical Report", publicationDate: "2023-03", arxivId: "2303.08774", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "OpenAI Josh Achiam", slug: "openai-josh-achiam" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });

    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const sig = row.signals as Record<string, unknown>;
    expect(row.status).toBe("auto"); // arXiv 1층 certain
    expect(sig.mentionCount).toBe(1);
    expect(sig.sections).toEqual(["intro"]);
    expect(sig.needsLlm).toBe(false); // intro 한정 언급 → 명목 확정(규칙 갈래 ③)
    const ms = await db.select().from(citationMentions).where(and(eq(citationMentions.citingId, A), eq(citationMentions.citedId, B)));
    expect(ms).toHaveLength(1);
    expect(ms[0].sentence).toContain("(OpenAI, 2023)");
    expect(ms[0].section).toBe("intro");
  });

  it("② 짧은 제목: 'Segment Anything'이 다른 항목 제목의 부분열로만 일치하면 pending(신원 확인) + 항목 발췌 — Cosmos→SAM 실측", async () => {
    const db = await createTestDb();
    const body = [
      "1 Introduction",
      "We adopt a tracker [7] for masks.",
      "References",
      "[6] Other. Something else entirely. 2021.",
      "[7] X. Yang et al. Adapting segment anything model for zero-shot visual tracking with motion-aware memory. arXiv, 2024.",
    ].join("\n");
    await db.insert(papers).values([
      { id: A, title: "Cosmos World Foundation Model Platform", publicationDate: "2025-01", status: "ready", fullText: body },
      { id: B, title: "Segment Anything", publicationDate: "2023-04", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "A. Kirillov", slug: "a-kirillov" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });

    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    const sig = row.signals as Record<string, unknown>;
    expect(row.status).toBe("pending");
    expect(sig.matchKey).toBe("title");
    expect(typeof sig.excerpt).toBe("string");
    expect(sig.excerpt as string).toContain("[7]");
    expect(sig.excerpt as string).toContain("Adapting segment anything");
    expect(sig.excerpt as string).not.toContain("[6] Other");
  });

  it("② 짧은 제목이라도 같은 항목에 성+연도가 있으면 그대로 auto", async () => {
    const db = await createTestDb();
    const body = [
      "1 Introduction",
      "We use SAM [3] masks.",
      "References",
      "[2] Other. Something else. 2020.",
      "[3] A. Kirillov, E. Mintun, et al. Segment anything. ICCV, 2023.",
    ].join("\n");
    await db.insert(papers).values([
      { id: A, title: "Some Paper", publicationDate: "2024-01", status: "ready", fullText: body },
      { id: B, title: "Segment Anything", publicationDate: "2023-04", status: "ready" },
    ]);
    const [au] = await db.insert(authors).values({ name: "A. Kirillov", slug: "a-kirillov" }).returning();
    await db.insert(paperAuthors).values({ paperId: B, authorId: au.id, position: 0 });
    await buildCitationsForCorpus(db);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.status).toBe("auto");
    expect((row.signals as Record<string, unknown>).mentionCount).toBe(1);
  });
});

describe("라운드트립 — build→rebuildAllEdges→loadGraph2 관통 (인계·§2.7·§3.3)", () => {
  const C = "33333333-3333-3333-3333-333333333333"; // 인용자(최신)
  // 인용자 본문: A는 method 섹션에서 [2]로 언급(→load), B는 intro에서만 등장(→nominal).
  const bodyC = [
    "1 Introduction",
    "We build on prior work [1] and [2].",
    "3 Method",
    "Our block reuses the attention of [2] directly. It scales.",
    "References",
    "[1] Bahdanau et al. Neural machine translation. arXiv:1409.0473, 2015.",
    "[2] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
  ].join("\n");

  it("certain(arXiv) 쌍이 cites 링크로 나타나고 tier·grade가 citations에서 승계된다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      { id: C, title: "New Transformer LLM", publicationDate: "2020-06", status: "ready", fullText: bodyC },
      { id: A, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" },
      { id: B, title: "Neural Machine Translation by Jointly Learning", publicationDate: "2015-01", arxivId: "1409.0473", status: "ready" },
    ]);

    const report = await buildCitationsForCorpus(db);
    expect(report.auto).toBe(2); // 두 arXiv 쌍 모두 certain → auto

    // 논문별 엣지 재파생(구 rebuildAllEdges = papers 순회 — 07-19 제거, 여기서 동형 재현).
    for (const p of await db.select({ id: papers.id }).from(papers)) await rebuildEdgesForPaper(db, p.id);
    // 07-18 단일 원천화 + W1-E22·08-04 위키 동결 정리(enum 제거): edges는 semantic만 존재할 수 있다.
    expect((await db.select().from(edges)).every((r) => r.type === "semantic")).toBe(true);

    const graph = await loadGraph2(db);
    const cites = graph.links.filter((l) => l.type === "cites");
    expect(cites).toHaveLength(2);

    // C→A: method 멘션 → load, grade>=1 / C→B: intro만 → nominal, grade 0
    const cToA = cites.find((l) => l.source === C && l.target === A);
    const cToB = cites.find((l) => l.source === C && l.target === B);
    expect(cToA).toBeDefined();
    expect(cToA!.directed).toBe(true); // 신(2020)→구(2017) 방향 확정
    expect(cToA!.tier).toBe("load");
    expect(cToA!.grade).toBeGreaterThanOrEqual(1);
    expect(cToB).toBeDefined();
    expect(cToB!.tier).toBe("nominal");
    expect(cToB!.grade).toBe(0);

    // tier·grade가 citations 1급 진실과 일치하는지 교차 확인
    const [rowA] = await db.select().from(citations).where(and(eq(citations.citingId, C), eq(citations.citedId, A)));
    expect(cToA!.tier).toBe(rowA.tier);
    expect(cToA!.grade).toBe(rowA.grade);
  });
});

// ── 회귀: pubdate가 arXiv 백필로 채워진 논문이 citing 쌍을 만든다 ─────────────
describe("회귀 — arXiv YYMM 백필 → citing 쌍 생성 (pub null 유실 방지)", () => {
  // BERT 실측: arxivId="1810.04805", publicationDate가 백필로 "2018-10-01"이 된 상태.
  // 백필 전에는 tC==null → 전 쌍 continue → citing 쌍 0건이었다.
  // 백필 후에는 tC가 monthValue("2018-10-01") → 구 논문(2017)을 citing 가능하게 된다.

  const BERT_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const ATTN_ID = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";

  const bertBody = [
    "1 Introduction",
    "We build on the transformer architecture.",
    "References",
    "[1] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
  ].join("\n");

  it("arXiv YYMM으로 백필된 날짜가 있는 논문은 citing 쌍을 생성한다", async () => {
    const db = await createTestDb();

    // arxivMonthDate("1810.04805") = "2018-10-01" — 백필 완료 상태 시뮬레이션
    const backfilledDate = arxivMonthDate("1810.04805");
    expect(backfilledDate).toBe("2018-10-01"); // 폴백 함수 자체 확인

    await db.insert(papers).values([
      {
        id: BERT_ID,
        title: "BERT",
        arxivId: "1810.04805",
        publicationDate: backfilledDate, // 백필된 날짜
        status: "ready",
        fullText: bertBody,
      },
      {
        id: ATTN_ID,
        title: "Attention Is All You Need",
        arxivId: "1706.03762",
        publicationDate: "2017-06-12",
        status: "ready",
      },
    ]);

    const report = await buildCitationsForCorpus(db);

    // BERT(2018-10) → Attention(2017-06): 방향 확정, citing 쌍 생성돼야 한다
    const rows = await db.select().from(citations).where(
      and(eq(citations.citingId, BERT_ID), eq(citations.citedId, ATTN_ID))
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("auto"); // arXiv ID 1층 키 — certain
    expect(report.auto).toBeGreaterThanOrEqual(1);
  });

  it("publicationDate が null인 arXiv 논문은 citing 쌍 0건 — 백필 전 버그 재현", async () => {
    const db = await createTestDb();

    await db.insert(papers).values([
      {
        id: BERT_ID,
        title: "BERT",
        arxivId: "1810.04805",
        publicationDate: null, // 백필 전 상태 — tC==null → 전 쌍 스킵
        status: "ready",
        fullText: bertBody,
      },
      {
        id: ATTN_ID,
        title: "Attention Is All You Need",
        arxivId: "1706.03762",
        publicationDate: "2017-06-12",
        status: "ready",
      },
    ]);

    await buildCitationsForCorpus(db);

    // pub null이면 tC==null → 시간 게이트에서 continue → 쌍 생성 안 됨
    const rows = await db.select().from(citations).where(
      and(eq(citations.citingId, BERT_ID), eq(citations.citedId, ATTN_ID))
    );
    expect(rows).toHaveLength(0); // 버그 재현: 백필 없이는 쌍이 없다
  });
});

// ── 증분: 인입 graph 단계가 그 논문이 낀 쌍만 계산한다(코퍼스 빌더와 같은 결과 — build.ts 머리주석 계약) ──
describe("buildCitationsForPaper — 그 논문이 낀 쌍만 증분 계산", () => {
  const C = "33333333-3333-3333-3333-333333333333"; // 구논문(2019) — B를 인용
  const D = "44444444-4444-4444-4444-444444444444"; // 신논문(2021) — A를 인용
  const P = "55555555-5555-5555-5555-555555555555"; // 무관 기존(2019) — Q를 인용(본문)
  const Q = "66666666-6666-6666-6666-666666666666"; // 무관 기존(2016)
  const R = "77777777-7777-7777-7777-777777777777"; // 무관 기존(2018) — R→Q 행만 심는다

  const paperA = { id: A, title: "New LLM", publicationDate: "2020-06", arxivId: "2006.00001", status: "ready" as const, fullText: bodyA };
  const paperB = { id: B, title: "Attention Is All You Need", publicationDate: "2017-06", arxivId: "1706.03762", status: "ready" as const };
  const pairsOf = (rows: { citingId: string; citedId: string }[], id: string) =>
    rows.filter((r) => r.citingId === id || r.citedId === id).map((r) => `${r.citingId}|${r.citedId}`).sort();

  it("① 새 논문이 기존 논문을 인용하면 (new→old) 쌍이 생긴다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperB, paperA]);
    const report = await buildCitationsForPaper(db, A);
    expect(pairsOf(await db.select().from(citations), A)).toEqual([`${A}|${B}`]);
    expect(report.auto).toBe(1);
  });

  it("② 기존 논문이 새 논문을 인용하면 (old→new) 쌍이 생긴다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperA, paperB]); // A(2020)가 서재에 먼저, B(2017)가 새로 들어온다
    await buildCitationsForPaper(db, B);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row).toMatchObject({ status: "auto", origin: "local", tier: "load" });
    expect((await db.select().from(citationMentions).where(eq(citationMentions.citingId, A))).length).toBeGreaterThan(0);
  });

  it("③ 그 논문이 안 낀 쌍은 생기지도 지워지지도 않는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      paperB, paperA,
      { id: P, title: "Old Citing", publicationDate: "2019-01", status: "ready", fullText: "References\n[1] Q. Author. Old cited. arXiv:1601.00001, 2016." },
      { id: Q, title: "Old Cited", publicationDate: "2016-01", arxivId: "1601.00001", status: "ready" },
      { id: R, title: "Other Old", publicationDate: "2018-01", status: "ready" },
    ]);
    // 근거 없는 auto 행 — 코퍼스 빌더라면 스테일로 지울 쌍이다
    await db.insert(citations).values({ citingId: R, citedId: Q, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} });
    const report = await buildCitationsForPaper(db, A);
    const rows = await db.select().from(citations);
    const untouched = rows.filter((r) => r.citingId !== A && r.citedId !== A).map((r) => `${r.citingId}|${r.citedId}`);
    expect(untouched).toEqual([`${R}|${Q}`]); // P→Q는 안 생기고 R→Q는 안 지워진다
    expect(report.removedStale).toBe(0);
  });

  it("③' 그 논문이 낀 auto 행이 재발견되지 않으면 스테일로 지운다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperB, paperA, { id: Q, title: "Old Cited", publicationDate: "2016-01", status: "ready" }]);
    await db.insert(citations).values({ citingId: A, citedId: Q, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {} });
    const report = await buildCitationsForPaper(db, A);
    expect(pairsOf(await db.select().from(citations), A)).toEqual([`${A}|${B}`]);
    expect(report.removedStale).toBe(1);
  });

  it("③'' 코퍼스 재구축은 시작 시각보다 늦게 생긴 행을 스테일로 지우지 않는다(동시에 돈 인입의 증분 쌍 보호)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([
      paperB, paperA,
      { id: Q, title: "Old Cited", publicationDate: "2016-01", status: "ready" },
      { id: R, title: "Other Old", publicationDate: "2018-01", status: "ready" },
    ]);
    // 둘 다 재탐지 근거가 없는 auto 행 — 생긴 시각만 다르다
    await db.insert(citations).values([
      { citingId: A, citedId: Q, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {}, createdAt: new Date(Date.now() + 3_600_000) },
      { citingId: A, citedId: R, tier: "nominal", grade: 0, origin: "local", status: "auto", signals: {}, createdAt: new Date("2020-01-01T00:00:00Z") },
    ]);
    const report = await buildCitationsForCorpus(db);
    expect(pairsOf(await db.select().from(citations), A)).toEqual([`${A}|${B}`, `${A}|${Q}`].sort());
    expect(report.removedStale).toBe(1); // 이른 A→R만
  });

  it("④ approved 쌍은 판정이 그대로 남는다", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperB, paperA]);
    await buildCitationsForPaper(db, A);
    const decidedAt = new Date("2026-10-01T00:00:00Z");
    await db.update(citations).set({ status: "approved", decidedAt }).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    await buildCitationsForPaper(db, A);
    const [row] = await db.select().from(citations).where(and(eq(citations.citingId, A), eq(citations.citedId, B)));
    expect(row.status).toBe("approved");
    expect(row.decidedAt?.getTime()).toBe(decidedAt.getTime());
  });

  it("⑤ 두 번 불러도 같다(idempotent)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperB, paperA]);
    await buildCitationsForPaper(db, A);
    const snap = async () => ({
      rows: (await db.select().from(citations)).map((r) => ({ ...r, createdAt: undefined, updatedAt: undefined })),
      mentions: (await db.select().from(citationMentions)).length,
    });
    const first = await snap();
    const r2 = await buildCitationsForPaper(db, A);
    expect(await snap()).toEqual(first);
    expect(r2.tierChanged + r2.gradeChanged).toBe(0);
  });

  it("⑥ 같은 시드에서 코퍼스 빌더와 그 논문이 낀 쌍이 같다(tier·grade·멘션 수·삼각형)", async () => {
    // A가 B·C를 인용하고 C가 B를 인용 — A→B는 삼각형(A→C→B)으로 함의되므로 증분이 기존 행(C→B)을 써야 맞는다.
    // D(2021)는 A를 인용 — (b) 다른 논문 × 그 논문 키 경로.
    const bodyA3 = [
      "1 Introduction",
      "Prior art [2] exists.",
      "3 Method",
      "We adopt the attention of [1]. We extend [2].",
      "References",
      "[1] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017.",
      "[2] C. Author. Old method. arXiv:1901.00001, 2019.",
    ].join("\n");
    const old = [
      paperB,
      { id: C, title: "Old Method", publicationDate: "2019-01", arxivId: "1901.00001", status: "ready" as const,
        fullText: "3 Method\nWe use [1].\nReferences\n[1] A. Vaswani et al. Attention is all you need. arXiv:1706.03762, 2017." },
      { id: D, title: "Later Work", publicationDate: "2021-03", status: "ready" as const,
        fullText: "3 Method\nBuilding on [1].\nReferences\n[1] N. Author. New LLM. arXiv:2006.00001, 2020." },
    ];
    const fresh = { ...paperA, fullText: bodyA3 };
    const view = async (db: Awaited<ReturnType<typeof createTestDb>>) => {
      const rows = (await db.select().from(citations)).filter((r) => r.citingId === A || r.citedId === A);
      const mentions = await db.select().from(citationMentions);
      return rows
        .map((r) => {
          const n = mentions.filter((m) => m.citingId === r.citingId && m.citedId === r.citedId).length;
          const tri = (r.signals as Record<string, unknown>).triangleImplied;
          return `${r.citingId}|${r.citedId}|${r.tier}|${r.grade}|${r.status}|${r.origin}|m${n}|t${tri}`;
        })
        .sort();
    };

    const corpusDb = await createTestDb();
    await corpusDb.insert(papers).values([...old, fresh]);
    await buildCitationsForCorpus(corpusDb);

    const incDb = await createTestDb();
    await incDb.insert(papers).values(old);
    await buildCitationsForCorpus(incDb); // 서재의 직전 재구축 상태(C→B)
    await incDb.insert(papers).values(fresh);
    await buildCitationsForPaper(incDb, A);

    const expected = await view(corpusDb);
    expect(expected).toHaveLength(3); // A→B · A→C · D→A
    expect(expected.find((s) => s.startsWith(`${A}|${B}|`))).toContain("|ttrue");
    expect(await view(incDb)).toEqual(expected);
  });

  it("⑦ 없는 논문이면 빈 보고서로 돌아온다(던지지 않는다)", async () => {
    const db = await createTestDb();
    await db.insert(papers).values([paperB]);
    const report = await buildCitationsForPaper(db, A);
    expect(report).toEqual({
      auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
      tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: [],
    });
    expect(await db.select().from(citations)).toHaveLength(0);
  });
});
