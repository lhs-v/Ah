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
 *   - 판(§16): 첫 쪽 글의 arXiv 스탬프("arXiv:1412.6980v9 [cs.LG] 30 Jan 2017" — parseArxivStamp)가 그 쪽이 몇 번째 판인지 말한다.
 *     v2 이후 판에만 보이는 이름(laterOnlyByPosition)과 now_at 각주(nowAtByPosition)는 링크가 아니라 날짜 있는 관찰의 재료다.
 */
import { PAPER_TIME_KINDS, type PrintedAffiliations, type PrintedInstitution, type PrintedKind } from "@/db/schema";
import { preprocessAffiliation } from "./normalize";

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

// ── arXiv 판 스탬프(기관 스펙 §16) ──────────────────────────────────────────────────────────

/** 첫 쪽 왼쪽 여백의 arXiv 스탬프 — 번호(판 없이)·판·분류·날짜(YYYY-MM-DD). */
export type ArxivStamp = { arxivId: string; version: number; category: string; date: string };

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
/**
 * 스탬프 모양: `arXiv:<번호>v<판> [<분류>] <일> <월> <연>` — 번호는 새 형식(1412.6980·2306.12345)과 옛 형식(cs/0601001·hep-th/9901001).
 * 사이 공백은 없거나 여럿·줄바꿈이어도 된다(추출기가 세로 글을 끊는다). 분류와 날짜가 붙은 것만 스탬프다 — 본문·각주의 자기 인용
 * ("Preprint arXiv:2603.06642v1.")은 분류·날짜가 없어 건너뛴다(11-16 실DB 1편이 그 꼴로 스탬프 앞에 자기 번호를 적었다).
 */
const STAMP_RE = /arXiv\s*:\s*(\d{4}\.\d{4,5}|[A-Za-z][A-Za-z.-]*\/\d{7})\s*v\s*(\d{1,3})\s*\[\s*([A-Za-z][A-Za-z.-]*)\s*\]\s*(\d{1,2})\s*([A-Za-z]{3,9})\.?\s*(\d{4})/;

function stampAt(text: string): ArxivStamp | null {
  const m = STAMP_RE.exec(text);
  if (!m) return null;
  const version = Number(m[2]);
  const month = MONTHS[m[5].slice(0, 3).toLowerCase()];
  const day = Number(m[4]);
  const year = Number(m[6]);
  if (!Number.isInteger(version) || version < 1 || month == null) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null; // 31 Feb 같은 날짜
  return { arxivId: m[1], version, category: m[3], date: d.toISOString().slice(0, 10) };
}

/** 첫 쪽 글 → 스탬프(첫 번째 것). 없으면 거꾸로 뽑힌 세로 스탬프("7102 naJ 03 ]GL.sc[ 9v0896.2141:viXra")를 한 번 더 본다. 둘 다 없으면 null. */
export function parseArxivStamp(page: string | null | undefined): ArxivStamp | null {
  if (!page) return null;
  return stampAt(page) ?? stampAt([...page].reverse().join(""));
}

/** 판 표지("v9") — 읽기 기록 version·관찰 paper_version 칸. */
export const versionLabel = (version: number): string => `v${version}`;

/** 읽기 기록의 판 번호(version "v9" → 9) — 판을 적지 않은 옛 기록·스탬프 없는 쪽은 null. */
export function versionNumberOf(read: Read): number | null {
  const m = /^v(\d+)$/.exec(read.version ?? "");
  return m ? Number(m[1]) : null;
}

// ── 판 사이의 관찰 재료(기관 스펙 §16) ───────────────────────────────────────────────────────

/** 위치 → 항목들(같은 위치·같은 비교 키는 한 번 · 읽기 순). */
type EntriesByPosition = Map<number, PrintedInstitution[]>;

function pushOnce(map: EntriesByPosition, pos: number, inst: PrintedInstitution): void {
  const list = map.get(pos) ?? [];
  const key = preprocessAffiliation(inst.name);
  if (key === "" || list.some((e) => preprocessAffiliation(e.name) === key)) return;
  list.push(inst);
  map.set(pos, list);
}

/**
 * v2 이후 판(later)에만 보이는 논문 당시 이름 — 위치 → later의 항목(이름·인쇄 원문 그대로). "있다·없다"는 비교 키(preprocessAffiliation —
 * 대소문자·구두점·법인 접미만 고른 키, 기관으로 접지 않는다)로 가른다: 표기만 다른 같은 이름이 관찰이 되지 않게. 빈 지도인 경우:
 * 두 읽기 중 하나라도 저자 목록이 다르다고 읽혔다(위치를 믿지 않는다). 위치를 건너뛰는 경우: v1이 그 저자를 적었는데 소속을 못 찾았다
 * (v1.unassigned — v1에 없었다고 말할 수 없다). v1에 아예 없던 저자(뒤 판에 더해진 저자)는 그 판의 소속이 그대로 관찰이 된다.
 */
export function laterOnlyByPosition(v1: Read, later: Read): EntriesByPosition {
  const out: EntriesByPosition = new Map();
  if (authorListMismatch(v1) || authorListMismatch(later)) return out;
  const v1Keys = new Map<number, Set<string>>();
  for (const inst of v1.institutions) {
    if (!isPaperTime(inst)) continue;
    for (const pos of inst.authorPositions) {
      const set = v1Keys.get(pos) ?? new Set<string>();
      set.add(preprocessAffiliation(inst.name));
      v1Keys.set(pos, set);
    }
  }
  const unknown = new Set(v1.unassigned);
  for (const inst of later.institutions) {
    if (!isPaperTime(inst) || inst.name.trim() === "") continue;
    const key = preprocessAffiliation(inst.name);
    for (const pos of inst.authorPositions) {
      if (unknown.has(pos) || v1Keys.get(pos)?.has(key)) continue;
      pushOnce(out, pos, inst);
    }
  }
  return out;
}

/** now_at 각주 — 위치 → 항목(저자 표시 없는 now_at은 주어가 없어 뺀다 · 저자 목록이 다르다고 읽혔으면 빈 지도). */
export function nowAtByPosition(read: Read): EntriesByPosition {
  const out: EntriesByPosition = new Map();
  if (authorListMismatch(read)) return out;
  for (const inst of read.institutions) {
    if (inst.kind !== "now_at" || inst.name.trim() === "") continue;
    for (const pos of inst.authorPositions) pushOnce(out, pos, inst);
  }
  return out;
}
