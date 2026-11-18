/**
 * 저자 페이지 대표 논문 블록의 재료(기관 스펙 §17.4 저자 · 2단계) — 순수(DB·react 0). Semantic Scholar 스냅샷의 두 목록(인용 상위 10 · 올해와 작년)을
 * 서재 논문 행과 같은 꼴(해 · 제목 / 둘째 줄)로 바꾼다. 옛 "서재 밖 논문" 두 표는 서재에 있는 논문이 섞여 이름과 반대였다(감사 §2-3 — Shazeer 10행 중 7행):
 * 서재에 있는 논문은 제목이 서재 논문 페이지로 가고 둘째 줄 끝에 `서재에 있음`, 없는 논문은 원문(arXiv 우선 — snapPaperUrl)으로 `↗`.
 */
import type { AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorOutsidePaperRow } from "@/classify/lens-queries";
import type { Seg } from "@/institutions/position-view";
import { IN_LIBRARY, citationsText } from "@/institutions/position-words";
import { snapPaperUrl } from "@/app/authors/author-labels";

/** 대표 논문 한 행 — external = 원문 링크(새 창 · 제목 끝 ↗). */
export type RepresentativeRow = { key: string; year: string | null; title: string; href: string; external: boolean; second: Seg[] };

const SEP: Seg = { text: " · ", tone: "muted" };

export function representativeRows(rows: readonly AuthorOutsidePaperRow[]): RepresentativeRow[] {
  return rows.map((r) => {
    const parts: Seg[] = [];
    const push = (s: Seg) => { if (parts.length > 0) parts.push(SEP); parts.push(s); };
    if (r.citationCount != null) push({ text: citationsText(r.citationCount), tone: "muted", unit: true });
    if (r.venue) push({ text: r.venue, tone: "muted" });
    if (r.inLibraryPaperId) push({ text: IN_LIBRARY, tone: "text", unit: true });
    return {
      key: r.s2Id, year: r.year == null ? null : String(r.year), title: r.title,
      href: r.inLibraryPaperId ? `/papers/${r.inLibraryPaperId}` : snapPaperUrl(r), external: r.inLibraryPaperId == null, second: parts,
    };
  });
}

/** 스냅샷의 "올해와 작년" 두 해(author-snapshot.ts pickAuthorSnapshot과 같은 UTC 해) — 받은 날을 모르면 null. */
export function recentYears(snapshot: Pick<AuthorProfileSnapshot, "fetchedAt">): { from: number; to: number } | null {
  const d = new Date(snapshot.fetchedAt);
  if (Number.isNaN(d.getTime())) return null;
  return { from: d.getUTCFullYear() - 1, to: d.getUTCFullYear() };
}
