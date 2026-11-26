/**
 * 논문의 기관 한 줄(기관 스펙 §15) — 지도(카드 메타·검색)·서재 행·⌘K 팔레트·논문 머리가 **이 한 규칙**을 읽는다.
 * 왜 한 곳인가: 같은 사실(이 논문의 기관)을 화면마다 다른 칸에서 읽으면 갈라진다. 지도는 CWC 큐레이션(papers.organizations →
 * papers.org)을, 서재·팔레트·논문 머리는 "papers.org → 1저자 소속"을 따로 읽어, 첫 쪽 소속으로 다시 만든 기관 링크와 다른 기관을
 * 보였다(사용자 11-15 "그래프는 아직 예전 기관 — 벌써 파편화"). 원천은 paper_institutions 하나다(재구축 — 첫 쪽 저자 소속 →
 * 첫 쪽 바이라인 → papers.org, rebuild.ts). 한 줄은 짧아야 해서 계열 맨 위 이름으로 접고(family.ts nameOf — 계열 한 규칙:
 * Google DeepMind → Google · Qwen Team → Alibaba), 실제 표기는 논문 페이지 기관 칩이 보인다.
 *   - 순서: 링크 근거(저자 소속 → 첫 쪽 바이라인 → 논문 단위 기관) → 그 기관 소속 저자 수 내림 → 기관 이름(코드유닛 — cmpStr).
 *     접은 이름이 겹치면 첫 자리만 남는다.
 *   - 링크가 하나도 없는 논문은 papers.org를 같은 접기로 보인다(원장에 없으면 원문 trim) — 원장에 아직 없는 기관 값도 지금처럼 보인다.
 *   - 한 줄 칸은 첫 이름 하나(orgLine) — 지도 카드 메타(orgs[0])와 같은 값이다.
 *   - actual = 접기 전 이름(같은 순서) — 표시가 아니라 검색 재료다(지도·팔레트 matchNodes가 "DeepMind"·"Qwen"으로도 찾게).
 * paperOrgsOf는 순수하다(지도처럼 이미 읽은 행이 있으면 그대로 넘긴다). DB는 loadPaperOrgs만 읽는다.
 */
import { inArray } from "drizzle-orm";
import { paperInstitutions, papers, type PaperInstitutionVia } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { aliasKey, loadAliasMap, loadInstitutionsById, type InstitutionRow } from "./rebuild";
import { institutionFamily } from "./family";

/** paper_institutions 한 행(재구축 파생 — 흡수처로 접힌 뒤의 기관 id). */
export type PaperInstitutionLink = { paperId: string; institutionId: string; via: PaperInstitutionVia; authorCount: number };

/** 한 논문의 기관 이름 — 한 원천의 두 투영. */
export type PaperOrgs = {
  /** 한 줄 표시 이름 — 상위로 접고 중복 제거(위 순서). */
  names: string[];
  /** 접기 전 이름(Google DeepMind·Qwen Team) — 같은 순서·중복 제거. 검색 재료. */
  actual: string[];
  /** names와 같은 순서의 기관 페이지 열쇠(접은 기관 — 지도 논문 카드의 기관 링크 · 2026-11-26) · 원장에 없는 papers.org 원문은 null. */
  slugs: (string | null)[];
};

/** 링크 근거의 앞뒤 — 저자 소속 → 첫 쪽 바이라인 → 논문 단위 기관. 기관 페이지 "계열 전체" 목록이 한 논문의 여러 링크 중 앞선 근거를 고를 때도 쓴다. */
export const VIA_RANK: Record<PaperInstitutionVia, number> = { author_affiliation: 0, paper_byline: 1, paper_org: 2 };

const pushOnce = (list: string[], name: string): void => {
  if (name !== "" && !list.includes(name)) list.push(name);
};
/** 한 줄 이름과 그 열쇠를 같은 자리에 — 이름이 이미 있으면 둘 다 건너뛴다(앞선 근거가 자리를 갖는다). */
const pushNamed = (names: string[], slugs: (string | null)[], name: string, slug: string | null): void => {
  if (name !== "" && !names.includes(name)) { names.push(name); slugs.push(slug); }
};

/** 논문마다 기관 이름(넘긴 논문 전부에 항목이 선다 — 기관이 없으면 빈 배열 둘). papers.org는 링크가 없는 논문의 폴백으로만 읽는다. */
export function paperOrgsOf(
  paperRows: readonly { id: string; org: string | null }[],
  links: readonly PaperInstitutionLink[],
  ctx: { insts: Map<string, InstitutionRow>; aliasMap: Map<string, string> },
): Map<string, PaperOrgs> {
  const { insts, aliasMap } = ctx;
  // 링크는 이미 기관 id라 원장을 거치지 않는다 — 접기는 계열 한 규칙(family.ts nameOf). papers.org 폴백도 원장 → 같은 접기다.
  const family = institutionFamily(insts);
  const linksByPaper = new Map<string, { link: PaperInstitutionLink; inst: InstitutionRow }[]>();
  for (const link of links) {
    const inst = insts.get(link.institutionId);
    if (!inst) continue; // FK가 막지만 — 이름 없는 id를 화면에 내지 않는다
    const arr = linksByPaper.get(link.paperId) ?? [];
    arr.push({ link, inst });
    linksByPaper.set(link.paperId, arr);
  }
  const out = new Map<string, PaperOrgs>();
  for (const p of paperRows) {
    const names: string[] = [];
    const actual: string[] = [];
    const slugs: (string | null)[] = [];
    const topSlug = (id: string): string | null => insts.get(family.topOf(id))?.slug ?? insts.get(id)?.slug ?? null;
    const own = linksByPaper.get(p.id) ?? [];
    if (own.length > 0) {
      own.sort((a, b) =>
        VIA_RANK[a.link.via] - VIA_RANK[b.link.via]
        || b.link.authorCount - a.link.authorCount
        || cmpStr(a.inst.name, b.inst.name)
        || cmpStr(a.inst.id, b.inst.id));
      for (const { inst } of own) {
        pushNamed(names, slugs, family.nameOf(inst.id) ?? inst.name, topSlug(inst.id));
        pushOnce(actual, inst.name);
      }
    } else if (p.org != null && aliasKey(p.org) !== "") {
      const instId = aliasMap.get(aliasKey(p.org));
      pushNamed(names, slugs, (instId ? family.nameOf(instId) : null) ?? aliasKey(p.org), instId ? topSlug(instId) : null);
      pushOnce(actual, (instId ? insts.get(instId)?.name : undefined) ?? aliasKey(p.org));
    }
    out.set(p.id, { names, actual, slugs });
  }
  return out;
}

/** 논문 기관 이름 로더 — paperIds를 주면 그 논문만(빈 배열이면 읽지 않는다), 없으면 전량. 기관 전량·별칭 원장은 한 번씩 읽는다. */
export async function loadPaperOrgs(db: Db, paperIds?: readonly string[]): Promise<Map<string, PaperOrgs>> {
  if (paperIds && paperIds.length === 0) return new Map();
  const ids = paperIds ? [...paperIds] : null;
  const insts = await loadInstitutionsById(db);
  const aliasMap = await loadAliasMap(db, insts);
  const links = await db
    .select({ paperId: paperInstitutions.paperId, institutionId: paperInstitutions.institutionId, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount })
    .from(paperInstitutions)
    .where(ids ? inArray(paperInstitutions.paperId, ids) : undefined);
  const paperRows = await db
    .select({ id: papers.id, org: papers.org })
    .from(papers)
    .where(ids ? inArray(papers.id, ids) : undefined);
  return paperOrgsOf(paperRows, links, { insts, aliasMap });
}

/** 한 줄 칸(서재 행·팔레트 보조 줄·논문 머리)의 값 — 첫 이름 하나. 지도 카드 메타(graph3-client orgs[0])와 같은 값이다. 없으면 null. */
export const orgLine = (o: PaperOrgs | undefined): string | null => o?.names[0] ?? null;

/** 검색 한 줄 — 접기 전 이름을 ", "로 잇는다(지도 노드·팔레트 항목의 org 칸 → matchNodes. 표시는 names). 없으면 null. */
export const orgSearchLine = (o: PaperOrgs | undefined): string | null => (o && o.actual.length > 0 ? o.actual.join(", ") : null);
