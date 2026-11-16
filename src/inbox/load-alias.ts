/**
 * 소속 표기 흐름의 카드 데이터(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 alias 행).
 *
 * 대상: 자동 처리가 재시도 상한까지 실패한 표기 중 지금 어딘가에 나오는 것 — aliasesAwaitingUser(verify/institution/select) 한 벌을 src/inbox/counts.ts와
 * 같이 쓴다. 카드 근거 = 표기(raw) · 층 · 결정 시각 · **그 표기가 붙은 서재 논문**(제목 최대 3 + 나머지 수).
 *   표기 ↔ 논문 대응은 등장 한 벌(src/institutions/occurrences.ts aliasOccurrences — 승격 프롬프트·옛 표기 판정과 같은 셈)의 논문 쪽이다:
 *   paper_authors.affiliations 배열의 원소 · 첫 쪽 바이라인(printed-shape bylineNames, 기관 스펙 §15.2) · papers.org, 키는 aliasKey(= trim)
 *   하나, 논문은 distinct. 재구축은 바이라인을 저자 링크에 없는 기관에만, papers.org를 그 둘의 링크가 하나도 없는 논문에만 쓰지만
 *   여기는 표기가 붙은 논문 **전부**를 센다(판단 근거 — 링크 규칙이 아니다). 현재 소속 층(authors.current_affiliation)은 논문에 붙은
 *   표기가 아니라 카드의 논문 수에 들지 않는다(등장 한 벌은 저자 수로 따로 센다).
 * 순서: 붙은 서재 논문 수 내림 → raw(cmpStr) — 많이 걸린 표기부터. 서재 논문 순서는 저자 카드와 같다(연도 오름 nulls last → 제목).
 * 카드마다 재지정 select 목록(aliasReassignTargets → aliasReassignOptions — /institutions 표기 표와 같은 목록·같은 옵션)을 싣는다
 * (무대 계약은 카드 데이터만 Evidence에 넘긴다 — 출처 카드의 allVenues와 같은 판단). 대상이 0이면 질의하지 않는다.
 */
import { asc, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { papers, type InstitutionAliasLayer } from "@/db/schema";
import { aliasesAwaitingUser } from "@/verify/institution/select";
import { aliasOccurrences } from "@/institutions/occurrences";
import { aliasReassignTargets } from "@/classify/lens-queries";
import { aliasReassignOptions } from "@/app/institutions/institution-labels";
import { cmpStr } from "@/lib/cmp";

/** 카드에 싣는 서재 논문 제목 수(저자 카드와 같은 3). */
export const ALIAS_CARD_TITLES = 3;

export type AliasItem = {
  raw: string;
  layer: InstitutionAliasLayer;
  /** 마지막 결정 시각(ISO) — 자동 처리가 끝내지 못한 표기는 보통 없다(null). */
  decidedAt: string | null;
  verifyAttempts: number;
  /** 붙은 서재 논문(제목 최대 ALIAS_CARD_TITLES). */
  papers: { id: string; title: string }[];
  /** 붙은 서재 논문 전체 수. */
  paperCount: number;
  /** 재지정 select 옵션(흡수되지 않은 기관 + 맨 끝 "새 기관…"). */
  options: { value: string; label: string }[];
};

export async function loadAliasDeck(db: Db): Promise<AliasItem[]> {
  const rows = await aliasesAwaitingUser(db);
  if (rows.length === 0) return [];

  // 표기 → 논문 id(등장 한 벌의 논문 쪽 — 재구축과 같은 원천·같은 키).
  const occ = await aliasOccurrences(db, rows.map((r) => r.raw));
  const papersOf = new Map([...occ].map(([raw, o]) => [raw, o.paperIds] as const));

  const allIds = [...new Set([...papersOf.values()].flatMap((s) => [...s]))];
  const titled = allIds.length === 0 ? [] : await db
    .select({ id: papers.id, title: papers.title })
    .from(papers)
    .where(inArray(papers.id, allIds))
    .orderBy(sql`${papers.publicationDate} ASC NULLS LAST`, asc(papers.title));
  const rank = new Map(titled.map((p, i) => [p.id, i] as const));
  const titleOf = new Map(titled.map((p) => [p.id, p.title ?? "(제목 미상)"] as const));

  const options = aliasReassignOptions(await aliasReassignTargets(db));
  const items = rows.map((a): AliasItem => {
    const ids = [...(papersOf.get(a.raw) ?? [])].sort((x, y) => (rank.get(x) ?? 0) - (rank.get(y) ?? 0));
    return {
      raw: a.raw, layer: a.layer, decidedAt: a.decidedAt ? a.decidedAt.toISOString() : null, verifyAttempts: a.verifyAttempts,
      papers: ids.slice(0, ALIAS_CARD_TITLES).map((id) => ({ id, title: titleOf.get(id) ?? "(제목 미상)" })),
      paperCount: ids.length,
      options,
    };
  });
  return items.sort((x, y) => y.paperCount - x.paperCount || cmpStr(x.raw, y.raw));
}
