/**
 * 사람 수 미리보기 — 저자 합치기 스크립트가 합치기 앞·뒤로 같은 트랜잭션에서 읽는다(저자 스펙 §17.5). 자리 한 벌(positions.ts peopleAt —
 * 계열 단계)을 그대로 쓴다: 논문에 적힌 사람 · 온 사람 · 간 사람 · 지금 확인된 사람. 기관은 이름으로 고른다(그 이름 기관의 계열 맨 위).
 */
import { inArray } from "drizzle-orm";
import { institutions } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPositionsBook, peopleAt } from "@/institutions/positions";

export type PeopleCounts = { printed: number; arrived: number; departed: number; confirmedNow: number };

export async function peopleCountsFor(db: Db, names: readonly string[]): Promise<Record<string, PeopleCounts | null>> {
  const book = await loadPositionsBook(db, { checks: true });
  const at = peopleAt(book.authors, "family");
  const rows = names.length === 0 ? [] : await db.select({ id: institutions.id, name: institutions.name }).from(institutions)
    .where(inArray(institutions.name, [...names]));
  const out: Record<string, PeopleCounts | null> = {};
  for (const name of names) {
    const row = rows.find((r) => r.name === name);
    const p = row ? at.get(book.family.topOf(row.id)) : undefined;
    out[name] = p ? { printed: p.printed.length, arrived: p.arrived.length, departed: p.departed.length, confirmedNow: p.confirmedNow.length } : null;
  }
  return out;
}
