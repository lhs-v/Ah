/**
 * 같은 사람 두 저자 행 찾기 — 결정론 규칙(LLM 없음 · 저자 스펙 §17.4 · 2026-11-18). 순수 판정(evaluatePair) + 재료 읽기(loadDuplicateMaterial) +
 * 한 바퀴(findDuplicates — 쌍마다 결과 auto | card | none, 자동 합치기 무리). 적용·카드 쓰기는 duplicate-run.ts.
 *
 * 후보 = 서재 저자 행(논문 행이 하나 이상 · 합쳐지지 않음) 중 이름이 이어지는 두 행(names.ts matchNames — 같은 성, 이름은 같음·가운데 이름 다름·
 * 머리글자·앞부분). 그중 같은 논문의 두 저자인 쌍은 늘 빼고(한 논문에 같은 사람이 두 번 적히지 않는다), 사람이 "다른 사람"이라고 한 쌍도 뺀다.
 * 근거(실DB 11-18 보정 — 서재 저자 자리의 60%가 저자 100명 넘는 보고서 17편에 있다: 그런 보고서 둘에 나란히 적힌 것은 "같은 조직"일 뿐이다):
 *   함께 쓴 사람(가까운) — 두 행이 각각 다른 논문에서 같은 사람(비교 키)과 함께 적혔고, 그 두 논문이 모두 저자 CLOSE_TEAM_MAX명 이하.
 *   함께 쓴 사람(큰 보고서) — 그 밖의 겹침(큰 보고서를 거친 것).
 *   같은 기관 — 두 행의 첫 쪽 소속(paper_authors.affiliations)이 같은 계열(기관 계열 맨 위)이고 해가 ±INSTITUTION_YEARS 안.
 *   같은 조직 — 같은 기관이거나, 논문에 저자 표시 없이 적힌 기관(바이라인·papers.org — paper_institutions)까지 넣어 같은 계열 ±INSTITUTION_YEARS.
 *   엇갈림 — 두 행이 같은 무렵(±1년) 첫 쪽 소속이 있는데 같은 계열이 하나도 없다(같은 기관 ±2년이 없다).
 *   흔한 이름 — 같은 꼴의 이름 행이 COMMON_ROWS 이상(꼴: exact = 비교 키 · middle = 성 + 첫 이름 · initial = 성 + 첫 글자 · prefix = 성 + 짧은 이름으로
 *     시작) 또는 우연히 겹칠 기대 수(성 행 수 × 같은 꼴 첫 이름 행 수 ÷ 서재 저자 행 수)가 COMMON_EXPECTED 이상.
 * 근거 조각(하나 = 증거 하나):
 *   close2      가까운 함께 쓴 사람 ≥ 2
 *   close1_inst 가까운 함께 쓴 사람 ≥ 1 ∧ 같은 기관
 *   exact_inst  이름이 글자 그대로 같고(비교 키) 흔하지 않음 ∧ 같은 기관
 *   org         앞부분 꼴이 아니고 드묾(기대 수 < ORG_RARE_EXPECTED) ∧ 함께 쓴 사람(어느 쪽이든) ≥ 2 ∧ 같은 조직 — 드문 이름이 같은 조직의
 *               보고서들에 나란히 적힘(같은 무렵 두 사람이면 한 보고서에 둘 다 적혔을 것이다 — 그런 쌍은 이미 빠졌다)
 * 결과:
 *   auto  엇갈림 없음 ∧ 앞부분 꼴 아님 ∧ 두 행 모두 검증기 판정 "모호" 아님 ∧ 사람이 되돌린 합치기가 없던 쌍 ∧ 조각 ≥ 1(흔한 이름이면 ≥ 2)
 *   card  auto가 아니고 근거가 있다 — 가까운 함께 쓴 사람 ≥ 1 ∨ 같은 기관 ∨ (흔하지 않음 ∧ (함께 쓴 사람 ≥ 2 ∨ 같은 조직))
 *   none  그 밖(흔한 이름이 큰 보고서에서만 겹친 것 포함 — 근거로 치지 않는다)
 * 자동 합치기 무리: auto 쌍을 이은 무리마다 모든 두 행이 이름이 이어지고·같은 논문 저자가 아니고·엇갈리지 않고·"다른 사람" 판단이 없을 때만 무리째
 * 하나로(정본 하나에 나머지를 붙인다 — 사슬을 만들지 않는다). 아니면 그 무리의 auto 쌍은 card로 내린다.
 * 정본(compareCanonical): 서재 논문 많은 순 → 신원 검증을 지남 → 이름이 긴 순(접은 글자 수) → 발음 기호가 있는 쪽(Łukasz) → S2 id 있음 → slug.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { authors, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { yearOf } from "@/lib/year";
import { aliasKey, loadInstitutionContext } from "@/institutions/rebuild";
import { institutionFamily } from "@/institutions/family";
import { loadAuthorPersonRelations } from "@/institutions/relations";
import { matchNames, nameKey, nameParts, type NameMatch } from "./names";

export const DUPLICATE_RULE_VERSION = "am1";
/** 함께 쓴 사람을 "가까운" 근거로 치는 논문의 저자 수 상한. */
export const CLOSE_TEAM_MAX = 50;
/** 같은 기관·같은 조직의 해 차이 상한. */
export const INSTITUTION_YEARS = 2;
/** 같은 꼴 이름 행이 이만큼이면 흔한 이름. */
export const COMMON_ROWS = 3;
/** 우연히 겹칠 기대 수가 이만큼이면 흔한 이름. */
export const COMMON_EXPECTED = 0.5;
/** "같은 조직" 조각(org)은 이보다 드문 이름에만 — 그 조각은 큰 보고서 겹침이 근거라 이름이 드물어야 한다(실DB 보정: 0.15~0.5 띠에 흔한 두 음절 이름과
 *  "머리글자 + 전체 가운데 이름" 오판이 모였다). */
export const ORG_RARE_EXPECTED = 0.15;
/** 카드·근거에 싣는 함께 쓴 사람 이름 수. */
const COAUTHOR_NAMES = 8;

export type DuplicateOutcome = "auto" | "card" | "none";
export type EvidencePiece = "close2" | "close1_inst" | "exact_inst" | "org";

/** 한 행의 재료 — 서재 저자(논문 행 ≥ 1 · 합쳐지지 않음). */
export type DupAuthor = {
  id: string; name: string; slug: string; s2AuthorId: string | null; verified: boolean; ambiguous: boolean;
  paperIds: readonly string[];
};
export type DupPaper = { id: string; title: string; year: number | null; authorIds: readonly string[] };
/** 첫 쪽 소속 하나(계열 맨 위 · 해) · 바이라인(저자 표시 없는 기관) 하나. */
export type DupPlace = { familyId: string; year: number };

export type DuplicateMaterial = {
  authors: ReadonlyMap<string, DupAuthor>;
  papers: ReadonlyMap<string, DupPaper>;
  /** 저자 → 첫 쪽 소속(계열·해) */
  printed: ReadonlyMap<string, readonly DupPlace[]>;
  /** 논문 → 저자 표시 없이 적힌 기관(계열 맨 위) */
  bylines: ReadonlyMap<string, readonly string[]>;
  /** 계열 id → 이름(근거 글) */
  familyName: ReadonlyMap<string, string>;
  /** "다른 사람" 판단이 서 있는 쌍(pairKey) */
  distinct: ReadonlySet<string>;
  /** 사람이 되돌린 합치기가 있었던 쌍(pairKey) */
  undone: ReadonlySet<string>;
};

/** 쌍 열쇠 — 두 id를 코드유닛 순으로. */
export const pairKey = (a: string, b: string): string => (cmpStr(a, b) <= 0 ? `${a}:${b}` : `${b}:${a}`);

export type DuplicateEvidence = {
  version: string;
  match: NameMatch;
  names: { a: string; b: string };
  /** 가까운 함께 쓴 사람 — 수와 이름(최대 COAUTHOR_NAMES, 코드유닛 순) */
  closeCoauthors: number;
  closeCoauthorNames: string[];
  /** 큰 보고서를 거친 함께 쓴 사람 수 */
  reportCoauthors: number;
  /** 같은 기관 — 계열 이름과 두 행의 해(가장 가까운 짝 하나씩) */
  sameInstitution: { name: string; years: [number, number] }[];
  sameOrg: boolean;
  conflict: boolean;
  common: { rows: number; expected: number; common: boolean };
  ambiguous: boolean;
  undoneBefore: boolean;
  pieces: EvidencePiece[];
  papers: { a: number; b: number };
};

export type DuplicatePair = { a: string; b: string; outcome: DuplicateOutcome; evidence: DuplicateEvidence };

// ── 색인(재료 한 벌에서 한 번) ───────────────────────────────────────────────────────────────

type Coauthor = { minTeam: number; display: string };
type DupIndex = {
  m: DuplicateMaterial;
  /** 저자 → 함께 쓴 사람(비교 키 → 그 연결의 가장 작은 팀 크기·이름) */
  coauthors: Map<string, Map<string, Coauthor>>;
  keyOf: Map<string, string>;
  total: number;
  keyRows: Map<string, number>;
  surnameRows: Map<string, number>;
  /** 성 → 그 성의 행들의 첫 이름(접은 낱말) */
  firstsBySurname: Map<string, string[]>;
  /** 모든 행의 첫 이름 */
  firsts: string[];
};

const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

function buildIndex(m: DuplicateMaterial): DupIndex {
  const keyOf = new Map<string, string>();
  const keyRows = new Map<string, number>();
  const surnameRows = new Map<string, number>();
  const firstsBySurname = new Map<string, string[]>();
  const firsts: string[] = [];
  for (const a of m.authors.values()) {
    const k = nameKey(a.name);
    keyOf.set(a.id, k);
    bump(keyRows, k);
    const p = nameParts(a.name);
    if (!p) continue;
    bump(surnameRows, p.surname);
    const f = p.given[0] ?? "";
    firstsBySurname.set(p.surname, [...(firstsBySurname.get(p.surname) ?? []), f]);
    firsts.push(f);
  }
  const coauthors = new Map<string, Map<string, Coauthor>>();
  for (const a of m.authors.values()) {
    const map = new Map<string, Coauthor>();
    for (const pid of a.paperIds) {
      const paper = m.papers.get(pid);
      if (!paper) continue;
      const team = paper.authorIds.length;
      for (const o of paper.authorIds) {
        if (o === a.id) continue;
        const other = m.authors.get(o);
        if (!other) continue;
        const k = keyOf.get(o)!;
        const prev = map.get(k);
        if (!prev || team < prev.minTeam) map.set(k, { minTeam: team, display: prev?.display ?? other.name });
      }
    }
    coauthors.set(a.id, map);
  }
  return { m, coauthors, keyOf, total: m.authors.size, keyRows, surnameRows, firstsBySurname, firsts };
}

/** 같은 꼴 첫 이름인가(흔한 이름 셈 — 머리주석의 꼴). */
function sameFirstClass(match: NameMatch, fa: string, fb: string): (f: string) => boolean {
  if (match === "initial") return (f) => f !== "" && f[0] === fa[0];
  if (match === "prefix") {
    const short = fa.length <= fb.length ? fa : fb;
    return (f) => f.startsWith(short);
  }
  return (f) => f === fa;
}

function commonness(ix: DupIndex, a: DupAuthor, b: DupAuthor, match: NameMatch): DuplicateEvidence["common"] {
  const pa = nameParts(a.name)!;
  const pb = nameParts(b.name)!;
  const fa = pa.given[0] ?? "";
  const fb = pb.given[0] ?? "";
  const inClass = sameFirstClass(match, fa, fb);
  const rows = match === "exact" ? ix.keyRows.get(ix.keyOf.get(a.id)!) ?? 0 : (ix.firstsBySurname.get(pa.surname) ?? []).filter(inClass).length;
  const given = ix.firsts.filter(inClass).length;
  const expected = ix.total === 0 ? 0 : ((ix.surnameRows.get(pa.surname) ?? 0) * given) / ix.total;
  const rounded = Math.round(expected * 1000) / 1000;
  return { rows, expected: rounded, common: rows >= COMMON_ROWS || expected >= COMMON_EXPECTED };
}

/** 첫 쪽·바이라인 소속 → 같은 계열 짝(±해). 가장 가까운 해 짝을 계열마다 하나. */
function sameFamilies(xs: readonly DupPlace[], ys: readonly DupPlace[], window: number): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  for (const x of xs) for (const y of ys) {
    if (x.familyId !== y.familyId || Math.abs(x.year - y.year) > window) continue;
    const prev = out.get(x.familyId);
    if (!prev || Math.abs(x.year - y.year) < Math.abs(prev[0] - prev[1])) out.set(x.familyId, [x.year, y.year]);
  }
  return out;
}

const bylinePlaces = (m: DuplicateMaterial, a: DupAuthor): DupPlace[] =>
  a.paperIds.flatMap((pid) => {
    const year = m.papers.get(pid)?.year;
    return year == null ? [] : (m.bylines.get(pid) ?? []).map((familyId) => ({ familyId, year }));
  });

// ── 한 쌍 ───────────────────────────────────────────────────────────────────────────────────

const sharePaper = (a: DupAuthor, b: DupAuthor): boolean => {
  const s = new Set(a.paperIds);
  return b.paperIds.some((p) => s.has(p));
};

/** 한 쌍의 근거와 결과(머리주석). 이름이 이어지지 않거나 같은 논문의 두 저자이거나 "다른 사람" 판단이 서 있으면 null(후보가 아니다). */
function evaluate(ix: DupIndex, a: DupAuthor, b: DupAuthor): DuplicatePair | null {
  const match = matchNames(a.name, b.name);
  if (match == null || sharePaper(a, b) || ix.m.distinct.has(pairKey(a.id, b.id))) return null;
  const ca = ix.coauthors.get(a.id)!;
  const cb = ix.coauthors.get(b.id)!;
  const own = new Set([ix.keyOf.get(a.id), ix.keyOf.get(b.id)]);
  const close: string[] = [];
  let report = 0;
  for (const [k, x] of ca) {
    const y = cb.get(k);
    if (!y || own.has(k)) continue;
    if (Math.max(x.minTeam, y.minTeam) <= CLOSE_TEAM_MAX) close.push(x.display);
    else report++;
  }
  close.sort(cmpStr);
  const pa = ix.m.printed.get(a.id) ?? [];
  const pb = ix.m.printed.get(b.id) ?? [];
  const inst = sameFamilies(pa, pb, INSTITUTION_YEARS);
  const sameInstitution = [...inst].map(([id, years]) => ({ name: ix.m.familyName.get(id) ?? id, years }))
    .sort((x, y) => cmpStr(x.name, y.name));
  const sameOrg = inst.size > 0 || sameFamilies([...pa, ...bylinePlaces(ix.m, a)], [...pb, ...bylinePlaces(ix.m, b)], INSTITUTION_YEARS).size > 0;
  const conflict = inst.size === 0 && pa.some((x) => pb.some((y) => Math.abs(x.year - y.year) <= 1));
  const common = commonness(ix, a, b, match);
  const shared = close.length + report;
  const pieces: EvidencePiece[] = [];
  if (close.length >= 2) pieces.push("close2");
  if (close.length >= 1 && inst.size > 0) pieces.push("close1_inst");
  if (match === "exact" && !common.common && inst.size > 0) pieces.push("exact_inst");
  if (match !== "prefix" && !common.common && common.expected < ORG_RARE_EXPECTED && shared >= 2 && sameOrg) pieces.push("org");
  const ambiguous = a.ambiguous || b.ambiguous;
  const undoneBefore = ix.m.undone.has(pairKey(a.id, b.id));
  const auto = !conflict && match !== "prefix" && !ambiguous && !undoneBefore && pieces.length >= (common.common ? 2 : 1);
  const card = !auto && (close.length >= 1 || inst.size > 0 || (!common.common && (shared >= 2 || sameOrg)));
  const evidence: DuplicateEvidence = {
    version: DUPLICATE_RULE_VERSION, match, names: { a: a.name, b: b.name },
    closeCoauthors: close.length, closeCoauthorNames: close.slice(0, COAUTHOR_NAMES), reportCoauthors: report,
    sameInstitution, sameOrg, conflict, common, ambiguous, undoneBefore, pieces,
    papers: { a: a.paperIds.length, b: b.paperIds.length },
  };
  return { a: a.id, b: b.id, outcome: auto ? "auto" : card ? "card" : "none", evidence };
}

/** 정본 순서 — 서재 논문 많은 순 → 검증을 지남 → 접은 글자 수 많은 순 → 발음 기호(ASCII 밖 글자) 많은 순 → S2 id 있음 → slug. */
export function compareCanonical(a: DupAuthor, b: DupAuthor): number {
  const nonAscii = (s: string) => [...s].filter((c) => c.charCodeAt(0) > 127).length;
  return b.paperIds.length - a.paperIds.length
    || Number(b.verified) - Number(a.verified)
    || nameKey(b.name).length - nameKey(a.name).length
    || nonAscii(b.name) - nonAscii(a.name)
    || Number(b.s2AuthorId != null) - Number(a.s2AuthorId != null)
    || cmpStr(a.slug, b.slug);
}

// ── 한 바퀴 ─────────────────────────────────────────────────────────────────────────────────

/** 자동 합치기 무리 하나 — 정본과 붙일 행(붙일 행과 정본 쌍의 근거). */
export type MergeCluster = { canonicalId: string; members: { id: string; evidence: DuplicateEvidence }[] };
/** 카드 하나 — 합치면 남을 행(정본 순서) · 합쳐질 행. */
export type DuplicateCard = { canonicalId: string; absorbedId: string; evidence: DuplicateEvidence };
export type DuplicateFindings = {
  /** 후보 쌍 전부(이름 순) — 결과는 무리 판정 뒤(무리가 깨지면 auto → card) */
  pairs: DuplicatePair[];
  clusters: MergeCluster[];
  cards: DuplicateCard[];
  /** 같은 논문의 두 저자라 뺀 이름 이어짐 쌍 수 */
  coAuthorPairs: number;
};

function find(parent: Map<string, string>, x: string): string {
  let r = x;
  while (parent.get(r) !== r) r = parent.get(r)!;
  parent.set(x, r);
  return r;
}

/** 한 바퀴(머리주석) — 순수. */
export function findDuplicates(m: DuplicateMaterial): DuplicateFindings {
  const ix = buildIndex(m);
  // 비교 묶음 — 같은 성(이름 이어짐은 성이 같아야 한다) · 같은 비교 키(낱말 가르기만 다른 같은 이름 — "van den Oord"·"Vandenoord").
  const groups0 = new Map<string, DupAuthor[]>();
  for (const a of m.authors.values()) {
    const p = nameParts(a.name);
    if (p) groups0.set(`s:${p.surname}`, [...(groups0.get(`s:${p.surname}`) ?? []), a]);
    const k = ix.keyOf.get(a.id)!;
    if (k !== "") groups0.set(`k:${k}`, [...(groups0.get(`k:${k}`) ?? []), a]);
  }
  const pairs = new Map<string, DuplicatePair>();
  const seen = new Set<string>();
  let coAuthorPairs = 0;
  for (const list of [...groups0.values()]) {
    const sorted = [...list].sort((x, y) => cmpStr(x.id, y.id));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const [a, b] = [sorted[i], sorted[j]];
        const key = pairKey(a.id, b.id);
        if (seen.has(key)) continue;
        seen.add(key);
        if (matchNames(a.name, b.name) == null) continue;
        if (sharePaper(a, b)) { coAuthorPairs++; continue; }
        const r = evaluate(ix, a, b);
        if (r) pairs.set(key, r);
      }
    }
  }

  // 자동 합치기 무리 — auto 쌍을 잇고, 무리 안의 모든 두 행이 후보 쌍이고 엇갈림·모호·되돌린 합치기가 없을 때만 무리째.
  const parent = new Map<string, string>();
  for (const p of pairs.values()) {
    if (p.outcome !== "auto") continue;
    for (const id of [p.a, p.b]) if (!parent.has(id)) parent.set(id, id);
    parent.set(find(parent, p.a), find(parent, p.b));
  }
  const groups = new Map<string, string[]>();
  for (const id of parent.keys()) groups.set(find(parent, id), [...(groups.get(find(parent, id)) ?? []), id]);
  const clusters: MergeCluster[] = [];
  const inCluster = new Map<string, number>();
  for (const ids of groups.values()) {
    const members = ids.map((id) => m.authors.get(id)!).sort(compareCanonical);
    let ok = true;
    for (let i = 0; i < members.length && ok; i++) for (let j = i + 1; j < members.length && ok; j++) {
      const e = pairs.get(pairKey(members[i].id, members[j].id))?.evidence;
      ok = e != null && !e.conflict && !e.ambiguous && !e.undoneBefore;
    }
    if (!ok) {
      for (const x of members) for (const y of members) {
        const p = pairs.get(pairKey(x.id, y.id));
        if (p && p.outcome === "auto") p.outcome = "card";
      }
      continue;
    }
    const [canonical, ...rest] = members;
    clusters.push({ canonicalId: canonical.id, members: rest.map((r) => ({ id: r.id, evidence: pairs.get(pairKey(r.id, canonical.id))!.evidence })) });
    for (const x of members) inCluster.set(x.id, clusters.length - 1);
  }

  // 카드 — 이번 바퀴에 합쳐질 행이 낀 쌍은 뺀다(합친 뒤 다음 바퀴가 정본으로 다시 본다).
  const cards: DuplicateCard[] = [];
  for (const p of pairs.values()) {
    if (p.outcome !== "card" || inCluster.has(p.a) || inCluster.has(p.b)) continue;
    const [c, x] = [m.authors.get(p.a)!, m.authors.get(p.b)!].sort(compareCanonical);
    cards.push({ canonicalId: c.id, absorbedId: x.id, evidence: p.evidence });
  }
  const byNames = (x: { evidence: DuplicateEvidence }, y: { evidence: DuplicateEvidence }) =>
    cmpStr(x.evidence.names.a, y.evidence.names.a) || cmpStr(x.evidence.names.b, y.evidence.names.b);
  clusters.sort((x, y) => cmpStr(m.authors.get(x.canonicalId)!.name, m.authors.get(y.canonicalId)!.name) || cmpStr(x.canonicalId, y.canonicalId));
  return { pairs: [...pairs.values()].sort(byNames), clusters, cards: cards.sort(byNames), coAuthorPairs };
}

// ── 재료 읽기 ────────────────────────────────────────────────────────────────────────────────

const VERIFIED: readonly string[] = ["confirmed", "corrected"];
/** 저자 표시 없이 적힌 기관의 링크 종류(paper_institutions.via) — 바이라인·papers.org. */
const BYLINE_VIA = ["paper_byline", "paper_org"] as const;

/** 재료 한 벌(읽기만) — 서재 저자 행(논문 행 ≥ 1 · 합쳐지지 않음) · 그 논문들 · 첫 쪽 소속(별칭 원장 → 기관 → 계열 맨 위) · 바이라인 · 판단. */
export async function loadDuplicateMaterial(db: Db): Promise<DuplicateMaterial> {
  const rows = await db.select({
    paperId: paperAuthors.paperId, authorId: paperAuthors.authorId, affiliations: paperAuthors.affiliations,
  }).from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId)).where(isNull(authors.mergedIntoId));
  const authorIds = [...new Set(rows.map((r) => r.authorId))];
  const paperIds = [...new Set(rows.map((r) => r.paperId))];
  const authorRows = authorIds.length === 0 ? [] : await db.select({
    id: authors.id, name: authors.name, slug: authors.slug, s2AuthorId: authors.s2AuthorId, verdict: authors.identityVerdict,
  }).from(authors).where(and(isNull(authors.mergedIntoId), inArray(authors.id, authorIds)));
  const paperRows = paperIds.length === 0 ? [] : await db.select({
    id: papers.id, title: papers.title, publicationDate: papers.publicationDate,
  }).from(papers).where(inArray(papers.id, paperIds));
  const ctx = await loadInstitutionContext(db);
  const family = institutionFamily(ctx.insts);
  const familyName = new Map([...ctx.insts.values()].map((i) => [i.id, i.name] as const));

  const yearOfPaper = new Map(paperRows.map((p) => [p.id, yearOf(p.publicationDate)] as const));
  const papersOf = new Map<string, string[]>();
  const authorsOf = new Map<string, string[]>();
  const printed = new Map<string, DupPlace[]>();
  for (const r of rows) {
    papersOf.set(r.authorId, [...(papersOf.get(r.authorId) ?? []), r.paperId]);
    authorsOf.set(r.paperId, [...(authorsOf.get(r.paperId) ?? []), r.authorId]);
    const year = yearOfPaper.get(r.paperId);
    if (year == null) continue;
    for (const raw of r.affiliations) {
      const inst = raw.trim() === "" ? undefined : ctx.aliasMap.get(aliasKey(raw));
      if (inst) printed.set(r.authorId, [...(printed.get(r.authorId) ?? []), { familyId: family.topOf(inst), year }]);
    }
  }
  const bylines = new Map<string, string[]>();
  if (paperIds.length > 0) {
    const links = await db.select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId })
      .from(paperInstitutions).where(and(inArray(paperInstitutions.paperId, paperIds), inArray(paperInstitutions.via, [...BYLINE_VIA])));
    for (const l of links) bylines.set(l.paperId, [...new Set([...(bylines.get(l.paperId) ?? []), family.topOf(l.institutionId)])]);
  }
  const distinct = new Set<string>();
  const undone = new Set<string>();
  for (const r of await loadAuthorPersonRelations(db, { includeSuperseded: true })) {
    if (r.kind === "distinct_from" && r.current) distinct.add(pairKey(r.subjectId, r.objectId));
    const by = (r.evidence?.retracted as { by?: string } | undefined)?.by;
    if (r.kind === "merged_into" && !r.current && by === "user") undone.add(pairKey(r.subjectId, r.objectId));
  }
  const authorMap = new Map<string, DupAuthor>(authorRows.map((a) => [a.id, {
    id: a.id, name: a.name, slug: a.slug, s2AuthorId: a.s2AuthorId,
    verified: a.verdict != null && VERIFIED.includes(a.verdict), ambiguous: a.verdict === "ambiguous",
    paperIds: [...new Set(papersOf.get(a.id) ?? [])].sort(cmpStr),
  }] as const));
  const paperMap = new Map<string, DupPaper>(paperRows.map((p) => [p.id, {
    id: p.id, title: p.title ?? "", year: yearOfPaper.get(p.id) ?? null, authorIds: authorsOf.get(p.id) ?? [],
  }] as const));
  return { authors: authorMap, papers: paperMap, printed, bylines, familyName, distinct, undone };
}
