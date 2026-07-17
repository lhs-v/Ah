// 문장 국소화(퍼지) — "세상의 밑줄"(E-4 §5)이 세상 문장을 본문에 앉히는 순수 로직.
// link-layer/search가 쓰는 것과 같은 textmap 오프셋 좌표계 위에서 동작한다(외부 의존 0·테스트 가능).
//
// 문제: paperReception.text는 "인용한 논문"의 문장이라 이 논문 본문에 그대로 있는 경우가 드물다.
// 그래서 전체 문장 exact indexOf는 거의 실패한다. 대신 문장에서 가장 특이한(긴) 연속 어절 창을
// 골라 페이지 flat(소문자)에서 exact 부분열로 찾는다 — 세상 문장이 본문 구절을 인용·근접 서술할 때
// 그 공통 구절이 앵커가 된다. 못 찾으면 null(호출부가 조용히 생략 — 스펙 계약).

export type LocateMap = { page: number; lower: string };
export type LocateHit = { page: number; start: number; end: number };

/** 국소화에 쓸 최소 앵커 어절 수(너무 짧은 창은 흔한 어구라 오탐). */
const MIN_WINDOW_WORDS = 5;
/** 앵커 후보 문자열의 최소 길이(공백 포함) — 짧은 창 오탐 2차 방어. */
const MIN_ANCHOR_LEN = 20;

/** 정규화: 소문자 + 구두점→공백 + 공백 축약. textmap.lower(원문 소문자)와 대조하되, 대조는
 *  원문 lower에 직접 indexOf 하므로 여기선 "앵커 어절 창"을 만드는 데만 쓴다(원문 훼손 없음). */
function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * 세상 문장을 본문 페이지들에 국소화. 문장의 어절 배열에서 가장 긴 연속 창부터(전체 → 축소) 페이지
 * flat.lower에 exact 부분열로 찾는다. 첫 매치(가장 긴 창)의 [start,end)를 반환. 실패 시 null.
 *
 * 주의: 앵커 창은 정규화 어절을 공백 1칸으로 이었으므로, 원문 lower(구두점·다중 공백 포함)와 정확히
 * 일치하지 않을 수 있다. 그래서 원문 lower도 같은 규칙으로 정규화한 사본에서 인덱스를 찾은 뒤, 그
 * 정규화 인덱스를 원문 오프셋으로 환산한다(정규화는 길이를 바꾸므로 매핑 배열을 만든다).
 */
export function locateSentence(sentence: string, maps: LocateMap[]): LocateHit | null {
  const ws = words(sentence);
  if (ws.length < MIN_WINDOW_WORDS) return null;

  // 페이지별로 원문 lower → 정규화 문자열 + 오프셋 매핑(정규화 char index → 원문 char index)을 1회 산출.
  const normed = maps.map((m) => normalizeWithMap(m.lower));

  // 가장 긴 창부터 시도(전체 길이 → MIN_WINDOW_WORDS). 앵커는 문장 선두 창을 우선(주제어가 앞에 오는
  // 경향) 하되, 길이 우선이라 사실상 특이도 높은 긴 구절이 먼저 걸린다.
  for (let win = ws.length; win >= MIN_WINDOW_WORDS; win--) {
    for (let i = 0; i + win <= ws.length; i++) {
      const anchor = ws.slice(i, i + win).join(" ");
      if (anchor.length < MIN_ANCHOR_LEN) continue;
      for (let p = 0; p < maps.length; p++) {
        const { norm, map } = normed[p];
        const idx = norm.indexOf(anchor);
        if (idx === -1) continue;
        // 정규화 인덱스 → 원문 오프셋. end는 앵커 마지막 문자의 원문 위치 +1.
        const start = map[idx];
        const lastNorm = idx + anchor.length - 1;
        const end = map[lastNorm] + 1;
        return { page: maps[p].page, start, end };
      }
    }
  }
  return null;
}

/** 세상 문장 배치 목록(07-17, 점프 리스트) — 각 문장을 국소화해 배치된 것만
 *  페이지→오프셋 순으로 반환. idx=원래 문장 인덱스(호출부가 원문 대조·중복 제거에 사용).
 *  missed=미배치 수(리스트 하단 "생략 K" 고지용). 레이어(밑줄)와 같은 locateSentence를 쓰므로
 *  리스트에 있는 문장 = 밑줄이 실제로 그어진 문장(불일치 없음). */
export type LocatedSentence = { idx: number; sentence: string; page: number; start: number; end: number };
export function locateSentences(
  sentences: string[],
  maps: LocateMap[],
): { located: LocatedSentence[]; missed: number } {
  const located: LocatedSentence[] = [];
  let missed = 0;
  sentences.forEach((sentence, idx) => {
    const hit = locateSentence(sentence, maps);
    if (hit) located.push({ idx, sentence, ...hit });
    else missed++;
  });
  located.sort((a, b) => a.page - b.page || a.start - b.start);
  return { located, missed };
}

/** 원문 소문자 문자열을 정규화(구두점→공백·공백 축약)하되, 정규화 문자열의 각 문자가 원문 어느 오프셋에서
 *  왔는지 매핑 배열을 함께 반환. 이 매핑으로 정규화 매치 인덱스를 원문 오프셋(rectsForRange 입력)으로 되돌린다. */
export function normalizeWithMap(lower: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < lower.length; i++) {
    const ch = lower[i];
    const isWord = /[a-z0-9]/.test(ch);
    if (isWord) {
      norm += ch;
      map.push(i);
      prevSpace = false;
    } else {
      // 구두점·공백은 단일 공백으로 축약. 선행 공백이 이미 있으면 스킵(연속 공백 압축).
      if (!prevSpace && norm.length > 0) {
        norm += " ";
        map.push(i);
        prevSpace = true;
      }
    }
  }
  // 말미 공백 제거(오프셋 매핑도 동반 제거).
  while (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map };
}
