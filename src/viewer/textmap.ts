// 뷰어 텍스트 인덱스 — 페이지 텍스트 오프셋·문자범위→사각형·문장 분리.
// C:\Claude\Pdfreader\js\textmap.js(검증된 Vanilla JS)의 로직 시멘틱을 TS로 포팅.
// 외부 의존 0(순수 TS). 소비자(Task 6 팝오버)가 pdfjs getTextContent 항목을
// TextItem으로 변환해 buildTextMap에 넘긴다.
//
// 참조 구현과 의도적으로 다른 지점:
//  1) 입력 형태: 참조는 buildTextMap(page, pageNum)에서 pdfjs page를 받아 내부에서
//     getTextContent·viewport 변환을 수행하지만, 플랜 계약은 이미 변환된
//     TextItem[]를 받는다(변환 책임은 소비자 몫). pdfjs 의존이 없어진다.
//  2) 줄 감지: 참조는 pdfjs item.hasEOL로 줄바꿈을 삽입한다. TextItem에는 hasEOL이
//     없으므로, 인접 item의 y가 달라지면(줄이 바뀌면) '\n'을 삽입한다. 같은 줄 판정은
//     세로 겹침(EPS 여유)으로 한다. 오프셋·flat 보존·rects·sentences 시멘틱은 동일.
//  3) itemAt: 참조는 인덱스를 반환하나, 플랜 계약은 item 객체(또는 범위 밖 null)를
//     반환한다. 이진탐색은 동형이되 반환값만 다르다. 참조의 "사이 오프셋→가까운 다음
//     아이템" 폴백은 범위 안(0..text.length)에서만 유지하고, 명시적 범위 밖은 null.

export type TextItem = { str: string; x: number; y: number; w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };
export type IndexedItem = TextItem & { start: number; end: number };
export type Sentence = { text: string; start: number; end: number };

export type TextMap = {
  text: string; // 줄바꿈 포함(줄 감지 시멘틱)
  flat: string; // 줄바꿈→공백(오프셋 보존)
  lower: string; // flat 소문자
  items: IndexedItem[];
  itemAt(offset: number): IndexedItem | null;
  rectsForRange(start: number, end: number): Rect[];
  sentences(): Sentence[];
};

// 문장 경계로 취급하지 않을 약어들 (참조 구현과 동일)
const ABBREV =
  /(?:e\.g|i\.e|et al|etc|cf|vs|viz|Fig|Figs|Eq|Eqs|Sec|Tab|No|Vol|pp|approx|resp|Dr|Mr|Ms|Prof|St|Jr|Inc|Ltd|Univ|Dept|[A-Z])\.$/;

// 같은 줄 판정 여유(세로 겹침 허용치). 참조 구현엔 없던 값 — hasEOL 부재를 y로 대체하며 도입.
const LINE_EPS = 2;

export function buildTextMap(rawItems: TextItem[]): TextMap {
  const items: IndexedItem[] = [];
  let text = "";
  let prev: TextItem | null = null;

  for (const raw of rawItems) {
    if (raw.str === undefined) continue;
    // 줄 감지: 이전 item과 y가 (겹치지 않게) 달라지면 줄바꿈 삽입.
    // 세로로 겹치면(같은 줄) 붙인다 — 참조 구현의 hasEOL 대체.
    if (prev !== null && !sameLine(prev, raw)) {
      text += "\n";
    }
    const start = text.length;
    text += raw.str;
    const end = text.length;
    items.push({
      str: raw.str,
      x: raw.x,
      y: raw.y,
      w: raw.w || 0,
      h: raw.h || 8,
      start,
      end,
    });
    prev = raw;
  }

  const flat = text.replace(/\n/g, " "); // 오프셋 보존(길이 동일)
  const lower = flat.toLowerCase();

  let sentencesCache: Sentence[] | null = null;

  // 문자 오프셋이 속한 item(이진탐색). 범위 밖이면 null. (참조 구현 시멘틱)
  function itemAt(offset: number): IndexedItem | null {
    if (!items.length) return null;
    if (offset < 0 || offset > text.length) return null;
    let lo = 0;
    let hi = items.length - 1;
    let found: number | null = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const it = items[mid];
      if (offset < it.start) hi = mid - 1;
      else if (offset >= it.end) lo = mid + 1;
      else {
        found = mid;
        break;
      }
    }
    if (found === null) {
      // 아이템 사이(줄바꿈 문자 등)에 걸친 경우 가까운 다음 아이템
      found = Math.min(lo, items.length - 1);
    }
    return items[found];
  }

  // [start, end) 범위를 덮는 사각형 목록 (참조 구현 시멘틱: 아이템별 비율 크롭)
  function rectsForRange(start: number, end: number): Rect[] {
    const rects: Rect[] = [];
    if (end <= start || !items.length) return rects;
    const first = itemAt(start);
    let i = first ? items.indexOf(first) : 0;
    if (i < 0) i = 0;
    for (; i < items.length; i++) {
      const it = items[i];
      if (it.start >= end) break;
      if (it.end <= start) continue;
      const len = Math.max(1, it.end - it.start);
      const f0 = Math.max(0, (start - it.start) / len);
      const f1 = Math.min(1, (end - it.start) / len);
      if (f1 <= f0) continue;
      rects.push({ x: it.x + it.w * f0, y: it.y, w: it.w * (f1 - f0), h: it.h });
    }
    return rects;
  }

  // 페이지 내 문장 목록: {text, start, end} (참조 구현 시멘틱: 약어·소수점 미분리)
  function sentences(): Sentence[] {
    if (sentencesCache) return sentencesCache;
    const out: Sentence[] = [];
    const s = flat;
    let begin = 0;
    const re = /[.!?][)"'”’\]]*\s+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) {
      const cut = m.index + m[0].length;
      const before = s.slice(Math.max(0, m.index - 8), m.index + 1);
      const nextCh = s[cut] || "";
      // 약어/소수점/다음 문자가 소문자면 문장 경계 아님
      if (ABBREV.test(before)) continue;
      if (/\d/.test(s[m.index - 1] || "") && /\d/.test(nextCh)) continue;
      if (nextCh && !/[A-Z0-9"“(\[]/.test(nextCh)) continue;
      const text = s.slice(begin, m.index + 1).trim();
      if (text) {
        const lead = s.slice(begin).length - s.slice(begin).trimStart().length;
        out.push({ text, start: begin + lead, end: m.index + 1 });
      }
      begin = cut;
    }
    const tail = s.slice(begin).trim();
    if (tail) out.push({ text: tail, start: begin, end: s.length });
    sentencesCache = out;
    return out;
  }

  return { text, flat, lower, items, itemAt, rectsForRange, sentences };
}

// 두 item이 같은 줄인지(세로로 겹치는지) — hasEOL 부재를 y 기반으로 대체.
function sameLine(a: TextItem, b: TextItem): boolean {
  const aTop = a.y;
  const aBot = a.y + (a.h || 8);
  const bTop = b.y;
  const bBot = b.y + (b.h || 8);
  // EPS 여유를 둔 세로 구간 겹침
  return aTop < bBot + LINE_EPS && bTop < aBot + LINE_EPS;
}
