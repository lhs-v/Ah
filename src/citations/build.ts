import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { papers, paperReferences, citations, citationMentions, paperAuthors, authors } from "@/db/schema";
import type { Db } from "@/db/client";
import { monthValue } from "@/graph/query2";
import { locateReferences, buildSectionMap, normalizeFingerprint } from "./structure";
import { detectCitation, fingerprintIndexMap, type CorpusPaperKey } from "./detect";
import { collectMentions, entryExcerpt, type Mention } from "./markers";
import { surnameFromName, entryLeadSurname } from "./surname";
import { profileCiting, buildMarkersFor } from "./mention-strategy";
import { decideTier, computeTriangleImplied } from "./tier";
import { yearOf } from "@/lib/year";

export type BuildReport = {
  auto: number;
  pending: number;
  skippedSameMonth: number;
  s2Only: number;
  removedStale: number;
  // §8 G2 전후 diff — 룰 변경의 파급을 rebuild가 스스로 보고한다(과탐 정규식의 조용한 오염 방지).
  tierChanged: number; // 기존 행 대비 tier가 바뀐 쌍
  gradeChanged: number; // 기존 행 대비 grade가 바뀐 쌍
  zeroMentionPairs: number; // 로컬 근거 쌍 중 멘션 0 (61.1% 실측의 추적 지표)
  // §8 형식 미인식 감지기 — 표기 스타일은 citing의 속성: 로컬 쌍 5+인데 전 쌍 멘션 0이면 미인식.
  unrecognizedStyle: string[];
};

// 성 도출은 surname.ts로 이사(2026-09-24 마커 후속 ①) — 소비처 호환 재수출.
export { surnameFromName } from "./surname";

const emptyReport = (): BuildReport => ({
  auto: 0, pending: 0, skippedSameMonth: 0, s2Only: 0, removedStale: 0,
  tierChanged: 0, gradeChanged: 0, zeroMentionPairs: 0, unrecognizedStyle: [],
});

type MetaRow = { id: string; title: string | null; arxivId: string | null; s2Id: string | null; pub: string | null };
type CitingRow = { id: string; fullText: string | null };

/** 코퍼스 전체로 한 번 만드는 전처리 — 코퍼스·증분 두 진입점이 공유한다(+1 연도 창 차단 색인·S2 신호 맵은
 * 코퍼스 전체가 있어야 맞아서, 증분도 전처리만은 전량으로 만든다). */
type BuildContext = {
  rows: MetaRow[];
  keys: CorpusPaperKey[];
  tOf: Map<string, number | null>;
  surnameYearSet: Set<string>;
  s2Signal: Map<string, { intents: string[]; influential: boolean }>;
};

// 1패스 산출: 신원 확정(로컬 탐지 ∪ S2 매칭) + 멘션
type Found = {
  citing: string; cited: string; origin: "local" | "s2" | "both"; certainty: "certain" | "probable";
  matchKey: string; mentions: Mention[]; excerpt?: string;
  // 3층 퍼지 매칭 근거(07-18 경로 A 대조 UI) — 성·연도·제목 토큰 비율을 승인 화면에 그대로.
  matchEvidence?: { surname: string; year: number; titleTokensHit: number; titleTokensTotal: number };
};

/** 코퍼스 전 쌍 인용 재구축 (§2.8). LLM 0콜·S2 0콜(신호는 저장분 사용).
 * idempotent: approved/rejected는 신원 불변(사용자 판정 존중), auto/pending은 신호·티어 갱신. */
export async function buildCitationsForCorpus(db: Db): Promise<BuildReport> {
  const startedAt = new Date(); // rows를 읽기 전 — 이 뒤에 생긴 행은 이번 1패스가 못 본 것이다(applyFound 스테일 가드)
  const rows = await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, s2Id: papers.s2Id, pub: papers.publicationDate, fullText: papers.fullText })
    .from(papers);
  const report = emptyReport();
  const ctx = await loadContext(db, rows);
  const found = rows.flatMap((citing) => buildPairsForCiting(ctx, citing, ctx.keys, report));
  await applyFound(db, ctx, found, report, { scopePaperId: null, startedAt });
  return report;
}

/** 한 논문 증분 인용 계산(인입 체인 graph 단계). 계약: 코퍼스 빌더(buildCitationsForCorpus)와 같은 결과를
 * **그 논문이 낀 쌍에 한해** 낸다 — 단서: 직전 재구축 뒤 다른 쌍이 그대로일 때 · 보존 행(승인·거절 중 재탐지 안 된 것,
 * llmJudged는 재탐지 여부와 무관 — 보존 분기 진입을 needsLlm이 가르므로)은 제외 · 그 밖에서 삼각형은 needsLlm에만
 * 작용하므로(tier.ts decideTier) 그 차이가 나도 tier·grade는 같다.
 * (a) 그 논문 × 코퍼스 전 키, (b) 다른 모든 논문 × 그 논문 키. 탐지·멘션·티어·
 * 판정 존중·스테일 규칙은 같은 함수(buildPairsForCiting·applyFound)를 타고, 스테일 정리는 그 논문이 낀 쌍에만
 * 적용한다(다른 쌍은 쓰지도 지우지도 않는다). 삼각형(triangleImplied)은 이번 쌍 ∪ 기존 citations 행(그 논문이
 * 안 낀 쌍)으로 잰다 — 다른 쌍을 다시 탐지하지 않으므로 직전 재구축 결과가 그 자리를 대신한다. 이 논문이 들어와
 * 바뀔 수 있는 남의 쌍의 삼각형·s2 재수확으로 바뀐 참고문헌·탐지 규칙 변경은 전체 재구축(rebuild 잡)이 받는다.
 * 보고서 지표(zeroMentionPairs·unrecognizedStyle 등)는 그 논문 분만 센다. 논문이 없으면(삭제 경합) 빈 보고서. */
export async function buildCitationsForPaper(db: Db, paperId: string): Promise<BuildReport> {
  const report = emptyReport();
  const startedAt = new Date(); // 코퍼스 빌더와 같은 스테일 가드(동시에 도는 다른 논문의 인입이 만든 쌍 보호)
  const rows = await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, s2Id: papers.s2Id, pub: papers.publicationDate })
    .from(papers);
  if (!rows.some((r) => r.id === paperId)) return report;
  const ctx = await loadContext(db, rows);
  const selfKey = ctx.keys.find((k) => k.id === paperId)!;
  // (b)의 인용자 후보는 시간 게이트를 통과할 수 있는 논문만(tC ≥ tN — 동월은 skippedSameMonth 집계용).
  // 나머지는 buildPairsForCiting 안 게이트에서 어차피 0쌍이라, 본문 로드·전처리만 아낀다(결과 불변).
  const tN = ctx.tOf.get(paperId);
  const others = tN == null ? [] : rows.filter((r) => {
    if (r.id === paperId) return false;
    const tC = ctx.tOf.get(r.id);
    return tC != null && tC >= tN;
  }).map((r) => r.id);
  const texts = await db
    .select({ id: papers.id, fullText: papers.fullText })
    .from(papers)
    .where(inArray(papers.id, [paperId, ...others]));
  const self = texts.find((t) => t.id === paperId);
  if (!self) return report; // 두 조회 사이 삭제 경합
  const found = [
    ...buildPairsForCiting(ctx, self, ctx.keys, report),
    ...texts.filter((t) => t.id !== paperId).flatMap((citing) => buildPairsForCiting(ctx, citing, [selfKey], report)),
  ];
  await applyFound(db, ctx, found, report, { scopePaperId: paperId, startedAt });
  return report;
}

export type PendingExcerptChange = {
  citingId: string; citedId: string; citingTitle: string | null; citedTitle: string | null;
  before: string | null; after: string;
  /** 지금 행의 LLM 인용 확인 판정(없으면 null) — 발췌가 바뀌면 지워져(carryIdentityLlmSql) 검증기가 다시 본다. 사람이 뒤집은 표지는 남는다. */
  llmVerdict: string | null;
};
export type PendingExcerptReport = {
  apply: boolean;
  /** 대기(pending) 쌍 수. */
  pending: number;
  /** 발췌가 바뀌는 쌍(apply면 쓰려고 한 쌍). */
  changed: PendingExcerptChange[];
  /** 발췌가 그대로인 쌍. */
  same: number;
  /** 1패스가 그 쌍을 더는 로컬 probable로 내지 않는다(본문·키가 바뀌었다 — 다음 재구축이 정리한다). 건드리지 않는다. */
  notProbable: number;
  /** apply일 때 실제로 바뀐 행 수(가드 — 그 사이 판정됐거나 발췌가 바뀐 행은 쓰지 않는다). */
  written: number;
};

/**
 * 대기(pending) 쌍의 발췌만 다시 만든다(2026-11-24 — 발췌 규칙을 고친 뒤 한 번 · scripts/refresh-pending-excerpts.ts). 발췌는 재구축 1패스와
 * **같은 함수**(loadContext → buildPairsForCiting — 그 쌍의 피인용 키 하나로)가 만들고, 쓰기는 signals.excerpt 한 칸 + LLM 인용 확인 기록 잇기
 * 규칙(carryIdentityLlmSql — 발췌가 바뀌면 identityLlm을 지운다 · 사람이 뒤집은 표지 overruled는 남긴다)뿐이다. 멘션·tier·다른 상태의 행은
 * 건드리지 않는다(전체는 rebuild 잡의 몫 — 그 회차도 같은 발췌를 낸다). 쓰기 가드: status = 'pending' ∧ 발췌가 읽은 값 그대로(그 사이
 * 사람이 판정했거나 재구축이 먼저 바꿨으면 0행). apply가 아니면 쓰기 0.
 */
export async function refreshPendingExcerpts(db: Db, opts: { apply?: boolean } = {}): Promise<PendingExcerptReport> {
  const apply = opts.apply === true;
  const pending = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, signals: citations.signals })
    .from(citations)
    .where(eq(citations.status, "pending"));
  const report: PendingExcerptReport = { apply, pending: pending.length, changed: [], same: 0, notProbable: 0, written: 0 };
  if (pending.length === 0) return report;
  const rows = await db
    .select({ id: papers.id, title: papers.title, arxivId: papers.arxivId, s2Id: papers.s2Id, pub: papers.publicationDate })
    .from(papers);
  const ctx = await loadContext(db, rows);
  const keyOf = new Map(ctx.keys.map((k) => [k.id, k] as const));
  const titleOf = new Map(rows.map((r) => [r.id, r.title] as const));
  const citingIds = [...new Set(pending.map((p) => p.citingId))];
  const texts = await db.select({ id: papers.id, fullText: papers.fullText }).from(papers).where(inArray(papers.id, citingIds));
  const textOf = new Map(texts.map((t) => [t.id, t] as const));
  for (const p of pending) {
    const citing = textOf.get(p.citingId);
    const key = keyOf.get(p.citedId);
    const f = citing && key ? buildPairsForCiting(ctx, citing, [key], emptyReport())[0] : undefined;
    if (f == null || f.certainty !== "probable" || f.excerpt == null) { report.notProbable++; continue; }
    const sig = (p.signals ?? {}) as { excerpt?: unknown; identityLlm?: { verdict?: unknown } };
    const before = typeof sig.excerpt === "string" ? sig.excerpt : null;
    if (before === f.excerpt) { report.same++; continue; }
    report.changed.push({
      citingId: p.citingId, citedId: p.citedId, citingTitle: titleOf.get(p.citingId) ?? null, citedTitle: titleOf.get(p.citedId) ?? null,
      before, after: f.excerpt, llmVerdict: typeof sig.identityLlm?.verdict === "string" ? sig.identityLlm.verdict : null,
    });
    if (!apply) continue;
    const updated = await db.update(citations)
      .set({ signals: sql`(${citations.signals} - 'identityLlm') || jsonb_build_object('excerpt', ${f.excerpt}::text) || ${carryIdentityLlmSql(f.excerpt)}` })
      .where(and(
        eq(citations.citingId, p.citingId), eq(citations.citedId, p.citedId), eq(citations.status, "pending"),
        sql`coalesce(${citations.signals} ->> 'excerpt', '') = ${before ?? ""}::text`,
      ))
      .returning({ citingId: citations.citingId });
    report.written += updated.length;
  }
  return report;
}

async function loadContext(db: Db, rows: MetaRow[]): Promise<BuildContext> {
  // 1저자 성: paper_authors position=0 — 한 번에 로드
  const fa = await db
    .select({ paperId: paperAuthors.paperId, name: authors.name })
    .from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.position, 0));
  const surnameOf = new Map(fa.map((r) => [r.paperId, surnameFromName(r.name)] as const));

  const keys: CorpusPaperKey[] = rows.map((p) => ({
    id: p.id,
    title: p.title ?? "",
    arxivId: p.arxivId,
    firstAuthorSurname: surnameOf.get(p.id) ?? null,
    year: yearOf(p.pub),
  }));
  const tOf = new Map(rows.map((p) => [p.id, monthValue(p.pub)] as const));
  // +1 연도 창 차단용 색인: 같은 성의 y+1 논문이 코퍼스에 실존하면 그 키의 +1 창을 막는다
  // (GPT-1/GPT-2류 형제 오귀속 방지 — mention-strategy 플랜 §설계 1).
  const surnameYearSet = new Set(
    keys.filter((k) => k.firstAuthorSurname && k.year != null).map((k) => `${k.firstAuthorSurname}|${k.year}`),
  );

  // S2 references를 (citingId → citedPaperId) 매칭 맵으로 (신호 병합용)
  const refs = await db.select().from(paperReferences);
  const byS2 = new Map(rows.filter((p) => p.s2Id).map((p) => [p.s2Id!, p.id] as const));
  const byArxiv = new Map(rows.filter((p) => p.arxivId).map((p) => [p.arxivId!, p.id] as const));
  const s2Signal = new Map<string, { intents: string[]; influential: boolean }>();
  for (const r of refs) {
    const cited = (r.citedS2Id && byS2.get(r.citedS2Id)) || (r.citedArxivId && byArxiv.get(r.citedArxivId)) || null;
    if (!cited) continue;
    // W1-E24: 단수 intent 폴백 제거 — intents(배열)가 단일 원천(이행 완료).
    s2Signal.set(`${r.paperId}|${cited}`, { intents: r.intents ?? [], influential: r.isInfluential ?? false });
  }
  return { rows, keys, tOf, surnameYearSet, s2Signal };
}

/** 1패스: citing 한 편 × 주어진 keys — 신원 확정(로컬 탐지 ∪ S2 매칭) + 멘션 수집.
 * 코퍼스(keys 전부)·증분(그 논문 키 하나) 두 진입점이 같은 이 코드를 탄다. */
function buildPairsForCiting(ctx: BuildContext, citing: CitingRow, keys: CorpusPaperKey[], report: BuildReport): Found[] {
  const { tOf, surnameYearSet, s2Signal } = ctx;
  const found: Found[] = [];
  const t = citing.fullText ?? "";
  const refStart = t ? locateReferences(t) : null;
  const refsText = refStart != null ? t.slice(refStart) : "";
  const bodyText = refStart != null ? t.slice(0, refStart) : t;
  const map = buildSectionMap(bodyText);
  const profile = profileCiting(bodyText, refsText); // 스타일 프로파일 — citing당 1회(§8 R5)
  // refsFp 1회 선계산 주입 (인계 2 — detect가 3번째 인자 소비, 내심 반복 정규화 제거). 지문→raw 위치 표도 같이(2026-09-24 —
  // 제목 매칭의 raw 위치가 항목 발췌·선두 저자 토큰의 앵커다. 쌍마다 만들면 서지 길이 × 쌍 수).
  const refsFp = refsText ? normalizeFingerprint(refsText) : "";
  const refsMap = refsText ? fingerprintIndexMap(refsText) : [];
  const tC = tOf.get(citing.id);
  for (const key of keys) {
    // self-pair 불가 — key.id===citing.id 스킵 + 아래 시간 게이트가 차단, tier의 triangle이 이를 전제
    if (key.id === citing.id) continue;
    const tD = tOf.get(key.id);
    // 방향 원칙: 인용자(신) > 피인용(구). 동월·무날짜는 제외 (§2.1)
    if (tC == null || tD == null || tC <= tD) {
      if (tC != null && tD != null && tC === tD && refsText && detectCitation(key, refsText, refsFp, refsMap).hit) report.skippedSameMonth++;
      continue;
    }
    const local = refsText ? detectCitation(key, refsText, refsFp, refsMap) : ({ hit: false } as const);
    const s2 = s2Signal.has(`${citing.id}|${key.id}`);
    if (!local.hit && !s2) continue;
    // 멘션(§8 v2): v1의 배타 분기(번호 성공 시 저자-연도 도달 불가 — Cosmos 전멸) 폐지 —
    // 프로파일이 고른 후보 마커 집합의 합집합으로 수집한다.
    // s2-origin 쌍도 수집(TÜLU 실측: 로컬 전멸·s2 14쌍이 멘션 0으로 남던 사각) — 단
    // refs 분리 성공(refStart)일 때만: 미분리 본문은 서지 항목이 문장으로 새는 과탐 경로다.
    let mentions: Mention[] = [];
    if (bodyText && refStart != null && (local.hit || s2)) {
      // 항목의 선두 저자 토큰(2026-09-24 마커 후속 ①) — 이 논문이 본문에서 부르는 이름. DB 1저자 성과 다를 때만 후보가 는다.
      // **신원이 certain일 때만**: probable(퍼지·짧은 제목) 항목은 아직 그 논문이 아닐 수 있어, 거기서 뽑은 성("Yang (2024)")으로
      // 언급을 세면 오매칭 쌍이 가짜 언급 10개를 얻는다(Cosmos→SAM 실측). 사람이 승인하면 다음 재구축이 certain으로 읽는다.
      const entryAt = local.hit && local.certainty === "certain" ? local.at : undefined;
      const altSurname = entryAt != null ? entryLeadSurname(entryExcerpt(refsText, entryAt)) : null;
      const markers = buildMarkersFor(profile, refsText, {
        titleFp: normalizeFingerprint(key.title),
        surname: key.firstAuthorSurname,
        altSurname,
        year: key.year,
        blockPlusOne:
          key.firstAuthorSurname != null && key.year != null &&
          surnameYearSet.has(`${key.firstAuthorSurname}|${key.year + 1}`),
      });
      if (markers.length > 0) mentions = collectMentions(bodyText, map, markers, { maxRefNumber: profile.maxRefNumber });
    }
    // 제안 큐 증거(§2.2): detect가 준 매칭 성 위치(local.at) 기준 — 항목 경계 발췌(07-18 사용자:
    // 고정 창이 이웃 항목 [73]·[74]를 같이 보여줘 혼란). 번호 토큰 포함 절단은 entryExcerpt가 담당.
    let excerpt: string | undefined;
    if (local.hit && local.certainty === "probable" && refsText && local.at != null) {
      excerpt = entryExcerpt(refsText, local.at);
    }
    found.push({
      citing: citing.id, cited: key.id,
      origin: local.hit && s2 ? "both" : local.hit ? "local" : "s2",
      // 07-18 그룹 7(b): 로컬 퍼지라도 S2가 같은 쌍을 ID로 독립 해소했으면 신원은 교차 확인됨 —
      // certain 승격(사람 큐 불필요). S2-only는 원래 ID 기반 certain.
      certainty: local.hit ? (local.certainty === "probable" && s2 ? "certain" : local.certainty) : "certain",
      matchKey: local.hit ? local.key : "s2",
      mentions,
      excerpt,
      matchEvidence: local.hit && local.key === "fuzzy" ? local.evidence : undefined,
    });
    if (!local.hit && s2) report.s2Only++;
  }
  return found;
}

/**
 * pending 행을 다시 쓸 때 LLM 인용 확인 기록(signals.identityLlm — 2026-10-04 인박스 스펙 §7)을 잇는 규칙 한 벌. excerpt·matchEvidence
 * 보존과 같은 자리다. 발췌가 판정 때와 같으면 그대로 잇는다(판정·사유·시도 수). 발췌가 바뀌면 지운다 — 재료가 바뀌었으니 LLM이 다시
 * 본다. 단 사람이 LLM 판정을 뒤집은 표지(overruled)는 남긴다 — 사람이 이긴 쌍을 재료가 바뀌었다고 기계에 되돌려주지 않는다(보수적).
 * **스냅숏이 아니라 갱신 문장 안에서 지금 행 값**으로 잇는다(리뷰 8): 재구축이 스냅숏을 읽은 뒤 검증기가 판정·시도를 적었으면 그
 * 기록이 살아야 한다. 반환 SQL = upsert의 SET에서 새 signals 뒤에 `||`로 붙일 jsonb 조각(잇지 않으면 빈 객체). ON CONFLICT DO UPDATE의
 * SET에서 `citations.signals`는 기존 행이다.
 */
function carryIdentityLlmSql(nextExcerpt: unknown): SQL {
  const cur = sql`${citations.signals} -> 'identityLlm'`;
  const next = typeof nextExcerpt === "string" ? nextExcerpt : "";
  return sql`(case
    when ${cur} is null or jsonb_typeof(${cur}) <> 'object' then '{}'::jsonb
    when coalesce(${citations.signals} ->> 'excerpt', '') = ${next}::text then jsonb_build_object('identityLlm', ${cur})
    when (${cur} -> 'overruled') = 'true'::jsonb then '{"identityLlm": {"overruled": true}}'::jsonb
    else '{}'::jsonb end)`;
}

/**
 * approved 행을 다시 쓸 때 판정 기록 키 — prev(사용자 판정 직전 상태 — 되돌리기의 재료, src/citations/decide.ts)·identityLlm(LLM 인용 확인
 * 기록 — 스펙 §7)·decidedBy(판정 주체 — 되돌리기가 overruled를 세우고 인박스 scope=llm 목록이 LLM 판정을 고른다) — 를 **스냅숏이 아니라
 * 갱신 문장 안의 지금 행 값**으로 잇는다(carryIdentityLlmSql과 같은 이유 — 리뷰 8): 재구축이 스냅숏을 읽은 뒤 사람이 LLM 판정을 취소하고
 * 다시 승인했으면 스냅숏의 decidedBy "llm"·옛 prev가 되살아나면 안 된다. 행에 없던 키는 싣지 않는다(키별 case — jsonb_strip_nulls는
 * 안쪽 null까지 걷어 기록을 바꾼다). 반환 jsonb는 새 signals 뒤에 `||`로 붙인다.
 */
const CARRY_DECISION_SQL: SQL = sql.join(
  (["prev", "identityLlm", "decidedBy"] as const).map((k) =>
    sql`(case when ${citations.signals} -> ${k}::text is not null then jsonb_build_object(${k}::text, ${citations.signals} -> ${k}::text) else '{}'::jsonb end)`),
  sql` || `,
);

/** 2패스: 삼각형 → 티어 → upsert(사용자 판정 존중) → 스테일 정리. scopePaperId가 있으면(증분) 스테일은 그 논문이
 * 낀 쌍에만, 삼각형은 이번 쌍 ∪ 기존 행(그 논문이 안 낀 쌍)으로 — buildCitationsForPaper 머리주석의 계약.
 * startedAt = 1패스가 papers를 읽기 전 시각 — 그 뒤에 생긴 행은 스테일 후보가 아니다(아래 stale 주석). */
async function applyFound(
  db: Db, ctx: BuildContext, found: Found[], report: BuildReport,
  opts: { scopePaperId: string | null; startedAt: Date },
): Promise<void> {
  const { rows, s2Signal } = ctx;
  const { scopePaperId, startedAt } = opts;
  const inScope = (citingId: string, citedId: string) =>
    scopePaperId == null || citingId === scopePaperId || citedId === scopePaperId;

  // 2패스 준비: 기존 행 스냅숏 — 사용자 판정·llmJudged·G2 diff의 공통 기반.
  const existing = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId, status: citations.status, signals: citations.signals, tier: citations.tier, grade: citations.grade, createdAt: citations.createdAt })
    .from(citations);
  const prevOf = new Map<string, (typeof existing)[number]>(existing.map((e) => [`${e.citingId}|${e.citedId}`, e])); // §8 G2 diff 기반
  // 사용자 판정 분리(07-18 리뷰): rejected=영구 억제(완전 스킵), approved=신원만 불변 —
  // 멘션·tier는 파생 증거·신호라 재수집·재산정한다(§2.2 "신원 존중"은 판정 존중이지 증거 동결이 아님).
  const rejectedSet = new Set(existing.filter((e) => e.status === "rejected").map((e) => `${e.citingId}|${e.citedId}`));
  const approvedSet = new Set(existing.filter((e) => e.status === "approved").map((e) => `${e.citingId}|${e.citedId}`));
  // llmJudged 행: tier 보존 기준은 "컬럼" 값(07-18 리뷰 — signals.llmTier는 미적용(promoted) 판정일 수
  // 있어 폴백으로 쓰면 안 됨. 적용 여부는 needsLlm===false로 판별).
  type LlmPrev = { signals: Record<string, unknown>; status: "auto" | "pending"; columnTier: "load" | "nominal" };
  const llmJudgedRows = new Map<string, LlmPrev>();
  for (const e of existing) {
    if (e.status !== "auto" && e.status !== "pending") continue;
    const esig = e.signals as Record<string, unknown> | null;
    if (esig?.llmJudged !== true) continue;
    llmJudgedRows.set(`${e.citingId}|${e.citedId}`, {
      signals: esig,
      status: e.status as "auto" | "pending",
      columnTier: e.tier as "load" | "nominal",
    });
  }

  // §8 형식 미인식 감지기 + 멘션 0 집계 — 거절 쌍 제외(수렴 가능한 지표로, 07-18 리뷰).
  const titleOfRow = new Map(rows.map((p) => [p.id, p.title ?? "(무제)"] as const));
  const perCiting = new Map<string, { n: number; withMention: number }>();
  for (const f of found) {
    if (f.origin === "s2") continue; // 로컬 근거 쌍만 — 지표 정의 일관(§8 61.1% 실측과 동일 모수)
    if (rejectedSet.has(`${f.citing}|${f.cited}`)) continue;
    const st = perCiting.get(f.citing) ?? { n: 0, withMention: 0 };
    st.n++;
    if (f.mentions.length > 0) st.withMention++;
    else report.zeroMentionPairs++;
    perCiting.set(f.citing, st);
  }
  for (const [cid, st] of perCiting) {
    if (st.n >= 5 && st.withMention === 0) report.unrecognizedStyle.push(titleOfRow.get(cid) ?? cid);
  }

  // 2패스: 삼각형 → 티어 → upsert (사용자 판정 존중)
  // 증분이면 이번에 다시 탐지하지 않은 쌍(그 논문이 안 낀 쌍)은 기존 행이 대신한다 — 코퍼스 빌더의 found가
  // 거절 쌍도 담고 삼각형을 재는 것과 맞춰 상태를 가리지 않는다.
  const triPairs = found.map((f) => [f.citing, f.cited] as [string, string]);
  if (scopePaperId != null) {
    for (const e of existing) if (!inScope(e.citingId, e.citedId)) triPairs.push([e.citingId, e.citedId]);
  }
  const tri = computeTriangleImplied(triPairs);
  const foundSet = new Set(found.map((f) => `${f.citing}|${f.cited}`));
  // 스테일 = 지난번 auto/pending인데 이번 found에 없는 쌍(§2.8 재구축 시멘틱). approved/rejected는 제외(사용자 판정 존중).
  // llmJudged 행도 스테일에서 제외 — 재발견 안 돼도 구 judge 확정(2026-09-24 은퇴 전 이력)은 보존한다.
  // 증분은 그 논문이 낀 쌍만 판정했으니 그 밖의 행은 스테일 후보가 아니다.
  // 이번 빌드가 시작된 뒤에 생긴 행도 제외 — 인입 큐(Next 프로세스의 graph 단계)와 rebuild 잡(데몬)은 동시에 돌아,
  // 1패스가 papers를 읽은 뒤 들어온 논문의 증분 쌍은 이번 found에 있을 수 없다. 지우면 다음 재구축(하루 뒤)까지 사라진다.
  // (시각 비교가 맞는 근거: created_at은 tz 없는 컬럼이지만 접속 세션이 UTC로 고정돼 있다 — src/db/pg-options.ts.)
  const stale = existing.filter((e) => {
    if (!inScope(e.citingId, e.citedId)) return false;
    if (e.createdAt > startedAt) return false;
    if (e.status !== "auto" && e.status !== "pending") return false;
    if (foundSet.has(`${e.citingId}|${e.citedId}`)) return false;
    const sig = e.signals as Record<string, unknown> | null;
    if (sig?.llmJudged === true) return false; // llmJudged 확정 행은 스테일 제외
    return true;
  });

  // 전량 원자성 — 부분 커밋이 티어·멘션 어긋남을 만들지 않게(리포 tx 관례: edges·dedupe·decide)
  await db.transaction(async (tx) => {
    // 사용자 판정 경합 가드(07-18 리뷰 — 동시성 창): 스냅숏이 낡아도 DB 레벨에서
    // 자동 경로가 approved/rejected 행을 덮지 못한다(rebuild 중 병주하는 승인·거절 보호).
    const notUserDecided = sql`${citations.status} not in ('approved', 'rejected')`;
    const writeMentions = async (f: Found) => {
      await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, f.citing), eq(citationMentions.citedId, f.cited)));
      if (f.mentions.length > 0) {
        await tx.insert(citationMentions).values(f.mentions.map((m) => ({ citingId: f.citing, citedId: f.cited, ord: m.ord, sentence: m.sentence.slice(0, 2000), section: m.section })));
      }
    };
    const countDiff = (pk: string, tier: string, grade: number) => {
      const before = prevOf.get(pk);
      if (!before) return; // 신규 쌍은 diff 아님
      if (before.tier !== tier) report.tierChanged++;
      if (before.grade !== grade) report.gradeChanged++;
    };

    for (const f of found) {
      const pk = `${f.citing}|${f.cited}`;
      if (rejectedSet.has(pk)) continue; // 거절 영구 억제 (§2.2)
      const sig = s2Signal.get(pk);
      const sections = [...new Set(f.mentions.map((m) => m.section))];
      const tierIn = {
        influential: sig?.influential ?? false,
        intents: sig?.intents ?? [],
        mentionCount: f.mentions.length,
        sections,
        triangleImplied: tri.has(pk),
      };
      const t = decideTier(tierIn);

      if (approvedSet.has(pk)) {
        // 승인 = 신원 확정(status 불변). 성격(tier·grade)·증거(멘션)는 신호가 계속 결정하되,
        // 사용자 성격 확정(signals.userTier — 07-18 결정 2형)은 최상 판단(§6.5 ③): 신호보다 우선.
        const prevSig = (prevOf.get(pk)?.signals ?? {}) as Record<string, unknown>;
        const userTier = prevSig.userTier === "load" || prevSig.userTier === "nominal" ? (prevSig.userTier as "load" | "nominal") : null;
        const signals: Record<string, unknown> = { ...tierIn, matchKey: f.matchKey, needsLlm: false };
        if (userTier) signals.userTier = userTier;
        // 판정 이력 보존(구 judge — 2026-09-24 은퇴 뒤 바뀌지 않는 이력이라 스냅숏에서).
        for (const k of ["llmJudged", "llmTier", "llmConfidence"] as const) {
          if (prevSig[k] !== undefined) signals[k] = prevSig[k];
        }
        // 대조 재료(excerpt·matchEvidence)도 남긴다 — 판정을 되돌리면 신원 카드에 다시 서는데, 그때 "(발췌 없음)"이면 근거가 사라진다.
        // 판정 때 있던 칸만 잇는다(성격 확정으로 올라온 행에 새로 붙이지 않는다). 이번 탐지가 새 값을 냈으면 새 값, 아니면 그때의 값.
        if (prevSig.excerpt !== undefined) signals.excerpt = f.excerpt ?? prevSig.excerpt;
        if (prevSig.matchEvidence !== undefined) signals.matchEvidence = f.matchEvidence ?? prevSig.matchEvidence;
        await tx
          .update(citations)
          .set({ tier: userTier ?? t.tier, grade: t.grade, signals: sql`${JSON.stringify(signals)}::jsonb || ${CARRY_DECISION_SQL}`, origin: f.origin })
          .where(and(eq(citations.citingId, f.citing), eq(citations.citedId, f.cited), sql`${citations.status} = 'approved'`));
        countDiff(pk, userTier ?? t.tier, t.grade);
        await writeMentions(f);
        continue;
      }

      const prev = llmJudgedRows.get(pk);
      if (prev && t.grade === 0 && t.needsLlm) {
        // §8 G3(보존 절반): 신호 진공(규칙이 명목도 확정 못 함)이면 구 judge 판정(2026-09-24 은퇴 — 이력 50행)을 보존 —
        // tier는 "적용된" 판정(needsLlm===false)의 llmTier, 미적용(promoted)이면 기존 컬럼 값(07-18 리뷰: 신호 성립→진공
        // 회귀 시 컬럼 동결 부정합 해소). 규칙이 명목을 확정하면(t.needsLlm=false — 2026-09-24 background·intro/related
        // 갈래) 아래 "신호 우선" 분기로 간다. 새 판정 행은 더 생기지 않는다(회색지대는 nominal·auto — 인박스 인용 확인 흐름에서 사람이 올린다).
        const applied = prev.signals.needsLlm === false;
        const llmTier = prev.signals.llmTier === "load" || prev.signals.llmTier === "nominal" ? (prev.signals.llmTier as "load" | "nominal") : null;
        const tierOut = applied && llmTier ? llmTier : prev.columnTier;
        // 신원이 probable로 약해졌으면 pending으로 — 신원 미확정이 auto로 남지 않게(07-18 리뷰).
        const statusOut = f.certainty === "probable" ? "pending" : prev.status;
        const mergedSignals: Record<string, unknown> = {
          ...prev.signals, // llmJudged·llmTier·llmConfidence·needsLlm 등 보존
          matchKey: f.matchKey,
          sections,
          mentionCount: f.mentions.length,
          influential: tierIn.influential,
          intents: tierIn.intents,
          triangleImplied: tierIn.triangleImplied,
        };
        // 대조 재료(excerpt·matchEvidence)는 인박스 노출 상태에 정합(07-18 리뷰):
        // pending이면 신선한 값으로 갱신, auto면 제거(낡은 근거 화석 방지).
        if (statusOut === "pending") {
          if (f.excerpt != null) mergedSignals.excerpt = f.excerpt;
          if (f.matchEvidence) mergedSignals.matchEvidence = f.matchEvidence;
        } else {
          delete mergedSignals.excerpt;
          delete mergedSignals.matchEvidence;
        }
        // LLM 인용 확인 기록 — 위 대조 재료와 같은 규칙(pending이면 지금 행 값에서 잇되 발췌가 바뀌면 지우고, auto면 지운다 —
        // carryIdentityLlmSql). 스냅숏의 identityLlm은 쓰지 않는다.
        delete mergedSignals.identityLlm;
        delete mergedSignals.decidedBy; // 판정 주체는 approved·rejected 행에만 뜻이 있다(auto/pending엔 남기지 않는다)
        const mergedSet = statusOut === "pending"
          ? sql`${JSON.stringify(mergedSignals)}::jsonb || ${carryIdentityLlmSql(mergedSignals.excerpt)}`
          : mergedSignals;
        await tx
          .insert(citations)
          .values({ citingId: f.citing, citedId: f.cited, tier: tierOut, grade: 0, signals: mergedSignals, origin: f.origin, status: statusOut })
          .onConflictDoUpdate({
            target: [citations.citingId, citations.citedId],
            // decidedAt: null — auto/pending은 정의상 미판정. 사용자 판정 후 rebuild가 pending으로
            // 되돌릴 때 decided_at 잔존이 "pending인데 decided" 모순을 남기던 것(07-19 점검) 근본 차단.
            // setWhere(notUserDecided)가 approved/rejected는 보호하므로 사용자 판정은 안 덮인다.
            set: { tier: tierOut, grade: 0, signals: mergedSet, origin: f.origin, status: statusOut, decidedAt: null },
            setWhere: notUserDecided,
          });
        countDiff(pk, tierOut, 0);
        await writeMentions(f);
        if (statusOut === "auto") report.auto++; else report.pending++;
        continue;
      }

      // §8 G3(우선 절반): 신호 성립(grade≥1) 또는 규칙 명목 확정이면 구 llmJudged보다 신호 우선 —
      // llmJudged는 "신호 부재 시의 보조 판정"이라 전제가 사라지면 실효(판정은 이력 키로만 보존).
      // status는 certainty가 결정 — 신원 미확정(fuzzy pending)은 신호가 성립해도 pending 유지(신원≠성격).
      const status = f.certainty === "certain" ? "auto" : "pending";
      const signals: Record<string, unknown> = { ...tierIn, matchKey: f.matchKey, needsLlm: t.needsLlm };
      if (prev) {
        signals.llmJudged = true;
        signals.llmTier = prev.signals.llmTier;
        signals.llmConfidence = prev.signals.llmConfidence;
        signals.needsLlm = false; // 신호가 회색지대를 해소했다
      }
      // probable(pending)일 때만 excerpt·매칭 근거 포함 — auto는 인박스 불필요
      if (status === "pending" && f.excerpt != null) signals.excerpt = f.excerpt;
      if (status === "pending" && f.matchEvidence) signals.matchEvidence = f.matchEvidence;
      // LLM 인용 확인 기록(스펙 §7)도 pending일 때만 잇는다 — 지금 행 값에서, 발췌가 바뀌면 지운다(carryIdentityLlmSql).
      // 새 행(충돌 없음)엔 기록이 없으니 values는 그대로다.
      const signalsSet = status === "pending" ? sql`${JSON.stringify(signals)}::jsonb || ${carryIdentityLlmSql(signals.excerpt)}` : signals;
      await tx
        .insert(citations)
        .values({
          citingId: f.citing, citedId: f.cited, tier: t.tier, grade: t.grade,
          signals,
          origin: f.origin, status,
        })
        .onConflictDoUpdate({
          target: [citations.citingId, citations.citedId],
          // decidedAt: null — auto/pending은 미판정(위 G3 분기와 동일 정합, 07-19 점검).
          set: { tier: t.tier, grade: t.grade, signals: signalsSet, origin: f.origin, status, decidedAt: null },
          setWhere: notUserDecided,
        });
      countDiff(pk, t.tier, t.grade);
      await writeMentions(f);
      if (status === "auto") report.auto++; else report.pending++;
    }
    // 스테일 정리: 재발견되지 않은 auto/pending 행과 그 멘션을 제거해 재구축을 완결한다(§2.8·S-3).
    // 스테일 목록은 스냅숏(existing)에서 골랐다 — 그 뒤 사용자가 승인·거절한 행은 upsert와 같은 notUserDecided 가드로 지우지
    // 않는다(최종 리뷰 S9). 행이 실제로 지워졌을 때만 멘션을 지우고 센다(남은 판정 행의 증거 문장을 보존).
    for (const s of stale) {
      const w = and(eq(citations.citingId, s.citingId), eq(citations.citedId, s.citedId), notUserDecided);
      const gone = await tx.delete(citations).where(w).returning({ citingId: citations.citingId });
      if (gone.length === 0) continue;
      await tx.delete(citationMentions).where(and(eq(citationMentions.citingId, s.citingId), eq(citationMentions.citedId, s.citedId)));
      report.removedStale++;
    }
  });
}
