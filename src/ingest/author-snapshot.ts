/**
 * 저자 프로필 스냅샷(저자 스펙 §3.1 profile_snapshot·§8.2·§8.4) — 순수 함수 3개.
 * C 소유 파생 캐시(repo_stats 2점 창 선례): authors 잡 수확이 전량 교체하고, K(검증기)는 읽기만 한다.
 *   pickAuthorSnapshot  — S2 논문 목록 → 인용 상위 10·최근 2년 ≤30 두 표(겹침은 양쪽 — 결정 4).
 *   diffAuthorSnapshots — "마지막 LLM 갱신 이후" 달라진 것(base = profile_snapshot_at_refresh).
 *                         소비 2곳(refresh 프롬프트·페이지 한 줄)이 같은 base를 쓴다.
 *   formatSnapshotDiff  — 러너가 refresh 절 제안 reason 앞에 접두하는 결정론 요약("신규 3편·인용 +412").
 * 정렬 동률은 title 코드유닛 비교(localeCompare 아님 — 러너·페이지·테스트가 같은 순서를 본다).
 */
import type { AuthorPaperSnap, AuthorProfileSnapshot } from "@/db/schema";
import type { AuthorDetails } from "./semantic-scholar";

const TOP_CITED = 10;
const RECENT_MAX = 30;

function cmpTitle(a: AuthorPaperSnap, b: AuthorPaperSnap): number {
  return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
}
// null 지표는 꼬리(-1) — "값 없음"이 0편보다 앞서지 않는다.
const num = (n: number | null) => n ?? -1;

export function pickAuthorSnapshot(
  items: AuthorPaperSnap[],
  truncated: boolean,
  details: AuthorDetails,
  now: Date,
): AuthorProfileSnapshot {
  const topCited = [...items]
    .sort((a, b) => num(b.citationCount) - num(a.citationCount) || num(b.year) - num(a.year) || cmpTitle(a, b))
    .slice(0, TOP_CITED);
  // "최근 2년" = 올해 + 작년(경계 포함). UTC 기준 — fetchedAt이 toISOString(UTC)이라 로컬 연도를
  // 쓰면 연말 경계(예: 12-31 23:00Z)에 컷이 1년 밀려 두 값이 서로 다른 달력을 가리킨다.
  const minYear = now.getUTCFullYear() - 1;
  const recent = items
    .filter((p) => p.year != null && p.year >= minYear)
    .sort((a, b) => num(b.year) - num(a.year) || num(b.citationCount) - num(a.citationCount) || cmpTitle(a, b))
    .slice(0, RECENT_MAX);
  return {
    fetchedAt: now.toISOString(),
    hIndex: details.hIndex,
    paperCount: details.paperCount,
    citationCount: details.citationCount,
    truncated,
    topCited,
    recent,
  };
}

export type AuthorSnapshotDiff = {
  firstTime: boolean;
  newPapers: { s2Id: string; title: string }[];
  citationDelta: number | null;
  hIndexDelta: number | null;
  paperCountDelta: number | null;
  enteredTop10: string[]; // 상위 10에 새로 든 논문 제목
};

function delta(base: number | null, latest: number | null): number | null {
  return base == null || latest == null ? null : latest - base;
}

export function diffAuthorSnapshots(base: AuthorProfileSnapshot | null, latest: AuthorProfileSnapshot): AuthorSnapshotDiff {
  if (!base) {
    return { firstTime: true, newPapers: [], citationDelta: null, hIndexDelta: null, paperCountDelta: null, enteredTop10: [] };
  }
  const known = new Set([...base.topCited, ...base.recent].map((p) => p.s2Id));
  const seen = new Set<string>();
  const newPapers: { s2Id: string; title: string }[] = [];
  for (const p of [...latest.topCited, ...latest.recent]) {
    if (known.has(p.s2Id) || seen.has(p.s2Id)) continue; // 두 표에 겹친 논문은 1회
    seen.add(p.s2Id);
    newPapers.push({ s2Id: p.s2Id, title: p.title });
  }
  const baseTop = new Set(base.topCited.map((p) => p.s2Id));
  return {
    firstTime: false,
    newPapers,
    citationDelta: delta(base.citationCount, latest.citationCount),
    hIndexDelta: delta(base.hIndex, latest.hIndex),
    paperCountDelta: delta(base.paperCount, latest.paperCount),
    enteredTop10: latest.topCited.filter((p) => !baseTop.has(p.s2Id)).map((p) => p.title),
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** 변화가 하나도 없거나 firstTime(비교 기준 없음)이면 "" — 호출자는 빈 문자열을 "접두 없음"으로 읽는다. */
export function formatSnapshotDiff(d: AuthorSnapshotDiff): string {
  if (d.firstTime) return "";
  const parts: string[] = [];
  if (d.newPapers.length) parts.push(`신규 ${d.newPapers.length}편`);
  if (d.citationDelta) parts.push(`인용 ${signed(d.citationDelta)}`);
  if (d.hIndexDelta) parts.push(`h ${signed(d.hIndexDelta)}`);
  if (d.paperCountDelta) parts.push(`논문 수 ${signed(d.paperCountDelta)}`);
  if (d.enteredTop10.length) parts.push(`상위 10 진입 ${d.enteredTop10.length}편`);
  return parts.join("·");
}
