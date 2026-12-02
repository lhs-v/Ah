/**
 * 기관 검증 프롬프트(기관 스펙 §5.3) — **호출 직전 재독·네트워크 0**(verifier.ts buildPrompt 계약). 저자 prompt.ts 골격 동형.
 * promote: 묶음 raw 목록(처음 발견된 층 — 네 층의 뜻은 범례 LAYER_NOTE로 싣는다 · 등장 편수·저자 수 = occurrences.ts 한 벌 · 표기마다
 *   **이름이 닮은 기존 기관** — same-name.ts nameCandidateMatcher, 정본 이름·흡수된 기관 이름·원장 표기로 잰다) + 기존 기관 목록(slug·name·상위·
 *   흡수 — INSTITUTION_LIST_CAP 이하면 전부, 넘으면 표기들의 닮은 기관 + 상위가 될 기관만 싣고 "…외 N") + 규칙(existing/new/skip·공식 영문 표기·
 *   같은 이름의 new 금지·팀 바이라인은 적힌 이름의 팀 기관 + 모기업 parent — §15.4 · 웹 검색은 실재·상위 관계 확인에만) + JSON 스키마.
 *   어느 쪽이든 표기가 가리킬 수 있는 기존 기관은 LLM 눈에 선다(2026-11-16 — 옛 목록은 slug 순 앞 200곳에서 잘려 목록 밖 기관의 쌍둥이가 생겼다,
 *   same-name.ts 머리주석). 그래도 같은 이름을 새로 제안하면 apply의 같은 이름 가드가 접는다.
 * initial/refresh: 로컬 증거 표 — institutions 행(상위·별칭 — **지금 쓰이는 표기만**, 어디에도 없는 S2 시절 옛 표기는 빼고 수만 적는다 §15.6 ·
 *   links) · 결정론 스냅샷(computeInstitutionSnapshot — 편수·저자 수·상위 저자) · 연도×영역 궤적(institutionTrajectory) · 유입/유출 요약
 *   (movement.ts flowsOf — 기관 페이지 ⑧과 같은 행, 상대 기관별 **서로 다른 저자** 수) · 연도별 서재 논문 · 현재 절 2종(잠긴 절은 맥락만·출력
 *   제외 — prompts.ts 잠금 문법) · refresh면 formatInstitutionDiff 문단 + 최신 llm 행 대비 서재 신규 논문.
 * 절 질문 표는 ENRICH_SECTION_LABELS.institution(= INSTITUTION_SECTION_LABEL — 단일 원천). 출력 스키마는 mode별(initial엔 changes 없음).
 */
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
  INSTITUTION_LINK_KINDS, entityRevisions, institutionAliases, institutions, paperInstitutions, papers,
  type InstitutionAliasLayer, type PaperInstitutionVia,
} from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type { Db } from "@/db/client";
import { loadEntitySections } from "@/classify/entity-description";
import { loadLlmReviewBaselines, newSinceReview } from "@/classify/review-baseline";
import {
  EMPTY_PROFILE_SECTION_NOTE, ENRICH_SECTION_LABELS, LIBRARY_PROSE_RULE_LINES, PROFILE_REFRESH_CHANGES_LINE,
  libraryRoundNoChangeLine, libraryRoundSchema, libraryRoundWhy, profileSectionSchema,
} from "@/notes/prompts";
import { OTHER_AREA } from "@/institutions/position-words";
import { emptyOpenSectionKeys } from "@/classify/section-write";
import { computeInstitutionSnapshot, diffInstitutionSnapshots, formatInstitutionDiff } from "@/institutions/snapshot";
import { institutionTrajectory } from "@/institutions/trajectory";
import { loadInstitutionContext, resolveMerged } from "@/institutions/rebuild";
import { nameCandidateMatcher } from "@/institutions/same-name";
import { institutionFamily, libraryMembersOf } from "@/institutions/family";
import { VIA_RANK } from "@/institutions/display";
import { aliasOccurrences, isUnused } from "@/institutions/occurrences";
import { loadPaperAnchors } from "@/anchors/load";
import { flowsOf, institutionMovements, moversByPair, type InstitutionMove } from "@/institutions/movement";
import type { InstitutionTarget, ProfileTarget, PromoteTarget } from "./select";
import { cmpStr } from "@/lib/cmp";
import { yearStr } from "@/lib/year";
import { fmtYmd } from "@/app/format-time";

/** 기관 프로필 프롬프트 버전 — entity_revisions.passDVersion에 실린다(저자 AUTHOR_PROFILE_VERSION 동형).
 *  ip2(2026-12-02): 글 규율(2026-11-27 LIBRARY_PROSE_RULE_LINES) · 재료 표 머리 이름을 화면 말로 · 기관의 서재 논문 한 벌(계열). 상향은 프로필을
 *  다시 묻지 않는다 — 다시 쓰는 것은 옛 버전으로 쓴 "내 서재에서" 중 규율 판정(libraryProseProblems)에 걸리는 글 하나뿐이다(select.ts library 버킷). */
export const INSTITUTION_PROFILE_VERSION = "ip2";
/** 기존 기관 목록 상한(§5.3) — 이 수 이하면 기존 기관 전부를 싣는다(11-16 실DB 499곳 · 한 줄 평균 약 52자 — 전부 약 26KB). 넘으면 표기마다 이름이 닮은
 *  기존 기관과 상위가 될 기관(산하를 둔 기관)만 싣고 나머지는 수만 적는다. 옛 상한 200은 slug 순 앞 200곳만 실어 목록 밖 기관과 같은 이름의 새 기관을
 *  33번 만들게 했다(same-name.ts 머리주석). */
export const INSTITUTION_LIST_CAP = 600;
/** 표기 한 줄 밑 "이름이 닮은 기존 기관" 상한(점수 순 — same-name.ts nameCandidateMatcher). */
export const INSTITUTION_CANDIDATES_PER_RAW = 8;
const MAX_MOVE_ROWS = 5;

const LINK_KIND_LABEL: Record<(typeof INSTITUTION_LINK_KINDS)[number], string> = {
  homepage: "공식 홈페이지", research: "연구 조직·연구 소개 페이지", github: "GitHub 조직",
};

/** 원장 층(institution_aliases.layer — 그 표기가 처음 발견된 곳)의 뜻 — 승격 프롬프트가 raw 줄의 "층 …" 앞에 범례로 싣는다
 *  (기관 스펙 §15.1·§15.2). 층이 늘면 Record가 tsc에서 깨진다. 적는 순서 = 씨앗이 층을 모으는 순서(seed.ts ② — 처음 발견된 층이 layer). */
const LAYER_NOTE: Record<InstitutionAliasLayer, string> = {
  author_affiliation: "논문 첫 쪽에 그 저자의 소속으로 적힌 이름",
  paper_byline: "첫 쪽에 저자 표시 없이 적힌 팀·조직 바이라인, 또는 서재 저자 목록 밖 사람의 소속",
  paper_org: "서재가 논문 단위로 적어 둔 기관 값",
  current_affiliation: "저자 검증(LLM)이 확인한 그 저자의 현 소속",
};

/** 서재 논문 줄의 링크 근거 — paper_org·paper_byline 링크는 author_count가 0이라 저자 수 대신 원천을 적는다(§15.2). */
const viaNote = (via: PaperInstitutionVia, authorCount: number): string =>
  via === "paper_org" ? "논문 단위 기관(서재 기록)" : via === "paper_byline" ? "첫 쪽 바이라인(저자 표시 없음)" : `소속 저자 ${authorCount}명`;

/** 절 글의 언어 규율 — 프로필 프롬프트와 내 서재에서 짧은 회차가 같은 줄을 쓴다. */
const KOREAN_RULE_LINE = "- 한국어 문장으로 쓰되 영어 고유명사(기관·논문 제목·인명)는 보존하라.";

async function buildPromotePrompt(db: Db, target: PromoteTarget): Promise<string> {
  const rows = await db.select({ raw: institutionAliases.raw, layer: institutionAliases.layer }).from(institutionAliases).where(inArray(institutionAliases.raw, target.raws));
  const layerOf = new Map(rows.map((r) => [r.raw, r.layer]));
  const inst = await db.select({ id: institutions.id, slug: institutions.slug, name: institutions.name, parentId: institutions.parentId, mergedIntoId: institutions.mergedIntoId })
    .from(institutions).orderBy(asc(institutions.slug));
  const byId = new Map(inst.map((r) => [r.id, r]));
  const slugOf = new Map(inst.map((r) => [r.id, r.slug]));

  // 표기마다 이름이 닮은 기존 기관(same-name.ts — 판정이 아니라 보여 줄 후보). 재료는 흡수되지 않은 기관마다 그 기관을 부르는 이름 전부: 정본 이름 ·
  // 흡수된 기관의 이름 · 그 기관으로 접힌 원장 표기(흡수 사슬은 resolveMerged 한 벌 — 흡수된 쌍둥이의 표기 "UCLA"도 정본의 이름이 된다).
  const mergedInto = new Map(inst.map((r) => [r.id, r.mergedIntoId] as const));
  const namesOf = new Map<string, string[]>();
  const addName = (id: string, name: string) => {
    const end = resolveMerged(id, mergedInto);
    if (byId.get(end)?.mergedIntoId !== null) return; // 미지 id·순환
    namesOf.set(end, [...(namesOf.get(end) ?? []), name]);
  };
  for (const r of inst) addName(r.id, r.name);
  for (const a of await db.select({ raw: institutionAliases.raw, institutionId: institutionAliases.institutionId })
    .from(institutionAliases).where(isNotNull(institutionAliases.institutionId))) addName(a.institutionId!, a.raw);
  const match = nameCandidateMatcher([...namesOf].map(([id, names]) => ({ id, slug: slugOf.get(id)!, names })));
  const candidatesOf = new Map(target.raws.map((raw) => [raw, match(raw, INSTITUTION_CANDIDATES_PER_RAW)] as const));

  // 등장 = occurrences.ts 한 벌(인박스 카드·옛 표기 판정과 같은 셈 — 논문은 층을 가로질러 distinct).
  const occ = await aliasOccurrences(db, target.raws);
  const rawBlock = target.raws.map((raw, i) => {
    const o = occ.get(raw);
    const cands = (candidatesOf.get(raw) ?? []).map((id) => `${slugOf.get(id)} — ${byId.get(id)?.name}`);
    return `[${i + 1}] "${raw}" · 층 ${layerOf.get(raw) ?? "?"} · 논문 ${o?.paperIds.size ?? 0}편 · 저자 ${o?.authors ?? 0}명`
      + `\n    이름이 닮은 기존 기관: ${cands.length === 0 ? "(없음)" : cands.join(" · ")}`;
  }).join("\n");
  const legend = [
    "층 = 그 표기가 처음 발견된 곳 · 논문 = 그 표기가 나온 서재 논문 수 · 저자 = 현 소속이 그 표기인 저자 수",
    "이름이 닮은 기존 기관 = 이름 낱말·약어가 그 표기와 겹치는 기존 기관(같은 기관이라는 뜻은 아니다 — 판정은 너의 몫)",
    ...Object.entries(LAYER_NOTE).map(([layer, note]) => `- ${layer}: ${note}`),
  ].join("\n");

  // 기존 기관 목록 — 상한 이하면 전부. 넘으면 표기들의 닮은 기관 + 상위가 될 기관(산하를 둔 기관 — new의 parent 재료)만, 나머지는 수만.
  const fits = inst.length <= INSTITUTION_LIST_CAP;
  const want = new Set([...[...candidatesOf.values()].flat(), ...inst.flatMap((r) => (r.parentId ? [r.parentId] : []))]);
  const listed = fits ? inst : inst.filter((r) => want.has(r.id)).slice(0, INSTITUTION_LIST_CAP);
  const instBlock = (listed.length === 0 ? "(아직 없음)" : listed.map((r) =>
    `- ${r.slug} — ${r.name}${r.parentId ? ` (상위 ${slugOf.get(r.parentId)})` : ""}${r.mergedIntoId ? ` (흡수됨 → ${slugOf.get(r.mergedIntoId)})` : ""}`).join("\n"))
    + (fits ? "" : `\n…외 ${inst.length - listed.length}곳 — 이 묶음의 표기와 이름이 닮지 않아 뺐다(표기마다 "이름이 닮은 기존 기관"이 그 표기와 이름 낱말·약어가 겹치는 기관이다)`);
  const instHead = fits ? `# 기존 기관 ${inst.length}곳(slug — 정본 이름)` : `# 기존 기관 ${inst.length}곳 중 ${listed.length}곳(slug — 정본 이름 · 표기와 이름이 닮은 기관 + 상위 기관)`;

  const schema = `{"decisions": [{"raw": "위 목록의 표기를 따옴표 안 그대로", "action": "existing|new|skip", "slug": "existing일 때 기존 slug", "name": "new일 때 기관의 공식 영문 표기(팀 바이라인은 적힌 팀 이름)", "parent": "new일 때 상위 조직의 기존 slug 또는 null", "mergedInto": "new일 때 흡수처(합병·개명)의 기존 slug 또는 null", "reason": "판정 근거 한 문장"}]}`;
  return [
    "너는 개인 논문 서재의 기관 페이지를 관리한다. 아래 소속 표기 각각이 어느 기관인지 판정하라. 웹 검색(WebSearch)은 기관의 실재·상위 관계 확인에만 써라. JSON으로만 출력(설명·서문 금지).",
    [
      "## 규율",
      "- 각 raw에 대해 existing(slug) / new(name, parent, mergedInto) / skip(기관이 아님) 중 **하나**. 묶음의 raw 전부에 대해 판정하라(빠진 raw는 재시도 횟수가 오른다).",
      "- raw는 목록의 표기를 따옴표 안 그대로 복사하라 — 다른 표기는 버려진다.",
      "- existing: 기존 기관 목록의 slug만. 목록에 없는 slug를 적으면 그 표기는 다음 회차에 다시 묻는다.",
      "- 먼저 표기 줄 밑 \"이름이 닮은 기존 기관\"을 보라 — 그중 그 표기가 가리키는 기관이 있으면 existing이다(약어·옛 이름·다른 언어 표기·캠퍼스 표기 포함). 기존 기관과 **같은 이름으로 new를 만들지 마라** — 같은 이름의 new는 그 기존 기관으로 접힌다.",
      "- new: 정본 이름은 기관의 **공식 영문 표기**(Google DeepMind·Meta AI·Allen Institute for AI). 정본 단위는 연구 조직이고, 상위(parent)는 모기업·모대학 수준의 **기존 slug**만(없으면 null — 미지 slug는 null로 강등된다). 합병·개명으로 다른 기관에 흡수된 조직은 mergedInto에 흡수처 slug(없으면 null).",
      "- 팀 바이라인(\"X Team\"·\"Qwen\"·\"Kimi\"·\"Llama Core Team\" — 주로 층 paper_byline)은 회사 안의 팀이다. 그 팀 이름의 기관이 기존 목록에 있으면 existing. 없으면 new — name은 **적힌 팀 이름 그대로**(회사 이름으로 바꾸지 않는다), parent는 그 회사의 기존 slug(회사가 목록에 없으면 null). 예: qwen-team(Qwen Team, 상위 alibaba) — Google DeepMind가 Google 아래 있는 것과 같은 2단 구조다. 회사 이름 자체가 적힌 바이라인(\"DeepSeek-AI\")은 그 회사다(목록에 있으면 existing, 없으면 new). 팀 바이라인은 skip이 아니다.",
      "- skip: 기관이 아닌 표기(Independent Researcher·개인·불명)에만.",
      "- reason은 한국어 한 문장(출처 유형을 괄호로 — 홈페이지/위키/서재 논문). 근거 없는 판정은 쓰지 마라.",
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 표기 ${target.raws.length}건(묶음 ${target.batchId})\n${legend}\n\n${rawBlock}`,
    `${instHead}\n${instBlock}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

/** 서재 논문·연도×영역 궤적·상위 저자·유입·유출(로컬 증거 — usage의 근거) — 프로필 프롬프트와 내 서재에서 짧은 회차가 같은 재료를 쓴다. */
async function libraryMaterial(db: Db, id: string) {
  // ② 결정론 스냅샷·궤적·서재 논문(T3). 앵커 로더는 1회 — 스냅샷(byYearArea)과 궤적이 같은 view를 본다(앵커 묶음).
  //    궤적 키는 anchorId(R17)라 프롬프트엔 **이름**으로 싣는다(uuid는 모델에게 뜻이 없다) — 앵커 밖 논문은 OTHER_AREA("그 밖의 영역" — 화면 말).
  //    기관 전량·별칭 원장도 1회(감사 A76) — 궤적·스냅샷·이동이 나눠 쓰고, 스냅샷은 궤적을 다시 계산하지 않는다.
  const anchorView = await loadPaperAnchors(db);
  const institutionCtx = await loadInstitutionContext(db);
  const traj = await institutionTrajectory(db, id, anchorView, institutionCtx);
  const snap = await computeInstitutionSnapshot(db, id, anchorView, { ...institutionCtx, trajectory: traj });
  const anchorNameOf = new Map(anchorView.anchors.map((a) => [a.id, a.name] as const));
  const areaLabel = (key: string) => anchorNameOf.get(key) ?? OTHER_AREA; // 앵커 밖 논문 — 화면 말(해마다 막대 범례와 같은 이름 · "잔여"는 글로 샜다)
  const byYear = new Map<string, { label: string; count: number }[]>();
  for (const c of traj) byYear.set(c.year, [...(byYear.get(c.year) ?? []), { label: areaLabel(c.area), count: c.count }]);
  const trajBlock = byYear.size === 0 ? "(없음)" : [...byYear.entries()].sort(([a], [b]) => cmpStr(a, b))
    .map(([year, cells]) => `- ${year}: ${cells.sort((x, y) => y.count - x.count || cmpStr(x.label, y.label)).map((c) => `${c.label} ${c.count}`).join(" · ")}`).join("\n");
  const topBlock = snap.topAuthors.length === 0 ? "(없음)" : snap.topAuthors.map((a) => `- ${a.name} (${a.papers}편)`).join("\n");
  // 서재 논문 = 기관의 서재 논문 한 벌(family.ts libraryMembersOf — 산하를 둔 기관은 산하 기관 논문까지 · 2026-12-02 전엔 직접 링크만 실어
  //   Google 글이 페이지 53편 중 16편으로 쓰였다). 한 논문이 구성원 둘에 걸리면 한 줄 — 근거는 가장 앞선 것(VIA_RANK · 기관 상세와 같은 규칙),
  //   산하 기관으로 이어진 줄은 그 기관 이름을 붙인다.
  const family = institutionFamily(institutionCtx.insts);
  const members = libraryMembersOf(family, id);
  const linkRows = await db.select({ id: papers.id, title: papers.title, date: papers.publicationDate, venue: papers.venue, via: paperInstitutions.via, authorCount: paperInstitutions.authorCount, member: paperInstitutions.institutionId })
    .from(paperInstitutions).innerJoin(papers, eq(papers.id, paperInstitutions.paperId))
    .where(inArray(paperInstitutions.institutionId, members))
    .orderBy(sql`${papers.publicationDate} asc nulls last`, asc(papers.title), asc(papers.id));
  const byPaper = new Map<string, (typeof linkRows)[number]>();
  for (const r of linkRows) {
    const cur = byPaper.get(r.id);
    if (cur == null || VIA_RANK[r.via] < VIA_RANK[cur.via]) byPaper.set(r.id, r);
  }
  const lib = [...byPaper.values()];
  const memberNote = (m: string) => (m === id ? "" : ` · ${institutionCtx.insts.get(m)?.name ?? m}`);
  const libBlock = lib.length === 0 ? "(없음)" : lib.map((p, i) =>
    `[${i + 1}] ${p.title?.trim() || "(제목 없음)"} (${yearStr(p.date) ?? "연도 미상"}${p.venue ? ` · ${p.venue}` : ""}) · ${viaNote(p.via, p.authorCount)}${memberNote(p.member)}`).join("\n");

  // ③ 유입·유출 요약 — 기관 페이지 ⑧과 같은 행(movement.ts flowsOf: 접기 none·꼬리 포함, 산하를 둔 기관은 계열 단위).
  //    상대 기관별 수는 **서로 다른 저자**(moversByPair — 같은 사람이 같은 쌍을 두 번 옮겨도 1명. 전엔 이동 건수였다).
  const moves = await institutionMovements(db, { fold: "none", tail: true }, institutionCtx);
  const { inbound, outbound } = flowsOf(moves, id, family);
  const nameOf = (id: string) => institutionCtx.insts.get(id)?.name ?? id;
  // 이 기관 쪽 끝을 이 기관 하나로 놓고(계열이면 구성원 여럿이 한 줄) 상대 기관별 쌍으로 센다 — 이름은 이동 순(저자 slug 순) 첫 등장.
  const summarize = (list: InstitutionMove[], side: "fromId" | "toId"): string => {
    const keyed = list.map((m) => (side === "fromId" ? { ...m, toId: id } : { ...m, fromId: id }));
    const groups = moversByPair(keyed, (m) => m.authorId).map((g) => ({
      other: g[side], count: g.authors.length, names: g.authors.map((id) => g.moves.find((m) => m.authorId === id)!.authorName),
    }));
    return groups.length === 0 ? "(없음)" : groups.sort((a, b) => b.count - a.count || cmpStr(a.other, b.other)).slice(0, MAX_MOVE_ROWS)
      .map((g) => `- ${nameOf(g.other)}: ${g.count}명(${g.names.slice(0, 3).join(", ")})`).join("\n");
  };

  return { snap, lib, libBlock, trajBlock, topBlock, inboundBlock: summarize(inbound, "fromId"), outboundBlock: summarize(outbound, "toId") };
}

async function buildProfilePrompt(db: Db, target: ProfileTarget): Promise<string> {
  const [row] = await db.select().from(institutions).where(eq(institutions.id, target.institutionId)).limit(1);
  if (!row) throw new Error(`기관 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지
  const parent = row.parentId ? (await db.select({ name: institutions.name, slug: institutions.slug }).from(institutions).where(eq(institutions.id, row.parentId)))[0] ?? null : null;
  const aliasRows = await db.select({ raw: institutionAliases.raw }).from(institutionAliases).where(eq(institutionAliases.institutionId, row.id)).orderBy(asc(institutionAliases.raw));
  // 지금 어디에도 없는 표기(S2 프로필 시절에 들어와 남은 원장 행 — §15.6)는 이 기관을 부르는 이름이 아니다 — 목록에서 빼고 수만 적는다.
  const occ = await aliasOccurrences(db, aliasRows.map((a) => a.raw));
  const aliases = aliasRows.filter((a) => !isUnused(occ.get(a.raw)));
  const unusedAliases = aliasRows.length - aliases.length;

  // ① 헤더 블록.
  const headBlock = [
    `- 정본 이름: ${row.name} (slug: ${row.slug})`,
    `- 상위: ${parent ? `${parent.name} (${parent.slug})` : "(없음)"}`,
    `- 서재 표기(별칭 원장): ${aliases.length > 0 ? aliases.map((a) => a.raw).join(", ") : "(없음)"}${unusedAliases > 0 ? ` (지금 쓰이지 않는 옛 표기 ${unusedAliases}개 제외)` : ""}`,
    `- 저장된 links: ${row.links && row.links.length > 0 ? row.links.map((l) => `${l.kind} ${l.url}`).join(", ") : "(없음)"}`,
  ].join("\n");

  // ②③ 서재 논문·궤적·상위 저자·유입·유출 — 짧은 회차(buildLibraryPrompt)와 같은 재료 한 벌.
  const { snap, lib, libBlock, trajBlock, topBlock, inboundBlock, outboundBlock } = await libraryMaterial(db, row.id);

  // ④ 현재 절 2종 — prompts.ts 잠금 문법(저자 prompt.ts:89-100 동형).
  const sections = (await loadEntitySections(db, "institution", [row.id])).get(row.id) ?? {};
  const label = ENRICH_SECTION_LABELS.institution;
  // 기관 프로필도 **영구 2절**이다(개념 층 §4 — 저자 prompt.ts 동형).
  const askKeys = PROMPT_SECTION_KEYS.institution;
  const openKeys = askKeys.filter((k) => sections[k]?.lockedAt == null);
  const lockedKeys = askKeys.filter((k) => sections[k]?.lockedAt != null);
  // 빈 열린 칸 — 처음 쓰는 칸이라 no_change를 받지 않는다(2026-12-02 · section-write.ts emptyOpenSectionKeys — 파서가 같은 판정으로 답을 읽는다).
  const empty = new Set(emptyOpenSectionKeys(sections, askKeys));
  const sectionBlock = askKeys.map((key) => {
    const cur = sections[key];
    const head = `## ${key} — ${label[key]}`;
    if (cur?.lockedAt != null) return `${head} [잠김]\n(사용자가 직접 쓴 절이다. 맥락으로만 읽고 **출력에 포함하지 마라** — 이 절은 고칠 수 없다.)\n${cur.text}`;
    if (cur == null || empty.has(key)) return `${head}\n${EMPTY_PROFILE_SECTION_NOTE}`;
    return `${head} (작성일 ${fmtYmd(cur.updatedAt)})\n${cur.text}`;
  }).join("\n\n");

  // ⑤ refresh 재료 — 결정론 diff + 최신 llm 행 대비 서재 신규 논문.
  let refreshBlock = "";
  if (target.mode === "refresh") {
    const d = diffInstitutionSnapshots(row.profileSnapshotAtRefresh, snap);
    const diffLine = formatInstitutionDiff(d) || "지표 변화 없음";
    const [last] = await db.select({ reviewed: entityRevisions.reviewedPaperIds }).from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, "institution"), eq(entityRevisions.entityId, row.id), eq(entityRevisions.actor, "llm")))
      .orderBy(desc(entityRevisions.createdAt)).limit(1);
    const seen = new Set(last?.reviewed ?? []);
    const newLib = lib.filter((p) => !seen.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
    refreshBlock = ["## 마지막 프로필 갱신 뒤 달라진 것", diffLine,
      newLib.length > 0 ? `서재 신규 논문: ${newLib.join(" · ")}` : "서재 신규 논문: (없음)"].join("\n");
  }

  const kindVocab = INSTITUTION_LINK_KINDS.join("|");
  const sectionSchema = openKeys.map((k) => profileSectionSchema(k, empty.has(k))).join(", ");
  const linkSchema = `"links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "이 기관과 어떻게 대응하는가"}]`;
  const schema = target.mode === "initial"
    ? `{"sections": {${sectionSchema}}, ${linkSchema}}`
    : `{"sections": {${sectionSchema}}, "changes": [string], ${linkSchema}}`;

  return [
    `너는 개인 논문 서재의 기관 페이지를 관리한다. 아래 기관의 ${target.mode === "initial" ? "첫 프로필·링크를 작성" : "프로필을 갱신"}하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- definition은 **공개 정보 범위**(설립·상위 조직·연구 분야·대표 그룹·공개 프로젝트)만. 개인의 연락처·사생활은 쓰지 마라.",
      "- usage의 재료는 아래 서재 논문·해마다 영역·상위 저자·오간 사람이다.",
      ...LIBRARY_PROSE_RULE_LINES,
      "- 문장마다 출처 유형을 괄호로 표기하라(홈페이지/위키/서재 논문). 근거 없는 서술은 쓰지 마라.",
      `- links 규율: kind는 ${INSTITUTION_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason 필수 — reason 없는 항목은 버려진다.`,
      KOREAN_RULE_LINE,
      ...(target.mode === "refresh" ? [PROFILE_REFRESH_CHANGES_LINE] : []),
      ...(lockedKeys.length > 0 ? [`- 잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`] : []),
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 기관: ${row.name} (slug: ${row.slug}) — 서재 논문 ${snap.paperCount}편 · 최근 연도 ${snap.latestYear ?? "미상"}`,
    `## 기관 정보\n${headBlock}`,
    `## 서재 논문 ${lib.length}편\n${libBlock}`,
    `## 해마다 영역\n${trajBlock}`,
    `## 상위 저자\n${topBlock}`,
    `## 오간 사람 — 다른 기관에서 옮겨 온 사람\n${inboundBlock}`,
    `## 오간 사람 — 다른 기관으로 옮겨 간 사람\n${outboundBlock}`,
    `# 현재 절\n${sectionBlock}`,
    ...(refreshBlock ? [refreshBlock] : []),
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

/**
 * 내 서재에서(usage)만 다시 쓰는 짧은 프롬프트(2026-11-27 — select 내 서재에서 버킷 · 사용자 "기관 관련해서도 동일하게 개선해줘" · 저자 prompt.ts
 * buildLibraryPrompt 동형). 호출 직전 재독·네트워크 0. 재료는 프로필 프롬프트와 같은 로컬 증거(libraryMaterial)·마지막 LLM 검토 뒤 서재에 들어온 논문
 * (review-baseline — 선별과 같은 차집합)·지금 usage 글뿐이다. 출력은 sections.usage 하나 — 소개·링크는 묻지 않는다(버튼 갱신의 일).
 */
async function buildLibraryPrompt(db: Db, target: ProfileTarget): Promise<string> {
  const [row] = await db.select({ id: institutions.id, name: institutions.name, slug: institutions.slug }).from(institutions).where(eq(institutions.id, target.institutionId)).limit(1);
  if (!row) throw new Error(`기관 없음: ${target.slug}`);
  const { snap, lib, libBlock, trajBlock, topBlock, inboundBlock, outboundBlock } = await libraryMaterial(db, row.id);
  const baseline = (await loadLlmReviewBaselines(db, "institution", [row.id])).get(row.id);
  const fresh = new Set(newSinceReview(lib.map((p) => p.id), baseline?.reviewedPaperIds));
  const freshTitles = lib.filter((p) => fresh.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
  const cur = (await loadEntitySections(db, "institution", [row.id])).get(row.id)?.usage;
  const label = ENRICH_SECTION_LABELS.institution.usage;
  const problems = target.ruleProblems ?? []; // 지금 글이 어긴 규율(select — 옛 프롬프트 버전 글만)
  return [
    `너는 개인 논문 서재의 기관 페이지를 관리한다. 아래 기관의 "${label}" 절 하나만 지금 서재에 맞게 다시 써라 — ${libraryRoundWhy(freshTitles.length, problems, "기관")}. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- usage의 재료는 아래 서재 논문·해마다 영역·상위 저자·오간 사람이다.",
      ...LIBRARY_PROSE_RULE_LINES,
      "- 웹 검색을 쓰지 마라. 설립·상위 조직·연구 분야는 이 절의 일이 아니다(다른 절이 맡는다).",
      "- 문장마다 출처 유형을 괄호로 표기하라(서재 논문). 근거 없는 서술은 쓰지 마라.",
      KOREAN_RULE_LINE,
      libraryRoundNoChangeLine(problems),
    ].join("\n"),
    libraryRoundSchema(problems),
    `# 기관: ${row.name} (slug: ${row.slug}) — 서재 논문 ${snap.paperCount}편 · 최근 연도 ${snap.latestYear ?? "미상"}`,
    `## 서재 논문 ${lib.length}편\n${libBlock}`,
    `## 마지막 검토 뒤 서재에 들어온 논문: ${freshTitles.length > 0 ? freshTitles.join(" · ") : "(없음)"}`,
    `## 해마다 영역\n${trajBlock}`,
    `## 상위 저자\n${topBlock}`,
    `## 오간 사람 — 다른 기관에서 옮겨 온 사람\n${inboundBlock}`,
    `## 오간 사람 — 다른 기관으로 옮겨 간 사람\n${outboundBlock}`,
    `# 지금 글\n## usage — ${label}${cur ? ` (작성일 ${fmtYmd(cur.updatedAt)})\n${cur.text}` : "\n(아직 없음)"}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

export async function buildInstitutionPrompt(db: Db, target: InstitutionTarget): Promise<string> {
  return target.mode === "promote" ? buildPromotePrompt(db, target)
    : target.mode === "library" ? buildLibraryPrompt(db, target)
    : buildProfilePrompt(db, target);
}
