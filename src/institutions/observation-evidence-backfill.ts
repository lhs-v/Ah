/**
 * 뒤 판 관찰의 근거 백필(기관 스펙 §16.5 — 한 번, 코디네이터 실행) — scripts/backfill-observation-evidence.ts와 테스트가 같이 쓰는 조각.
 * 무엇: 서 있는 paper_version 관찰 가운데 근거 samePage가 없는 것에 samePage를 채운다 — 그 뒤 판 첫 쪽에 그 저자로 적힌 논문 당시 이름 전부
 * (printed-shape paperTimeNamesByPosition 순서 — 첫 항목이 그 쪽의 주 소속). 이동 한 규칙(movement.ts)의 "함께 적힘"(주 소속이 바뀐 때만
 * 이동 — §15.6)이 이 칸을 읽는다. 칸이 없는 관찰은 주 소속을 몰라 이동의 칸이 되지 못한다.
 * 왜 백업에서 읽나: 소속 읽기 잡은 최신판 읽기를 v1 읽기로 바꿔 끼우며(§16.2 ③) 그 최신판 읽기의 출처(later — 판·날짜·읽은 때)만 남기고 기관
 * 목록은 버린다. 0075 직전 백업(storage/backups/2026-11-16-entity-relations/papers-printed.csv)의 printed_affiliations가 그 최신판 읽기 원본이고,
 * 위치는 같은 백업의 paper-authors.csv 저자 목록(위치 → 저자 id)을 가리킨다.
 * 한 관찰을 채우는 조건 — 아니면 건너뛰고 센다:
 *   ① 백업에 그 논문의 읽기가 있다(noBackup — 0075 뒤에 처음 읽은 논문: 잡이 최신판과 v1을 한 회차에 읽어 원본이 남지 않았다)
 *   ② 지금 읽기 기록의 later가 바로 그 읽기다 — later.readAt이 같고 later 판이 관찰의 판과 같다(otherReading — 다른 최신판 읽기에서 세운 관찰)
 *   ③ 지금 저자 목록(위치·저자 id 전부)이 백업 때와 같다(authorsChanged — 위치가 다른 사람을 가리킬 수 있다)
 *   ④ 관찰의 저자가 목록에 있다(authorMissing) ⑤ 그 저자 위치의 이름에 관찰한 이름이 있다(비교 키 preprocessAffiliation — nameMissing)
 * 이미 samePage가 있는 관찰은 건드리지 않는다(alreadyFilled — 다시 돌리면 아무것도 쓰지 않는다). 쓰기는 relations.ts extendObservationEvidence 하나.
 * 셈: 채운 것 중 관찰한 이름이 그 쪽의 주 소속이 아닌 것 = 함께 적힘(coListed — 이동으로 세지 않게 될 것) · 주 소속인 것 = primary.
 * 첫 문장은 lock_timeout과 entity_relations 잠금(share row exclusive — 계획과 쓰기 사이에 잡이 관찰을 갈아 끼우지 않게, 읽기는 막지 않는다).
 * 셈만(apply false)도 같은 트랜잭션을 끝까지 돌리고 되감는다 — 수는 적용과 같고 쓰기는 0이다(relations-backfill.ts와 같은 모양).
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { authors, entityRelations, paperAuthors, papers, type PrintedAffiliations } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { preprocessAffiliation } from "./normalize";
import { paperTimeNamesByPosition, readOf } from "./printed-shape";
import { SAME_PAGE_KEY, extendObservationEvidence, observationSamePage } from "./relations";

/** 이 연결 이름으로 붙는다(acquireBackfillExclusive가 자기 연결은 pid로 뺀다 — 이름은 운영 로그용). */
export const OBSERVATION_BACKFILL_APPLICATION_NAME = "ah-backfill-observation-evidence";
/** 기본 백업 폴더(0075 직전 — §16.4 순서의 "백업"). */
export const OBSERVATION_BACKUP_DIR = "storage/backups/2026-11-16-entity-relations";

/** 백업 두 벌 — 논문 id → 그때의 읽기 원본 · 논문 id → 그때의 저자 목록(위치순). */
export type ObservationBackup = {
  readings: ReadonlyMap<string, PrintedAffiliations>;
  authors: ReadonlyMap<string, readonly { position: number; authorId: string }[]>;
};

export type SkipReason = "noBackup" | "otherReading" | "authorsChanged" | "authorMissing" | "nameMissing";

export type ObservationEvidenceReport = {
  /** 서 있는 paper_version 관찰 수 */
  observations: number;
  alreadyFilled: number;
  filled: number;
  /** 채운 것 중 관찰한 이름이 그 쪽의 주 소속이 아닌 것(함께 적힘) · 주 소속인 것 */
  coListed: number;
  primary: number;
  /** 채운 관찰이 나온 논문 수 */
  papers: number;
  skipped: Record<SkipReason, number>;
  /** 건너뛴 논문(사유별 distinct 논문 id — 코드유닛 순) */
  skippedPapers: Record<SkipReason, string[]>;
  /** 함께 적힘 전부 — 사람이 훑어볼 줄(저자 이름 · 논문 제목 · 판 · 관찰한 이름 · 그 쪽 이름) */
  coListedRows: { author: string; title: string; version: string | null; raw: string; samePage: string[] }[];
};

// ── CSV(RFC 4180 — 따옴표 칸·"" 이스케이프·칸 안 줄바꿈) ─────────────────────────────────────────

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\"") {
        if (text[i + 1] === "\"") { field += "\""; i++; } else quoted = false;
      } else field += c;
    } else if (c === "\"") quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += c;
  }
  if (field !== "" || row.length > 0) { row.push(field); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

/** 머리 줄의 이름으로 칸을 찾는다 — 없으면 던진다(백업 형식이 다르다). */
function columnsOf(rows: string[][], names: readonly string[], file: string): { body: string[][]; at: Record<string, number> } {
  const [head, ...body] = rows;
  const at: Record<string, number> = {};
  for (const n of names) {
    const i = head?.indexOf(n) ?? -1;
    if (i < 0) throw new Error(`${file}: 머리 줄에 ${n} 칸이 없다`);
    at[n] = i;
  }
  return { body, at };
}

/** 백업 CSV 두 벌(papers-printed.csv: id,printed_affiliations · paper-authors.csv: paper_id,author_id,position,…) → ObservationBackup. */
export function backupFromCsv(p: { papersPrinted: string; paperAuthors: string }): ObservationBackup {
  const readings = new Map<string, PrintedAffiliations>();
  const pr = columnsOf(parseCsv(p.papersPrinted), ["id", "printed_affiliations"], "papers-printed.csv");
  for (const r of pr.body) {
    const raw = r[pr.at.printed_affiliations];
    if (!raw) continue;
    readings.set(r[pr.at.id], JSON.parse(raw) as PrintedAffiliations);
  }
  const authorsByPaper = new Map<string, { position: number; authorId: string }[]>();
  const pa = columnsOf(parseCsv(p.paperAuthors), ["paper_id", "author_id", "position"], "paper-authors.csv");
  for (const r of pa.body) {
    const list = authorsByPaper.get(r[pa.at.paper_id]) ?? [];
    list.push({ position: Number(r[pa.at.position]), authorId: r[pa.at.author_id] });
    authorsByPaper.set(r[pa.at.paper_id], list);
  }
  for (const list of authorsByPaper.values()) list.sort((a, b) => a.position - b.position || cmpStr(a.authorId, b.authorId));
  return { readings, authors: authorsByPaper };
}

const sameList = (a: readonly { position: number; authorId: string }[], b: readonly { position: number; authorId: string }[]): boolean =>
  a.length === b.length && a.every((x, i) => x.position === b[i].position && x.authorId === b[i].authorId);

/** 셈만의 되감기 표지 — 트랜잭션을 던져 되감고 보고는 들고 나온다(relations-backfill.ts와 같은 모양). */
class DryRunRollback extends Error {
  constructor(readonly report: ObservationEvidenceReport) {
    super("dry run — 되감기");
  }
}

/** 백필 한 트랜잭션. apply false = 셈만(같은 트랜잭션을 끝까지 돌리고 되감는다 — 쓰기 0, 수는 적용과 같다). */
export async function runObservationEvidenceBackfill(
  db: Db, opts: { apply: boolean; backup: ObservationBackup },
): Promise<ObservationEvidenceReport> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '10s'`);
      await tx.execute(sql`lock table ${entityRelations} in share row exclusive mode`);
      const rows = await tx.select({
        id: entityRelations.id, authorId: entityRelations.subjectId, raw: entityRelations.objectRaw, paperId: entityRelations.paperId,
        version: entityRelations.paperVersion, evidence: entityRelations.evidence,
      }).from(entityRelations).where(and(
        eq(entityRelations.subjectKind, "author"), eq(entityRelations.source, "paper_version"), isNull(entityRelations.supersededBy),
      )).orderBy(asc(entityRelations.paperId), asc(entityRelations.subjectId), asc(entityRelations.objectRaw), asc(entityRelations.id));
      const paperIds = [...new Set(rows.flatMap((r) => (r.paperId == null ? [] : [r.paperId])))];
      const current = new Map(paperIds.length === 0 ? [] : (await tx.select({ id: papers.id, title: papers.title, printed: papers.printedAffiliations })
        .from(papers).where(inArray(papers.id, paperIds))).map((p) => [p.id, p] as const));
      const listOf = new Map<string, { position: number; authorId: string }[]>();
      if (paperIds.length > 0) {
        const pa = await tx.select({ paperId: paperAuthors.paperId, position: paperAuthors.position, authorId: paperAuthors.authorId })
          .from(paperAuthors).where(inArray(paperAuthors.paperId, paperIds))
          .orderBy(asc(paperAuthors.paperId), asc(paperAuthors.position), asc(paperAuthors.authorId));
        for (const r of pa) listOf.set(r.paperId, [...(listOf.get(r.paperId) ?? []), { position: r.position, authorId: r.authorId }]);
      }

      const skipped: Record<SkipReason, number> = { noBackup: 0, otherReading: 0, authorsChanged: 0, authorMissing: 0, nameMissing: 0 };
      const skippedPapers: Record<SkipReason, Set<string>> = {
        noBackup: new Set(), otherReading: new Set(), authorsChanged: new Set(), authorMissing: new Set(), nameMissing: new Set(),
      };
      const skip = (reason: SkipReason, paperId: string) => { skipped[reason]++; skippedPapers[reason].add(paperId); };
      const patches: { id: string; evidence: Record<string, unknown> }[] = [];
      const filledPapers = new Set<string>();
      const coListedRaw: { authorId: string; paperId: string; version: string | null; raw: string; samePage: string[] }[] = [];
      let alreadyFilled = 0;
      let coListed = 0;
      let primary = 0;
      for (const r of rows) {
        if (r.paperId == null || r.raw == null) continue; // 형상 CHECK가 막는다 — 형만 좁힌다
        if (observationSamePage(r.evidence) != null) { alreadyFilled++; continue; }
        const backupRead = readOf(opts.backup.readings.get(r.paperId));
        if (!backupRead) { skip("noBackup", r.paperId); continue; }
        const now = readOf(current.get(r.paperId)?.printed);
        if (!now?.later || now.later.readAt !== backupRead.readAt || now.later.version !== r.version) { skip("otherReading", r.paperId); continue; }
        const list = listOf.get(r.paperId) ?? [];
        if (!sameList(list, opts.backup.authors.get(r.paperId) ?? [])) { skip("authorsChanged", r.paperId); continue; }
        const positions = list.filter((x) => x.authorId === r.authorId).map((x) => x.position);
        if (positions.length === 0) { skip("authorMissing", r.paperId); continue; }
        const names = paperTimeNamesByPosition(backupRead);
        const key = preprocessAffiliation(r.raw);
        const pos = positions.find((p) => (names.get(p) ?? []).some((n) => preprocessAffiliation(n) === key));
        if (pos == null) { skip("nameMissing", r.paperId); continue; }
        const samePage = names.get(pos)!;
        patches.push({ id: r.id, evidence: { [SAME_PAGE_KEY]: samePage } });
        filledPapers.add(r.paperId);
        if (preprocessAffiliation(samePage[0]) === key) primary++;
        else {
          coListed++;
          coListedRaw.push({ authorId: r.authorId, paperId: r.paperId, version: r.version, raw: r.raw, samePage });
        }
      }
      const { updated } = await extendObservationEvidence(tx, patches);
      if (updated !== patches.length) throw new Error(`근거 백필이 ${patches.length}행을 바꾸려 했는데 ${updated}행이 바뀌었다(그사이 관찰이 바뀌었다)`);

      const nameIds = [...new Set(coListedRaw.map((c) => c.authorId))];
      const authorName = new Map(nameIds.length === 0 ? [] : (await tx.select({ id: authors.id, name: authors.name })
        .from(authors).where(inArray(authors.id, nameIds))).map((a) => [a.id, a.name] as const));
      const report: ObservationEvidenceReport = {
        observations: rows.length, alreadyFilled, filled: patches.length, coListed, primary, papers: filledPapers.size, skipped,
        skippedPapers: Object.fromEntries(Object.entries(skippedPapers).map(([k, s]) => [k, [...s].sort(cmpStr)])) as Record<SkipReason, string[]>,
        coListedRows: coListedRaw.map((c) => ({
          author: authorName.get(c.authorId) ?? c.authorId, title: current.get(c.paperId)?.title ?? c.paperId, version: c.version, raw: c.raw, samePage: c.samePage,
        })),
      };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report;
    throw e;
  }
}
