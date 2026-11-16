/**
 * 표기(별칭 원장 raw)의 **지금 등장** 한 벌(기관 스펙 §3.2 · §15.2 · §15.6) — 승격 프롬프트의 편수·저자 수, 인박스 소속 표기 카드의
 * 붙은 논문, "쓰이지 않는 옛 표기" 판정(기관 페이지·/institutions 별칭 표 · 팔레트 alias · 기관 프로필 프롬프트 · 승격 선별)이 이것 하나를 읽는다.
 * 전엔 셈이 둘이었다 — 프롬프트(SQL btrim, 층마다 편수를 더함)와 인박스(JS 키, 논문 distinct).
 *   - 논문: paper_authors.affiliations 배열 항목 전부(그 논문 첫 쪽에 그 저자로 적힌 소속 — §15.1) · 첫 쪽 바이라인(printed-shape
 *     bylineNames — 재구축 ②·씨앗과 같은 투영) · papers.org. **distinct 논문** — 같은 논문이 두 층·두 저자에 같은 표기로 걸려도 1편.
 *     재구축은 바이라인·papers.org를 앞 층에 링크가 없을 때만 쓰지만, 여기는 표기가 붙은 논문 전부를 센다(판단 근거 — 링크 규칙이 아니다).
 *   - 저자: authors.current_affiliation(LLM 확인 현 소속 — 원장 층 current_affiliation)이 그 표기인 저자 수.
 *   - authors.s2_affiliations(S2 저자 프로필 — 날짜 없는 값)는 **세지 않는다**(§15.1 — 표시만). 그래서 S2 시절에 들어온 표기가 지금
 *     어디에도 없으면 0이다(11-16 실DB: 89행 — llm 78·rule 11. 행은 지우지 않는다 — §3.2 되돌리기 이력).
 * 키는 aliasKey(= trim, rebuild.ts) 하나다 — JS에서 맞춘다(SQL btrim은 ASCII 공백만 깎아 원장 키와 갈릴 수 있다).
 */
import { isNotNull, sql } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey } from "./rebuild";
import { bylineNames, readOf } from "./printed-shape";

export type AliasOccurrence = {
  /** 그 표기가 붙은 서재 논문(distinct · 순서 없음) */
  paperIds: Set<string>;
  /** 현재 소속이 그 표기인 저자 수 */
  authors: number;
};

/** 어디에도 없는 표기인가 — 논문 0편 ∧ 현재 소속 저자 0명. */
export const isUnused = (o: AliasOccurrence | undefined): boolean => o == null || (o.paperIds.size === 0 && o.authors === 0);

/**
 * raws를 주면 그 표기만(빈 목록이면 읽지 않는다), 없으면 원천에 나오는 모든 표기를 센다. 넘긴 raw는 등장이 없어도 항목이 선다(0·0).
 * 원천 넷을 한 번씩 읽는다(paper_authors는 소속이 있는 행만 — 5천 행 규모).
 */
export async function aliasOccurrences(db: Db, raws?: Iterable<string>): Promise<Map<string, AliasOccurrence>> {
  const wanted = raws == null ? null : new Set(raws);
  const out = new Map<string, AliasOccurrence>();
  if (wanted) for (const r of wanted) out.set(r, { paperIds: new Set(), authors: 0 });
  if (wanted && wanted.size === 0) return out;
  const entry = (raw: string): AliasOccurrence | null => {
    const k = aliasKey(raw);
    if (k === "") return null;
    if (wanted && !wanted.has(k)) return null;
    let o = out.get(k);
    if (!o) { o = { paperIds: new Set(), authors: 0 }; out.set(k, o); }
    return o;
  };

  const paRows = await db
    .select({ paperId: paperAuthors.paperId, affiliations: paperAuthors.affiliations })
    .from(paperAuthors)
    .where(sql`jsonb_array_length(${paperAuthors.affiliations}) > 0`);
  for (const r of paRows) for (const a of r.affiliations) entry(a)?.paperIds.add(r.paperId);
  const printedRows = await db.select({ id: papers.id, printed: papers.printedAffiliations }).from(papers).where(isNotNull(papers.printedAffiliations));
  for (const r of printedRows) {
    const read = readOf(r.printed);
    if (read) for (const name of bylineNames(read)) entry(name)?.paperIds.add(r.id);
  }
  const orgRows = await db.select({ id: papers.id, org: papers.org }).from(papers).where(isNotNull(papers.org));
  for (const r of orgRows) entry(r.org!)?.paperIds.add(r.id);
  const curRows = await db.select({ v: authors.currentAffiliation }).from(authors).where(isNotNull(authors.currentAffiliation));
  for (const r of curRows) { const o = entry(r.v!); if (o) o.authors += 1; }
  return out;
}
