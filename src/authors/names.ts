/**
 * 저자 이름 접기·맞추기 — 같은 사람이 두 저자 행으로 갈린 것을 찾는 규칙(src/authors/duplicates.ts)의 이름 층. 순수(import 0).
 * 저자 스펙 §17(2026-11-18). 규칙만 쓴다 — 이름 사전·별명 표는 두지 않는다.
 *   접기: 대소문자 · 발음 구별 기호(NFKD 뒤 결합 기호를 버린다) · NFKD가 풀지 않는 글자 몇(FOLD_MAP) · 하이픈 · 아포스트로피 · 점.
 *   비교 키(nameKey) = 접은 글자만 이은 것("Łukasz Kaiser"와 "Lukasz Kaiser"는 같은 키).
 *   이름 맞추기(matchNames): 성(마지막 낱말)이 같고 이름이 이어지는 꼴 —
 *     exact    비교 키가 같다
 *     middle   첫 이름이 같고 가운데 이름만 다르다(빠짐 · 머리글자 대 전체)
 *     initial  첫 이름이 머리글자 대 전체("A." 대 "Amanda") — 가운데 이름은 이어져야 한다
 *     prefix   첫 이름 하나가 다른 하나의 앞부분("Josh" 대 "Joshua" — 앞부분 3자 이상, 남는 부분 2자 이상)
 *   prefix는 가장 약하다 — 다른 사람끼리도 흔히 이렇게 이어진다(남는 부분이 한 음절 이름인 경우 등). 그래서 규칙 층이 prefix만으로는
 *   합치지 않는다(duplicates.ts).
 */

/** NFKD가 풀지 않는 글자 — 접은 꼴(소문자). */
const FOLD_MAP: Readonly<Record<string, string>> = {
  ł: "l", ø: "o", æ: "ae", œ: "oe", ß: "ss", đ: "d", ð: "d", þ: "th", ı: "i", ħ: "h",
};

/** 성 뒤에 붙는 꼬리(비교에서 뺀다). */
const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

/** 접기 — 소문자 · NFKD · 결합 기호 버림 · FOLD_MAP. 하이픈·아포스트로피는 지워 낱말을 잇고("Perel-man" → "perelman"), 그 밖의
 *  글자 아닌 것(공백·점·쉼표)은 낱말 경계(공백 하나)로 바꾼다. */
export function foldName(name: string): string {
  const lower = name.toLowerCase().normalize("NFKD").replace(/\p{M}+/gu, "");
  let out = "";
  for (const ch of lower) out += FOLD_MAP[ch] ?? ch;
  return out.replace(/[-‐-―'’ʼ`´]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

/** 비교 키 — 접은 글자만(공백 없음). 글자가 하나도 없으면 "". */
export function nameKey(name: string): string {
  return foldName(name).replace(/ /g, "");
}

export type NameParts = { surname: string; given: string[] };

/** 낱말 — 성 = 마지막 낱말(꼬리 jr·ii 등은 뺀다) · 이름 = 그 앞 낱말들. 낱말이 없으면 null. */
export function nameParts(name: string): NameParts | null {
  const words = foldName(name).split(" ").filter((w) => w !== "");
  while (words.length > 1 && SUFFIXES.has(words[words.length - 1])) words.pop();
  if (words.length === 0) return null;
  return { surname: words[words.length - 1], given: words.slice(0, -1) };
}

/** 이름 갈래 — 성 + 첫 이름 첫 글자. 흔한 이름 판정(같은 갈래에 든 저자 행 수)의 키다. 이어지는 두 이름은 늘 같은 갈래다. */
export function nameClass(name: string): string {
  const p = nameParts(name);
  if (!p) return "";
  return `${p.surname}|${p.given[0]?.[0] ?? ""}`;
}

export type NameMatch = "exact" | "middle" | "initial" | "prefix";
/** 세기 — 클수록 강하다(규칙 층이 문턱을 고를 때). */
export const NAME_MATCH_RANK: Readonly<Record<NameMatch, number>> = { exact: 3, middle: 2, initial: 1, prefix: 0 };

const isInitialOf = (x: string, y: string): boolean => x.length === 1 && y.length > 1 && y.startsWith(x);

/** 첫 이름 둘 — same(같다 · 머리글자끼리 같으면 initial) · initial · prefix · null(이어지지 않는다). */
function firstNames(x: string, y: string): "same" | "initial" | "prefix" | null {
  if (x === y) return x.length === 1 ? "initial" : "same";
  if (isInitialOf(x, y) || isInitialOf(y, x)) return "initial";
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  if (short.length >= 3 && long.startsWith(short) && long.length - short.length >= 2) return "prefix";
  return null;
}

/** 가운데 이름 둘 — 차례대로 같거나 머리글자 대 전체여야 한다. 한쪽이 더 길면 남는 것은 빠진 가운데 이름이다(그 쪽 꼬리). null = 이어지지 않는다. */
function middleNames(a: readonly string[], b: readonly string[]): { extraA: string[]; extraB: string[] } | null {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i] || isInitialOf(a[i], b[i]) || isInitialOf(b[i], a[i])) continue;
    return null;
  }
  return { extraA: a.slice(b.length), extraB: b.slice(a.length) };
}

const initialsOnly = (given: readonly string[]): boolean => given.length > 0 && given.every((g) => g.length === 1);

/** 두 이름이 같은 사람의 표기로 이어지는가 — 꼴(NameMatch) 또는 null. 성이 다르거나 이름이 한쪽에 없으면 null(비교 키가 같을 때만 exact).
 *  두 가지 막음: ① 첫 이름이 머리글자인 쪽은 전체로 적힌 가운데 이름을 빠뜨릴 수 없다("J Christopher …"는 가운데 이름으로 불리는 사람이라
 *  "Juliette …"와 잇지 않는다) ② 이름이 머리글자뿐인 둘("Y. X. Zhu"·"Y.-X. Zhu")은 키가 같아도 exact가 아니라 initial이다(머리글자는 약한 이름이다). */
export function matchNames(a: string, b: string): NameMatch | null {
  const ka = nameKey(a);
  const kb = nameKey(b);
  if (ka === "" || kb === "") return null;
  const pa = nameParts(a);
  const pb = nameParts(b);
  if (ka === kb) return pa && pb && initialsOnly(pa.given) && initialsOnly(pb.given) ? "initial" : "exact";
  if (!pa || !pb || pa.surname !== pb.surname || pa.given.length === 0 || pb.given.length === 0) return null;
  const first = firstNames(pa.given[0], pb.given[0]);
  if (first == null) return null;
  const middle = middleNames(pa.given.slice(1), pb.given.slice(1));
  if (middle == null) return null;
  if (first === "initial") {
    const dropsFull = (initialSide: readonly string[], extra: readonly string[]) => initialSide[0].length === 1 && extra.some((x) => x.length > 1);
    if (dropsFull(pa.given, middle.extraA) || dropsFull(pb.given, middle.extraB)) return null;
  }
  if (first === "same") return "middle"; // 키가 다르니 가운데 이름이 다르다
  return first;
}
