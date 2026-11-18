/**
 * S2 저자 목록 한 자리의 이름 읽기 — 사람인가, 팀·기관 이름인가(저자 스펙 §17.7 · 2026-11-18). 규칙은 이 파일 하나이고, 쓰는 곳은
 * S2 저자 목록이 들어오는 한 자리(src/ingest/paper-authors.ts writeS2Authors — 인입 metadata · 재수확 · 폴백 채움)와 그 자리가 남긴 논문 행의
 * 이름을 다시 읽는 곳(다른 표기 캐시 src/authors/aliases.ts · 한 번 정리 scripts/clean-team-authors.ts)뿐이다.
 *
 * S2는 기술 보고서의 바이라인을 저자로 싣는다 — 두 꼴(11-18 실DB 저자 8,064행):
 *   ① 팀·기관 이름이 저자 한 자리: "OpenAI"(GPT-4 Technical Report 0번) · "DeepSeek-AI" · "Qwen Team" · "Gemini Team"(S2 id 없음) ·
 *      "Physical Intelligence" — **사람이 아니다**(byline). 저자 행이 되지 않는다. 논문의 팀 바이라인은 첫 쪽 읽기(기관 스펙 §15.4 — kind team)가
 *      싣는다(같은 사실은 칸 하나 — S2 목록이 바이라인의 둘째 원천이 되지 않는다).
 *   ② 팀·기관 이름이 사람 이름 앞에 붙은 것: "Gemma Team Aishwarya Kamath" · "GLM-4.5 Team Aohan Zeng" · "OpenAI Aaron Jaech" ·
 *      "Nvidia Aaron Blakeman" · "Qwen An Yang" — **사람**이고 이름은 뒤 부분이다(label = 앞에 붙은 팀·기관 이름). 적힌 그대로는 논문 행의
 *      listed_name에 남는다(출처).
 * 그 밖은 적힌 그대로 사람이다(name = raw — 공백 하나 바꾸지 않는다: resolveAuthor의 이름 맞추기는 글자 그대로다).
 *
 * 판정(순서대로 · 보수적으로 — 사람 이름을 팀으로 읽는 쪽이 더 나쁘다):
 *   byline  (a) 전체가 기관 원장의 이름(기관 이름 · 기관에 이어진 표기 — 대소문자·공백만 접는다)
 *           (b) 둘 이상 낱말이고 마지막 낱말이 팀 낱말(Team · Lab · Labs · Group · Research) — "Dream Team" · "Shanghai AI Lab"
 *           (c) 두 낱말이고 첫 낱말이 Team — "Team OLMo"
 *   person+label  (d) 가운데의 팀 낱말 뒤가 사람 이름 꼴(낱말 둘 이상) — 팀 낱말까지가 label
 *                 (e) 앞부분(가장 긴 것 먼저)이 기관 원장의 이름이고 뒤가 사람 이름 꼴(낱말 둘 이상) — 앞부분이 label
 *   사람 이름 꼴 = 낱말 둘 이상 · 숫자 없음 · 낱말마다 대문자(또는 대소문자 없는 글자)로 시작하거나 이름 사이 작은 낱말(de · van · al …) · 첫 낱말은
 *   대문자 · 마지막 낱말이 팀 낱말이 아님 · 전체가 원장 이름이 아님. 그래서 "Ai Han" · "Ding Ai"(팀 낱말 아님) · "Allen Zhu"(원장 앞부분 뒤가
 *   한 낱말) · "Fair at Meta"의 "at Meta"(작은 글자 낱말)는 그대로다.
 * 순수 판정(readListedAuthor)과 원장 읽기(loadOrgNames)를 나눴다 — 판정은 DB 없이 시험한다.
 */
import { isNotNull } from "drizzle-orm";
import { institutionAliases, institutions } from "@/db/schema";
import type { Db } from "@/db/client";

export type ListedAuthor =
  /** 사람 — name = 저자 행에 쓸 이름 · label = 앞에 붙어 온 팀·기관 이름(없으면 null — 그때 name은 적힌 글자 그대로) */
  | { kind: "person"; name: string; label: string | null }
  /** 팀·기관 이름(사람이 아니다) — name = 공백을 고른 적힌 이름 */
  | { kind: "byline"; name: string };

/** 기관 원장 이름의 접은 키 집합(orgKey) — loadOrgNames가 만든다. */
export type OrgNames = ReadonlySet<string>;

/** 원장 대조 키 — NFKC · 앞뒤 공백 · 연속 공백 하나 · 소문자. */
export const orgKey = (s: string): string => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** 팀 낱말(소문자로 비교) — 이 낱말로 끝나는 이름은 사람이 아니다. */
const TEAM_WORDS: ReadonlySet<string> = new Set(["team", "lab", "labs", "group", "research"]);
const isTeamWord = (t: string): boolean => TEAM_WORDS.has(t.toLowerCase());

/** 이름 사이 작은 낱말(성의 앞말 · 이음말) — 작은 글자로 시작해도 사람 이름 꼴을 깨지 않는다. */
const PARTICLES: ReadonlySet<string> = new Set([
  "al", "bin", "da", "das", "de", "del", "della", "den", "der", "di", "do", "dos", "du", "e", "el", "ibn", "la", "le", "ter", "van", "von", "y", "zu",
]);
/** 대문자(또는 대소문자 없는 글자 — 한자 등)로 시작하는 낱말. */
const CAPITAL = /^[\p{Lu}\p{Lt}\p{Lo}]/u;

/** 사람 이름 꼴(머리주석) — 원장 이름 전체는 사람이 아니다. */
function personLike(tokens: readonly string[], orgs: OrgNames): boolean {
  if (tokens.length < 2 || !CAPITAL.test(tokens[0]) || isTeamWord(tokens[tokens.length - 1])) return false;
  if (tokens.some((t) => /\d/.test(t) || !(CAPITAL.test(t) || PARTICLES.has(t)))) return false;
  return !orgs.has(orgKey(tokens.join(" ")));
}

/** S2 저자 목록 한 자리의 이름 → 사람(이름 · 붙어 온 팀 이름) | 팀·기관 이름(머리주석의 판정). */
export function readListedAuthor(raw: string, orgs: OrgNames): ListedAuthor {
  const s = raw.trim().replace(/\s+/g, " ");
  if (s === "") return { kind: "person", name: raw, label: null };
  const tokens = s.split(" ");
  // byline — (a) 원장 이름 그대로 · (b) 팀 낱말로 끝남 · (c) "Team X"
  if (orgs.has(orgKey(s))) return { kind: "byline", name: s };
  if (tokens.length >= 2 && isTeamWord(tokens[tokens.length - 1])) return { kind: "byline", name: s };
  if (tokens.length === 2 && tokens[0].toLowerCase() === "team") return { kind: "byline", name: s };
  // person+label — (d) 가운데 팀 낱말 뒤의 사람(뒤에 낱말 둘 이상이 남는 자리만)
  for (let i = 1; i <= tokens.length - 3; i++) {
    if (!isTeamWord(tokens[i])) continue;
    const tail = tokens.slice(i + 1);
    if (personLike(tail, orgs)) return { kind: "person", name: tail.join(" "), label: tokens.slice(0, i + 1).join(" ") };
  }
  // (e) 원장 이름 앞부분 뒤의 사람 — 가장 긴 앞부분 먼저("Google DeepMind Jane Doe"는 "Google"이 아니라 "Google DeepMind"를 뗀다)
  for (let j = tokens.length - 2; j >= 1; j--) {
    if (!orgs.has(orgKey(tokens.slice(0, j).join(" ")))) continue;
    const tail = tokens.slice(j);
    if (personLike(tail, orgs)) return { kind: "person", name: tail.join(" "), label: tokens.slice(0, j).join(" ") };
  }
  return { kind: "person", name: raw, label: null };
}

/** 논문 행에 적힌 이름이 가리키는 사람 이름 — 팀 이름이 붙어 왔으면 뒤 부분, 팀·기관 이름이면 null, 그 밖은 적힌 그대로(앞뒤 공백만 뗀다). */
export function personNameOf(listed: string, orgs: OrgNames): string | null {
  const r = readListedAuthor(listed, orgs);
  return r.kind === "byline" ? null : r.label != null ? r.name : listed.trim();
}

/** 기관 원장의 이름 — 기관 이름(흡수된 기관 포함) ∪ 기관에 이어진 표기(institution_id가 있는 별칭 행). 기관 아님·대기 표기는 넣지 않는다. */
export async function loadOrgNames(db: Db): Promise<OrgNames> {
  const insts = await db.select({ name: institutions.name }).from(institutions);
  const aliases = await db.select({ raw: institutionAliases.raw }).from(institutionAliases).where(isNotNull(institutionAliases.institutionId));
  return new Set([...insts.map((r) => r.name), ...aliases.map((r) => r.raw)].map(orgKey).filter((k) => k !== ""));
}
