/**
 * 기관 파생 재구축(기관 스펙 §3.4·§7·§15.2) — paper_institutions의 **유일한 원천**. 별칭이 바뀌는 모든 경로
 * (applySeedAliases — 소속 읽기 잡·s2 잡 회차 뒤 · 승격 apply·재지정·되돌리기)가 같은 트랜잭션에서 통째로 다시 만든다.
 * 증분 갱신 없음. 결정론(같은 aliases·paper_authors.affiliations·papers.printed_affiliations·papers.org → 같은 행 집합·같은 INSERT 순서).
 * 원천은 **논문에 적힌 소속** 하나다(§15 — S2 저자 프로필 문자열은 날짜가 없어 링크 원천이 아니다. authors.s2_affiliations는 읽지 않는다):
 *   ① 저자별 — paper_authors.affiliations **배열 전부**(그 논문 첫 쪽에 그 저자로 적힌 소속, §15.1). 겸직 저자는 두 기관에 각 +1,
 *      같은 저자의 같은 기관은 표기가 여럿이어도 1회(기관 후속 ⑤). affiliation 컬럼은 읽지 않는다(배열의 첫 항목일 뿐).
 *   ② 바이라인 — papers.printed_affiliations에서 저자 위치 없이 적힌 논문 당시 기관(팀 바이라인·목록 밖 저자의 소속 —
 *      printed-shape bylineNames) → via paper_byline, author_count 0. ①에 이미 있는 기관은 건너뛴다(저자 수가 있는 행이 남는다).
 *   ③ papers.org — 그 논문에 ①②가 **하나도 없을 때만**(모기업 수준 값이 세밀한 값을 덮지 않게).
 * 재구축은 aliases를 **읽기만** 한다 — 사용자·LLM 결정은 aliases에만 산다(§12 위험 3).
 *
 * 키 규칙: institution_aliases.raw는 전처리 **전** 원문을 trim만 한 값(§3.2) — 원천 문자열과의 조인도
 * aliasKey(= trim) 하나로만 한다. 여기서 preprocess를 쓰면 pk와 조인 키가 갈라져 재구축이 비결정론이 된다.
 * 흡수(merged_into)는 사슬 끝까지 따라가 흡수처로 접는다(§3.1 D3 — 합병은 이동으로 세지 않는다).
 */
import { isNotNull, sql } from "drizzle-orm";
import { institutionAliases, institutions, paperAuthors, paperInstitutions, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { bylineNames, readOf } from "./printed-shape";

export type InstitutionRow = Pick<typeof institutions.$inferSelect, "id" | "slug" | "name" | "parentId" | "mergedIntoId">;

/** 원천 문자열 → 원장 pk. trim 외 아무것도 하지 않는다(위 헤더). 빈 문자열은 호출자가 거른다. */
export const aliasKey = (raw: string): string => raw.trim();

/** merged_into 사슬의 끝. 순환·미지 id는 그 자리에서 멈춘다(깊이·순환 가드는 apply·API 몫 — 여기선 무한 루프 방어만). */
export function resolveMerged(id: string, mergedInto: Map<string, string | null>): string {
  let cur = id;
  const seen = new Set<string>([id]);
  for (;;) {
    const next = mergedInto.get(cur);
    if (next == null || seen.has(next)) return cur;
    seen.add(next);
    cur = next;
  }
}

export async function loadInstitutionsById(db: Db): Promise<Map<string, InstitutionRow>> {
  const rows = await db
    .select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
    .from(institutions);
  return new Map(rows.map((r) => [r.id, r] as const));
}

/** raw → 최종 institutionId(흡수처 해소). institution_id null 행("기관 아님"·pending)은 맵에 없다. */
export async function loadAliasMap(db: Db, institutionsById?: Map<string, InstitutionRow>): Promise<Map<string, string>> {
  const insts = institutionsById ?? (await loadInstitutionsById(db));
  const mergedInto = new Map([...insts.values()].map((i) => [i.id, i.mergedIntoId] as const));
  const rows = await db
    .select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases)
    .where(isNotNull(institutionAliases.institutionId));
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.raw, resolveMerged(r.institutionId!, mergedInto));
  return map;
}

/**
 * 한 요청 안에서 기관 전량·별칭 원장을 **한 번만** 읽어 여러 로더에 넘기는 손잡이(감사 A76 — 기관 상세 한 번에
 * 기관 전량 6회·별칭 3회를 읽던 것). 전부 선택 인자다: 없으면 각 로더가 전처럼 스스로 읽고, 있으면 그 값을 쓴다
 * (결과는 같다 — tests/institutions/preload.test.ts). 넘기는 쪽은 같은 요청 안에서 읽은 값만 넘긴다.
 */
export type InstitutionPreload = { insts?: Map<string, InstitutionRow>; aliasMap?: Map<string, string> };

export async function loadInstitutionContext(db: Db): Promise<Required<InstitutionPreload>> {
  const insts = await loadInstitutionsById(db);
  return { insts, aliasMap: await loadAliasMap(db, insts) };
}

type LinkRow = typeof paperInstitutions.$inferInsert;

/**
 * DELETE 전량 + INSERT. 호출자가 트랜잭션 안에서 부르면(승격 apply·재지정·되돌리기) drizzle이 savepoint로
 * 중첩하고, 밖에서 부르면 여기서 한 트랜잭션을 연다 — 어느 쪽이든 링크가 비어 보이는 순간은 없다.
 */
export async function rebuildPaperInstitutions(db: Db): Promise<{ links: number }> {
  const aliasMap = await loadAliasMap(db);
  const paRows = await db
    .select({ paperId: paperAuthors.paperId, affiliations: paperAuthors.affiliations })
    .from(paperAuthors)
    .where(sql`jsonb_array_length(${paperAuthors.affiliations}) > 0`);
  const printedRows = await db
    .select({ id: papers.id, printed: papers.printedAffiliations })
    .from(papers)
    .where(isNotNull(papers.printedAffiliations));
  const orgRows = await db
    .select({ id: papers.id, org: papers.org })
    .from(papers)
    .where(isNotNull(papers.org));

  // ① paper_authors.affiliations(배열 전부) → (paper, inst) author_count 누적(via author_affiliation).
  //    행 = (논문, 저자)이므로 한 행 안에서 기관을 Set으로 모으면 "같은 저자의 같은 기관 1회"가 된다.
  const byPaper = new Map<string, Map<string, number>>();
  for (const r of paRows) {
    const instIds = new Set<string>();
    for (const raw of r.affiliations) {
      const instId = aliasMap.get(aliasKey(raw));
      if (instId) instIds.add(instId);
    }
    if (instIds.size === 0) continue;
    let m = byPaper.get(r.paperId);
    if (!m) { m = new Map(); byPaper.set(r.paperId, m); }
    for (const instId of instIds) m.set(instId, (m.get(instId) ?? 0) + 1);
  }
  const rows: LinkRow[] = [];
  for (const [paperId, m] of byPaper) {
    for (const [institutionId, authorCount] of m) rows.push({ paperId, institutionId, via: "author_affiliation", authorCount });
  }
  // ② 바이라인(§15.2) — 읽은 결과(readOf — null·실패 기록은 건너뛴다)의 저자 위치 없는 논문 당시 이름만(bylineNames).
  //    ①에 있는 기관은 건너뛰고, 두 이름이 한 기관으로 접혀도 그 논문에 1행(via paper_byline · author_count 0).
  const bylineByPaper = new Map<string, Set<string>>();
  for (const p of printedRows) {
    const read = readOf(p.printed);
    if (!read) continue;
    const authored = byPaper.get(p.id);
    for (const name of bylineNames(read)) {
      const instId = aliasMap.get(aliasKey(name));
      if (!instId || authored?.has(instId)) continue;
      let s = bylineByPaper.get(p.id);
      if (!s) { s = new Set(); bylineByPaper.set(p.id, s); }
      if (s.has(instId)) continue;
      s.add(instId);
      rows.push({ paperId: p.id, institutionId: instId, via: "paper_byline", authorCount: 0 });
    }
  }
  // ③ papers.org는 그 논문에 ①② 링크가 **하나도 없을 때만**(모기업 수준 값이 세밀한 값을 덮지 않게)
  for (const p of orgRows) {
    if (byPaper.has(p.id) || bylineByPaper.has(p.id)) continue;
    const instId = aliasMap.get(aliasKey(p.org!));
    if (!instId) continue;
    rows.push({ paperId: p.id, institutionId: instId, via: "paper_org", authorCount: 0 });
  }
  // ④ INSERT 순서 고정(결정론 핀 — Map 순회 순서는 원천 행 순서에 묶여 있어 정렬로 끊는다)
  rows.sort((a, b) => cmpStr(a.paperId, b.paperId) || cmpStr(a.institutionId, b.institutionId));

  await db.transaction(async (tx) => {
    await tx.delete(paperInstitutions);
    if (rows.length) await tx.insert(paperInstitutions).values(rows);
  });
  return { links: rows.length };
}

/**
 * 표시 이름 — /graph extractOrgs(query2.ts)가 구 normalizeOrg 대신 소비(§7 "별칭 규칙 한 벌"). 상위(모기업)가 있으면
 * 상위 name(그래프 표시는 지금처럼 모기업 수준), 없으면 자기 name, 원장에 없거나 "기관 아님"이면 raw trim.
 */
export function aliasDisplayName(aliasMap: Map<string, string>, institutionsById: Map<string, InstitutionRow>, raw: string): string {
  const key = aliasKey(raw);
  const id = aliasMap.get(key);
  const inst = id ? institutionsById.get(id) : undefined;
  if (!inst) return key;
  const parent = inst.parentId ? institutionsById.get(inst.parentId) : undefined;
  return parent?.name ?? inst.name;
}
