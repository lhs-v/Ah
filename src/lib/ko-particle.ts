/**
 * 조사 고르기 한 벌(과/와 · 으로/로) — 순수(DB·react 0, 클라 번들 가능). 화면 말이 영문 기관·사람 이름 뒤에 조사를 붙이는 자리
 * (자리 줄 화면 말 — institutions/position-words.ts · `오간 사람` 렌즈 — app/graph/moves-words.ts)가 이것 하나를 읽는다.
 * 전엔 둘이 따로 어림했고 갈렸다(2026-11-16 — "DeepSeek"·"Inc"를 끝 철자 k·c만 보고 "으로"로 골랐다. 읽으면 딥시크·잉크라 "로").
 * 끝소리: 한글은 받침으로, 숫자는 우리말 읽기로, 로마자 대문자 약어는 끝 글자 이름으로(엘·엠·엔·알만 받침), 낱말은 읽는 소리의 관례로
 * (m·n·ng = ㅁ·ㄴ·ㅇ · l·le = ㄹ · 홀소리 뒤 b·p = 랩·그룹 · ic·ook 같은 끝 = 픽·북 · 나머지는 트·드·토·치처럼 홀소리로 끝난다).
 * 끝의 괄호 덧말("Meta AI (FAIR)")과 구두점은 건너뛴다.
 */
export type FinalSound = "vowel" | "rieul" | "consonant";
const LETTER_SOUND: Readonly<Record<string, FinalSound>> = { L: "rieul", M: "consonant", N: "consonant", R: "rieul" }; // 엘·엠·엔·알 — 나머지 글자 이름은 홀소리로 끝난다
const DIGIT_SOUND: readonly FinalSound[] = ["consonant", "rieul", "vowel", "consonant", "vowel", "vowel", "consonant", "rieul", "rieul", "vowel"]; // 영 일 이 삼 사 오 육 칠 팔 구

export function finalSoundOf(text: string): FinalSound {
  const s = text.replace(/\s*\([^()]*\)\s*$/u, "").replace(/[\s.,;:!?'"’”)\]]+$/u, "");
  const ch = s.slice(-1);
  if (ch === "") return "vowel";
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0xac00 && code <= 0xd7a3) {
    const jong = (code - 0xac00) % 28;
    return jong === 0 ? "vowel" : jong === 8 ? "rieul" : "consonant";
  }
  if (ch >= "0" && ch <= "9") return DIGIT_SOUND[Number(ch)];
  const word = s.split(/[^A-Za-z0-9]+/).filter(Boolean).pop() ?? "";
  const caps = /[A-Z]{2,}$/.exec(word);
  if (caps) return LETTER_SOUND[word.slice(-1)] ?? "vowel"; // OpenAI·NVIDIA·MIT·IBM — 끝 글자 이름
  const w = word.toLowerCase();
  if (/(m|n|ng)$/.test(w)) return "consonant"; // Amsterdam·Princeton·Beijing(ㅁ·ㄴ·ㅇ)
  if (/(l|le)$/.test(w)) return "rieul"; // Google·Cornell·Yale(구글·코넬·예일)
  if (/[aeiou][bp]$/.test(w)) return "consonant"; // Lab·Group(랩·그룹)
  if (/(ic|ook|ack|eck|ick|ock|uck)$/.test(w)) return "consonant"; // Anthropic·Facebook(픽·북)
  return "vowel"; // Microsoft·DeepMind·Toronto·Research·DeepSeek·Inc(트·드·토·치·크·크)
}

/** "과"/"와" — "University of Amsterdam과" · "OpenAI와". */
export const gwa = (word: string): "과" | "와" => (finalSoundOf(word) === "vowel" ? "와" : "과");
/** "으로"/"로" — "Anthropic으로" · "OpenAI로" · "Google로"(ㄹ 받침은 "로"). */
export const euro = (word: string): "으로" | "로" => (finalSoundOf(word) === "consonant" ? "으로" : "로");
/** "이"/"가" — "Google이" · "OpenAI가"(ㄹ 받침도 받침이라 "이"). 자리 줄 화면 말(position-words.ts)이 읽는다. */
export const iga = (word: string): "이" | "가" => (finalSoundOf(word) === "vowel" ? "가" : "이");
/** "을"/"를" — "Google을" · "OpenAI를". */
export const eulreul = (word: string): "을" | "를" => (finalSoundOf(word) === "vowel" ? "를" : "을");
/** "은"/"는" — "Google Brain은" · "OpenAI는". */
export const eunneun = (word: string): "은" | "는" => (finalSoundOf(word) === "vowel" ? "는" : "은");
