/**
 * 엔티티 지도 로더(엔티티 지도 스펙 §5 · 골격 Task 5). DB 읽기만 하고 계산은 전부 build.ts가 한다.
 * 요청당 1회 부르고 캐시하지 않는다. 앵커·별칭 교체가 즉시 반영돼야 한다(anchors/load.ts 관례).
 *
 * 읽는 것:
 * - papers(status ready)
 * - paper_institutions 또는 paper_authors
 * - citations(status auto/approved — 선은 tier load만 · 서재 인용 citedBy는 하중·명목 모두: 홈의 논문 "서재 인용"과 같은 술어)
 * - institutions(흡수 제외)
 * - authors(current_affiliation)
 * - 별칭 원장(loadAliasMap)
 * - institutionMovements · loadPaperAnchors
 *
 * 규칙:
 * - 논문 연도는 publicationDate 앞 4자리 정수이고, 없거나 숫자가 아니면 null이다.
 * - 논문 slug는 id다. papers에 slug 컬럼이 없고, 링크는 /papers/[id]다.
 * - 흡수 기관(merged_into_id not null)은 엔티티가 아니다. parentId는 계열 맨 위(family.ts topOf — 흡수처 해소 뒤 상위, 계열 한 규칙)이고
 *   자기 자신이 맨 위면 null이다. build의 "접기"는 이 칸을 따를 뿐이다(접는 규칙은 family.ts 하나).
 * - 저자 렌즈 hullGroup은 current_affiliation을 별칭 원장으로 접은 기관 id다(loadAliasMap이 흡수처까지 해소한다). 없으면 null이다.
 *   저자 엔티티는 ready 논문 멤버십이 있는 저자만이다(4천 명 전량을 build에 넘기지 않는다).
 * - 이동은 한 규칙(movement.ts — 접기 none·꼬리 포함)이고, 접기가 켜지면 build가 끝점을 노드 접기(위 parentId)로 접는다 — family 열의
 *   이동과 같다. 선의 "N명"은 쌍마다 서로 다른 저자(edges.ts moveEdges → movement.ts moversByPair).
 * - 이동 근거 papers는 그 저자의 도착 기관 ready 논문 전부다. source "current"(도착 = 현재 소속) 이동은 [null] 한 줄이다(3차 판정).
 *   source "observation"(도착 = 뒤 판 첫 쪽·각주 관찰)은 그 관찰의 논문 한 줄이다(도착 기관 소속으로 쓴 논문이 아직 없을 수 있다).
 *   판정 기준은 paper_authors.affiliation이 별칭 원장으로 도착 기관에 접히는지다(institutionMovements와 같은 첫 소속 규칙).
 *   단순함을 위해 이동 연도로 거르지 않는다.
 * - `오간 사람` 렌즈(moveLog — entity-map/moves.ts)는 같은 칸 열(접기 none·꼬리 포함)을 한 번 읽어 선과 함께 낸다. 신원 검증 여부는
 *   authors.identity_verdict(confirmed·corrected = 검증을 지남).
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { authors, citations, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { movesOf } from "@/institutions/movement";
import { loadPositionsBook } from "@/institutions/positions";
import { affiliationGlance, type SourcePaper } from "@/institutions/position-view";
import { institutionFamily } from "@/institutions/family";
import { aliasKey, loadAliasMap, loadInstitutionsById, type InstitutionRow } from "@/institutions/rebuild";
import { buildEntityMap, type BuildInput } from "./build";
import { buildMoveLog } from "./moves";
import { cmpStr } from "@/lib/cmp";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";
import type { EntityMap, Lens, MoveLog } from "./types";
import { yearOf } from "@/lib/year";

/** 논문마다 기관(접기 전 id · 계열 맨 위 id)별로 그 소속으로 적힌 저자(이름 · 저자 순서) — 맥락 줄의 "이 별의 X 저자" 재료. */
type LeadBook = { byInst: Map<string, Map<string, { name: string; position: number }[]>>; byTop: Map<string, Map<string, { name: string; position: number }[]>> };
type Material = Pick<BuildInput, "entities" | "memberships" | "moves" | "authorCountOf" | "hullNames"> & { moveLog?: MoveLog; leads?: LeadBook };

/** 신원 검증을 지난 판정(오간 사람 렌즈 — 나머지는 `확인 전`). */
const VERIFIED_VERDICTS = ["confirmed", "corrected"] as const;

async function institutionMaterial(
  db: Db, insts: Map<string, InstitutionRow>, ready: Set<string>, papersById: ReadonlyMap<string, SourcePaper>,
): Promise<Material> {
  const family = institutionFamily(insts);
  const entities = [...insts.values()]
    .filter((i) => i.mergedIntoId == null)
    .map((i) => {
      const top = family.topOf(i.id);
      return { id: i.id, slug: i.slug, name: i.name, parentId: top === i.id ? null : top, hullGroup: null };
    })
    .sort((a, b) => cmpStr(a.slug, b.slug));
  // 별칭 맵은 한 번 읽어 이동 계산과 근거 매핑이 나눠 쓴다(감사 A76 — 전엔 institutionMovements가 기관 전량·별칭을 다시 읽었다).
  // 칸 열도 한 번 — 선(접기 none 이동)과 `오간 사람` 렌즈(같은 열을 계열로 접는다)가 나눠 쓴다.
  const aliasMap = await loadAliasMap(db, insts);
  // 칸 열은 자리 책으로 읽는다(접기 none·확인 칸 포함 — loadAuthorColumns와 같은 열) — 그때 이름의 지금 기관(ctx.nowOf)과 자리 한 벌(byId)을 오간 사람
  // 카드(합쳐진 기관 · 사람 카드)가 쓴다.
  const [links, book, affRows, listedRows] = await Promise.all([
    db.select({ paperId: paperInstitutions.paperId, entityId: paperInstitutions.institutionId }).from(paperInstitutions),
    loadPositionsBook(db, { checks: true }, { insts, aliasMap }),
    db.select({ authorId: paperAuthors.authorId, paperId: paperAuthors.paperId, affiliation: paperAuthors.affiliation })
      .from(paperAuthors).where(isNotNull(paperAuthors.affiliation)),
    // 맥락 줄 재료 — 논문에 적힌 소속 전부(affiliations · 겸직은 두 기관에 각각)와 저자 순서·이름(기관 재구축 ①과 같은 칸).
    db.select({ paperId: paperAuthors.paperId, position: paperAuthors.position, affiliations: paperAuthors.affiliations, name: authors.name })
      .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId)),
  ]);
  const columns = book.columns;
  const rawMoves = movesOf(columns);
  const memberships = links.filter((l) => ready.has(l.paperId));
  // (저자, 기관) → 그 기관 소속으로 쓴 ready 논문 — 이동 근거
  const at = new Map<string, string[]>();
  for (const r of affRows) {
    if (!ready.has(r.paperId)) continue;
    const inst = aliasMap.get(aliasKey(r.affiliation!));
    if (!inst) continue;
    const key = `${r.authorId}|${inst}`;
    at.set(key, [...(at.get(key) ?? []), r.paperId]);
  }
  const moves = rawMoves.map((m) => ({
    authorSlug: m.authorSlug, authorName: m.authorName, fromId: m.fromId, toId: m.toId, year: m.year,
    // current 꼬리(도착 = 현재 소속)는 서재 논문이 없다 — 근거 한 줄 null(3차 판정). observation 도착은 그 관찰의 논문(뒤 판·각주).
    // paper 도착은 그 기관 소속 논문들.
    papers: m.source === "current" ? [null]
      : m.source === "observation" ? [m.toCell.paperId]
      : [...(at.get(`${m.authorId}|${m.toId}`) ?? [])].sort(cmpStr),
  }));
  const moverIds = [...new Set(rawMoves.map((m) => m.authorId))];
  const verified = new Set(moverIds.length === 0 ? [] : (await db.select({ id: authors.id }).from(authors)
    .where(and(inArray(authors.id, moverIds), inArray(authors.identityVerdict, [...VERIFIED_VERDICTS])))).map((r) => r.id));
  // 사람 카드(옮긴 사람마다 — 카드의 해 사슬을 누르면) — 같은 자리 책을 읽는다(논문 저자 줄 · 기관 사람 표와 같은 카드).
  const moveLog = buildMoveLog({
    columns, topOf: family.topOf, onSky: ready, verified, nowOf: book.ctx.nowOf, papers: papersById, people: book.byId,
    institutions: new Map([...insts.values()].map((i) => [i.id, { name: i.name, slug: i.slug }] as const)),
  });
  const leads: LeadBook = { byInst: new Map(), byTop: new Map() };
  const put = (m: LeadBook["byInst"], inst: string, paperId: string, who: { name: string; position: number }) => {
    const byPaper = m.get(inst) ?? new Map<string, { name: string; position: number }[]>();
    const list = byPaper.get(paperId) ?? [];
    if (!list.some((x) => x.position === who.position)) list.push(who);
    byPaper.set(paperId, list);
    m.set(inst, byPaper);
  };
  for (const r of listedRows) {
    if (!ready.has(r.paperId)) continue;
    const instIds = new Set((r.affiliations ?? []).flatMap((a) => { const id = aliasMap.get(aliasKey(a)); return id ? [id] : []; }));
    for (const inst of instIds) {
      put(leads.byInst, inst, r.paperId, { name: r.name, position: r.position });
      put(leads.byTop, family.topOf(inst), r.paperId, { name: r.name, position: r.position });
    }
  }
  return { entities, memberships, moves, moveLog, leads };
}

/** 노드의 논문마다 그 기관 소속으로 적힌 저자 — 저자 순서가 가장 앞인 이름 + 나머지 수(맥락 줄 "Alec Radford 외 2명"). */
function leadsOf(book: LeadBook, collapsed: boolean, nodeId: string, paperIds: readonly string[]): Record<string, { first: string; more: number }> | undefined {
  const byPaper = (collapsed ? book.byTop : book.byInst).get(nodeId);
  if (!byPaper) return undefined;
  const out: Record<string, { first: string; more: number }> = {};
  for (const p of paperIds) {
    const list = byPaper.get(p);
    if (!list || list.length === 0) continue;
    const first = [...list].sort((a, b) => a.position - b.position)[0];
    out[p] = { first: first.name, more: list.length - 1 };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function authorMaterial(db: Db, insts: Map<string, InstitutionRow>, ready: Set<string>): Promise<Material> {
  const [links, authorRows, aliasMap] = await Promise.all([
    db.select({ paperId: paperAuthors.paperId, entityId: paperAuthors.authorId }).from(paperAuthors),
    db.select({ id: authors.id, slug: authors.slug, name: authors.name, currentAffiliation: authors.currentAffiliation }).from(authors),
    loadAliasMap(db, insts),
  ]);
  const memberships = links.filter((l) => ready.has(l.paperId));
  const authorCountOf = new Map<string, number>();
  for (const m of memberships) authorCountOf.set(m.paperId, (authorCountOf.get(m.paperId) ?? 0) + 1);
  const active = new Set(memberships.map((m) => m.entityId));
  const entities = authorRows
    .filter((a) => active.has(a.id))
    .map((a) => ({
      id: a.id, slug: a.slug, name: a.name, parentId: null,
      hullGroup: a.currentAffiliation ? aliasMap.get(aliasKey(a.currentAffiliation)) ?? null : null,
    }))
    .sort((a, b) => cmpStr(a.slug, b.slug));
  const hullNames = new Map([...insts.values()].map((i) => [i.id, i.name] as const));
  return { entities, memberships, authorCountOf, hullNames };
}

/** 저자 렌즈 노드에 소속 한 마디(affiliationGlance — 저자 페이지 머리·이력과 같은 함수)를 붙인다 · 노드 저자만 자리 책을 읽는다(503명 60ms대). */
async function withAffiliations(db: Db, map: EntityMap, insts: Map<string, InstitutionRow>): Promise<EntityMap> {
  if (map.nodes.length === 0) return map;
  const book = await loadPositionsBook(db, { checks: true, authorIds: map.nodes.map((n) => n.id) }, { insts });
  return {
    ...map,
    nodes: map.nodes.map((n) => {
      const a = affiliationGlance({ positions: book.byId.get(n.id) ?? null, insts: book.insts, ctx: book.ctx });
      return a ? { ...n, affiliation: a } : n;
    }),
  };
}

export async function loadEntityMap(db: Db, lens: Lens, opts: { collapseParents: boolean; minPapers?: number }): Promise<EntityMap> {
  const [paperRows, view, insts, citeRows] = await Promise.all([
    db.select({ id: papers.id, title: papers.title, publicationDate: papers.publicationDate, arxivId: papers.arxivId }).from(papers).where(eq(papers.status, "ready")),
    loadPaperAnchors(db),
    loadInstitutionsById(db),
    db.select({ citing: citations.citingId, cited: citations.citedId, tier: citations.tier }).from(citations)
      .where(inArray(citations.status, CONFIRMED_CITATION_STATUSES)),
  ]);
  const ready = new Set(paperRows.map((p) => p.id));
  const citers = citeRows.filter((c) => ready.has(c.citing) && ready.has(c.cited));
  const paperList: BuildInput["papers"] = paperRows
    .map((p) => ({ id: p.id, slug: p.id, title: p.title ?? "", year: yearOf(p.publicationDate), anchorId: paperAnchorOf(view, p.id).anchorId }))
    .sort((a, b) => cmpStr(a.id, b.id));
  const papersById = new Map(paperRows.map((p) => [p.id, { title: p.title, arxivId: p.arxivId }] as const));
  const { moveLog, leads, ...material } = lens === "institution" ? await institutionMaterial(db, insts, ready, papersById) : await authorMaterial(db, insts, ready);
  const map = buildEntityMap({
    lens,
    collapseParents: opts.collapseParents,
    minPapers: opts.minPapers,
    papers: paperList,
    anchors: view.anchors.map((a) => ({ id: a.id, name: a.name, hue: a.hue })), // assignAnchors가 position 순으로 준다
    cites: citers.filter((c) => c.tier === "load"),
    citers,
    ...material,
  });
  const withLeads = leads
    ? { ...map, nodes: map.nodes.map((n) => { const l = leadsOf(leads, opts.collapseParents, n.id, n.paperIds); return l ? { ...n, leads: l } : n; }) }
    : lens === "author" ? await withAffiliations(db, map, insts) : map;
  return moveLog ? { ...withLeads, moveLog } : withLeads;
}
