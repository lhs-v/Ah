/**
 * 수집기 — 서재 안 발견 갈래(홈 스포트라이트 스펙 §3 discovery 4행). "지금 서재가 이렇다"는 계산이라:
 *   · occurredAt = 계산 시각(ctx.now), 반감기 없음(신선도 1.0) — 놓쳐도 다음 회차가 다시 낸다.
 *   · 감쇠·만료가 없으니 카드를 닫는 길은 "수집기가 더 내지 않음 → expireMissing"뿐이다. 그래서 조건이 풀린 대상
 *     (서재에 들어온 바깥 논문·한 번 연 허브·더는 반반이 아닌 개념)은 여기서 내지 않는다(R4·R27).
 *   · 키는 **사실이 같으면 같다**: 대상 id(+ 이동·앵커 쌍처럼 사실을 가르는 값). 다시 돌아도 같은 카드라 노출 기록이 이어지고,
 *     사실이 바뀌면(다른 기관으로 또 옮김·다른 앵커 쌍) 새 카드다. 상위 N 자르기도 동률을 키로 갈라 회차마다 같은 N장이다.
 * 재료는 새로 정의하지 않는다: citationGaps · 서재 내부 피인용(insights/next-read) · institutionMovements · 앵커 소속·분포.
 * 서재가 커지면 종류마다 수백 장이 될 수 있어 상위 DISCOVERY_TOP만 싣는다(드묾 요인은 장수로 나눌 뿐 표를 줄이지 않는다).
 * actor "system"·확인 가치 중립(1.0) — 서재 상태에서 계산한 것이라 검증 재료가 따로 없다.
 */
import { eq, inArray } from "drizzle-orm";
import { institutions, methods, paperMethods, papers } from "@/db/schema";
import { citationGaps, type GapRow } from "@/citations/gaps";
import { institutionMovements, type InstitutionMove } from "@/institutions/movement";
import { entityAnchorShare } from "@/anchors/distribution";
import { ANCHOR_THRESHOLD } from "@/anchors/vocab";
import { cmpStr } from "@/lib/cmp";
import { visitKey } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, internalCites, linkedPaperIds, round2, type Collector } from "./ctx";

/** 발견 종류마다 싣는 최대 장수(크기 내림차순, 동률은 키 오름차순). */
export const DISCOVERY_TOP = 10;
/** "서재가 많이 인용하는데 없는 논문" — 인용한 서재 논문이 이 수 이상(한 편만 인용한 것은 우연이다). */
export const GAP_MIN_CITERS = 2;
/** "많이 인용되는데 안 연 논문" — 서재 내부 피인용이 이 수 이상. */
export const UNOPENED_HUB_MIN_CITED = 2;
/** 기관을 옮긴 저자 — 서재 편수 문턱(스펙 §3 "서재 2편 이상"). */
export const AUTHOR_MOVE_MIN_PAPERS = 2;
/** 두 앵커에 걸친 것 — 1·2위 비중 차 문턱(스펙 §3 "≤ 0.15"). */
export const ANCHOR_BRIDGE_MAX_GAP = 0.15;
/** 개념 다리의 최소 표본 — 앵커 있는 연결 논문이 이보다 적으면 1:1·2:1이 우연으로 반반이 된다. */
export const ANCHOR_BRIDGE_MIN_PAPERS = 4;

/** 발견 갈래의 확인 가치 — 서재 상태 계산이라 검증 재료가 없다(중립). */
const DISCOVERY_VERIFY = 1.0;
const UNTITLED = "(제목 인식 중)"; // 서재 논문 제목 폴백(화면 관례)

/** 크기 내림차순 → 키 오름차순(cmpStr) 상위 n. */
function topByMagnitude(drafts: CardDraft[], n: number): CardDraft[] {
  return [...drafts].sort((a, b) => b.magnitudeRaw - a.magnitudeRaw || cmpStr(a.key, b.key)).slice(0, n);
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
    const rows = (await citationGaps(db, Number.POSITIVE_INFINITY))
      .filter((g) => g.citers >= GAP_MIN_CITERS)
      .sort((a, b) => b.citers - a.citers || (b.citedCitationCount ?? -1) - (a.citedCitationCount ?? -1) || cmpStr(gapId(a), gapId(b)))
      .slice(0, DISCOVERY_TOP);
    return rows.map((g): CardDraft => ({
      // 같은 바깥 논문은 같은 카드다. 서재에 들어오면 citationGaps가 빼서 더 나오지 않는다(카드가 닫힌다).
      key: `gap:${gapId(g)}`, kind: "gap",
      subjectKind: "external", subjectId: null, // 서재 밖 논문 — 상세 페이지가 없어 목적지는 /gaps 표
      payload: { title: g.citedTitle ?? "(제목 없음)", citedBy: g.citers },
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
    // 키 = unopened_hub:<id>라 id 오름차순이 곧 키 오름차순(topByMagnitude와 같은 동률 규칙) — 제목은 잘린 n편만 읽는다.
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

const authorMove: Collector = {
  name: "author_move",
  kinds: ["author_move"],
  async collect({ db, now, anchors }) {
    // 저자마다 열 순서대로 나온다 — 마지막 원소가 가장 최근 이동(현재 소속 꼬리 포함).
    const latest = new Map<string, InstitutionMove>();
    for (const m of await institutionMovements(db)) latest.set(m.authorId, m);
    if (latest.size === 0) return [];
    const links = await linkedPaperIds(db, "author", [...latest.keys()]);
    const keep = [...latest.values()].filter((m) => (links.get(m.authorId)?.length ?? 0) >= AUTHOR_MOVE_MIN_PAPERS);
    if (keep.length === 0) return [];
    const instIds = [...new Set(keep.flatMap((m) => [m.fromId, m.toId]))];
    const names = new Map((await db.select({ id: institutions.id, name: institutions.name })
      .from(institutions).where(inArray(institutions.id, instIds))).map((r) => [r.id, r.name]));
    return topByMagnitude(keep.map((m): CardDraft => {
      const paperIds = links.get(m.authorId) ?? [];
      return {
        // 이동 사실(전·후 기관)까지 키에 — 같은 저자가 또 옮기면 새 소식이다.
        key: `author_move:${m.authorId}:${m.fromId}:${m.toId}`, kind: "author_move", subjectKind: "author", subjectId: m.authorId,
        payload: { name: m.authorName, fromInst: names.get(m.fromId) ?? "(알 수 없음)", toInst: names.get(m.toId) ?? "(알 수 없음)", papers: paperIds.length },
        href: hrefOf.author(m.authorSlug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: now,
        magnitudeRaw: paperIds.length, verify: DISCOVERY_VERIFY, paperIds, actor: "system",
        subjectAlive: true, // 저자 행은 지워지지 않는다(병합은 열을 옮길 뿐 — 이동 열이 이미 그 결과다)
      };
    }), DISCOVERY_TOP);
  },
};

/**
 * anchor_bridge — 앵커 분포 1·2위 차 ≤ 0.15.
 *   개념: 링크 논문의 주 앵커 분포(entityAnchorShare — 앵커 있는 논문 기준)를 그대로 잰다. 표본이 작으면 우연이라 문턱을 둔다.
 *   논문: 분포가 없으므로 1·2순위 유사도를 둘의 비중으로 바꿔(sA/(sA+sB)) 같은 문턱을 쓰고, 2순위도 소속 문턱(0.2) 이상일 때만 —
 *         두 앵커 **모두에** 실제로 걸친 논문만 다리다(한쪽만 넘고 다른 쪽이 그 근처인 논문은 범례의 "애매"가 맡는다).
 *         view.assign.byPaper의 top·second는 **앵커 인덱스**다(view.anchors와 같은 배열 — load.ts R24 계약).
 * 키에 앵커 쌍이 든다 — 앵커를 바꾸면 다른 사실이다. payload.papers(근거 조각 — R40) = 개념은 연결 논문 수, 논문은 서재 내 피인용.
 */
const anchorBridge: Collector = {
  name: "anchor_bridge",
  kinds: ["anchor_bridge"],
  async collect(ctx) {
    const { db, now, anchors: view } = ctx;
    const list = view.anchors;
    if (list.length < 2) return [];
    const out: CardDraft[] = [];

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
      const s = entityAnchorShare(m.paperIds, view);
      if (s.anchored < ANCHOR_BRIDGE_MIN_PAPERS) continue;
      const pair = topTwo(s.share);
      if (pair == null) continue;
      const [i, j] = pair;
      if (s.share[j] <= 0 || s.share[i] - s.share[j] > ANCHOR_BRIDGE_MAX_GAP) continue;
      const paperIds = [...new Set(m.paperIds)].sort(cmpStr);
      out.push({
        key: `anchor_bridge:${id}:${list[i].id}:${list[j].id}`, kind: "anchor_bridge", subjectKind: "method", subjectId: id,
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
        out.push({
          key: `anchor_bridge:${c.paperId}:${A.id}:${B.id}`, kind: "anchor_bridge", subjectKind: "paper", subjectId: c.paperId,
          payload: {
            name: titles.get(c.paperId) ?? UNTITLED, subject: "paper", anchorA: A.name, anchorB: B.name,
            shareA: round2(c.shareA), shareB: round2(c.shareB), papers: internal.get(c.paperId) ?? 0,
          },
          href: hrefOf.paper(c.paperId), anchorKey: A.id, occurredAt: now,
          magnitudeRaw: 1, // 크기 = 연결 논문 수(스펙 §3) — 논문은 자기 하나
          verify: DISCOVERY_VERIFY, paperIds: [c.paperId], actor: "system", subjectAlive: true,
        });
      }
    }
    return topByMagnitude(out, DISCOVERY_TOP);
  },
};

export const DISCOVERY_COLLECTORS: Collector[] = [gap, unopenedHub, authorMove, anchorBridge];
