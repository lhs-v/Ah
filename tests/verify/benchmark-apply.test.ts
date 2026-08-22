// 벤치마크 검증기 인입(검증 라인 스펙 §4 인입·HTTP 실측 — V-Task 4) — PGlite 실DB·httpCheck 스텁 주입.
// apply가 모든 쓰기를 담당한다(verifier.ts 계약 — select는 순수 읽기): verdict 4갈래(public 신규/fold·
// origin_paper·not_found)와 선별 auto 2버킷을 **slug당 한 트랜잭션**으로 착지시키고, 반환값은
// run-verify(V-Task 5)의 집계 재료(갈래·카드 수·links 수)다.
import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, type TestDb } from "../helpers/db";
import { benchmarks, classifyInbox, paperBenchmarks, papers } from "@/db/schema";
import { selectBenchmarkTargets, type BenchmarkTarget } from "@/verify/benchmark/select";
import type { BenchmarkVerdict } from "@/verify/benchmark/parse";
import {
  applyBenchmarkVerdict,
  applyBenchmarkAutoApprove,
  applyBenchmarkAutoReject,
} from "@/verify/benchmark/apply";
import { rejectSuggestion } from "@/notes/approve-suggestion";

let db: TestDb;
beforeEach(async () => {
  db = await createTestDb();
});

const t = (iso: string) => new Date(iso);

/** paper_benchmarks의 FK 때문에 카드의 paperId는 실존 행이어야 한다(select 테스트와 달리 apply는 쓴다). */
async function seedPaper(opts: { arxivId?: string | null; title?: string } = {}): Promise<string> {
  const [row] = await db
    .insert(papers)
    .values({ title: opts.title ?? "출처 논문", arxivId: opts.arxivId ?? null, status: "ready" })
    .returning({ id: papers.id });
  return row.id;
}

/** note_benchmark_link 카드 1장 — payload는 ingest-note.ts 적립 실물 형태(benchmark-select.test.ts 동형). */
async function seedCard(
  slug: string,
  opts: {
    paperId: string;
    createdAt?: Date;
    status?: "pending" | "approved" | "rejected";
    isNew?: boolean;
    quotes?: string[];
  },
): Promise<string> {
  const [row] = await db
    .insert(classifyInbox)
    .values({
      kind: "note_benchmark_link",
      status: opts.status ?? "pending",
      payload: {
        paperId: opts.paperId,
        slug,
        reason: `r-${slug}`,
        quotes: opts.quotes ?? [`q-${slug}`],
        isNew: opts.isNew ?? true,
      },
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  return row.id;
}

/** 대상은 실제 선별로 세운다 — 카드 원물(inboxId·paperId·quotes)·버킷 분류가 select와 같은 원천이 되게. */
async function targetOf(slug: string, bucket: "verify" | "autoApprove" | "autoReject" = "verify"): Promise<BenchmarkTarget> {
  const sel = await selectBenchmarkTargets(db, 50);
  const found = sel[bucket].find((g) => g.slug === slug);
  if (!found) throw new Error(`선별에 대상 없음: ${slug} (${bucket})`);
  return found;
}

/** verdict 픽스처 — 파서 산출 형태(BenchmarkVerdict)를 손으로 세운다(파서는 benchmark-parse.test.ts가 고정). */
function verdictOf(over: Partial<BenchmarkVerdict> & Pick<BenchmarkVerdict, "verdict" | "slug">): BenchmarkVerdict {
  return { name: null, aliases: [], foldInto: null, links: null, hfId: null, reason: "판정 근거", ...over };
}

const httpOk = async () => true;

describe("applyBenchmarkVerdict — verdict 4갈래 인입", () => {
  it("public·신규: promoted 생성(aliases에 원 slug)+links·hfId 저장+카드 전부 approved+링크 upsert(source note_auto·quotes coalesce)", async () => {
    const p1 = await seedPaper({ title: "P1" });
    const p2 = await seedPaper({ title: "P2" });
    await seedCard("newbench", { paperId: p1, quotes: ["q1"], createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("newbench", { paperId: p2, quotes: [], createdAt: t("2026-08-02T00:00:00Z") });
    // 같은 논문의 중복 카드(quotes 차이로 적립 해시가 갈린 경우) — 링크는 1행으로 접혀야 한다
    // (한 INSERT에 같은 (paperId, benchmarkId)가 두 번 실리면 Postgres가 던진다).
    await seedCard("newbench", { paperId: p1, quotes: ["q3"], createdAt: t("2026-08-03T00:00:00Z") });

    const res = await applyBenchmarkVerdict(
      db,
      await targetOf("newbench"),
      verdictOf({
        verdict: "public",
        slug: "new-bench", // 교정 slug — 충돌 없으니 이걸로 생성된다
        name: "NewBench",
        aliases: ["nb"],
        links: [
          { kind: "official", url: "https://newbench.org", reason: "웹 확인" },
          { kind: "hf", url: "https://huggingface.co/datasets/org/newbench", reason: "웹 확인" },
        ],
        hfId: "org/newbench",
      }),
      { httpCheck: httpOk },
    );

    expect(res.outcome).toBe("created");
    expect(res.slug).toBe("new-bench");
    expect(res.cards).toBe(3);
    expect(res.links).toBe(2);
    expect(res.hfIdConflict).toBe(false);

    const [bench] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "new-bench"));
    expect(bench.origin).toBe("promoted");
    expect(bench.status).toBe("active");
    expect(bench.name).toBe("NewBench");
    expect(bench.aliases).toEqual(["newbench", "nb"]); // 원 slug 포함(스펙 §4) + verdict 표기 변형
    expect(bench.hfId).toBe("org/newbench");
    expect(bench.links).toEqual([
      { kind: "official", url: "https://newbench.org", reason: "웹 확인" },
      { kind: "hf", url: "https://huggingface.co/datasets/org/newbench", reason: "웹 확인" },
    ]);

    // 카드 전부 approved + approvedAs 감사 기록(approve-suggestion 관례 — 최종 slug·name).
    const cards = await db.select().from(classifyInbox).where(eq(classifyInbox.kind, "note_benchmark_link"));
    expect(cards).toHaveLength(3);
    for (const c of cards) {
      expect(c.status).toBe("approved");
      const p = c.payload as { approvedAs?: unknown; isNew?: unknown };
      expect(p.approvedAs).toEqual({ slug: "new-bench", name: "NewBench" });
      expect(p.isNew).toBe(true); // 병합 갱신 — 원 payload 보존
    }

    // 링크 upsert: source **note_auto**(스펙 §4 — 사람 손 안 탄 링크 어휘)·quotes는 카드 payload에서.
    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, bench.id));
    expect(links).toHaveLength(2); // p1 중복 카드 2장 = 링크 1행
    const byPaper = new Map(links.map((l) => [l.paperId, l]));
    expect(byPaper.get(p1)?.source).toBe("note_auto");
    expect(byPaper.get(p1)?.quotes).toEqual(["q1"]); // 첫 카드(created_at asc)가 quotes를 댄다
    expect(byPaper.get(p2)?.quotes).toBeNull(); // 빈 배열은 null(quotesOf 동형 — [] 저장 금지)
  });

  it("public·foldInto: 신규 행 없이 대상 aliases에 slug 추가 + 카드를 그 벤치마크로 승인", async () => {
    const p1 = await seedPaper();
    const [wmt] = await db
      .insert(benchmarks)
      .values({ name: "WMT14 En-De", slug: "wmt-14-en-de", origin: "cwc" })
      .returning();
    const cardId = await seedCard("wmt-2014-en-de", { paperId: p1, quotes: ["wq"] });

    const measured: string[] = [];
    const res = await applyBenchmarkVerdict(
      db,
      await targetOf("wmt-2014-en-de"),
      verdictOf({
        verdict: "public",
        slug: "wmt-2014-en-de",
        foldInto: "wmt-14-en-de",
        links: [{ kind: "official", url: "https://statmt.org/wmt14", reason: "웹 확인" }],
      }),
      { httpCheck: async (u) => (measured.push(u), true) },
    );

    expect(res.outcome).toBe("folded");
    expect(res.slug).toBe("wmt-14-en-de");
    expect(res.cards).toBe(1);
    expect(res.links).toBe(0);

    // 신규 행 없음 — 대상 aliases에 원 slug만 추가되고 links·hfId는 안 만진다(스펙 §4 fold 갈래).
    const all = await db.select().from(benchmarks);
    expect(all).toHaveLength(1);
    expect(all[0].aliases).toEqual(["wmt-2014-en-de"]);
    expect(all[0].links).toBeNull();
    // fold는 links를 저장하지 않으므로 HTTP 실측도 없다(안 실을 URL에 실 GET 낭비 금지).
    expect(measured).toEqual([]);

    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, wmt.id));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note_auto");
    expect(links[0].quotes).toEqual(["wq"]);

    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("approved");
    expect((card.payload as { approvedAs?: unknown }).approvedAs).toEqual({ slug: "wmt-14-en-de", name: "WMT14 En-De" });
  });

  it("origin_paper: 생성 + links에 출처 논문 arXiv paper 링크를 결정론으로 병합(arXiv 없으면 links null·생성만)", async () => {
    const pArxiv = await seedPaper({ arxivId: "2401.12345" });
    const pNone = await seedPaper({ arxivId: null });
    await seedCard("draw-bench", { paperId: pArxiv, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("no-arxiv-bench", { paperId: pNone, createdAt: t("2026-08-02T00:00:00Z") });

    const measured: string[] = [];
    const httpCheck = async (u: string) => (measured.push(u), true);

    // arXiv 있음: 결정론 paper 링크가 앞에 실리고, LLM links는 결정론과 같은 URL을 접은 뒤 실측·병합.
    const res1 = await applyBenchmarkVerdict(
      db,
      await targetOf("draw-bench"),
      verdictOf({
        verdict: "origin_paper",
        slug: "draw-bench",
        name: "DrawBench",
        links: [
          { kind: "github", url: "https://github.com/org/drawbench", reason: "웹 확인" },
          { kind: "paper", url: "https://arxiv.org/abs/2401.12345", reason: "웹 확인" }, // 결정론과 중복 — 접힘
        ],
      }),
      { httpCheck },
    );
    expect(res1.outcome).toBe("originPaper");
    expect(res1.links).toBe(2);
    const [draw] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "draw-bench"));
    expect(draw.origin).toBe("promoted");
    expect(draw.links).toEqual([
      { kind: "paper", url: "https://arxiv.org/abs/2401.12345", reason: "이 벤치마크를 도입한 원 논문" },
      { kind: "github", url: "https://github.com/org/drawbench", reason: "웹 확인" },
    ]);
    // 결정론 paper 링크는 실측 면제(서지에서 조립한 자명한 로컬 사실) — httpCheck에 안 실린다.
    expect(measured).toEqual(["https://github.com/org/drawbench"]);

    // arXiv 없음: links null·생성만(추측 URL 금지가 우선 — LLM links도 안 싣고, 실측도 없다).
    const res2 = await applyBenchmarkVerdict(
      db,
      await targetOf("no-arxiv-bench"),
      verdictOf({
        verdict: "origin_paper",
        slug: "no-arxiv-bench",
        links: [{ kind: "github", url: "https://github.com/org/x", reason: "웹 확인" }],
      }),
      { httpCheck },
    );
    expect(res2.outcome).toBe("originPaper");
    expect(res2.links).toBe(0);
    const [noA] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "no-arxiv-bench"));
    expect(noA.links).toBeNull();
    expect(measured).toEqual(["https://github.com/org/drawbench"]); // 추가 실측 없음
    // "생성만"은 links를 비운다는 뜻이지 카드 전이는 그대로다 — 저장 판정이므로 승인된다.
    expect(res2.cards).toBe(1);
  });

  it("not_found: 카드 전부 rejected + payload에 판정 reason 병기", async () => {
    const p1 = await seedPaper();
    await seedCard("ghost", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("ghost", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });

    const res = await applyBenchmarkVerdict(
      db,
      await targetOf("ghost"),
      verdictOf({ verdict: "not_found", slug: "ghost", reason: "웹에서 공개 실체를 찾지 못함" }),
      { httpCheck: httpOk },
    );

    expect(res.outcome).toBe("rejected");
    expect(res.cards).toBe(2);
    expect(await db.select().from(benchmarks)).toHaveLength(0); // 생성 없음
    const cards = await db.select().from(classifyInbox);
    for (const c of cards) {
      expect(c.status).toBe("rejected");
      const p = c.payload as { rejectReason?: unknown; isNew?: unknown };
      expect(p.rejectReason).toBe("웹에서 공개 실체를 찾지 못함"); // rejectSuggestion 사유 관례
      expect(p.isNew).toBe(true); // 보존 — 이 거절 카드들이 다음 회차의 명부가 된다(스펙 §6)
    }
  });

  it("🔴 HTTP 실측: 실패(404·타임아웃) URL 항목만 버린다 — 남은 링크 1+면 public 유지, 0이면 links null 저장", async () => {
    const p1 = await seedPaper();
    await seedCard("half-dead", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("all-dead", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });
    const httpCheck = async (u: string) => !u.includes("dead");

    const res1 = await applyBenchmarkVerdict(
      db,
      await targetOf("half-dead"),
      verdictOf({
        verdict: "public",
        slug: "half-dead",
        links: [
          { kind: "official", url: "https://alive.org", reason: "웹 확인" },
          { kind: "github", url: "https://github.com/dead/x", reason: "웹 확인" },
        ],
      }),
      { httpCheck },
    );
    expect(res1.outcome).toBe("created");
    expect(res1.links).toBe(1);
    expect(res1.droppedLinks).toBe(1);
    const [half] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "half-dead"));
    expect(half.links).toEqual([{ kind: "official", url: "https://alive.org", reason: "웹 확인" }]);

    // 전 항목 실패 — 전체 판정은 유지(생성·카드 승인)하되 links는 null([] 저장 금지 — schema links 주석:
    // []가 남으면 Pass D의 "비어 있을 때만" 가드가 영구히 닫힌다).
    const res2 = await applyBenchmarkVerdict(
      db,
      await targetOf("all-dead"),
      verdictOf({
        verdict: "public",
        slug: "all-dead",
        links: [{ kind: "official", url: "https://dead.org", reason: "웹 확인" }],
      }),
      { httpCheck },
    );
    expect(res2.outcome).toBe("created");
    expect(res2.links).toBe(0);
    expect(res2.droppedLinks).toBe(1);
    const [dead] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "all-dead"));
    expect(dead.links).toBeNull();
    expect(dead.origin).toBe("promoted");
    const cards = await db.select().from(classifyInbox);
    expect(cards.every((c) => c.status === "approved")).toBe(true);
  });

  it("🔴 hfId 선점 시 그 필드만 포기(ingest-pass-d 동형) — 나머지는 커밋", async () => {
    const p1 = await seedPaper();
    await db.insert(benchmarks).values({ name: "Taken", slug: "taken", origin: "cwc", hfId: "org/taken" });
    const cardId = await seedCard("newcomer", { paperId: p1 });

    const res = await applyBenchmarkVerdict(
      db,
      await targetOf("newcomer"),
      verdictOf({
        verdict: "public",
        slug: "newcomer",
        hfId: "org/taken", // 선점된 id
        links: [{ kind: "official", url: "https://newcomer.org", reason: "웹 확인" }],
      }),
      { httpCheck: httpOk },
    );

    expect(res.outcome).toBe("created");
    expect(res.hfIdConflict).toBe(true);
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "newcomer"));
    expect(row.hfId).toBeNull(); // 그 필드만 포기 — unique 위반 롤백(매 회차 재시도)을 사전 확인으로 차단
    expect(row.links).toHaveLength(1); // 나머지는 커밋
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("approved");
  });

  it("🔴 slug 교정값이 기존 벤치마크와 충돌하면(foldInto 아님) 원 slug로 생성한다 — 원 slug마저 충돌(merged 점유)이면 그 대상만 실패 착지", async () => {
    const p1 = await seedPaper();
    // 사다리 1→2단: 교정값 "clean-bench"가 active 행과 충돌 → 원 slug "cleanbench"로 생성
    // (T3 리뷰 인계: 파서는 형식만 보장 — 사전 확인 없이는 unique 위반 롤백 → 매 회차 재선정 예산 누수).
    await db.insert(benchmarks).values({ name: "Clean", slug: "clean-bench", origin: "cwc" });
    const cleanCard = await seedCard("cleanbench", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });

    const res1 = await applyBenchmarkVerdict(
      db,
      await targetOf("cleanbench"),
      verdictOf({
        verdict: "public",
        slug: "clean-bench",
        links: [{ kind: "official", url: "https://clean.org", reason: "웹 확인" }],
      }),
      { httpCheck: httpOk },
    );
    expect(res1.outcome).toBe("created");
    expect(res1.slug).toBe("cleanbench");
    const [row] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "cleanbench"));
    expect(row.origin).toBe("promoted");
    expect(row.aliases).toEqual([]); // 원 slug가 곧 행 slug — 자기 alias는 소음이라 안 싣는다
    const [cCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cleanCard));
    expect((cCard.payload as { approvedAs?: { slug?: string } }).approvedAs?.slug).toBe("cleanbench");

    // 사다리 3단: 원 slug 자체가 merged 행에 점유(선별 어휘는 active만이라 verify로 온다) —
    // 생성·전이 없이 실패 착지(merged 위 안 덮음·dead pointer 안 되살림 — approveNoteBenchmarkLink 정신).
    await db.insert(benchmarks).values({ name: "GhostOld", slug: "ghost-bench", origin: "cwc", status: "merged" });
    const ghostCard = await seedCard("ghost-bench", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });

    const res2 = await applyBenchmarkVerdict(
      db,
      await targetOf("ghost-bench"),
      verdictOf({
        verdict: "public",
        slug: "ghost-bench",
        links: [{ kind: "official", url: "https://ghost.org", reason: "웹 확인" }],
      }),
      { httpCheck: httpOk },
    );
    expect(res2.outcome).toBe("failed");
    expect(res2.cards).toBe(0);
    expect(res2.failReason).toBeTruthy();
    const ghostRows = await db.select().from(benchmarks).where(eq(benchmarks.slug, "ghost-bench"));
    expect(ghostRows).toHaveLength(1); // merged 행 그대로 — 생성 없음
    expect(ghostRows[0].status).toBe("merged");
    const [gCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, ghostCard));
    expect(gCard.status).toBe("pending"); // 전이 없음 — run-verify failedV 집계·인박스 수동 탈출구
  });

  it("한 트랜잭션: 카드 전이 실패 주입 시 벤치마크 생성도 롤백", async () => {
    const p1 = await seedPaper();
    const cardId = await seedCard("atomic-bench", { paperId: p1 });
    const target = await targetOf("atomic-bench");
    // 실패 주입: 카드 id를 비UUID로 오염 — 카드 전이 UPDATE가 트랜잭션 안에서 던진다.
    const sabotaged: BenchmarkTarget = { ...target, cards: [{ ...target.cards[0], inboxId: "not-a-uuid" }] };

    await expect(
      applyBenchmarkVerdict(
        db,
        sabotaged,
        verdictOf({
          verdict: "public",
          slug: "atomic-bench",
          links: [{ kind: "official", url: "https://atomic.org", reason: "웹 확인" }],
        }),
        { httpCheck: httpOk },
      ),
    ).rejects.toThrow();

    // 벤치마크 생성·링크 upsert가 함께 되돌아갔다 — 대상은 다음 회차 재선정(verifier.ts 계약).
    expect(await db.select().from(benchmarks)).toHaveLength(0);
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("pending");
  });

  it("🔴 거절 경쟁 창: 선별 뒤 사람이 거절한 카드의 논문에는 링크를 안 건다 — 전이된 카드만 링크 upsert", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    await seedCard("race-bench", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    const humanCard = await seedCard("race-bench", { paperId: p2, createdAt: t("2026-08-02T00:00:00Z") });
    const target = await targetOf("race-bench"); // 선별 스냅샷
    // 선별~인입 창(순차 처리라 뒤 대상은 시간급)에서 사람이 인박스에서 거절 — 실제 수동 경로 그대로.
    await rejectSuggestion(db, humanCard, "사람 거절");

    const res = await applyBenchmarkVerdict(
      db,
      target,
      verdictOf({
        verdict: "public",
        slug: "race-bench",
        links: [{ kind: "official", url: "https://race.org", reason: "웹 확인" }],
      }),
      { httpCheck: httpOk },
    );

    expect(res.cards).toBe(1); // pending 카드만 전이
    // 판정 자체(웹 실체 확인)는 유효 — 생성은 되고, 링크는 실제로 전이된 카드의 논문에만 걸린다
    // (수동 경로는 언제나 검증기를 우회할 수 있다 — 스펙 §6).
    const [bench] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "race-bench"));
    const rows = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, bench.id));
    expect(rows.map((r) => r.paperId)).toEqual([p1]); // 거절된 카드의 논문(p2)에는 링크가 없다
    const [hCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, humanCard));
    expect(hCard.status).toBe("rejected"); // 사람 판정 그대로 — 검증기가 안 만졌다
    expect((hCard.payload as { approvedAs?: unknown }).approvedAs).toBeUndefined();
  });

  it("fold 실패 착지: foldInto가 merged 행을 가리키면 접지 않는다 — dead pointer 안 되살림(active만 fold 대상)", async () => {
    const p1 = await seedPaper();
    await db.insert(benchmarks).values({ name: "OldName", slug: "old-name", origin: "cwc", status: "merged" });
    const cardId = await seedCard("variant-x", { paperId: p1 });

    const res = await applyBenchmarkVerdict(
      db,
      await targetOf("variant-x"),
      verdictOf({
        verdict: "public",
        slug: "variant-x",
        foldInto: "old-name", // 파서 화이트리스트는 active 어휘지만, apply의 active 필터는 자체 가드다
        links: [{ kind: "official", url: "https://variant.org", reason: "웹 확인" }],
      }),
      { httpCheck: httpOk },
    );

    expect(res.outcome).toBe("failed");
    expect(res.cards).toBe(0);
    expect(res.failReason).toBeTruthy();
    const [card] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, cardId));
    expect(card.status).toBe("pending"); // 전이 없음 — failedV·다음 회차 재선정
    const rows = await db.select().from(benchmarks);
    expect(rows).toHaveLength(1); // 신규 생성도 없다
    expect(rows[0].aliases).toEqual([]); // merged 행도 안 만졌다
    expect(await db.select().from(paperBenchmarks)).toHaveLength(0);
  });

  it("🔴 hfId도 실측한다 — 조립 URL 실패 시 그 필드만 포기(links 전멸이어도 생성·승인 유지), 생존 시 저장", async () => {
    const p1 = await seedPaper();
    await seedCard("dead-all", { paperId: p1, createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("hf-alive", { paperId: p1, createdAt: t("2026-08-02T00:00:00Z") });

    // 전멸: links도 hfId 조립 URL도 죽음 → 생성·카드 승인은 유지하되 links null·hfId null.
    const res1 = await applyBenchmarkVerdict(
      db,
      await targetOf("dead-all"),
      verdictOf({
        verdict: "public",
        slug: "dead-all",
        hfId: "org/dead",
        links: [{ kind: "official", url: "https://dead.org", reason: "웹 확인" }],
      }),
      { httpCheck: async () => false },
    );
    expect(res1.outcome).toBe("created");
    const [deadRow] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "dead-all"));
    expect(deadRow.hfId).toBeNull(); // 죽은·환각 식별자가 정경 unique 슬롯을 점유하지 않는다
    expect(deadRow.links).toBeNull();
    expect(res1.hfIdConflict).toBe(false); // 선점 포기(unique)와는 다른 갈래

    // 생존: hfId 조립 URL만 살아 있음 → 저장. 실측 URL은 결정론 조립(https://huggingface.co/datasets/<hfId>).
    const measured: string[] = [];
    const res2 = await applyBenchmarkVerdict(
      db,
      await targetOf("hf-alive"),
      verdictOf({
        verdict: "public",
        slug: "hf-alive",
        hfId: "org/alive",
        links: [{ kind: "official", url: "https://dead2.org", reason: "웹 확인" }],
      }),
      { httpCheck: async (u) => (measured.push(u), u === "https://huggingface.co/datasets/org/alive") },
    );
    expect(res2.outcome).toBe("created");
    const [aliveRow] = await db.select().from(benchmarks).where(eq(benchmarks.slug, "hf-alive"));
    expect(aliveRow.hfId).toBe("org/alive");
    expect(aliveRow.links).toBeNull();
    expect(measured).toContain("https://huggingface.co/datasets/org/alive"); // 조립 URL 핀
  });
});

describe("auto 버킷 인입 — 호출 0(select가 걸러 온 즉시 처리)", () => {
  it("autoApprove 버킷: 호출 없이 기존 벤치마크로 카드 승인 · autoReject 버킷: 호출 없이 거절", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    const [known] = await db.insert(benchmarks).values({ name: "MMLU", slug: "mmlu", origin: "cwc" }).returning();
    const approveCard = await seedCard("mmlu", { paperId: p1, quotes: ["mq"] });
    await seedCard("listed", { paperId: p2, status: "rejected", createdAt: t("2026-07-01T00:00:00Z") }); // 명부 원장
    const rejectCard = await seedCard("listed", { paperId: p2, createdAt: t("2026-08-01T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);

    const resA = await applyBenchmarkAutoApprove(db, sel.autoApprove[0]);
    expect(resA.outcome).toBe("autoApproved");
    expect(resA.slug).toBe("mmlu");
    expect(resA.cards).toBe(1);
    const links = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, known.id));
    expect(links).toHaveLength(1);
    expect(links[0].source).toBe("note_auto");
    expect(links[0].quotes).toEqual(["mq"]);
    const [aCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, approveCard));
    expect(aCard.status).toBe("approved");
    expect((aCard.payload as { approvedAs?: unknown }).approvedAs).toEqual({ slug: "mmlu", name: "MMLU" });

    const resR = await applyBenchmarkAutoReject(db, sel.autoReject[0]);
    expect(resR.outcome).toBe("autoRejected");
    expect(resR.cards).toBe(1); // 명부 원장(이미 rejected)은 전이 대상이 아니다 — pending 카드만
    const [rCard] = await db.select().from(classifyInbox).where(eq(classifyInbox.id, rejectCard));
    expect(rCard.status).toBe("rejected");
    const p = rCard.payload as { rejectReason?: string; isNew?: unknown };
    expect(p.rejectReason).toContain("명부"); // 사유 병기 — 왜 호출 없이 거절됐는지 payload에 남는다
    expect(p.isNew).toBe(true); // 이 카드도 명부의 일부로 순환한다(스펙 §6)
  });

  it("기존 링크(quotes 있음)는 안 덮는다 — quotes coalesce(approveNoteBenchmarkLink 동형)", async () => {
    const p1 = await seedPaper();
    const p2 = await seedPaper();
    const [known] = await db.insert(benchmarks).values({ name: "Known", slug: "known", origin: "cwc" }).returning();
    // 기존 링크: p1은 quotes 있음(안 덮음 대상)·p2는 quotes null(coalesce로 채움 대상).
    await db.insert(paperBenchmarks).values([
      { paperId: p1, benchmarkId: known.id, source: "cwc", quotes: ["기존 인용"] },
      { paperId: p2, benchmarkId: known.id, source: "cwc", quotes: null },
    ]);
    await seedCard("known", { paperId: p1, quotes: ["새 인용1"] });
    await seedCard("known", { paperId: p2, quotes: ["새 인용2"] });

    const sel = await selectBenchmarkTargets(db, 10);
    const res = await applyBenchmarkAutoApprove(db, sel.autoApprove[0]);
    expect(res.cards).toBe(2);

    const rows = await db.select().from(paperBenchmarks).where(eq(paperBenchmarks.benchmarkId, known.id));
    expect(rows).toHaveLength(2);
    const byPaper = new Map(rows.map((r) => [r.paperId, r]));
    expect(byPaper.get(p1)?.quotes).toEqual(["기존 인용"]); // 있는 quotes는 안 덮는다
    expect(byPaper.get(p1)?.source).toBe("cwc"); // set이 quotes뿐이라 기존 행 source 불변
    expect(byPaper.get(p2)?.quotes).toEqual(["새 인용2"]); // 빈 자리만 coalesce로 채운다
    expect(byPaper.get(p2)?.source).toBe("cwc");
  });

  it("같은 논문 중복 카드의 quotes 대표는 '비어 있지 않은 quotes의 첫 카드' — 구형(quotes 없음) 카드가 앞서도 유실 없음", async () => {
    const p1 = await seedPaper();
    await db.insert(benchmarks).values({ name: "Dup", slug: "dup-bench", origin: "cwc" });
    // 링크 quotes Task 1 이전 적립 구형 카드(quotes 없음)가 먼저 — 뒤 카드의 quotes가 대표가 돼야 한다.
    await seedCard("dup-bench", { paperId: p1, quotes: [], createdAt: t("2026-08-01T00:00:00Z") });
    await seedCard("dup-bench", { paperId: p1, quotes: ["late-q"], createdAt: t("2026-08-02T00:00:00Z") });

    const sel = await selectBenchmarkTargets(db, 10);
    const res = await applyBenchmarkAutoApprove(db, sel.autoApprove[0]);
    expect(res.cards).toBe(2);

    const rows = await db.select().from(paperBenchmarks);
    expect(rows).toHaveLength(1);
    expect(rows[0].quotes).toEqual(["late-q"]);
  });
});
