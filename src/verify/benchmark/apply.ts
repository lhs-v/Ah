/**
 * 벤치마크 검증기 — 인입 apply(검증 라인 스펙 §4 인입·HTTP 실측 — V-Task 4). `Verifier.apply`의
 * 구현체 재료: verdict 4갈래(public 신규/fold·origin_paper·not_found)와 선별 auto 2버킷의 **모든
 * 쓰기**를 slug(대상)당 **한 트랜잭션**으로 착지시킨다 — 실패는 전체 롤백 → 카드 pending 유지 →
 * 다음 회차 재선정(verifier.ts 계약: 수렴은 카드 상태 전이가 담보).
 *
 * 외부 의존은 httpCheck 하나(주입 — 계약 시그니처에 안 실린다는 verifier.ts 문장의 그 주입). 실전
 * 조립(GET·리다이렉트 추적·8초 타임아웃·2xx/3xx만 true·오류는 false — 던지지 않는 계약)은
 * run-verify(V-Task 5)의 몫이고, 테스트는 스텁을 꽂는다. **HTTP 실측은 트랜잭션 밖(앞)에서 끝낸다**
 * — URL당 최대 8초의 네트워크 왕복을 트랜잭션 안에 두면 잠금 창이 그만큼 늘어난다(단일 러너라
 * 치명은 아니지만 이유 없는 비용이고, 실측은 순수 판독이라 롤백할 것도 없다).
 *
 * 같은 회차 순차 처리 전제(스펙 §4): 생성이 즉시 다음 대상의 어휘에 실리는 것은 run-verify가
 * buildPrompt를 호출 직전에 부르는 것으로 담보한다 — 여기는 한 대상만 안다.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { benchmarks, classifyInbox, paperBenchmarks, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { labelFromSlug } from "@/notes/label-from-slug";
import type { PassDBenchmarkLink } from "@/notes/types";
import type { BenchmarkVerdict } from "./parse";
import type { BenchmarkCard, BenchmarkTarget } from "./select";

export type BenchmarkApplyDeps = {
  /** URL 생사 실측 — true=2xx/3xx(리다이렉트 추적 후). **던지지 않는 계약**: 타임아웃·네트워크 오류는
   *  false다(스펙 §4 "실패한 항목만 버린다" — 실측 오류가 대상 전체를 죽이면 안 된다). */
  httpCheck: (url: string) => Promise<boolean>;
};

/** 인입 갈래 — run-verify(V-Task 5)가 요약 키로 옮기는 이름(플랜 V-Task 5 Step 1의 키 집합이 정본:
 *  created→vCreated · folded→vFolded · originPaper→vOriginPaper · rejected→vRejected ·
 *  autoApproved→vAutoApproved · failed→failedV. **예외 1곳: autoRejected→vListRejected** — 요약·로그
 *  어휘는 "명부"(passVDoneLine의 "명부 f" — 거절 명부 적중)이고, 내부 outcome은 선별 버킷 이름
 *  (autoReject)과 짝을 맞춘다). */
export type BenchmarkApplyOutcome =
  | "created" | "folded" | "originPaper" | "rejected" | "autoApproved" | "autoRejected" | "failed";

export type BenchmarkApplyResult = {
  outcome: BenchmarkApplyOutcome;
  /** 착지 slug — created·originPaper는 최종 생성 slug(충돌 사다리 반영), folded는 접힌 대상의 slug,
   *  나머지는 원 slug. 로그·접힘 눈검수 목록(스펙 §9)의 재료. */
  slug: string;
  /** 실제 전이된 카드 수(pending→approved/rejected). 선별 뒤 사람이 먼저 처리한 카드는 안 세고
   *  안 만진다(수동 경로 우선 — 스펙 §6 "수동 경로는 언제나 검증기를 우회할 수 있다"). failed=0. */
  cards: number;
  /** benchmarks.links에 저장된 항목 수(fold·거절 계열은 0 — links를 안 만진다). */
  links: number;
  /** HTTP 실측에서 버린 항목 수 — 죽은 링크·환각 URL 관측(스펙 §9 links kind 분포의 반대편 지표). */
  droppedLinks: number;
  /** hfId 선점으로 그 필드만 포기했는가 — "hfId 충돌로 포기" grep 재료(스펙 §9). */
  hfIdConflict: boolean;
  /** failed 전용 — 왜 착지하지 못했는지(run-verify 로그 재료). */
  failReason?: string;
};

/** 카드 quotes → 링크 quotes 값. 빈 배열은 null(approve-suggestion quotesOf 동형 — []를 저장하면
 *  coalesce가 non-null로 보아 이후 재충전(Pass B 재실행·재승인)을 막는다). */
function quotesOf(card: BenchmarkCard): string[] | null {
  return card.quotes.length > 0 ? card.quotes : null;
}

/**
 * 카드 전부 승인 + paper_benchmarks upsert. 검증기 자동 승인 링크의 source는 **note_auto**(스펙 §4)
 * — "사람 손을 안 탄 링크"의 기존 어휘 그대로(schema paper_benchmarks.source 주석 — Pass B 자동
 * 적용과 같은 값이라 재수확 보존 규칙도 그대로 상속). upsert는 quotes만 coalesce·기존 행 source
 * 불변(approveNoteBenchmarkLink 동형 — 사람 확인을 거친 값을 자동 경로가 못 덮는다).
 */
async function approveCardsTo(
  tx: Db,
  cards: BenchmarkCard[],
  bench: { id: string; slug: string; name: string },
): Promise<number> {
  if (cards.length === 0) return 0;
  // **전이(가드 UPDATE)가 먼저다** — returning이 "지금 실제로 전이된 pending 카드"의 명부이고, 링크
  // upsert는 그 명부의 논문에만 건다(V-Task 4 리뷰 확정 1). 선별~인입 창(순차 처리라 뒤 대상은
  // 시간급)에서 사람이 인박스에서 먼저 거절한 카드가 있을 수 있는데, INSERT를 먼저(카드 전량으로)
  // 하면 pending 가드가 링크를 안 닫아 거절된 카드의 논문에도 note_auto 링크가 남는다 — 수동 경로
  // 우회 보장(스펙 §6)의 정면 위반이고 자동 청소 경로도 없다.
  // payload는 jsonb `||` 병합으로 approvedAs만 얹는다(감사 기록 — approve-suggestion의 approvedAs
  // 관례를, 행 재독 없이 원 payload(isNew 등) 보존으로).
  const patch = JSON.stringify({ approvedAs: { slug: bench.slug, name: bench.name } });
  const moved = await tx
    .update(classifyInbox)
    .set({ status: "approved", payload: sql`${classifyInbox.payload} || ${patch}::jsonb` })
    .where(and(inArray(classifyInbox.id, cards.map((c) => c.inboxId)), eq(classifyInbox.status, "pending")))
    .returning({ id: classifyInbox.id });
  if (moved.length === 0) return 0; // 전부 사람이 먼저 처리 — 링크도 안 건다
  const movedIds = new Set(moved.map((m) => m.id));

  // 같은 논문의 중복 카드(quotes 차이로 적립 해시가 갈린 재적립)는 링크 1행으로 접는다 — 한 INSERT에
  // 같은 (paperId, benchmarkId)가 두 번 실리면 Postgres가 "cannot affect row a second time"으로
  // 던진다. 대표는 **비어 있지 않은 quotes를 가진 첫 카드**(없으면 첫 카드 — cards는 created_at asc라
  // "첫"이 결정론)다: 링크 quotes 도입 전 구형 카드(quotes 없음)가 앞서 있으면 무조건 첫 카드 규칙이
  // 뒤 카드의 실제 quotes를 유실시킨다(리뷰 minor 2).
  const byPaper = new Map<string, BenchmarkCard>();
  for (const c of cards) {
    if (!movedIds.has(c.inboxId)) continue;
    const cur = byPaper.get(c.paperId);
    if (cur == null || (cur.quotes.length === 0 && c.quotes.length > 0)) byPaper.set(c.paperId, c);
  }
  await tx
    .insert(paperBenchmarks)
    .values([...byPaper.values()].map((c) => ({
      paperId: c.paperId,
      benchmarkId: bench.id,
      source: "note_auto" as const,
      quotes: quotesOf(c),
    })))
    .onConflictDoUpdate({
      target: [paperBenchmarks.paperId, paperBenchmarks.benchmarkId],
      set: { quotes: sql`coalesce(${paperBenchmarks.quotes}, excluded.quotes)` },
    });
  return moved.length;
}

/** 카드 전부 거절 + payload에 사유 병기(rejectSuggestion 관례 — rejectReason 키·trim·300자 상한).
 *  isNew는 병합이라 보존된다 → 이 거절 카드들이 다음 회차 선별의 거절 명부가 된다(스펙 §6 순환). */
async function rejectCards(tx: Db, cards: BenchmarkCard[], reason: string): Promise<number> {
  if (cards.length === 0) return 0;
  const patch = JSON.stringify({ rejectReason: reason.trim().slice(0, 300) });
  const moved = await tx
    .update(classifyInbox)
    .set({ status: "rejected", payload: sql`${classifyInbox.payload} || ${patch}::jsonb` })
    .where(and(inArray(classifyInbox.id, cards.map((c) => c.inboxId)), eq(classifyInbox.status, "pending")))
    .returning({ id: classifyInbox.id });
  return moved.length;
}

/** 저장 전 HTTP 실측(스펙 §4) — 실패 **항목만** 버린다(전체 판정은 실측의 대상이 아니다). 순차인
 *  이유: 대상당 링크는 한 자릿수라 병렬의 이득이 없고, 순서 보존(파서 산출 순서 = 저장 순서)이 공짜다. */
async function measureLinks(
  links: readonly PassDBenchmarkLink[],
  httpCheck: BenchmarkApplyDeps["httpCheck"],
): Promise<{ alive: PassDBenchmarkLink[]; dropped: number }> {
  const alive: PassDBenchmarkLink[] = [];
  let dropped = 0;
  for (const l of links) {
    if (await httpCheck(l.url)) alive.push(l);
    else dropped++;
  }
  return { alive, dropped };
}

export async function applyBenchmarkVerdict(
  db: Db,
  target: BenchmarkTarget,
  verdict: BenchmarkVerdict,
  deps: BenchmarkApplyDeps,
): Promise<BenchmarkApplyResult> {
  const base = { slug: target.slug, cards: 0, links: 0, droppedLinks: 0, hfIdConflict: false };

  // ── not_found: 거절만(생성·links 없음). 사유 병기된 거절 카드가 곧 명부다(스펙 §6).
  if (verdict.verdict === "not_found") {
    const cards = await db.transaction((tx) => rejectCards(tx, target.cards, verdict.reason));
    return { ...base, outcome: "rejected", cards };
  }

  // ── public + foldInto: 신규 행 없이 접기(스펙 §4 — 대상 aliases에 원 slug 추가 + 카드 승인).
  // links·hfId는 안 만지므로(fold 갈래에 없다 — 대상 행의 값은 Pass D·기존 검증의 소산) HTTP 실측도
  // 없다: 저장하지 않을 URL에 실 GET을 쓰지 않는다. origin_paper + foldInto(스펙 미정의 코너)는
  // 여기로 오지 않고 생성 갈래로 간다 — "확신이 없으면 접지 말고 신규"(스펙 §4 보수성)와 같은 방향
  // 이고, 파편은 병합으로 수습 가능하다.
  if (verdict.verdict === "public" && verdict.foldInto != null) {
    const foldInto = verdict.foldInto;
    return db.transaction(async (tx): Promise<BenchmarkApplyResult> => {
      const [into] = await tx
        .select({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name, aliases: benchmarks.aliases })
        .from(benchmarks)
        .where(and(eq(benchmarks.slug, foldInto), eq(benchmarks.status, "active")))
        .limit(1);
      if (!into) {
        // 파서가 화이트리스트(프롬프트 어휘)로 걸렀으니 순차 회차에선 사실상 불가 — 그래도 없는 대상에
        // 접으면 조용한 유실이라 실패 착지한다(카드 pending 유지 → failedV·다음 회차 재선정).
        return { ...base, outcome: "failed", failReason: `fold 대상이 어휘에 없음: ${foldInto}` };
      }
      // aliases에 원 slug 흡수(중복 제거·자기 slug 제외 — 자기 이름이 자기 alias인 행은 소음).
      if (into.slug !== target.slug && !into.aliases.includes(target.slug)) {
        await tx.update(benchmarks).set({ aliases: [...into.aliases, target.slug] }).where(eq(benchmarks.id, into.id));
      }
      const cards = await approveCardsTo(tx, target.cards, into);
      return { ...base, outcome: "folded", slug: into.slug, cards };
    });
  }

  // ── 생성 갈래(public 신규·origin_paper) — 저장할 links를 트랜잭션 앞에서 확정한다(HTTP 실측 포함).
  let links: PassDBenchmarkLink[] | null = null;
  let droppedLinks = 0;
  if (verdict.verdict === "origin_paper") {
    // 결정론 paper 링크(스펙 §4): 출처 논문의 arXiv abs URL. "출처 논문"은 **최초 제안 카드의 논문**
    // (cards[0] — created_at asc 정렬 계약)이다: 자기 벤치마크를 만든 논문이 곧 첫 제안자라는 가정의
    // 결정론 버전이고, 여러 논문이 제안했어도 순서가 고정이라 재실행이 같은 답을 낸다.
    const [origin] = await db
      .select({ arxivId: papers.arxivId })
      .from(papers)
      .where(eq(papers.id, target.cards[0].paperId))
      .limit(1);
    if (origin?.arxivId != null && origin.arxivId !== "") {
      // 결정론 링크는 실측 **면제** — DB 서지에서 조립한 자명한 로컬 사실이라(환각 URL 위험이 없다)
      // 실측이 주는 것이 없고, 일시 장애로 유일한 paper 링크를 잃는 위험만 있다. LLM links는 병합
      // 전에 결정론과 같은 URL을 먼저 접고(접힐 항목에 실 GET 낭비 금지) 남은 것만 실측한다.
      const anchor: PassDBenchmarkLink = {
        kind: "paper",
        url: `https://arxiv.org/abs/${origin.arxivId}`,
        reason: "이 벤치마크를 도입한 원 논문",
      };
      const measured = await measureLinks((verdict.links ?? []).filter((l) => l.url !== anchor.url), deps.httpCheck);
      droppedLinks = measured.dropped;
      links = [anchor, ...measured.alive];
    } else {
      // arXiv 없으면 links는 null로 두고 생성만(스펙 §4 — 추측 URL 금지가 우선: origin_paper 판정은
      // "공개 실체를 못 찾았다"는 뜻이라 LLM links도 싣지 않고, 안 실을 URL이니 실측도 없다).
      // 이후 재탐색 기회는 Pass D의 isNull 가드가 준다(스펙 §5 역할 분담).
      links = null;
    }
  } else {
    // public 신규 — 파서가 links 빈손을 모순으로 걸렀으니(parse.ts) 여기 links는 1+다. 실측에서 전부
    // 죽어도 **전체 판정은 유지**(스펙 §4): 생성·카드 승인은 하되 links만 null이다 — [] 저장 금지
    // (schema links 주석: []는 Pass D "비어 있을 때만" 가드를 영구히 닫는다).
    const measured = await measureLinks(verdict.links ?? [], deps.httpCheck);
    droppedLinks = measured.dropped;
    links = measured.alive.length > 0 ? measured.alive : null;
  }

  // hfId 실측(V-Task 4 리뷰 minor 4 — 스펙 §4 실측 범위의 의식적 확장): hfId는 화면 링크 카드가
  // 아니지만 **정경 식별자 앵커(unique)**라, 죽은·환각 값이 슬롯을 점유하면 이후 진짜 벤치마크가
  // 왔을 때 unique 사전 확인이 **진짜 쪽을** 포기시키는 역전이 생긴다. HF dataset id는 URL을
  // 결정론으로 조립할 수 있으므로 links와 같은 실측을 태우고, 실패하면 그 필드만 포기한다
  // (hfIdConflict와 같은 정신 — null로 남으면 Pass D isNull 가드가 다음 기회를 준다, 스펙 §5).
  let hfId = verdict.hfId;
  if (hfId != null && !(await deps.httpCheck(`https://huggingface.co/datasets/${hfId}`))) hfId = null;

  return db.transaction(async (tx): Promise<BenchmarkApplyResult> => {
    // slug 충돌 사다리(T3 리뷰 인계 — 파서는 **형식만** 보장, DB 충돌 판정은 apply의 몫):
    //   1단 — 교정 slug로 생성. 기존 행(상태 불문 — unique 제약은 merged 행도 점유한다)과 충돌하면
    //   2단 — 원 slug로 생성한다(스펙 §4 "기존 unique와 충돌하면 원 slug 유지"). 충돌을 접기로
    //         승격하지 않는 이유: 접기는 강한 근거의 LLM 판정(스펙 §4 보수성)이지 slug 우연 일치가
    //         아니다 — 오접은 병합 해제가 어렵고 파편은 병합으로 수습된다.
    //   3단 — 원 slug마저 충돌하면(선별 어휘는 active만이라 merged 행과 여기서 처음 만난다) 그 대상만
    //         실패 착지: 생성·전이 없이 반환값에 실패 표시(카드 pending 유지 → failedV 집계, 인박스
    //         수동 탈출구는 그대로). merged 위로 카드를 승인하면 dead pointer를 되살리는 것이다
    //         (approveNoteBenchmarkLink "merged 위 안 덮음" 정신).
    // 사전 확인 없이 insert하면 unique 위반 → 전체 롤백 → **매 회차 재선정·재호출**의 예산 누수가
    // 된다(이 사다리가 이 파일에 있는 이유). 확인-쓰기 경쟁 창은 단일 러너라 실질 0(ingest-pass-d
    // hfId 사전 확인의 같은 논증).
    const taken = async (s: string) =>
      (await tx.select({ id: benchmarks.id }).from(benchmarks).where(eq(benchmarks.slug, s)).limit(1)).length > 0;
    let finalSlug = verdict.slug;
    if (await taken(finalSlug)) {
      if (finalSlug === target.slug || (await taken(target.slug))) {
        return { ...base, outcome: "failed", droppedLinks, failReason: `slug 점유(원 slug까지): ${target.slug}` };
      }
      finalSlug = target.slug;
    }

    // hfId unique 사전 확인(실측 생존값 대상) — 선점 시 **그 필드만** 포기하고 나머지는 커밋
    // (ingest-pass-d 동형: 위반이 트랜잭션 전체를 되돌리면 매 회차 같은 충돌로 재시도하는 무한 루프).
    let hfIdConflict = false;
    if (hfId != null) {
      const dupe = await tx.select({ id: benchmarks.id }).from(benchmarks).where(eq(benchmarks.hfId, hfId)).limit(1);
      if (dupe.length > 0) {
        hfId = null;
        hfIdConflict = true;
      }
    }

    // aliases: 원 slug 포함(스펙 §4 — 다음 회차 선별 갈래 1이 이 slug의 재제안을 어휘로 흡수한다)
    // + verdict 표기 변형. 중복 제거·자기 slug 제외(사다리 2단에서 원 slug=행 slug가 되면 자연 발생).
    const aliases = [...new Set([target.slug, ...verdict.aliases])].filter((a) => a !== finalSlug);

    const [bench] = await tx
      .insert(benchmarks)
      .values({
        name: verdict.name ?? labelFromSlug(finalSlug), // null이면 표시명 폴백(approve-suggestion 관례)
        slug: finalSlug,
        origin: "promoted",
        status: "active",
        aliases,
        links,
        hfId,
      })
      .returning({ id: benchmarks.id, slug: benchmarks.slug, name: benchmarks.name });
    const cards = await approveCardsTo(tx, target.cards, bench);

    return {
      outcome: verdict.verdict === "origin_paper" ? "originPaper" : "created",
      slug: finalSlug,
      cards,
      links: links?.length ?? 0,
      droppedLinks,
      hfIdConflict,
    };
  });
}

/** autoApprove 버킷 인입(선별 갈래 1 — 어휘 일치·호출 0): select가 매칭해 실어 온 기존 벤치마크
 *  (T.matchedBenchmark)로 **재조회 없이** 카드 전부 승인 + 링크 upsert. */
export async function applyBenchmarkAutoApprove(db: Db, target: BenchmarkTarget): Promise<BenchmarkApplyResult> {
  const matched = target.matchedBenchmark;
  if (matched == null) {
    // 버킷 오배선은 프로그래밍 오류 — 조용히 넘기면 카드가 영영 pending이므로 던져서 failedV로 표면화.
    throw new Error(`autoApprove 대상에 matchedBenchmark 없음: ${target.slug}`);
  }
  const cards = await db.transaction((tx) => approveCardsTo(tx, target.cards, matched));
  return { outcome: "autoApproved", slug: matched.slug, cards, links: 0, droppedLinks: 0, hfIdConflict: false };
}

/** autoReject 버킷 인입(선별 갈래 2 — 거절 명부·호출 0): 같은 slug의 기존 isNew 거절 판정이 이 카드들의
 *  판정을 대신한다(스펙 §6 — 거절 카드가 곧 명부). 사유를 병기해 인박스에서 이유가 보이게 한다. */
export async function applyBenchmarkAutoReject(db: Db, target: BenchmarkTarget): Promise<BenchmarkApplyResult> {
  const cards = await db.transaction((tx) =>
    rejectCards(tx, target.cards, "거절 명부 일치 — 같은 slug의 기존 거절 판정을 따름(검증 라인 §6)"),
  );
  return { outcome: "autoRejected", slug: target.slug, cards, links: 0, droppedLinks: 0, hfIdConflict: false };
}
