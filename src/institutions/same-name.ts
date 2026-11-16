/**
 * 같은 이름 판정 한 벌(기관 스펙 §5.3·§5.5·§6 — 2026-11-16) — "이 이름의 기관이 이미 있나"를 묻는 자리가 모두 이 비교 키를 쓴다:
 *   ① 승격 apply — LLM의 new가 기존 기관과 같은 이름이면 그 기관(existing)으로 접는다(verify/institution/apply.ts)
 *   ② 별칭 재지정 API — 사람이 만들려는 새 기관이 같은 이름이면 409로 그 기관을 알린다(api/institutions/aliases/[raw]/logic.ts)
 *   ③ 승격 프롬프트 — 표기마다 이름이 닮은 기존 기관 후보(nameCandidates — 목록이 상한을 넘어 잘려도 그 표기가 가리킬 수 있는 기관은 보인다)
 *   ④ 같은 이름 중복 합치기(duplicate-merge.ts — 한 번, 사용자 11-16 승인)
 * 왜 생겼나(11-16 실DB, 읽기 전용): 승격 프롬프트의 기존 기관 목록은 slug 순 앞 200곳에서 잘렸고(옛 INSTITUTION_LIST_CAP), apply는 같은 묶음 안의
 *   같은 slug만 접었다. 11-15 첫 쪽 소속 이행 뒤 기관이 200곳을 넘자 목록 밖 기관과 같은 이름의 새 기관이 생겼다 — 쌍둥이 33쌍 전부, 만들어질 때
 *   먼저 있던 쪽이 목록 200번째 뒤였다("NUS" → national-university-of-singapore-2 · 그때 원래 기관은 205번째).
 * 순수 — DB 0(흡수 사슬은 rebuild.ts resolveMerged 한 벌).
 */
import { cmpStr } from "@/lib/cmp";
import { preprocessAffiliation } from "./normalize";
import { resolveMerged } from "./rebuild";
import { institutionSlugBase } from "./slug";

/** 라틴 결합 부호(U+0300–036F)만 뗀다 — "Université de Montréal" ≡ "Universite de Montreal". 다른 문자 체계의 결합 부호(일본어 탁점 등)는
 *  글자를 바꾸므로 건드리지 않는다. */
function foldDiacritics(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").normalize("NFC");
}

/**
 * 기관 이름 비교 키 — 같은 기관 판정의 유일한 키. preprocessAffiliation(소문자 · 구두점 · & → and · 꼬리 법인 접미 Inc./Ltd.…) + 발음 구별 기호
 * 접기 + 머리 "the" 떼기. 괄호는 **속을 남긴다**(괄호 글자만 공백) — 정본 이름의 괄호는 이름의 일부다("The Hong Kong University of Science and
 * Technology (Guangzhou)"는 다른 캠퍼스). 원문 표기의 괄호 버리기는 씨앗 규칙(preprocessAffiliation)의 몫이다.
 * 일부러 하지 않는 것: 약어 풀기(UCLA)·어순·언어 바꾸기("Technische Universität Darmstadt") — 같은 이름이라 단정할 근거가 없어 LLM 판정·사람 몫이다.
 */
export function institutionNameKey(name: string): string {
  const tokens = preprocessAffiliation(foldDiacritics(name).replace(/[()[\]]/g, " ")).split(" ").filter((t) => t !== "");
  if (tokens.length > 1 && tokens[0] === "the") tokens.shift();
  return tokens.join(" ");
}

export type NameRow = { id: string; slug: string; name: string; mergedIntoId: string | null };

/** slug의 충돌 접미 — 그 행 이름의 slug 바탕(slug.ts institutionSlugBase) 뒤 -2·-3…(pickInstitutionSlug). 바탕 그대로거나 바탕과 다른 slug(씨앗
 *  "uc-berkeley" 같은 손수 slug)면 1. 같은 이름의 행 가운데 먼저 생긴 행을 고르는 기준이다. */
export function slugSuffix(row: { slug: string; name: string }): number {
  const base = institutionSlugBase(row.name);
  if (!row.slug.startsWith(`${base}-`)) return 1;
  const m = /^(\d+)$/.exec(row.slug.slice(base.length + 1));
  return m ? Number(m[1]) : 1;
}

/** 같은 이름의 행 순서 — 충돌 접미가 작은 것(먼저 생긴 행) → slug 코드유닛. */
export const compareSameNameRows = (a: { slug: string; name: string }, b: { slug: string; name: string }): number =>
  slugSuffix(a) - slugSuffix(b) || cmpStr(a.slug, b.slug);

export type SameNameHit = {
  id: string; slug: string; name: string;
  /** 흡수된 같은 이름 행을 지나 흡수처로 왔으면 그 행(흡수되지 않은 같은 이름 행이 없을 때만) */
  via: { slug: string; name: string } | null;
};

export type SameNameIndex = {
  /** 같은 이름의 기존 기관 — 흡수되지 않은 행이 있으면 그중 첫 행(compareSameNameRows), 없으면 흡수된 같은 이름 행의 흡수처 끝(죽은 행의 쌍둥이를
   *  다시 만들지 않게 — 승격 apply의 existing 흡수 해소와 같은 판단). 키가 비거나 사슬이 끊겼으면 null. */
  find(name: string): SameNameHit | null;
  /** 새로 만든 행을 잇는다 — 같은 회차의 뒤 항목이 그 행을 찾는다. */
  add(row: NameRow): void;
};

export function sameNameIndex(rows: Iterable<NameRow>): SameNameIndex {
  const byId = new Map<string, NameRow>();
  const byKey = new Map<string, NameRow[]>();
  const mergedInto = new Map<string, string | null>();
  const add = (r: NameRow): void => {
    byId.set(r.id, r);
    mergedInto.set(r.id, r.mergedIntoId);
    const k = institutionNameKey(r.name);
    if (k === "") return;
    byKey.set(k, [...(byKey.get(k) ?? []), r]);
  };
  for (const r of rows) add(r);
  return {
    add,
    find(name) {
      const k = institutionNameKey(name);
      const list = k === "" ? undefined : byKey.get(k);
      if (!list || list.length === 0) return null;
      const live = list.filter((r) => r.mergedIntoId == null).sort(compareSameNameRows);
      if (live.length > 0) return { id: live[0].id, slug: live[0].slug, name: live[0].name, via: null };
      const dead = [...list].sort(compareSameNameRows)[0];
      const end = byId.get(resolveMerged(dead.id, mergedInto));
      if (!end || end.mergedIntoId != null) return null; // 순환·미지 id — 접지 않는다
      return { id: end.id, slug: end.slug, name: end.name, via: { slug: dead.slug, name: dead.name } };
    },
  };
}

/**
 * 같은 이름은 아니지만 사람이 볼 만한 이름의 키 두 벌 — 중복 합치기가 합치지 않고 **알리기만** 하는 쌍을 찾는다(보수: 같다고 단정할 근거가 없다).
 *   paren = 괄호 속까지 버린 비교 키("… (Guangzhou)" ↔ 본교) · order = 낱말 순서를 버린 키("University of X" ↔ "X University" 꼴).
 */
export function nearNameKeys(name: string): { paren: string; order: string } {
  const paren = institutionNameKey(name.replace(/\([^)]*\)/g, " "));
  const strict = institutionNameKey(name);
  const order = (strict === "" ? [] : strict.split(" ")).filter((t) => !ACRONYM_SKIP.has(t)).sort(cmpStr).join(" ");
  return { paren, order };
}

// ── 승격 프롬프트의 후보(이름 닮음) ───────────────────────────────────────────────────────────

/** 닮음을 셀 때 빼는 흔한 낱말 — "University of X"끼리 다 닮았다고 하지 않게. 후보는 판정이 아니라 보여 줄 기관이라 넉넉해도 되지만, 이 낱말만
 *  겹친 기관이 진짜 후보를 밀어내면 안 된다. */
const GENERIC_TOKENS: ReadonlySet<string> = new Set([
  "of", "the", "at", "and", "for", "in", "on", "de", "du", "des", "la", "le", "di", "del", "der", "und", "et", "y",
  "university", "universite", "universitat", "universidad", "universita", "universiteit", "universitet", "uni", "univ",
  "institute", "institut", "instituto", "istituto", "college", "school", "faculty", "department", "dept",
  "laboratory", "laboratories", "lab", "labs", "research", "center", "centre", "centro",
  "national", "technology", "technologies", "tech", "science", "sciences", "academy", "academia",
  "group", "team", "ai", "inc", "corporation", "company", "foundation", "state",
]);
/** 약어를 만들 때 건너뛰는 낱말(UCLA = University of California, Los Angeles · MIT = Massachusetts Institute of Technology). */
const ACRONYM_SKIP: ReadonlySet<string> = new Set(["of", "the", "at", "and", "for", "in", "on", "de", "du", "des", "la", "le", "di", "del", "der", "und", "et", "y"]);
const ACRONYM_MIN = 3;
const PREFIX_MIN = 4;

type NameShape = { strict: string; loose: string; tokens: string[]; sig: string[]; acronym: string | null };

function shapeOf(name: string): NameShape {
  const strict = institutionNameKey(name);
  // loose = 괄호 속까지 버린 키 — 원문 표기 "(공동창업자·CEO)"류와 정본 이름의 괄호 별칭이 서로를 가리지 않게(후보만 — 같은 이름 판정은 strict).
  const loose = institutionNameKey(name.replace(/\([^)]*\)/g, " "));
  const tokens = strict === "" ? [] : strict.split(" ");
  const sig = [...new Set(tokens.filter((t) => t.length >= 2 && !GENERIC_TOKENS.has(t)))];
  const looseTokens = loose === "" ? [] : loose.split(" ").filter((t) => !ACRONYM_SKIP.has(t));
  const acronym = looseTokens.length >= ACRONYM_MIN ? looseTokens.map((t) => t[0]).join("") : null;
  return { strict, loose, tokens, sig, acronym };
}

function similarity(a: NameShape, b: NameShape): number {
  if (a.strict === "" || b.strict === "") return 0;
  if (a.strict === b.strict || (a.loose !== "" && a.loose === b.loose)) return 100;
  if ((b.acronym != null && a.tokens.includes(b.acronym)) || (a.acronym != null && b.tokens.includes(a.acronym))) return 80;
  let shared = 0;
  let prefix = 0;
  for (const t of a.sig) {
    if (b.sig.includes(t)) { shared++; continue; }
    if (t.length >= PREFIX_MIN && b.sig.some((u) => u.length >= PREFIX_MIN && (u.startsWith(t) || t.startsWith(u)))) prefix++;
  }
  return shared * 10 + prefix * 5;
}

/** 후보 재료 — 기관 하나와 그 기관을 부르는 이름들(정본 이름 · 흡수된 기관의 이름 · 그 기관으로 접힌 원장 표기). */
export type CandidateEntry = { id: string; slug: string; names: readonly string[] };

/**
 * 표기 → 이름이 닮은 기존 기관 id(점수 내림 → slug, 앞 limit곳). 재료 기관의 이름 모양은 한 번만 만든다(묶음 20표기가 같은 재료를 본다).
 * 점수: 비교 키 같음 100 · 약어(UCLA ↔ University of California, Los Angeles — 3글자 이상) 80 · 흔한 낱말 밖 낱말이 겹친 수 × 10 + 앞부분이
 * 겹친 낱말(Penn ↔ Pennsylvania — 4글자 이상) × 5. 0점은 후보가 아니다.
 * 판정이 아니다 — 프롬프트가 "이 표기가 가리킬 수 있는 기존 기관"으로 보여 줄 뿐, 고르는 것은 LLM이다.
 */
export function nameCandidateMatcher(entries: readonly CandidateEntry[]): (raw: string, limit: number) => string[] {
  const shaped = entries.map((e) => ({ id: e.id, slug: e.slug, shapes: e.names.map(shapeOf) }));
  return (raw, limit) => {
    const r = shapeOf(raw);
    const scored: { id: string; slug: string; score: number }[] = [];
    for (const e of shaped) {
      let best = 0;
      for (const s of e.shapes) best = Math.max(best, similarity(r, s));
      if (best > 0) scored.push({ id: e.id, slug: e.slug, score: best });
    }
    return scored.sort((a, b) => b.score - a.score || cmpStr(a.slug, b.slug)).slice(0, Math.max(0, limit)).map((s) => s.id);
  };
}
