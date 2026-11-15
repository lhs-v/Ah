/**
 * 첫 쪽 소속 읽기 원본(papers.printed_affiliations — 기관 스펙 §15)의 순수 투영. DB·네트워크 0.
 * 저자 행 펼치기(소속 읽기 잡·이행 백필)·기관 재구축·씨앗(바이라인)·승격 집계·논문 허브가 **같은 규칙**을 쓰도록 여기 한 곳에 둔다.
 *   - 논문 당시 소속 = now_at을 뺀 다섯 종류(PAPER_TIME_KINDS). now_at은 "지금" 표시의 재료일 뿐 링크가 아니다.
 *   - 이름은 trim만 한다(별칭 원장 raw 키 규칙 — rebuild.ts aliasKey와 같다). 같은 위치의 같은 이름은 한 번.
 *   - 한 위치의 이름 순서 = 종류 우선(KIND_RANK) → 읽기 순. 첫 이름이 paper_authors.affiliation(그 논문의 주 소속)이라
 *     이동·지도·논문 머리가 읽는다 — "연구한 곳"·"방문" 각주가 앞에 와 주 소속 노릇을 하지 않게 한다.
 *   - 저자 목록이 첫 쪽과 다르다고 읽힌 원본(authorListMatches false — GAN처럼 S2가 다른 논문의 저자를 붙였을 때)은 위치가 다른
 *     사람을 가리킨다. 저자별로 펼치지 않고(빈 지도) 논문 당시 항목 전부를 바이라인으로 둔다 — 남의 저자 페이지·이동·저자 수에
 *     이 논문의 기관이 붙지 않고, 논문의 기관 링크는 남는다. 저자 목록을 다시 받으면 읽기 원본이 비워져 다시 읽힌다.
 */
import { PAPER_TIME_KINDS, type PrintedAffiliations, type PrintedInstitution, type PrintedKind } from "@/db/schema";

type Read = Extract<PrintedAffiliations, { status: "read" }>;

/** 첫 쪽 글 하한 — 이보다 짧으면 추출이 실패한 쪽(빈 쪽·표지 그림)이라 읽지 않는다(11-15 실DB: 414편 중 1편 — 99자 모델 카드).
 *  소속 읽기 잡의 대상 술어와 논문 허브의 "읽을 첫 쪽 없음" 상태가 같은 값을 쓴다. */
export const PRINTED_MIN_FIRST_PAGE = 200;

/** 한 위치에 이름이 여럿일 때의 순서 — 저자 칸·소속 각주가 먼저, 각주로만 적힌 곳(연구한 곳·방문)이 뒤. now_at은 투영에 오지 않는다. */
const KIND_RANK: Record<PrintedKind, number> = { affiliation: 0, email_domain: 1, team: 2, work_done_at: 3, visiting: 4, now_at: 5 };

const isPaperTime = (i: PrintedInstitution): boolean => PAPER_TIME_KINDS.includes(i.kind);

/** 저자 목록이 첫 쪽과 다르다고 읽힌 원본인가(헤더 — 위치를 믿지 않는다). */
export const authorListMismatch = (read: Read): boolean => read.authorListMatches === false;

/** 위치 → 그 저자의 논문 당시 소속 이름(종류 우선 → 읽기 순·중복 제거). 위치가 없는 기관(바이라인)은 넣지 않는다. 저자 목록 불일치면 빈 지도. */
export function paperTimeNamesByPosition(read: Read): Map<number, string[]> {
  const byPos = new Map<number, { name: string; rank: number; order: number }[]>();
  if (authorListMismatch(read)) return new Map();
  read.institutions.forEach((inst, order) => {
    if (!isPaperTime(inst)) return;
    const name = inst.name.trim();
    if (!name) return;
    const rank = KIND_RANK[inst.kind];
    for (const pos of inst.authorPositions) {
      const list = byPos.get(pos) ?? [];
      const hit = list.find((e) => e.name === name);
      if (hit) hit.rank = Math.min(hit.rank, rank); // 같은 이름이 두 종류로 오면 앞선 종류로 센다
      else list.push({ name, rank, order });
      byPos.set(pos, list);
    }
  });
  const out = new Map<number, string[]>();
  for (const [pos, list] of byPos) out.set(pos, list.sort((a, b) => a.rank - b.rank || a.order - b.order).map((e) => e.name));
  return out;
}

/** 바이라인 노릇을 하는 논문 당시 항목 — 저자 표시 없이 적힌 기관(팀 바이라인·목록 밖 저자의 소속). 저자 목록 불일치면 전부(헤더). 읽기 순. */
export function bylineEntries(read: Read): PrintedInstitution[] {
  const all = authorListMismatch(read);
  return read.institutions.filter((i) => isPaperTime(i) && i.name.trim() !== "" && (all || i.authorPositions.length === 0));
}

/** bylineEntries의 이름(trim) — 첫 등장 순·중복 제거. 재구축 ②·씨앗 paper_byline 층·승격 집계가 읽는다. */
export function bylineNames(read: Read): string[] {
  const out: string[] = [];
  for (const inst of bylineEntries(read)) {
    const name = inst.name.trim();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** 읽은 결과만 골라낸다(null·실패 기록은 null). */
export function readOf(v: PrintedAffiliations | null | undefined): Read | null {
  return v && v.status === "read" ? v : null;
}
