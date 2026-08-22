/**
 * 벤치마크 검증기 — 선별(검증 라인 스펙 §4·V-Task 3). `Verifier.select`의 구현체다(verifier.ts 계약):
 * **순수 읽기**로 pending `note_benchmark_link`(isNew) 카드를 유니크 slug로 묶어 3버킷으로 분류만 한다.
 * 즉시 처리(autoApprove 승인·autoReject 거절)의 *실행*은 apply(V-Task 4)를 run-verify(V-Task 5)가
 * 부르는 몫이다 — 선별을 다시 돌려도 DB가 안 변해야 테스트·재선정이 결정론이다.
 *
 * 순서 계약(스펙 §4): 그룹은 **카드 최초 created_at asc → slug asc**(동률 타이브레이크), 그룹 안
 * 카드는 created_at asc. `limit`은 **verify 버킷만** 소비한다 — LLM 예산이므로(auto 버킷은 호출 0).
 *
 * 버킷 우선순위: 어휘 일치(autoApprove)가 거절 명부(autoReject)보다 먼저다 — 스펙 §6의 구제 경로:
 * 거절됐던 벤치마크가 이후 수동 생성(promoted)으로 어휘에 실리면 "생성 순간 선별 갈래 1(자동 승인)로
 * 흡수"된다. 명부를 먼저 보면 이 구제가 영영 막힌다.
 */
import { and, asc, eq } from "drizzle-orm";
import { benchmarks, classifyInbox } from "@/db/schema";
import type { Db } from "@/db/client";
import { resolveNewBenchmarks } from "@/notes/concept-dedup";
import type { VerifierSelection } from "@/verify/verifier";

/** 카드 원물 — payload 실물(ingest-note.ts 적립 형태)에서 apply가 쓸 것 전부. 재조회 없이 승인/거절
 *  전이·quotes coalesce가 가능해야 한다(V-Task 3 인계 지침 — T에 즉시 처리 근거 동반). */
export type BenchmarkCard = {
  inboxId: string;
  paperId: string;
  slug: string;
  reason: string;
  quotes: string[];
  createdAt: Date;
};

/** 검증 대상 하나 = 유니크 slug(같은 slug 카드 여러 장이 한 판정을 공유 — 스펙 §4). */
export type BenchmarkTarget = {
  slug: string;
  /** 그룹 순서 열쇠(카드 최초 created_at) — run-verify 로그·재선정 결정론의 근거. */
  firstCreatedAt: Date;
  /** created_at asc. pending 카드만 — 명부의 rejected 원장 카드는 대상이 아니다. */
  cards: BenchmarkCard[];
  /**
   * autoApprove 버킷 전용 — resolveNewBenchmarks가 매칭한 기존 active 벤치마크(즉시 처리 근거).
   * apply가 이 id로 재조회 없이 카드 전부를 승인한다. verify·autoReject 버킷에서는 null.
   */
  matchedBenchmark: { id: string; slug: string; name: string } | null;
};

/** payload 실물 판독 — LLM 출력 불신 규율 그대로 방어적으로. slug·paperId 없는 카드는 대상 자격이
 *  없고(승인 착지 불가), isNew=false는 기존 어휘 링크 제안이라 검증할 신규가 아니다. */
function cardOf(row: { id: string; payload: unknown; createdAt: Date }): BenchmarkCard | null {
  const p = row.payload as { paperId?: unknown; slug?: unknown; reason?: unknown; quotes?: unknown; isNew?: unknown } | null;
  if (p == null || typeof p !== "object") return null;
  if (p.isNew !== true) return null;
  if (typeof p.slug !== "string" || p.slug.trim() === "") return null;
  if (typeof p.paperId !== "string" || p.paperId === "") return null;
  return {
    inboxId: row.id,
    paperId: p.paperId,
    slug: p.slug.trim(),
    reason: typeof p.reason === "string" ? p.reason : "",
    quotes: Array.isArray(p.quotes) ? p.quotes.filter((q): q is string => typeof q === "string" && q.trim() !== "") : [],
    createdAt: row.createdAt,
  };
}

export async function selectBenchmarkTargets(db: Db, limit: number): Promise<VerifierSelection<BenchmarkTarget>> {
  // created_at asc·id asc(동률 안정) — 그룹의 최초 등장 순서가 곧 그룹 순서의 1차 열쇠가 된다.
  const rows = await db
    .select({ id: classifyInbox.id, payload: classifyInbox.payload, createdAt: classifyInbox.createdAt })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.kind, "note_benchmark_link"), eq(classifyInbox.status, "pending")))
    .orderBy(asc(classifyInbox.createdAt), asc(classifyInbox.id));

  // 유니크 slug로 묶는다 — Map 삽입 순서 = 최초 created_at asc(rows가 이미 정렬돼 있으므로).
  const bySlug = new Map<string, BenchmarkCard[]>();
  for (const row of rows) {
    const card = cardOf(row);
    if (card == null) continue;
    const list = bySlug.get(card.slug);
    if (list) list.push(card);
    else bySlug.set(card.slug, [card]);
  }
  const groups: BenchmarkTarget[] = [...bySlug.entries()].map(([slug, cards]) => ({
    slug,
    firstCreatedAt: cards[0].createdAt,
    cards,
    matchedBenchmark: null,
  }));
  // created_at 동률(같은 트랜잭션 적립이 흔함)은 slug asc가 가른다 — localeCompare가 아니라 코드포인트
  // 비교(로케일 무관 결정론). sort는 안정 정렬이라 동률·동slug(불가능)에도 순서가 흔들리지 않는다.
  groups.sort(
    (a, b) => a.firstCreatedAt.getTime() - b.firstCreatedAt.getTime() || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0),
  );

  // 갈래 1 — 어휘 일치(스펙 §4 선별 1): active 벤치마크 slug·alias와 exact 매칭(resolveNewBenchmarks
  // 재사용 = prefix 접기 없음 — -hard/-verified는 별개 벤치마크). 매칭 행을 T에 동반한다.
  const active = await db
    .select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
    .from(benchmarks)
    .where(eq(benchmarks.status, "active"))
    .orderBy(asc(benchmarks.slug));
  const activeBySlug = new Map(active.map((b) => [b.slug, b] as const));
  const resolved = resolveNewBenchmarks(
    groups.map((g) => ({ slug: g.slug, reason: "", quotes: [], isNew: true })),
    active.map((b) => ({ slug: b.slug, name: b.name, aliases: b.aliases ?? [] })),
  );

  // 갈래 2 — 거절 명부(스펙 §6): 같은 slug의 rejected 카드 존재 = 명부(별도 테이블 없음).
  // **isNew=true 거절만** 명부다(리뷰 minor 1) — 두 거절의 의미가 다르다: isNew=true 거절은
  // "이 벤치마크는 실체가 없다"(slug 전체에 대한 판정), isNew=false 거절은 "이 논문은 이 벤치마크를
  // 안 쓴다"(링크 부정 — 논문 하나에 대한 판정)라 다른 논문의 정당한 신규 제안을 막을 근거가 못 된다.
  // 어휘 우선 갈래가 현실 경로 대부분을 가리지만, 행이 alias 승계 없이 어휘를 떠난 예외 상태에서
  // 링크 거절이 명부 행세를 하면 호출 없는 자동 오거절이 된다.
  const rejectedRows = await db
    .select({ payload: classifyInbox.payload })
    .from(classifyInbox)
    .where(and(eq(classifyInbox.kind, "note_benchmark_link"), eq(classifyInbox.status, "rejected")));
  const roster = new Set(
    rejectedRows
      .map((r) => r.payload as { slug?: unknown; isNew?: unknown } | null)
      .filter((p): p is { slug: string; isNew: true } => p != null && p.isNew === true && typeof p.slug === "string" && p.slug !== "")
      .map((p) => p.slug),
  );

  const autoApprove: BenchmarkTarget[] = [];
  const autoReject: BenchmarkTarget[] = [];
  const verifyAll: BenchmarkTarget[] = [];
  groups.forEach((g, i) => {
    const r = resolved[i];
    if (r.isNew === false) {
      const hit = activeBySlug.get(r.slug);
      // resolveNewBenchmarks가 돌려준 slug는 active 목록에서 나온 것이라 항상 조회된다 — 방어만.
      if (hit) {
        autoApprove.push({ ...g, matchedBenchmark: { id: hit.id, slug: hit.slug, name: hit.name } });
        return;
      }
    }
    if (roster.has(g.slug)) {
      autoReject.push(g);
      return;
    }
    verifyAll.push(g);
  });

  // limit은 verify(LLM 예산)만 자른다 — 음수·0은 빈손(verifyLimitPerRun 기본 0의 자연 착지).
  return { autoApprove, autoReject, verify: verifyAll.slice(0, Math.max(0, limit)) };
}
