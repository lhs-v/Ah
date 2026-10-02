/**
 * 수집기 — 서재 안 발견 갈래(홈 스포트라이트 스펙 §3 discovery 4행). "지금 서재가 이렇다"는 계산이라:
 *   · occurredAt = 계산 시각(ctx.now), 반감기 없음(신선도 1.0) — 놓쳐도 다음 회차가 다시 낸다.
 *   · 감쇠·만료가 없으니 카드를 닫는 길은 "수집기가 더 내지 않음 → expireMissing"뿐이다. 그래서 조건이 풀린 대상
 *     (서재에 들어온 바깥 논문·한 번 연 허브·더는 반반이 아닌 개념)은 여기서 내지 않는다(R4·R27).
 *   · 키는 **사실이 같으면 같다**: 대상 id(+ 이동·앵커 쌍처럼 사실을 가르는 값). 다시 돌아도 같은 카드라 노출 기록이 이어지고,
 *     사실이 바뀌면(다른 기관으로 또 옮김·다른 앵커 쌍) 새 카드다. 앵커 쌍은 순위가 아니라 id 순서로 적는다(1·2위 뒤집힘은
 *     같은 사실). 상위 N 자르기도 동률을 키로 갈라 회차마다 같은 N장이다 — 회차마다 바뀌는 값(바깥 피인용)은 순서에 쓰지 않는다.
 * 재료는 새로 정의하지 않는다: citationGaps · 서재 내부 피인용(insights/next-read) · institutionMovements · 앵커 소속·분포.
 * 서재가 커지면 종류마다 수백 장이 될 수 있어 상위 DISCOVERY_TOP만 싣는다(드묾 요인은 장수로 나눌 뿐 표를 줄이지 않는다).
 * actor "system"·확인 가치 중립(1.0) — 서재 상태에서 계산한 것이라 검증 재료가 따로 없다.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, institutions, methods, paperAuthors, paperMethods, papers } from "@/db/schema";
import { citationGaps, type GapRow } from "@/citations/gaps";
import { institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { aliasKey, loadAliasMap } from "@/institutions/rebuild";
import { entityAnchorShare } from "@/anchors/distribution";
import type { AnchorsView } from "@/anchors/load";
import { ANCHOR_THRESHOLD, GENERIC_SHARE } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import { visitKey } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, internalCites, linkedPaperIds, round2, type Collector } from "./ctx";

/** 발견 종류마다 싣는 최대 장수(크기 내림차순, 동률은 키 오름차순). */
export const DISCOVERY_TOP = 10;
/** "서재가 많이 인용하는데 없는 논문" — 인용한 서재 논문이 이 수 이상(한 편만 인용한 것은 우연이다). */
export const GAP_MIN_CITERS = 2;
/** 서재의 중심 논문(방문 기록 없음) — 서재 내부 피인용이 이 수 이상. */
export const UNOPENED_HUB_MIN_CITED = 2;
/** 기관을 옮긴 저자 — 서재 편수 문턱(스펙 §3 "서재 2편 이상"). */
export const AUTHOR_MOVE_MIN_PAPERS = 2;
/** 두 앵커에 걸친 것 — 1·2위 비중 차 문턱(스펙 §3 "≤ 0.15"). */
export const ANCHOR_BRIDGE_MAX_GAP = 0.15;
/** 개념 다리의 최소 표본 — 앵커 있는 연결 논문이 이보다 적으면 1:1·2:1이 우연으로 반반이 된다. */
export const ANCHOR_BRIDGE_MIN_PAPERS = 4;
/**
 * 두 앵커가 분포를 **지배**할 때만 다리다 — 1·2위 몫의 합 하한. 1·2위 차만 보면 다섯 앵커에 고루 퍼진 개념(2:2:2:…)도
 * "반반"으로 통과해 상위를 채운다(리뷰 I1). 개념은 앵커 분포(share 합 1)의 1·2위 합, 논문은 양의 유사도 합 중 1·2위 몫.
 */
export const ANCHOR_BRIDGE_MIN_PAIR_SHARE = 0.7;

/** 발견 갈래의 확인 가치 — 서재 상태 계산이라 검증 재료가 없다(중립). */
const DISCOVERY_VERIFY = 1.0;
const UNTITLED = "(제목 인식 중)"; // 서재 논문 제목 폴백(화면 관례)

/** 크기 내림차순 → 키 오름차순(cmpStr). */
const byMagnitude = (a: CardDraft, b: CardDraft): number => b.magnitudeRaw - a.magnitudeRaw || cmpStr(a.key, b.key);

/**
 * 두 무리에서 상위 n — 각자 절반(앞 무리가 홀수 몫을 갖는다)씩 크기 → 키 순으로 뽑고, 한쪽이 모자라면 다른 쪽이 채운다.
 * 크기의 뜻이 무리마다 달라(개념 = 연결 논문 수, 논문 = 서재 내 피인용) 한 줄로 섞어 자르면 한 무리가 독점한다.
 */
function topSplit(a: CardDraft[], b: CardDraft[], n: number): CardDraft[] {
  const sa = [...a].sort(byMagnitude);
  const sb = [...b].sort(byMagnitude);
  const half = Math.ceil(n / 2);
  const takeA = Math.min(sa.length, Math.max(half, n - sb.length));
  const takeB = Math.min(sb.length, n - takeA);
  return [...sa.slice(0, takeA), ...sb.slice(0, takeB)].sort(byMagnitude);
}

/** 두 앵커 id의 정규 순서 쌍 — 키에 쓴다. 비슷한 두 값의 1·2위가 회차마다 뒤집혀도 같은 사실은 같은 키다(리뷰 I2). */
const anchorPair = (x: string, y: string): string => (cmpStr(x, y) <= 0 ? `${x}:${y}` : `${y}:${x}`);

/**
 * 범용 개념 — 승격 제안·/concepts 공통 절과 같은 판정(proposals.ts isGeneric · lens-queries conceptListByAnchor):
 * 벡터 보유 연결 논문 ÷ 벡터 보유 논문(view.paperCount) ≥ GENERIC_SHARE. 분자·분모가 같은 모집단이다.
 * Transformer·Softmax처럼 어디에나 붙는 개념은 어느 두 앵커 사이에 "걸쳐" 보여도 다리가 아니다.
 */
function isGenericConcept(paperIds: readonly string[], view: AnchorsView): boolean {
  if (view.paperCount <= 0) return false;
  let withVector = 0;
  for (const p of new Set(paperIds)) if (view.byPaper.has(p)) withVector++;
  return withVector / view.paperCount >= GENERIC_SHARE;
}

/** 분포의 1·2위 인덱스 — share 내림차순, 동률은 인덱스(= position) 작은 쪽. 둘이 없으면 null. */
function topTwo(share: readonly number[]): [number, number] | null {
  if (share.length < 2) return null;
  const order = share.map((_, i) => i).sort((a, b) => share[b] - share[a] || a - b);
  return [order[0], order[1]];
}

/** gap 키의 식별자 — citationGaps의 묶음 키(cited_s2_id ?? cited_arxiv_id) 그대로. 둘 다 없는 행은 그 함수가 이미 뺀다. */
const gapId = (g: GapRow): string => g.citedS2Id ?? `arxiv:${g.citedArxivId}`;

const gap: Collector = {
  name: "gap",
  kinds: ["gap"],
  async collect({ db, now, anchors }) {
    // 자르기는 여기서 한다: citationGaps의 limit은 citers → 바깥 피인용 뒤 동률을 원천 행 순서로 가른다(회차마다 경계의 한 장이
    // 바뀔 수 있다 — 같은 사실에 다른 카드). 전부 받아(그 함수는 limit과 무관하게 참고문헌 전량을 읽는다) 키로 동률을 가른다.
    // 바깥 피인용(citedCitationCount)은 동률 기준에 쓰지 않는다 — 수확 회차마다 바뀌어 경계의 카드가 깜빡인다.
    // 제목 없는 행은 자르기 전에 뺀다: 대상 이름이 "(제목 없음)"인 카드는 근거 있는 후킹이 아니다. 뺀 자리는 다음 후보가 채운다.
    const rows = (await citationGaps(db, Number.POSITIVE_INFINITY))
      .flatMap((g) => (g.citers >= GAP_MIN_CITERS && g.citedTitle?.trim() ? [{ ...g, title: g.citedTitle }] : []))
      .sort((a, b) => b.citers - a.citers || cmpStr(gapId(a), gapId(b)))
      .slice(0, DISCOVERY_TOP);
    return rows.map((g): CardDraft => ({
      // 같은 바깥 논문은 같은 카드다. 서재에 들어오면 citationGaps가 빼서 더 나오지 않는다(카드가 닫힌다).
      key: `gap:${gapId(g)}`, kind: "gap",
      subjectKind: "external", subjectId: null, // 서재 밖 논문 — 상세 페이지가 없어 목적지는 /gaps 표
      payload: { title: g.title, citedBy: g.citers },
      href: "/gaps", anchorKey: anchorKeyOf(anchors, g.citerIds), occurredAt: now,
      magnitudeRaw: g.citers, verify: DISCOVERY_VERIFY, paperIds: g.citerIds, actor: "system", subjectAlive: true,
    }));
  },
};

const unopenedHub: Collector = {
  name: "unopened_hub",
  kinds: ["unopened_hub"],
  async collect(ctx) {
    const { db, now, anchors, visits } = ctx;
    const counts = await internalCites(ctx); // 회차 메모 — paper_events·anchor_bridge와 한 번의 질의를 나눠 쓴다
    // 한 번이라도 연 논문은 조건이 풀린 것 — 내지 않아 카드가 닫힌다. 자르기 전에 걸러야 열린 자리를 다음 후보가 채운다.
    // 키 = unopened_hub:<id>라 id 오름차순이 곧 키 오름차순(byMagnitude와 같은 동률 규칙) — 제목은 잘린 n편만 읽는다.
    const top = [...counts]
      .filter(([id, n]) => n >= UNOPENED_HUB_MIN_CITED && (visits.get(visitKey("paper", id)) ?? 0) === 0)
      .sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))
      .slice(0, DISCOVERY_TOP);
    if (top.length === 0) return [];
    const rows = await db.select({ id: papers.id, title: papers.title, citationCount: papers.citationCount })
      .from(papers).where(inArray(papers.id, top.map(([id]) => id)));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: CardDraft[] = [];
    for (const [id, cited] of top) {
      const p = byId.get(id);
      if (!p) continue; // citations는 논문 FK cascade라 없을 일이 없다 — 읽는 사이 지워진 경우만
      out.push({
        key: `unopened_hub:${id}`, kind: "unopened_hub", subjectKind: "paper", subjectId: id,
        payload: { title: p.title ?? UNTITLED, citedInLibrary: cited, citations: p.citationCount },
        href: hrefOf.paper(id), anchorKey: anchorKeyOf(anchors, [id]), occurredAt: now,
        magnitudeRaw: cited, verify: DISCOVERY_VERIFY, paperIds: [id], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

/**
 * 저자별 소속 열의 **꼬리 칸 수** — 열 끝에서부터 같은 기관이 몇 칸 이어지나(현재 소속 꼬리 포함)와 그 기관.
 * institutionMovements는 이동(인접 쌍)만 돌려주고 열을 내주지 않아, 같은 재료·같은 규칙으로 꼬리만 다시 센다:
 * paper_authors.affiliation(첫 소속) → 별칭 접기(aliasMap) · 논문 연도(yearStr) 없는 칸 제외 · (연도, 제목) 코드유닛 정렬 ·
 * authors.current_affiliation이 접히면 꼬리 한 칸. 규칙이 그 함수와 어긋나면 꼬리 기관이 마지막 이동의 도착과 달라지고,
 * 호출자는 그 저자를 내지 않는다(틀린 카드보다 없는 카드).
 */
async function columnTails(db: Db, aliasMap: Map<string, string>, authorIds: string[]): Promise<Map<string, { instId: string; run: number }>> {
  const [rows, curRows] = await Promise.all([
    db.select({ authorId: paperAuthors.authorId, affiliation: paperAuthors.affiliation, publicationDate: papers.publicationDate, title: papers.title })
      .from(paperAuthors).innerJoin(papers, eq(papers.id, paperAuthors.paperId))
      .where(and(isNotNull(paperAuthors.affiliation), inArray(paperAuthors.authorId, authorIds))),
    db.select({ id: authors.id, currentAffiliation: authors.currentAffiliation }).from(authors).where(inArray(authors.id, authorIds)),
  ]);
  const cells = new Map<string, { instId: string; year: string; title: string }[]>();
  for (const r of rows) {
    const instId = aliasMap.get(aliasKey(r.affiliation!));
    const year = yearStr(r.publicationDate);
    if (!instId || !year) continue;
    const arr = cells.get(r.authorId) ?? [];
    arr.push({ instId, year, title: r.title ?? "" });
    cells.set(r.authorId, arr);
  }
  const out = new Map<string, { instId: string; run: number }>();
  for (const a of curRows) {
    const column = (cells.get(a.id) ?? []).sort((x, y) => cmpStr(x.year, y.year) || cmpStr(x.title, y.title)).map((c) => c.instId);
    const cur = a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) : undefined;
    if (cur) column.push(cur);
    if (column.length === 0) continue;
    const last = column[column.length - 1];
    let run = 0;
    for (let i = column.length - 1; i >= 0 && column[i] === last; i--) run++;
    out.set(a.id, { instId: last, run });
  }
  return out;
}

/** 도착 연도 내림차순 — 현재 소속 꼬리(year null = "지금")가 가장 앞. 연도는 4자리 문자열이라 코드유닛 비교가 곧 수 비교다. */
const byArrivalDesc = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? -1 : b === null ? 1 : cmpStr(b, a);

/**
 * author_move — 저자의 **가장 최근 이동** 하나. 열이 흔들리는 세 경우(겸직 저자의 A→B→A 왕복 · 같은 해 안의 제목순 정렬 ·
 * LLM이 준 현재 소속 꼬리)에 회차마다 "마지막 이동"이 바뀌어 카드가 깜빡이지 않게(리뷰 I3), 도착이 자리 잡은 이동만 낸다:
 *   · 도착 기관이 열 끝에서 2칸 이상 이어지거나, 도착 칸 자체가 현재 소속 꼬리(InstitutionMove.source === "current")일 때
 *   · 그리고 직전 이동의 역방향(왕복 — 겸직이 번갈아 첫 소속으로 찍힌 것)이 아닐 때
 * 정렬은 도착 연도 내림(현재 소속 꼬리 먼저) → 서재 편수 내림 → 키 — "최근에 옮긴 저자"가 앞이다.
 */
const authorMove: Collector = {
  name: "author_move",
  kinds: ["author_move"],
  async collect({ db, now, anchors }) {
    const aliasMap = await loadAliasMap(db); // institutionMovements와 꼬리 세기가 같은 맵을 본다
    // 저자마다 열 순서대로 나온다 — 마지막 원소가 가장 최근 이동(현재 소속 꼬리 포함), 그 앞이 직전 이동.
    const byAuthor = new Map<string, InstitutionMove[]>();
    for (const m of await institutionMovements(db, { aliasMap })) {
      const arr = byAuthor.get(m.authorId) ?? [];
      arr.push(m);
      byAuthor.set(m.authorId, arr);
    }
    if (byAuthor.size === 0) return [];
    const links = await linkedPaperIds(db, "author", [...byAuthor.keys()]);
    const candidates: InstitutionMove[] = [];
    for (const [authorId, moves] of byAuthor) {
      if ((links.get(authorId)?.length ?? 0) < AUTHOR_MOVE_MIN_PAPERS) continue;
      const last = moves[moves.length - 1];
      const prev = moves.length >= 2 ? moves[moves.length - 2] : null;
      if (prev && prev.fromId === last.toId && prev.toId === last.fromId) continue; // 왕복
      candidates.push(last);
    }
    if (candidates.length === 0) return [];
    const tails = await columnTails(db, aliasMap, candidates.map((m) => m.authorId));
    const keep = candidates.filter((m) => {
      const tail = tails.get(m.authorId);
      if (!tail || tail.instId !== m.toId) return false; // 열을 읽는 사이 바뀜 — 확인 못 한 이동은 내지 않는다
      return m.source === "current" || tail.run >= 2;
    });
    if (keep.length === 0) return [];
    const instIds = [...new Set(keep.flatMap((m) => [m.fromId, m.toId]))];
    const names = new Map((await db.select({ id: institutions.id, name: institutions.name })
      .from(institutions).where(inArray(institutions.id, instIds))).map((r) => [r.id, r.name]));
    const drafts = keep.map((m) => {
      const paperIds = links.get(m.authorId) ?? [];
      const year = m.source === "current" ? null : m.year; // 현재 소속 꼬리는 언제 옮겼는지 모른다(R46)
      const draft: CardDraft<"author_move"> = {
        // 이동 사실(전·후 기관)까지 키에 — 같은 저자가 또 옮기면 새 소식이다.
        key: `author_move:${m.authorId}:${m.fromId}:${m.toId}`, kind: "author_move", subjectKind: "author", subjectId: m.authorId,
        payload: {
          name: m.authorName, fromInst: names.get(m.fromId) ?? "(알 수 없음)", toInst: names.get(m.toId) ?? "(알 수 없음)",
          papers: paperIds.length, year,
        },
        href: hrefOf.author(m.authorSlug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: now,
        magnitudeRaw: paperIds.length, verify: DISCOVERY_VERIFY, paperIds, actor: "system",
        subjectAlive: true, // 저자 행은 지워지지 않는다(병합은 열을 옮길 뿐 — 이동 열이 이미 그 결과다)
      };
      return draft;
    });
    return drafts
      .sort((a, b) => byArrivalDesc(a.payload.year, b.payload.year) || b.magnitudeRaw - a.magnitudeRaw || cmpStr(a.key, b.key))
      .slice(0, DISCOVERY_TOP);
  },
};

/**
 * anchor_bridge — 앵커 분포 1·2위 차 ≤ 0.15 ∧ 1·2위가 분포를 지배(합 ≥ ANCHOR_BRIDGE_MIN_PAIR_SHARE).
 *   개념: 링크 논문의 주 앵커 분포(entityAnchorShare — 앵커 있는 논문 기준)를 그대로 잰다. 표본이 작으면 우연이라 문턱을 둔다.
 *         범용 개념(isGenericConcept — 승격 제안과 같은 판정)은 뺀다: 어디에나 붙어 어느 두 앵커 "사이"도 아니다.
 *   논문: 분포가 없으므로 1·2순위 유사도를 둘의 비중으로 바꿔(sA/(sA+sB)) 같은 문턱을 쓰고, 2순위도 소속 문턱(0.2) 이상일 때만 —
 *         두 앵커 **모두에** 실제로 걸친 논문만 다리다(한쪽만 넘고 다른 쪽이 그 근처인 논문은 범례의 "애매"가 맡는다).
 *         지배 조건은 sA/(sA+sB) 쌍으로는 늘 1이라 뜻이 없어, 같은 뜻을 **양의 유사도 합 중 1·2위 몫**으로 잰다
 *         ((sA+sB) / Σ max(sim, 0)) — 셋째 앵커에도 비슷하게 가까운 논문(모든 앵커 근처의 범용 논문)은 다리가 아니다.
 *         view.assign.byPaper의 top·second는 **앵커 인덱스**다(view.anchors와 같은 배열 — load.ts R24 계약).
 * 키의 앵커 쌍은 id 정렬(anchorPair) — 앵커를 바꾸면 다른 사실이지만 1·2위가 뒤집히는 것은 같은 사실이다. anchorKey·anchorA/B·
 * shareA/B는 순위대로(payload만 회차마다 갱신된다). payload.papers(근거 조각 — R40) = 개념은 연결 논문 수, 논문은 서재 내 피인용이고
 * 이것이 곧 크기다. 크기의 뜻이 달라 개념·논문을 각자 절반씩 뽑는다(topSplit).
 */
const anchorBridge: Collector = {
  name: "anchor_bridge",
  kinds: ["anchor_bridge"],
  async collect(ctx) {
    const { db, now, anchors: view } = ctx;
    const list = view.anchors;
    if (list.length < 2) return [];
    const conceptDrafts: CardDraft[] = [];
    const paperDrafts: CardDraft[] = [];

    // 활성 개념의 링크 — 앵커 로더(load.ts)의 링크 모집단과 같은 조건(methods active).
    const links = await db.select({ methodId: paperMethods.methodId, paperId: paperMethods.paperId, name: methods.name, slug: methods.slug })
      .from(paperMethods).innerJoin(methods, eq(methods.id, paperMethods.methodId)).where(eq(methods.status, "active"));
    const byMethod = new Map<string, { name: string; slug: string; paperIds: string[] }>();
    for (const l of links) {
      const m = byMethod.get(l.methodId) ?? { name: l.name, slug: l.slug, paperIds: [] };
      m.paperIds.push(l.paperId);
      byMethod.set(l.methodId, m);
    }
    for (const [id, m] of byMethod) {
      if (isGenericConcept(m.paperIds, view)) continue;
      const s = entityAnchorShare(m.paperIds, view);
      if (s.anchored < ANCHOR_BRIDGE_MIN_PAPERS) continue;
      const pair = topTwo(s.share);
      if (pair == null) continue;
      const [i, j] = pair;
      if (s.share[j] <= 0 || s.share[i] - s.share[j] > ANCHOR_BRIDGE_MAX_GAP) continue;
      if (s.share[i] + s.share[j] < ANCHOR_BRIDGE_MIN_PAIR_SHARE) continue; // 셋 이상에 고루 퍼짐 — 두 앵커 "사이"가 아니다
      const paperIds = [...new Set(m.paperIds)].sort(cmpStr);
      conceptDrafts.push({
        key: `anchor_bridge:${id}:${anchorPair(list[i].id, list[j].id)}`, kind: "anchor_bridge", subjectKind: "method", subjectId: id,
        payload: {
          name: m.name, subject: "method", anchorA: list[i].name, anchorB: list[j].name,
          shareA: round2(s.share[i]), shareB: round2(s.share[j]), papers: paperIds.length,
        },
        href: hrefOf.method(m.slug), anchorKey: list[i].id, occurredAt: now,
        magnitudeRaw: paperIds.length, verify: DISCOVERY_VERIFY, paperIds, actor: "system", subjectAlive: true, // 활성 개념만 읽었다
      });
    }

    const cand: { paperId: string; top: number; second: number; shareA: number; shareB: number }[] = [];
    for (const [paperId, a] of view.assign.byPaper) {
      if (a.residual || a.top == null || a.second == null) continue;
      const sA = a.sims[a.top];
      const sB = a.sims[a.second];
      if (sB < ANCHOR_THRESHOLD) continue; // sA ≥ sB라 1순위도 문턱을 넘는다
      const shareA = sA / (sA + sB);
      const shareB = sB / (sA + sB);
      if (shareA - shareB > ANCHOR_BRIDGE_MAX_GAP) continue;
      const positive = a.sims.reduce((acc, x) => acc + Math.max(x, 0), 0); // ≥ sA + sB > 0(둘 다 문턱 이상)
      if ((sA + sB) / positive < ANCHOR_BRIDGE_MIN_PAIR_SHARE) continue; // 셋째 앵커에도 가깝다 — 범용 논문
      cand.push({ paperId, top: a.top, second: a.second, shareA, shareB });
    }
    if (cand.length > 0) {
      const [titleRows, internal] = await Promise.all([
        db.select({ id: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, cand.map((c) => c.paperId))),
        internalCites(ctx), // 근거 조각 "서재 N편이 인용" — 다른 종류와 같은 서재 내부 피인용 한 벌
      ]);
      const titles = new Map(titleRows.map((p) => [p.id, p.title]));
      for (const c of cand) {
        const A = list[c.top];
        const B = list[c.second];
        const cited = internal.get(c.paperId) ?? 0;
        paperDrafts.push({
          key: `anchor_bridge:${c.paperId}:${anchorPair(A.id, B.id)}`, kind: "anchor_bridge", subjectKind: "paper", subjectId: c.paperId,
          payload: {
            name: titles.get(c.paperId) ?? UNTITLED, subject: "paper", anchorA: A.name, anchorB: B.name,
            shareA: round2(c.shareA), shareB: round2(c.shareB), papers: cited,
          },
          href: hrefOf.paper(c.paperId), anchorKey: A.id, occurredAt: now,
          // 크기 = 서재 내 피인용(payload.papers) — 논문의 "연결 논문 수"는 늘 자기 하나라 순서를 말하지 못한다(리뷰 M1)
          magnitudeRaw: cited,
          verify: DISCOVERY_VERIFY, paperIds: [c.paperId], actor: "system", subjectAlive: true,
        });
      }
    }
    return topSplit(conceptDrafts, paperDrafts, DISCOVERY_TOP);
  },
};

export const DISCOVERY_COLLECTORS: Collector[] = [gap, unopenedHub, authorMove, anchorBridge];
