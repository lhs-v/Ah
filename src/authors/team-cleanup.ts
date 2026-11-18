/**
 * 팀·기관 이름 저자 한 번 정리(저자 스펙 §17.7 · 2026-11-18) — 수확 규칙(src/authors/listed-name.ts)이 들어오기 전에 만들어진 논문 행에 같은 규칙을
 * 다시 적용한다. 앞으로 들어오는 목록은 writeS2Authors가 같은 규칙으로 걸러 이 정리가 다시 필요 없다(재수확도 같은 결과를 낸다 — 다시 돌려도 0).
 * CLI는 scripts/clean-team-authors.ts(연결·잠금 확인·출력만). 한 트랜잭션:
 *   ① lock_timeout 10s · 저자·논문 행 표 잠금(share row exclusive — 읽기는 막지 않고 판정과 쓰기 사이에 다른 쓰기가 끼지 않게 — duplicate-run과 같은 꼴)
 *   ② 논문 행마다 적힌 이름(listed_name — 0076 이전 행은 저자 행 이름이 곧 S2가 적은 글자다)을 readListedAuthor로 읽어, 팀·기관 이름이나 팀 이름이
 *      붙은 사람이 하나라도 있는 논문만 다시 쓴다(replacePaperAuthors — 수확과 같은 행 교체: 위치는 지난 위치에서 앞에 뺀 팀 이름 수만큼 당긴다 — 다음
 *      수확이 매길 번호와 같아 그 수확이 "목록이 바뀌었다"로 읽지 않는다 · 소속은 같은 저자 값을 옮긴다 · 읽기 원본은 저자 목록에 기댈 때만 비운다 ·
 *      다른 표기 캐시). 저자 id는 다시 풀지 않는다(남는 사람은 그 행 그대로 — 이름 맞추기로 남의 행에
 *      옮겨 붙지 않게). 팀 이름이 붙은 사람의 행은 이름이 적힌 글자 그대로일 때만 사람 이름으로 고친다(renameLabeledAuthor — slug는 그대로).
 *      그 논문 행의 이름이 비었으면 적힌 글자(= 그 행의 옛 이름)를 출처로 채운다. 다른 행의 빈 이름은 그대로 둔다(다음 수확이 채운다).
 *   ③ 팀·기관 이름 행은 지우지 않는다 — 논문 행이 빠져 서재 저자가 아니게 된다(정체성 원장·절은 그 행에 남는다).
 * apply false = 셈만: 같은 트랜잭션을 끝까지 돌리고 되감는다(수는 적용과 같고 쓰기는 0 — merge-duplicate-authors와 같은 꼴).
 * measure(있으면)는 ① 뒤와 ② 뒤에 같은 트랜잭션에서 불린다(사람 수 앞·뒤).
 * 되돌리기: 통째로는 적용 전 백업(pg_dump). 바뀌는 것은 보고에 다 적힌다(논문마다 뺀 팀 이름·고친 이름·읽기 원본을 비웠나).
 */
import { count, eq, inArray, sql } from "drizzle-orm";
import { authors, paperAuthors, papers } from "@/db/schema";
import type { Db } from "@/db/client";
import { cmpStr } from "@/lib/cmp";
import { loadOrgNames, readListedAuthor } from "./listed-name";
import { renameLabeledAuthor, replacePaperAuthors, type AuthorRowInput } from "@/ingest/paper-authors";
import { findDuplicates, loadDuplicateMaterial, type DuplicateOutcome } from "./duplicates";

export type TeamCleanupPaper = {
  paperId: string; title: string | null;
  /** 뺀 팀·기관 이름(자리 순) */
  bylines: string[];
  /** 팀 이름이 붙어 적힌 사람(적힌 글자 → 사람 이름) */
  labeled: { raw: string; person: string }[];
  /** 저자 행 수 앞 → 뒤 */
  before: number; after: number;
  /** 읽기 원본을 비웠나(저자 목록에 기댄 읽기 — 소속 읽기 잡이 다시 읽는다) */
  readingCleared: boolean;
};

export type TeamCleanupReport<M = unknown> = {
  papers: TeamCleanupPaper[];
  /** 이름을 고친 저자 행 */
  renamed: { authorId: string; slug: string; from: string; to: string }[];
  /** 논문 행이 빠진 팀·기관 이름 행(행은 남는다 — 서재 저자가 아니게 된다) · papers = 뺀 논문 행 수 · left = 남은 논문 행 수(0이어야 한다) */
  bylineAuthors: { authorId: string; slug: string; name: string; papers: number; left: number }[];
  /** 이름을 고친 뒤 같은 이름의 서재 저자 행이 둘 이상인 사람과 합치기 규칙의 판정(s2 잡 회차 끝이 같은 규칙으로 합치거나 인박스에 묻는다) */
  sameName: { name: string; outcome: DuplicateOutcome | null; pieces: string[] }[];
  measured?: { before: M; after: M };
};

class DryRunRollback extends Error {
  constructor(readonly report: TeamCleanupReport<unknown>) {
    super("dry run — 되감기");
  }
}

type StoredRow = {
  paperId: string; authorId: string; position: number; listedName: string | null; listedS2: string | null;
  name: string; slug: string; s2AuthorId: string | null;
};

export async function runTeamCleanup<M = unknown>(
  db: Db, opts: { apply: boolean; measure?: (tx: Db) => Promise<M> },
): Promise<TeamCleanupReport<M>> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '10s'`);
      await tx.execute(sql`lock table ${authors}, ${paperAuthors} in share row exclusive mode`);
      const before = opts.measure ? await opts.measure(tx) : undefined;
      const orgs = await loadOrgNames(tx);

      const stored: StoredRow[] = await tx
        .select({
          paperId: paperAuthors.paperId, authorId: paperAuthors.authorId, position: paperAuthors.position,
          listedName: paperAuthors.listedName, listedS2: paperAuthors.listedS2AuthorId,
          name: authors.name, slug: authors.slug, s2AuthorId: authors.s2AuthorId,
        })
        .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
        .orderBy(paperAuthors.paperId, paperAuthors.position);
      const byPaper = new Map<string, StoredRow[]>();
      for (const r of stored) byPaper.set(r.paperId, [...(byPaper.get(r.paperId) ?? []), r]);
      const rawOf = (r: StoredRow): string => r.listedName ?? r.name;
      // 할 일이 있는 행 — 팀·기관 이름(뺀다) · 팀 이름이 붙은 사람인데 행 이름이 아직 적힌 글자 그대로이거나 논문 행 이름이 비었다(고친다·채운다).
      // 한 번 돈 뒤에는 둘 다 없다 — 다시 돌리면 0.
      const pending = (r: StoredRow): boolean => {
        const x = readListedAuthor(rawOf(r), orgs);
        return x.kind === "byline" || (x.label != null && (r.name === rawOf(r) || r.listedName == null));
      };
      const touched = [...byPaper].filter(([, rows]) => rows.some(pending)).sort(([a], [b]) => cmpStr(a, b));

      const titles = new Map((touched.length === 0 ? [] : await tx.select({ id: papers.id, title: papers.title }).from(papers)
        .where(inArray(papers.id, touched.map(([id]) => id)))).map((p) => [p.id, p.title] as const));
      const out: TeamCleanupPaper[] = [];
      const renamed: TeamCleanupReport["renamed"] = [];
      const bylineRows = new Map<string, { authorId: string; slug: string; name: string; papers: number }>();
      for (const [paperId, rows] of touched) {
        const kept: AuthorRowInput[] = [];
        const entry: TeamCleanupPaper = { paperId, title: titles.get(paperId) ?? null, bylines: [], labeled: [], before: rows.length, after: 0, readingCleared: false };
        for (const r of rows) {
          const raw = rawOf(r);
          const x = readListedAuthor(raw, orgs);
          if (x.kind === "byline") {
            entry.bylines.push(x.name);
            const b = bylineRows.get(r.authorId) ?? { authorId: r.authorId, slug: r.slug, name: r.name, papers: 0 };
            b.papers++;
            bylineRows.set(r.authorId, b);
            continue;
          }
          if (x.label != null) {
            entry.labeled.push({ raw, person: x.name });
            if (await renameLabeledAuthor(tx, r.authorId, raw, x.name)) renamed.push({ authorId: r.authorId, slug: r.slug, from: raw, to: x.name });
          }
          // 이름이 빈 논문 행은 그대로 비운다("") — 팀 이름이 붙은 행만 적힌 글자(그 행의 옛 이름)를 출처로 채운다.
          // 위치 = 지난 위치 − 앞에서 뺀 팀 이름 수(수확이 남은 사람 순서로 매기는 번호와 같다 — 같은 저자 두 번으로 생긴 빈 번호는 그대로 남는다).
          kept.push({
            authorId: r.authorId, s2AuthorId: r.listedS2, s2Affiliations: [],
            listedName: r.listedName ?? (x.label != null ? raw : ""), position: r.position - entry.bylines.length,
          });
        }
        const [p0] = await tx.select({ printed: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId));
        await replacePaperAuthors(tx, paperId, kept, orgs);
        const [p1] = await tx.select({ printed: papers.printedAffiliations }).from(papers).where(eq(papers.id, paperId));
        entry.after = kept.length;
        entry.readingCleared = p0?.printed != null && p1?.printed == null;
        out.push(entry);
      }

      // 남은 논문 행 수(팀·기관 행은 0이어야 한다 — 0이 아니면 그 행이 사람으로 적힌 논문이 있다는 뜻: 규칙 밖 꼴)
      const bylineAuthors: TeamCleanupReport["bylineAuthors"] = [];
      for (const b of [...bylineRows.values()].sort((x, y) => cmpStr(x.name, y.name) || cmpStr(x.authorId, y.authorId))) {
        const [{ n }] = await tx.select({ n: count() }).from(paperAuthors).where(eq(paperAuthors.authorId, b.authorId));
        bylineAuthors.push({ ...b, left: Number(n) });
      }

      // 이름을 고친 사람 중 같은 이름의 서재 저자 행이 또 있는 사람 — 합치기 규칙(같은 사람 두 행 — §17.4)의 판정을 미리 본다.
      const sameName: TeamCleanupReport["sameName"] = [];
      if (renamed.length > 0) {
        const material = await loadDuplicateMaterial(tx);
        const found = findDuplicates(material);
        for (const r of [...renamed].sort((x, y) => cmpStr(x.to, y.to))) {
          const others = [...material.authors.values()].filter((a) => a.id !== r.authorId && a.name === r.to);
          if (others.length === 0) continue;
          const pair = found.pairs.find((p) => (p.a === r.authorId || p.b === r.authorId) && others.some((o) => o.id === p.a || o.id === p.b));
          sameName.push({ name: r.to, outcome: pair?.outcome ?? null, pieces: pair?.evidence.pieces ?? [] });
        }
      }

      const report: TeamCleanupReport<M> = { papers: out, renamed, bylineAuthors, sameName };
      if (opts.measure) report.measured = { before: before as M, after: await opts.measure(tx) };
      if (!opts.apply) throw new DryRunRollback(report);
      return report;
    });
  } catch (e) {
    if (e instanceof DryRunRollback) return e.report as TeamCleanupReport<M>;
    throw e;
  }
}
