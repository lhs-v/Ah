/**
 * 성(surname) 도출 — 순수 모듈(마커 매핑 리콜용). build.ts에서 분리(2026-09-24 마커 후속 ①: 참고문헌 **항목의 선두 저자 토큰**을
 * 저자-연도 마커 후보에 추가하려면 markers/mention-strategy 층도 이 규칙을 읽어야 하는데 build.ts는 그 층을 import하는 쪽이다).
 */

// 소문자 입자(귀족·전치사 접두 성분): 이것들이 성 토큰 앞에 연속으로 붙으면 성의 일부다.
const SURNAME_PARTICLES = new Set(["van", "von", "de", "der", "den", "del", "da", "di", "la", "le"]);

/** 1저자 표시명에서 성을 도출한다(마커 매핑 리콜용, 인계 1). 순수·export.
 * 규칙: 마지막 토큰부터 역방향으로, 소문자 입자(van|von|de|…)가 연속으로 선행하면 그 입자들까지 포함해 공백 조인.
 * 예: "Laurens van der Maaten"→"van der Maaten", "Ilya Sutskever"→"Sutskever", "I. Sutskever"→"Sutskever".
 * (detect의 hasSurname은 normalizeFingerprint를 거치므로 "vandermaaten" ⊂ refsFp로 일관 동작.) */
export function surnameFromName(name: string): string | null {
  const toks = name.trim().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return null;
  let i = toks.length - 1; // 성 본체(마지막 토큰)
  while (i - 1 >= 0 && SURNAME_PARTICLES.has(toks[i - 1].toLowerCase())) i--; // 선행 입자들을 흡수
  return toks.slice(i).join(" ");
}

/** 항목 머리(라벨 뒤 ~80자)에서 저자 목록의 끝을 찾는 경계 — 쉼표 · and/& · et al · "단어. "(이니셜 "A." 는 제외). */
const AUTHOR_LIST_STOP = /,|\s(?:and|&)\s|\set\s+al\b|(?<=[A-Za-z]{2})\.(?=\s)/;
/** 이니셜 토큰 — "A." · "A" · "A.B." · "J.-P." */
const INITIAL_TOKEN = /^(?:[A-Z]\.?(?:-[A-Z]\.?)?)+$/;

/**
 * 참고문헌 **항목 텍스트**에서 선두 저자의 성(인용하는 논문이 본문에서 실제로 쓰는 표기 — 2026-09-24 마커 후속 ①).
 * 왜: 저자-연도 마커는 DB 1저자 성으로 만드는데 기관 저자("OpenAI (2023)" vs 저장된 "OpenAI Josh Achiam"→"Achiam")·표기 변형에서
 * 빗나간다(Llama 2→GPT-4 실측: 본문 4회 언급, 마커 0). 항목의 선두 토큰이 그 논문이 부르는 이름이다.
 * 규칙: 라벨("[12] "·"12. ") 제거 → 저자 목록 경계(AUTHOR_LIST_STOP) 앞까지 → 이니셜 토큰 제거 → surnameFromName.
 *   "OpenAI. GPT-4 technical report." → "OpenAI" · "A. Vaswani, N. Shazeer" → "Vaswani" · "Vaswani, A., …" → "Vaswani"
 *   "Ashish Vaswani and Noam Shazeer" → "Vaswani" · "L. van der Maaten, G. Hinton" → "van der Maaten" · "Kirillov et al." → "Kirillov"
 * 못 읽으면 null(이니셜뿐·숫자·2자 미만) — 후보를 안 만들 뿐 실패가 아니다.
 */
export function entryLeadSurname(entry: string): string | null {
  const s = entry.replace(/\s+/g, " ").replace(/^\s*(?:\[[^\]]{1,10}\]|\d{1,3}\.)\s*/, "").trim();
  if (s === "") return null;
  const head = s.slice(0, 80);
  const stop = head.search(AUTHOR_LIST_STOP);
  const lead = (stop >= 0 ? head.slice(0, stop) : head).trim();
  const toks = lead.split(/\s+/).filter((t) => t !== "" && !INITIAL_TOKEN.test(t));
  if (toks.length === 0) return null;
  const surname = surnameFromName(toks.join(" "));
  if (!surname || surname.length < 2 || /\d/.test(surname) || !/^[A-Za-zÀ-ɏ]/.test(surname)) return null;
  return surname;
}
