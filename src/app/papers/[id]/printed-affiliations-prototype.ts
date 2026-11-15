/**
 * PROTOTYPE(11-15 첫 쪽 소속 시험 — 정식 파이프라인이 생기면 이 파일을 지운다).
 * 논문 첫 쪽에 **적힌** 소속을 시험으로 읽어 둔 파일(reports/institutions/2026-11-15-printed-affiliations/printed.json)로
 * 기관 칩을 만든다. DB에는 쓰지 않았다 — 파일이 없거나 그 논문이 없으면 null, 첫 쪽에 소속 표기가 없으면 { status: "none" }
 * (둘 다 호출부가 S2 프로필 칩으로 돌아가되 기준 문구로 그 사실을 말한다).
 * 비교: /papers/<id>?aff=0 = 옛 레인(S2 프로필 링크 · 호버 수).
 */
import fs from "node:fs";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { authors, paperAuthors } from "@/db/schema";
import type { Db } from "@/db/client";
import { aliasKey, loadInstitutionContext } from "@/institutions/rebuild";
import { cmpStr } from "@/lib/cmp";
import { nowLine, type PaperInstitutionAuthor, type PaperInstitutionChip } from "./paper-hub-data";

type Kind = "affiliation" | "email_domain" | "team" | "work_done_at" | "now_at" | "visiting";
type PrintedInst = { institutionId: string | null; name: string; printed: string; kind: Kind; authorPositions: number[] };
type PrintedFile = { papers: Record<string, { hasInfo: boolean; unassigned?: number; institutions: PrintedInst[] }> };

const FILE = path.join(process.cwd(), "reports/institutions/2026-11-15-printed-affiliations/printed.json");
const PAPER_TIME: ReadonlySet<Kind> = new Set(["affiliation", "email_domain", "team", "work_done_at", "visiting"]);
const KIND_WORD: Partial<Record<Kind, string>> = { email_domain: "메일 주소", team: "팀 이름", work_done_at: "연구한 곳", visiting: "방문" };

let cache: { mtime: number; data: PrintedFile } | null = null;
function readFile(): PrintedFile | null {
  try {
    const mtime = fs.statSync(FILE).mtimeMs;
    if (!cache || cache.mtime !== mtime) cache = { mtime, data: JSON.parse(fs.readFileSync(FILE, "utf8")) as PrintedFile };
    return cache.data;
  } catch {
    return null;
  }
}

/** unassigned = 첫 쪽에서 소속을 못 찾은 저자 수(메일만 일부 적힌 논문 등) — 칩 수가 저자 수보다 적은 까닭을 말한다. */
export type PrintedChips = { status: "printed"; chips: PaperInstitutionChip[]; unassigned: number } | { status: "none" };

export async function printedInstitutionChips(db: Db, paperId: string): Promise<PrintedChips | null> {
  const entry = readFile()?.papers[paperId];
  if (!entry) return null;
  const chipsIn = entry.institutions.filter((i) => PAPER_TIME.has(i.kind));
  if (!entry.hasInfo || chipsIn.length === 0) return { status: "none" };
  const { insts, aliasMap } = await loadInstitutionContext(db);
  const topOf = (id: string): string => insts.get(id)?.parentId ?? id;
  const rows = await db
    .select({ id: authors.id, slug: authors.slug, name: authors.name, position: paperAuthors.position, affiliations: paperAuthors.affiliations, currentAffiliation: authors.currentAffiliation, checkedAt: authors.identityCheckedAt })
    .from(paperAuthors)
    .innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(eq(paperAuthors.paperId, paperId))
    .orderBy(asc(paperAuthors.position));
  const byPos = new Map(rows.map((r) => [r.position, r] as const));
  const nowAt = new Map<number, string>();
  for (const i of entry.institutions) if (i.kind === "now_at") for (const p of i.authorPositions) nowAt.set(p, i.name);

  // 같은 기관(정본 id, 모르는 이름은 이름)으로 묶는다 — 첫 쪽의 대학·부속 센터가 한 칩이 되게.
  const groups = new Map<string, { inst: PrintedInst; parts: PrintedInst[] }>();
  for (const i of chipsIn) {
    const key = i.institutionId ?? `new:${i.name}`;
    const g = groups.get(key);
    if (g) g.parts.push(i); else groups.set(key, { inst: i, parts: [i] });
  }
  const chips: PaperInstitutionChip[] = [];
  for (const [key, g] of groups) {
    const instId = g.inst.institutionId;
    const meta = instId ? insts.get(instId) : undefined;
    const name = meta?.name ?? g.inst.name;
    const positions = [...new Set(g.parts.flatMap((p) => p.authorPositions))].sort((a, b) => a - b);
    const list: PaperInstitutionAuthor[] = [];
    for (const pos of positions) {
      const r = byPos.get(pos);
      if (!r) continue;
      const part = g.parts.find((p) => p.authorPositions.includes(pos))!;
      const word = KIND_WORD[part.kind];
      // 메일 근거는 주소 목록 대신 도메인만(개인 주소를 펼친 칸에 늘어놓지 않는다).
      const printedText = part.kind === "email_domain" ? (/@([\w.-]+)/.exec(part.printed)?.[1] ?? part.printed) : part.printed;
      // S2 프로필이 이 기관(모기업 수준)으로 접히지 않으면 그 원문을 함께 보인다 — 어긋남을 숨기지 않는다.
      const profTops = r.affiliations.map((a) => aliasMap.get(aliasKey(a))).filter((x): x is string => !!x).map(topOf);
      const profile = r.affiliations.length > 0 && !(instId && profTops.includes(topOf(instId))) ? r.affiliations.join(", ") : null;
      const curId = r.currentAffiliation ? aliasMap.get(aliasKey(r.currentAffiliation)) : undefined;
      const foot = nowAt.get(pos);
      const now = foot ? `각주 · 지금 ${foot}` : r.currentAffiliation && !(curId && instId && topOf(curId) === topOf(instId)) ? nowLine(r.currentAffiliation, r.checkedAt) : null;
      list.push({ id: r.id, slug: r.slug, name: r.name, source: "printed", note: word ? `${word} ${printedText}` : printedText, now, profile });
    }
    chips.push({
      key,
      slug: meta?.slug ?? "",
      name,
      title: `${name} · 이 논문 저자 ${list.length}명`,
      authorCount: list.length,
      authors: list,
      emptyNote: list.length === 0 ? `첫 쪽에 저자별 표시 없이 적힌 소속 · ${g.inst.printed}` : null,
    });
  }
  chips.sort((a, b) => b.authorCount - a.authorCount || cmpStr(a.name, b.name));
  return { status: "printed", chips, unassigned: entry.unassigned ?? 0 };
}
