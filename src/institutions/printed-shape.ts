/**
 * 첫 쪽 소속 읽기 원본(papers.printed_affiliations — 기관 스펙 §15)의 순수 투영 두 벌. DB·네트워크 0.
 * 저자 행 펼치기(소속 읽기 잡·이행 백필)와 기관 재구축·씨앗(바이라인)이 **같은 규칙**을 쓰도록 여기 한 곳에 둔다.
 *   - 논문 당시 소속 = now_at을 뺀 다섯 종류(PAPER_TIME_KINDS). now_at은 "지금" 표시·이동의 재료일 뿐 링크가 아니다.
 *   - 이름은 trim만 한다(별칭 원장 raw 키 규칙 — rebuild.ts aliasKey와 같다). 같은 위치의 같은 이름은 한 번, 첫 등장 순.
 */
import { PAPER_TIME_KINDS, type PrintedAffiliations, type PrintedInstitution } from "@/db/schema";

type Read = Extract<PrintedAffiliations, { status: "read" }>;

const isPaperTime = (i: PrintedInstitution): boolean => PAPER_TIME_KINDS.includes(i.kind);

/** 위치 → 그 저자의 논문 당시 소속 이름(첫 등장 순·중복 제거). 위치가 없는 기관(바이라인)은 넣지 않는다. */
export function paperTimeNamesByPosition(read: Read): Map<number, string[]> {
  const out = new Map<number, string[]>();
  for (const inst of read.institutions) {
    if (!isPaperTime(inst)) continue;
    const name = inst.name.trim();
    if (!name) continue;
    for (const pos of inst.authorPositions) {
      const list = out.get(pos) ?? [];
      if (!list.includes(name)) list.push(name);
      out.set(pos, list);
    }
  }
  return out;
}

/** 저자 표시 없이 적힌 논문 당시 기관 이름(팀 바이라인·목록 밖 저자의 소속) — 첫 등장 순·중복 제거. */
export function bylineNames(read: Read): string[] {
  const out: string[] = [];
  for (const inst of read.institutions) {
    if (!isPaperTime(inst) || inst.authorPositions.length > 0) continue;
    const name = inst.name.trim();
    if (name && !out.includes(name)) out.push(name);
  }
  return out;
}

/** 읽은 결과만 골라낸다(null·실패 기록은 null). */
export function readOf(v: PrintedAffiliations | null | undefined): Read | null {
  return v && v.status === "read" ? v : null;
}
