/**
 * 저자 검증 프롬프트(스펙 §4.3) — **호출 직전 재독·네트워크 0**(verifier.ts buildPrompt 계약). 재료는 로컬 우선:
 * 서재 논문 표 · authors 행 · 스냅샷 표 2 · 결정론 겹침(local-evidence) · 이상 신호 · 현재 절 2종(잠긴 절은
 * 맥락만·출력 제외 — prompts.ts 잠금 문법 재사용) · refresh면 diffAuthorSnapshots 문단 + 서재 신규 논문.
 * 절 질문 표는 ENRICH_SECTION_LABELS.author(단일 원천). 출력 스키마는 mode별(refresh에 identity 없음 — §4.3).
 * 현 소속(2026-11-16 — 저자 스펙 §16): 답의 currentAffiliation은 { name, url, quote, asOf } | null이고(그 소속을 직접 적은 페이지 · 그 페이지의
 * 문장 그대로 · 그 페이지가 밝힌 날짜), 재료의 "현 소속" 줄은 지금 값과 그 출처(관찰 근거 — 없으면 "출처 없음 — 다시 확인할 값")를 싣는다.
 * 지금 소속만 묻는 짧은 프롬프트(buildAffiliationPrompt — 2026-11-24 · 저자 스펙 §16.6)는 같은 규율 줄(AFFILIATION_RULE_LINES)·같은 출력 칸
 * (AFFILIATION_SCHEMA)을 쓰고, 재료는 저자 행의 알려진 것(이름·표기·S2 프로필 소속(출처 아님)·확인된 링크·현 소속 줄)·서재 논문의 최근 첫 쪽 소속
 * (그때 소속 — 출처 아님)·지난 확인(확인하지 못한 까닭과 그때 제안)뿐이다. 신원·절·links는 묻지 않는다.
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { AUTHOR_LINK_KINDS, authors, entityRevisions, paperAuthors, papers, type AuthorPaperSnap } from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type { Db } from "@/db/client";
import { loadEntitySections } from "@/classify/entity-description";
import { loadLlmReviewBaselines, newSinceReview } from "@/classify/review-baseline";
import {
  EMPTY_PROFILE_SECTION_NOTE, ENRICH_SECTION_LABELS, LIBRARY_PROSE_RULE_LINES, PROFILE_REFRESH_CHANGES_LINE,
  libraryRoundNoChangeLine, libraryRoundSchema, libraryRoundWhy, profileSectionSchema,
} from "@/notes/prompts";
import { emptyOpenSectionKeys } from "@/classify/section-write";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { CURRENT_AFFILIATION_SOURCES, loadAuthorObservations, observationAffiliationSource } from "@/institutions/relations";
import { computeOverlap } from "./local-evidence";
import type { AuthorTarget } from "./select";
import { loadLatestAffiliationChecks, openAwaiting } from "./affiliation-review";
import { yearStr } from "@/lib/year";
import { fmtYmd } from "@/app/format-time";

/** currentAffiliation 칸의 꼴 — 저자 검증 프롬프트(initial·refresh)와 지금 소속만 묻는 프롬프트가 같은 칸을 쓴다. */
export const AFFILIATION_SCHEMA = `"currentAffiliation": {"name": "기관 이름(그 페이지 표기 그대로)", "url": "https://… 그 소속을 직접 적은 페이지", "quote": "그 페이지의 문장·구절 글자 그대로(그 사람이 그 기관에 있다는 말 — 기관 이름만은 안 됨)", "asOf": "YYYY-MM-DD|YYYY-MM|YYYY 또는 null"} 또는 null`;

/** 지금 소속 규율 — 받는 출처의 종류와 규칙(affiliation-source.ts affiliationRuleProblem이 보는 것)을 말한다. 두 프롬프트가 같은 줄을 쓴다. */
export const AFFILIATION_RULE_LINES: readonly string[] = [
  "- currentAffiliation(지금 소속)은 **그 소속을 직접 적은 페이지**를 찾았을 때만 쓴다 — 본인·연구실 홈페이지, 기관의 사람 소개 페이지, 최근 논문의 첫 쪽(HTML 판 — PDF는 확인할 수 없다), 기관·본인의 공식 발표. S2 프로필·기억·추측은 출처가 아니다. 로그인해야 보이는 페이지(LinkedIn 등)도 확인할 수 없다. 찾지 못하면 null — 출처 없는 값은 적히지 않는다.",
  "- currentAffiliation.url은 그 페이지 주소(https), quote는 그 페이지에 적힌 문장·구절을 **글자 그대로** 옮긴 것이다(기관 이름과 함께 그 사람이 거기 있다는 말이 있어야 한다 — 예: 「Research Scientist at Google DeepMind」. 기관 이름만 옮기지 말고, 고쳐 쓰거나 요약·번역하지 마라). 적기 전에 그 페이지를 받아 quote가 실제로 있는지 확인하고, 없으면 적지 않는다.",
  "- currentAffiliation.quote에는 name이 글자 그대로 들어 있어야 한다 — 그 문장이 약칭만 쓰면(예: SSI) 정식 이름이 함께 적힌 문장을 고르거나, name을 그 문장의 표기대로 적어라.",
  "- currentAffiliation.asOf는 그 페이지가 그 소속에 대해 밝힌 날짜(예: \"since 2023\" → 2023)나 페이지 자체의 날짜(게시·갱신일)가 보이면 YYYY-MM-DD·YYYY-MM·YYYY로, 보이지 않으면 null(추측 금지).",
];

/** 절 글의 언어 규율 — 프로필 프롬프트와 내 서재에서 짧은 회차가 같은 줄을 쓴다. */
export const KOREAN_RULE_LINE = "- 한국어 문장으로 쓰되 영어 고유명사(이름·기관·논문 제목)는 보존하라.";

/** 저자 프로필 프롬프트 버전 — entity_revisions.passDVersion에 실린다("그 절을 만든 프롬프트 버전" — §3.3).
 *  상향은 자동 재큐잉을 만들지 않는다(결정 5 — 다음 refresh 프롬프트에만 반영).
 *  ap2(2026-11-16): currentAffiliation이 이름 한 줄에서 { name, url, quote, asOf } | null로 — 그 소속을 적은 페이지·문장·날짜를 받고
 *  적기 전에 그 페이지에서 문장을 확인한다(저자 스펙 §16). 출처 없이 적힌 옛 값(ap1 회차) 94건은 scripts/request-affiliation-reverify.ts가
 *  갱신 요청으로 다시 묻는다(재큐잉은 버전 상향이 아니라 그 스크립트의 일).
 *  ap3(2026-12-02): 글 규율(2026-11-27 LIBRARY_PROSE_RULE_LINES) · 재료 표 머리 이름을 화면 말로 · 빈 칸은 본문 또는 not_found. 상향은 프로필을 다시
 *  묻지 않는다 — 다시 쓰는 것은 옛 버전으로 쓴 "내 서재에서" 중 규율 판정(libraryProseProblems)에 걸리는 글 하나뿐이다(select.ts 버킷 5). */
export const AUTHOR_PROFILE_VERSION = "ap3";

/** 재료 "현 소속" 줄 — 캐시 값과 그 값을 세운 관찰의 출처(현 소속 출처 관찰 중 최신 = 캐시가 고른 것 · 같은 정렬). */
async function currentAffiliationLine(db: Db, authorId: string, cached: string | null): Promise<string> {
  if (cached == null) return "- 현 소속: (없음)";
  const standing = (await loadAuthorObservations(db, [authorId]))
    .filter((o) => (CURRENT_AFFILIATION_SOURCES as readonly string[]).includes(o.source));
  const cur = standing.at(-1); // valid_from 오름(모름 먼저) → 적은 순 — 끝이 캐시가 고른 관찰
  const src = cur ? observationAffiliationSource(cur.evidence) : null;
  if (src) return `- 현 소속: ${cached} — 출처 ${src.url} 「${src.quote}」${src.asOf ? ` (${src.asOf} 기준)` : ""}`;
  if (cur?.source === "user") return `- 현 소속: ${cached} — 사람이 정한 값(출처 칸 없음)`;
  return `- 현 소속: ${cached} — **출처 없음**(예전 검증이 근거 없이 적은 값 — 그 소속을 적은 페이지를 찾아 다시 확인하라. 못 찾으면 null)`;
}

const LINK_KIND_LABEL: Record<(typeof AUTHOR_LINK_KINDS)[number], string> = {
  homepage: "개인 홈페이지", scholar: "Google Scholar", github: "GitHub", affiliation: "소속 기관 페이지",
};
const MAX_COAUTHORS = 5;

/** 이니셜형 표시명("I. Sutskever"·"K. Simonyan") — 정규화 후보의 이상 신호(§2 실측). */
export function isInitialForm(name: string): boolean {
  return /^(?:\p{Lu}\.\s?)+\p{L}[\p{L}'’-]*$/u.test(name.trim());
}

function snapRow(p: AuthorPaperSnap): string {
  return `- ${p.title} (${p.year ?? "연도 미상"}${p.venue ? ` · ${p.venue}` : ""}) · 인용 ${p.citationCount ?? "?"} · S2 ${p.s2Id}${p.arxivId ? ` · arXiv ${p.arxivId}` : ""}`;
}

/** 서재 논문 표(연도 asc → 제목 · 저자 순번 · 그 논문 첫 쪽 소속)와 서재 공저자 상위 — 프로필 프롬프트와 내 서재에서 짧은 회차가 같은 재료를 쓴다. */
async function libraryMaterial(db: Db, target: AuthorTarget) {
  const ids = target.libraryPaperIds;
  // 서재 논문 표(연도 asc → 제목) + position·affiliation(그 논문 첫 쪽에 이 저자로 적힌 첫 소속 — 기관 스펙 §15.1).
  const lib = ids.length === 0 ? [] : await db
    .select({ id: papers.id, title: papers.title, date: papers.publicationDate, venue: papers.venue, arxivId: papers.arxivId, s2Id: papers.s2Id,
      position: paperAuthors.position, affiliation: paperAuthors.affiliation })
    .from(papers).innerJoin(paperAuthors, and(eq(paperAuthors.paperId, papers.id), eq(paperAuthors.authorId, target.authorId)))
    .where(inArray(papers.id, ids))
    .orderBy(sql`${papers.publicationDate} asc nulls last`, asc(papers.title));
  const libBlock = lib.length === 0 ? "(없음)" : lib.map((p, i) =>
    `[${i + 1}] ${p.title?.trim() || "(제목 없음)"} (${yearStr(p.date) ?? "연도 미상"}${p.venue ? ` · ${p.venue}` : ""}) · 저자 순번 ${p.position + 1}${p.affiliation ? ` · 논문 첫 쪽 소속: ${p.affiliation}` : ""}${p.arxivId ? ` · arXiv ${p.arxivId}` : ""}`,
  ).join("\n");

  // 서재 공저자 상위 5(공저 편수 desc → 이름 asc).
  const co = ids.length === 0 ? [] : await db
    .select({ name: authors.name, n: sql<number>`count(*)::int` })
    .from(paperAuthors).innerJoin(authors, eq(authors.id, paperAuthors.authorId))
    .where(and(inArray(paperAuthors.paperId, ids), ne(paperAuthors.authorId, target.authorId)))
    .groupBy(authors.id, authors.name).orderBy(desc(sql`count(*)`), asc(authors.name)).limit(MAX_COAUTHORS);
  const coBlock = co.length === 0 ? "(없음)" : co.map((c) => `- ${c.name} (${c.n}편)`).join(", ");

  return { lib, libBlock, coBlock };
}

export async function buildAuthorPrompt(db: Db, target: AuthorTarget): Promise<string> {
  const [row] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!row) throw new Error(`저자 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지

  // ① 서재 논문 표 + 서재 공저자 — 짧은 회차(buildLibraryPrompt)와 같은 재료 한 벌.
  const { lib, libBlock, coBlock } = await libraryMaterial(db, target);

  // ② authors 행. S2 소속은 저자가 S2 프로필에 적은 값이라 날짜가 없다(§14) — 모델이 논문 당시·현재 소속의 근거로 읽지 않게 줄에 적는다.
  const snap = row.profileSnapshot;
  const authorBlock = [
    `- 표시명: ${row.name}${row.aliases.length > 0 ? ` · 표기 변형: ${row.aliases.join(", ")}` : ""}`,
    `- S2 author id: ${row.s2AuthorId ?? "(없음)"}${row.s2IdAliases.length > 0 ? ` · 옛 id: ${row.s2IdAliases.join(", ")}` : ""}`,
    `- S2 지표: h-index ${row.hIndex ?? "?"} · 논문 ${row.paperCount ?? "?"} · 인용 ${row.citationCount ?? "?"}`,
    `- S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 논문 당시·현재 소속의 근거가 아님): ${row.s2Affiliations.length > 0 ? row.s2Affiliations.join(", ") : "(없음)"} · S2 홈페이지: ${row.s2Homepage ?? "(없음)"}`,
    await currentAffiliationLine(db, target.authorId, row.currentAffiliation),
  ].join("\n");

  // ③ 스냅샷 표 2 + ④ 겹침.
  const overlap = computeOverlap(lib.map((p) => ({ s2Id: p.s2Id, arxivId: p.arxivId })), snap);
  const overlapLine = overlap.undecidable
    ? `겹침 ${overlap.k}/${overlap.n} — **판정 불가**(${snap == null ? "스냅샷 없음" : snap.truncated ? "스냅샷 절단(S2 응답 상한)" : "서재 0편"}). 0/N을 오해소 근거로 쓰지 마라.`
    : overlap.k === 0
      ? `겹침 0/${overlap.n} — **오해소 의심**: 서재 논문이 S2 프로필의 인용 상위·최근 논문 어디에도 없다. 동명이인 가능성을 웹에서 확인하라.`
      : `겹침 ${overlap.k}/${overlap.n} — 서재 논문 중 ${overlap.k}편이 S2 프로필 논문 목록에 있다.`;
  const snapBlock = snap == null ? "(스냅샷 없음 — 재수확 대기)" : [
    `수확 ${snap.fetchedAt} · h ${snap.hIndex ?? "?"} · 논문 ${snap.paperCount ?? "?"} · 인용 ${snap.citationCount ?? "?"}${snap.truncated ? " · ⚠ 절단" : ""}`,
    `### 인용 상위 ${snap.topCited.length}편`, snap.topCited.length ? snap.topCited.map(snapRow).join("\n") : "(없음)",
    `### 최근 2년 ${snap.recent.length}편`, snap.recent.length ? snap.recent.map(snapRow).join("\n") : "(없음)",
  ].join("\n");

  // ⑤ 이상 신호(수치).
  const anomalies: string[] = [];
  if (row.hIndex != null && row.hIndex < 3 && target.libraryPaperCount >= 3) anomalies.push(`h-index ${row.hIndex} < 3인데 서재 ${target.libraryPaperCount}편`);
  if (row.paperCount != null && row.paperCount < target.libraryPaperCount) anomalies.push(`S2 paperCount ${row.paperCount} < 서재 ${target.libraryPaperCount}편`);
  if (isInitialForm(row.name)) anomalies.push(`이니셜형 표시명("${row.name}") — 정식 표기(canonicalName) 확인 대상`);
  const anomalyBlock = anomalies.length === 0 ? "(없음)" : anomalies.map((a) => `- ${a}`).join("\n");

  // ⑥ 현재 절 2종 — prompts.ts 잠금 문법 재사용(맥락만·출력 제외).
  const sections = (await loadEntitySections(db, "author", [target.authorId])).get(target.authorId) ?? {};
  const label = ENRICH_SECTION_LABELS.author;
  // 저자 프로필은 **영구 2절**이다(개념 층 §4) — 절 어휘가 4개가 되어도 여기는 안 넓어진다.
  const askKeys = PROMPT_SECTION_KEYS.author;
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

  // ⑦ refresh 재료 — 결정론 diff + 최신 llm 행 대비 서재 신규 논문.
  let refreshBlock = "";
  if (target.mode === "refresh") {
    const diffLine = snap == null ? "(스냅샷 없음 — 지표 변화를 알 수 없다)" : (() => {
      const d = diffAuthorSnapshots(row.profileSnapshotAtRefresh, snap);
      const line = formatSnapshotDiff(d);
      const titles = d.newPapers.map((p) => `  - ${p.title}`).join("\n");
      return `${line || "지표 변화 없음"}${d.firstTime ? " (첫 갱신 — 비교 기준 없음)" : ""}${titles ? `\n신규 논문:\n${titles}` : ""}`;
    })();
    const [last] = await db.select({ reviewed: entityRevisions.reviewedPaperIds }).from(entityRevisions)
      .where(and(eq(entityRevisions.entityKind, "author"), eq(entityRevisions.entityId, target.authorId), eq(entityRevisions.actor, "llm")))
      .orderBy(desc(entityRevisions.createdAt)).limit(1);
    const seen = new Set(last?.reviewed ?? []);
    const newLib = lib.filter((p) => !seen.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
    refreshBlock = ["## 마지막 프로필 갱신 뒤 달라진 것", diffLine,
      newLib.length > 0 ? `서재 신규 논문: ${newLib.join(" · ")}` : "서재 신규 논문: (없음)"].join("\n");
  }

  const kindVocab = AUTHOR_LINK_KINDS.join("|");
  const sectionSchema = openKeys.map((k) => profileSectionSchema(k, empty.has(k))).join(", ");
  const schema = target.mode === "initial"
    ? `{"identity": {"verdict": "confirmed|mismatch|ambiguous", "s2AuthorId": "mismatch일 때 진짜 인물의 S2 author id 또는 null", "reason": "판정 근거 한 문장", "evidence": ["근거 항목"]}, "canonicalName": "정식 표기 또는 null", "aliases": ["표기 변형"], ${AFFILIATION_SCHEMA}, "sections": {${sectionSchema}}, "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`
    : `{"sections": {${sectionSchema}}, "changes": [string], ${AFFILIATION_SCHEMA}, "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`;

  return [
    `너는 개인 논문 서재의 저자 페이지를 관리한다. 아래 저자의 ${target.mode === "initial" ? "S2 정체성을 검증하고 첫 프로필·링크를 작성" : "프로필을 갱신"}하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- 범위는 **공개 학술 프로필 범위**(소속·직위·연구 분야·경력·수상)만이다. 금지 목록: 연락처·가족·건강·주소·나이·사생활 — 절 본문에 넣으면 그 절은 버려진다.",
      "- 문장마다 출처 유형을 괄호로 표기하라(홈페이지/소속 페이지/S2/서재 논문). 근거 없는 서술은 쓰지 마라.",
      `- links 규율: kind는 ${AUTHOR_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason에 "서재 논문 제목/소속과 어떻게 대응하는가"를 한국어 한 줄로 필수 기재 — reason 없는 항목은 버려진다. S2 프로필 링크는 넣지 마라(id에서 조립한다).`,
      ...AFFILIATION_RULE_LINES,
      ...LIBRARY_PROSE_RULE_LINES,
      KOREAN_RULE_LINE,
      ...(target.mode === "initial" ? [
        "- identity: 서재 논문·S2 프로필 논문 목록·겹침 k/N·소속을 대조하라. 같은 사람이면 confirmed. 다른 사람이면 mismatch이고 진짜 인물의 S2 author id를 웹에서 확인해 s2AuthorId에 적어라(못 찾으면 null). 확신이 없으면 ambiguous — 오판보다 보류가 낫다.",
        "- canonicalName은 정식 전체 표기(이니셜 축약·인코딩 잔재 정정). 성(姓)이 현 표시명과 다르면 채택되지 않는다.",
      ] : [
        PROFILE_REFRESH_CHANGES_LINE,
        "- currentAffiliation은 바뀌지 않았어도 출처와 함께 다시 적어라. null은 \"출처 있는 지금 소속을 찾지 못했다\"로 읽힌다(출처 없이 적혀 있던 값은 거두어진다).",
      ]),
      ...(lockedKeys.length > 0 ? [`- 잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`] : []),
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 저자: ${row.name} (slug: ${target.slug}) — 서재 ${target.libraryPaperCount}편`,
    `## 저자 정보\n${authorBlock}`,
    `## 서재 논문 ${lib.length}편\n${libBlock}\n서재 공저자 상위 ${MAX_COAUTHORS}: ${coBlock}`,
    `## S2 프로필(받아 온 것)\n${snapBlock}`,
    `## 서재 논문과 S2 논문 목록의 겹침\n${overlapLine}`,
    `## 이상 신호\n${anomalyBlock}`,
    `# 현재 절\n${sectionBlock}`,
    ...(refreshBlock ? [refreshBlock] : []),
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

/**
 * 내 서재에서(usage)만 다시 쓰는 짧은 프롬프트(2026-11-27 — select 버킷 5 · 사용자 "추천대로 1번으로 해줘"). 호출 직전 재독·네트워크 0.
 * 재료는 서재 논문 표·서재 공저자(프로필 프롬프트와 같은 libraryMaterial)·마지막 LLM 검토 뒤 서재에 들어온 논문(review-baseline — 선별과 같은 차집합)·
 * 지금 usage 글뿐이다. 출력은 sections.usage 하나 — 신원·소개·링크·지금 소속은 묻지 않는다(그 절들은 버튼 갱신의 일 — 결정 5).
 */
export async function buildLibraryPrompt(db: Db, target: AuthorTarget): Promise<string> {
  const [row] = await db.select({ name: authors.name }).from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!row) throw new Error(`저자 없음: ${target.slug}`);
  const { lib, libBlock, coBlock } = await libraryMaterial(db, target);
  const baseline = (await loadLlmReviewBaselines(db, "author", [target.authorId])).get(target.authorId);
  const fresh = new Set(newSinceReview(target.libraryPaperIds, baseline?.reviewedPaperIds));
  const freshTitles = lib.filter((p) => fresh.has(p.id)).map((p) => p.title?.trim() || "(제목 없음)");
  const cur = (await loadEntitySections(db, "author", [target.authorId])).get(target.authorId)?.usage;
  const label = ENRICH_SECTION_LABELS.author.usage;
  const problems = target.ruleProblems ?? []; // 지금 글이 어긴 규율(select — 옛 프롬프트 버전 글만)
  return [
    `너는 개인 논문 서재의 저자 페이지를 관리한다. 아래 저자의 "${label}" 절 하나만 지금 서재에 맞게 다시 써라 — ${libraryRoundWhy(freshTitles.length, problems, "저자")}. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- 이 절은 이 저자가 내 서재에 어떻게 들어와 있는가다 — 재료는 아래 서재 논문 표(제목·해·저자 순번·그 논문에 적힌 소속)와 서재 공저자다.",
      "- 웹 검색을 쓰지 마라. 소속·직위·경력은 이 절의 일이 아니다(다른 절이 맡는다).",
      "- 문장마다 출처 유형을 괄호로 표기하라(서재 논문). 근거 없는 서술은 쓰지 마라.",
      ...LIBRARY_PROSE_RULE_LINES,
      KOREAN_RULE_LINE,
      libraryRoundNoChangeLine(problems),
    ].join("\n"),
    libraryRoundSchema(problems),
    `# 저자: ${row.name} (slug: ${target.slug}) — 서재 ${target.libraryPaperCount}편`,
    `## 서재 논문 ${lib.length}편\n${libBlock}\n서재 공저자 상위 ${MAX_COAUTHORS}: ${coBlock}`,
    `## 마지막 검토 뒤 서재에 들어온 논문: ${freshTitles.length > 0 ? freshTitles.join(" · ") : "(없음)"}`,
    `# 지금 글\n## usage — ${label}${cur ? ` (작성일 ${fmtYmd(cur.updatedAt)})\n${cur.text}` : "\n(아직 없음)"}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

/** 지금 소속만 묻는 프롬프트에 싣는 서재 논문(첫 쪽 소속이 있는 최근 논문) 수. */
const AFFILIATION_HINT_PAPERS = 3;

/**
 * 지금 소속만 묻는 짧은 프롬프트(머리주석 · 저자 스펙 §16.6) — 신원이 정해졌고 지금 소속이 사람 차례로 남은 저자(select.ts 버킷 1·4). 호출 직전 재독·
 * 네트워크 0. 출력은 `{ currentAffiliation }` 하나(parse.ts affiliation 모드).
 */
export async function buildAffiliationPrompt(db: Db, target: AuthorTarget): Promise<string> {
  const [row] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!row) throw new Error(`저자 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지
  const ids = target.libraryPaperIds;

  // 서재 논문의 최근 첫 쪽 소속(그 논문 당시 소속 — 어디를 찾아볼지의 실마리일 뿐 출처가 아니다).
  const hints = ids.length === 0 ? [] : await db
    .select({ title: papers.title, date: papers.publicationDate, affiliation: paperAuthors.affiliation })
    .from(papers).innerJoin(paperAuthors, and(eq(paperAuthors.paperId, papers.id), eq(paperAuthors.authorId, target.authorId)))
    .where(and(inArray(papers.id, ids), sql`${paperAuthors.affiliation} is not null`))
    .orderBy(sql`${papers.publicationDate} desc nulls last`, asc(papers.title))
    .limit(AFFILIATION_HINT_PAPERS);
  const hintBlock = hints.length === 0 ? "(없음)" : hints.map((h) =>
    `- ${yearStr(h.date) ?? "연도 미상"} 「${h.title?.trim() || "(제목 없음)"}」 — ${h.affiliation}`).join("\n");

  const links = (row.links ?? []).map((l) => `- ${LINK_KIND_LABEL[l.kind]}: ${l.url}`);
  const knownBlock = [
    `- 표시명: ${row.name}${row.aliases.length > 0 ? ` · 표기 변형: ${row.aliases.join(", ")}` : ""}`,
    `- S2 author id: ${row.s2AuthorId ?? "(없음)"}`,
    `- S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 출처가 아님): ${row.s2Affiliations.length > 0 ? row.s2Affiliations.join(", ") : "(없음)"} · S2 홈페이지: ${row.s2Homepage ?? "(없음)"}`,
    await currentAffiliationLine(db, target.authorId, row.currentAffiliation),
    ...(links.length > 0 ? ["- 앞서 확인된 링크(찾아볼 곳):", ...links.map((l) => `  ${l}`)] : []),
  ].join("\n");

  // 지난 확인 — 무엇을 찾았고 왜 적지 못했나(같은 실수를 되풀이하지 않게).
  const latest = (await loadLatestAffiliationChecks(db, [target.authorId])).get(target.authorId);
  const open = openAwaiting(latest);
  const lastBlock = open == null || latest == null ? "(없음)" : [
    `- ${fmtYmd(latest.createdAt)} 확인하지 못한 까닭: ${open.reason || "(사유 없음)"}`,
    ...(open.proposed ? [`- 그때 제안: ${open.proposed.name || "(이름 없음)"} · ${open.proposed.url || "(주소 없음)"}${open.proposed.quote ? ` 「${open.proposed.quote}」` : ""}`] : []),
  ].join("\n");

  return [
    "너는 개인 논문 서재의 저자 페이지를 관리한다. 아래 저자의 **지금 소속 하나만** 찾아라 — 신원·프로필·링크는 묻지 않는다. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).",
    [
      "## 규율",
      ...AFFILIATION_RULE_LINES,
      "- 연락처(메일·전화)는 quote에 넣지 마라 — 넣은 칸은 버려진다.",
      "- 아래 \"지난 확인\"의 제안이 같은 까닭으로 다시 걸리지 않게 하라: 그 페이지가 맞으면 페이지에 글자 그대로 있는 다른 문장을, 아니면 다른 출처를 찾는다.",
    ].join("\n"),
    `출력 형식(JSON): {${AFFILIATION_SCHEMA}}`,
    `# 저자: ${row.name} (slug: ${target.slug}) — 서재 ${target.libraryPaperCount}편`,
    `## 알려진 것\n${knownBlock}`,
    `## 서재 논문의 최근 첫 쪽 소속(그 논문 당시 소속 — 지금 소속의 출처가 아니다)\n${hintBlock}`,
    `## 지난 확인\n${lastBlock}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}
