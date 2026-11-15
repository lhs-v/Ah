/**
 * 저자 검증 프롬프트(스펙 §4.3) — **호출 직전 재독·네트워크 0**(verifier.ts buildPrompt 계약). 재료는 로컬 우선:
 * 서재 논문 표 · authors 행 · 스냅샷 표 2 · 결정론 겹침(local-evidence) · 이상 신호 · 현재 절 2종(잠긴 절은
 * 맥락만·출력 제외 — prompts.ts 잠금 문법 재사용) · refresh면 diffAuthorSnapshots 문단 + 서재 신규 논문.
 * 절 질문 표는 ENRICH_SECTION_LABELS.author(단일 원천). 출력 스키마는 mode별(refresh에 identity 없음 — §4.3).
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { AUTHOR_LINK_KINDS, authors, entityRevisions, paperAuthors, papers, type AuthorPaperSnap } from "@/db/schema";
import { PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type { Db } from "@/db/client";
import { loadEntitySections } from "@/classify/entity-description";
import { ENRICH_SECTION_LABELS } from "@/notes/prompts";
import { diffAuthorSnapshots, formatSnapshotDiff } from "@/ingest/author-snapshot";
import { computeOverlap } from "./local-evidence";
import type { AuthorTarget } from "./select";
import { yearStr } from "@/lib/year";
import { fmtYmd } from "@/app/format-time";

/** 저자 프로필 프롬프트 버전 — entity_revisions.passDVersion에 실린다("그 절을 만든 프롬프트 버전" — §3.3).
 *  상향은 자동 재큐잉을 만들지 않는다(결정 5 — 다음 refresh 프롬프트에만 반영). */
export const AUTHOR_PROFILE_VERSION = "ap1";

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

export async function buildAuthorPrompt(db: Db, target: AuthorTarget): Promise<string> {
  const [row] = await db.select().from(authors).where(eq(authors.id, target.authorId)).limit(1);
  if (!row) throw new Error(`저자 없음: ${target.slug}`); // 선별~호출 창의 삭제 — 러너 종 단위 try가 failedV로 착지
  const ids = target.libraryPaperIds;

  // ① 서재 논문 표(연도 asc → 제목) + position·affiliation(그 논문 첫 쪽에 이 저자로 적힌 첫 소속 — 기관 스펙 §15.1).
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

  // ② authors 행. S2 소속은 저자가 S2 프로필에 적은 값이라 날짜가 없다(§14) — 모델이 논문 당시·현재 소속의 근거로 읽지 않게 줄에 적는다.
  const snap = row.profileSnapshot;
  const authorBlock = [
    `- 표시명: ${row.name}${row.aliases.length > 0 ? ` · 표기 변형: ${row.aliases.join(", ")}` : ""}`,
    `- S2 author id: ${row.s2AuthorId ?? "(없음)"}${row.s2IdAliases.length > 0 ? ` · 옛 id: ${row.s2IdAliases.join(", ")}` : ""}`,
    `- S2 지표: h-index ${row.hIndex ?? "?"} · 논문 ${row.paperCount ?? "?"} · 인용 ${row.citationCount ?? "?"}`,
    `- S2 프로필 소속(저자가 S2에 적은 값 · 날짜 없음 — 논문 당시·현재 소속의 근거가 아님): ${row.s2Affiliations.length > 0 ? row.s2Affiliations.join(", ") : "(없음)"} · S2 홈페이지: ${row.s2Homepage ?? "(없음)"}`,
    `- 현 소속(LLM 확인): ${row.currentAffiliation ?? "(없음)"}`,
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
  const sectionBlock = askKeys.map((key) => {
    const cur = sections[key];
    const head = `## ${key} — ${label[key]}`;
    if (cur?.lockedAt != null) return `${head} [잠김]\n(사용자가 직접 쓴 절이다. 맥락으로만 읽고 **출력에 포함하지 마라** — 이 절은 고칠 수 없다.)\n${cur.text}`;
    if (cur == null || cur.text.trim() === "") return `${head}\n(아직 없음 — 이번에 새로 만들 수 있는 자리다. 재료가 없으면 만들지 않아도 된다.)`;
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
    refreshBlock = ["## 마지막 프로필 갱신 이후 달라진 것(결정론)", diffLine,
      newLib.length > 0 ? `서재 신규 논문: ${newLib.join(" · ")}` : "서재 신규 논문: (없음)"].join("\n");
  }

  const kindVocab = AUTHOR_LINK_KINDS.join("|");
  const sectionSchema = openKeys.map((k) => `"${k}": {"text": string, "reason": string} | "no_change"`).join(", ");
  const schema = target.mode === "initial"
    ? `{"identity": {"verdict": "confirmed|mismatch|ambiguous", "s2AuthorId": "mismatch일 때 진짜 인물의 S2 author id 또는 null", "reason": "판정 근거 한 문장", "evidence": ["근거 항목"]}, "canonicalName": "정식 표기 또는 null", "aliases": ["표기 변형"], "currentAffiliation": "현 소속 또는 null", "sections": {${sectionSchema}}, "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`
    : `{"sections": {${sectionSchema}}, "changes": [string], "currentAffiliation": "현 소속 또는 null", "links": [{"kind": "${kindVocab}", "url": "https://…", "reason": "서재 논문 제목/소속과 어떻게 대응하는가"}]}`;

  return [
    `너는 개인 논문 서재의 저자 페이지를 관리한다. 아래 저자의 ${target.mode === "initial" ? "S2 정체성을 검증하고 첫 프로필·링크를 작성" : "프로필을 갱신"}하라. 웹 검색(WebSearch)을 쓸 수 있다. JSON으로만 출력(설명·서문 금지).`,
    [
      "## 규율",
      "- 범위는 **공개 학술 프로필 범위**(소속·직위·연구 분야·경력·수상)만이다. 금지 목록: 연락처·가족·건강·주소·나이·사생활 — 절 본문에 넣으면 그 절은 버려진다.",
      "- 문장마다 출처 유형을 괄호로 표기하라(홈페이지/소속 페이지/S2/서재 논문). 근거 없는 서술은 쓰지 마라.",
      `- links 규율: kind는 ${AUTHOR_LINK_KINDS.map((k) => `${k}(${LINK_KIND_LABEL[k]})`).join("·")} 중에서만. 실제로 확인한 URL만 담고 기억·관례로 URL을 만들지 마라(추측 URL 금지). 각 항목의 reason에 "서재 논문 제목/소속과 어떻게 대응하는가"를 한국어 한 줄로 필수 기재 — reason 없는 항목은 버려진다. S2 프로필 링크는 넣지 마라(id에서 조립한다).`,
      "- 한국어 문장으로 쓰되 영어 고유명사(이름·기관·논문 제목)는 보존하라.",
      ...(target.mode === "initial" ? [
        "- identity: 서재 논문·S2 프로필 논문 목록·겹침 k/N·소속을 대조하라. 같은 사람이면 confirmed. 다른 사람이면 mismatch이고 진짜 인물의 S2 author id를 웹에서 확인해 s2AuthorId에 적어라(못 찾으면 null). 확신이 없으면 ambiguous — 오판보다 보류가 낫다.",
        "- canonicalName은 정식 전체 표기(이니셜 축약·인코딩 잔재 정정). 성(姓)이 현 표시명과 다르면 채택되지 않는다.",
      ] : [
        "- changes에는 마지막 갱신 이후 달라진 사실을 한국어 한 줄씩 담아라(없으면 빈 배열). 절은 바꿀 것이 있는 절만 새 본문을 쓰고 나머지는 \"no_change\"다.",
      ]),
      ...(lockedKeys.length > 0 ? [`- 잠긴 절(${lockedKeys.join(", ")})은 출력에 넣지 마라 — 넣어도 버려진다.`] : []),
    ].join("\n"),
    `출력 형식(JSON): ${schema}`,
    `# 저자: ${row.name} (slug: ${target.slug}) — 서재 ${target.libraryPaperCount}편`,
    `## authors 행(로컬)\n${authorBlock}`,
    `## 서재 논문 ${lib.length}편(로컬 — 결정론)\n${libBlock}\n서재 공저자 상위 ${MAX_COAUTHORS}: ${coBlock}`,
    `## S2 프로필 스냅샷(로컬 — 주간 수확)\n${snapBlock}`,
    `## 결정론 겹침\n${overlapLine}`,
    `## 이상 신호\n${anomalyBlock}`,
    `# 현재 절\n${sectionBlock}`,
    ...(refreshBlock ? [refreshBlock] : []),
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}
