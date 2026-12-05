/**
 * 수집기 — 읽을 거리 갈래(2026-10-07 시안 C → 2차 8종 — 홈 스포트라이트 스펙 §3 reading 행). 변화가 아니라 지도 위 논문(`map_status='active'`)·
 * 저자·개념의 **내용**을 카드로 낸다(mine.ts와 같은 관례 — "있는 것"이 곧 카드, 수집기가 내는 집합이 살아 있는 집합이고 옛 키는 expireMissing이
 * 닫는다). md 본문은 **원문 그대로** 싣는다(clip 없음 — 카드가 고정 높이로 자르고 "이어 읽기"가 목적지로 보낸다, 사용자 결정 1·2).
 *   paper_claim        정리 노트 리드 요약(getNoteSummary) **전체** — status insufficient면 카드 없음(근거 부족 요약을 홈에 띄우지 않는다).
 *                      키 = paper_claim:<paperId>:<md sha256 앞 8자>(요약이 다시 생성되면 새 카드 — 노출 기록도 새로). 1차의 첫 문장·앵커 인용은 뺐다.
 *   note_*             정리 노트의 네 절(background·problems·limitations·use_cases — NOTE_SECTION_KINDS) — status ok ∧ md 있음. 한 수집기가
 *                      paper_notes 한 질의로 네 종류를 낸다(한 질의를 나누는 종류 묶음 — paper_events와 같은 단위). 실험 결과 절(2,500자)은 쓰지 않는다.
 *                      키 = <kind>:<paperId>:<md 해시>. 목적지 = /papers/<id>#note-sec-<절>(노트 절 id — notes/types noteSectionElementId).
 *   paper_reception    이 논문을 인용한 문장(paper_reception) 중 논문당 **한 건**: citing_title 있음 ∧ 본문 60~300자 ∧ 코드·표 조각 아님
 *                      (`//`·`{`·`;`·`|`·`http` 없음, 영문자+공백 비율 ≥ 0.8) 중 영향력 인용(is_influential) → 의도(intent) 있음 → 길이가 150자에
 *                      가까운 순(동률은 문장 → 인용 논문 제목). 맞는 행이 없으면 그 논문은 카드 없음. 키 = paper_reception:<paperId>:<문장 해시>
 *                      (2026-11-26 — 1차의 행 id 키는 인용 맥락을 다시 받을 때마다(harvest.ts — 지우고 새로 넣기) 같은 문장을 새 카드로 만들어
 *                      본 기록이 0으로 돌아갔다. 동률을 행 id로 가르던 것도 같은 이유로 문장으로 — 옛 키는 0080이 옮겼다).
 *                      목적지 = 그 논문의 피인용 탭(`?tab=citedBy` — src/papers/tabs.ts paperTabHref) — 카드의 문장이 거기 있다.
 *                      보조 문맥(10-07): payload.summary = 그 논문 리드 요약(getNoteSummary, insufficient 제외)의 **첫 문단** 평문(summaryLead) —
 *                      인용이 주(主)이고 요약은 카드 아래 빈 자리의 보조라 키에 넣지 않는다(요약이 바뀌어도 인용 카드가 새로 뜨지 않게). 없으면 null.
 *   author_intro       저자 definition 절(entity_sections author — 저자 검증기가 쓴 "누구인가")**만** — usage 절("내 서재에서")은 싣지 않는다(2026-12-06 멈춤 —
 *                      호출 종류 설계 §4). 서재 논문(paper_authors) 1편 이상인 저자만 — "서재 0편" 저자 소개는 서재의 읽을 거리가 아니다.
 *                      목적지 /authors/<slug>, 대상 author. 키 = author_intro:<authorId>:<소개 본문 해시>, 시각 = 소개 절의 갱신.
 *   concept_definition 활성(status active) 개념의 definition 절(+usage) — 우리 층 정의가 있는 개념만(CWC 원문은 아니다). papers = 연결 논문 수
 *                      (0편도 카드 — 정의 자체가 읽을 거리). 목적지 /concepts/<slug>, 대상 method. 키 = concept_definition:<methodId>:<md 해시>.
 * 여덟 종류 모두 반감기 null(kinds.ts — 내용은 늙지 않는다)이라 되돌아볼 창이 없고, actor "system"(사람의 변경이 아니다 — mine.ts와 같은 이유),
 * verify 1.0, subjectAlive true. 크기(magnitudeRaw, 0~1) = 본문 글자 수 ÷ 그 종류의 실DB 중앙값(READING_MEDIAN_CHARS, 상한 1) — 중앙값보다
 * 긴 본문은 전부 1(읽을 거리의 크기는 "얼마나 많이 읽을 수 있나"일 뿐이라 긴 쪽을 더 벌리지 않는다). 남들은 어떻게 쓰나만 영향력 1.0 / 0.6.
 * score.ts가 같은 종류의 중앙값 대비 로그 척도로 0.6~1.6에 넣는다.
 * 제목 없는 논문(title null·빈 문자열)은 카드가 없다 — 대상 칸이 목적지의 이름이어야 하는데(스펙 §5 요소 6) 이름이 없다.
 * 수집기 하나 = 실패 격리 단위(run.ts) — 다섯 수집기(요약 · 노트 절 넷 · 인용 맥락 · 저자 · 개념).
 */
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { authors, entitySections, methods, paperNotes, paperReception, papers } from "@/db/schema";
import { getNoteSummary, noteSectionElementId, type NoteSectionKey, type NoteSections } from "@/notes/types";
import { cmpStr } from "@/lib/cmp";
import { paperTabHref } from "@/papers/tabs";
import type { KindId } from "@/spotlight/kinds";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, linkedPaperIds, str, type Collector } from "./ctx";

/** 인용 문장 길이 창(코드 포인트) — 60 아래는 "see [6]" 같은 토막, 300 위는 문단째 붙여 넣은 것. 150이 가운데(선정 셋째 기준). */
export const RECEPTION_MIN_CHARS = 60;
export const RECEPTION_MAX_CHARS = 300;
export const RECEPTION_IDEAL_CHARS = 150;
/** 영문자+공백 비율 하한 — 수식·표·코드 조각(기호 밀도가 높다)을 거른다. */
export const RECEPTION_MIN_LETTER_RATIO = 0.8;
/** 이 조각이 하나라도 있으면 코드·표·URL이다. */
const RECEPTION_CODE_MARKS = ["//", "{", ";", "|", "http"] as const;
/** 영향력 인용(S2 isInfluential)의 크기 · 그 밖. */
const RECEPTION_MAGNITUDE_INFLUENTIAL = 1.0;
const RECEPTION_MAGNITUDE_PLAIN = 0.6;
const READING_VERIFY = 1.0;

/** 노트 절 종류 ↔ 절 키 — 네 종류가 같은 모양이라 표 하나로 돈다. 실험 결과(experiments)는 2,500자라 넣지 않는다(브리프 실DB). */
export const NOTE_SECTION_KINDS = {
  note_background: "background", note_problems: "problems", note_limitations: "limitations", note_use_cases: "use_cases",
} as const satisfies Partial<Record<KindId, NoteSectionKey>>;
type NoteSectionKind = keyof typeof NOTE_SECTION_KINDS;

/**
 * 종류별 본문 글자 수 중앙값(코드 포인트) — magnitudeRaw의 분모. 2026-10-07 실DB SELECT(percentile_cont 0.5, status ok 절 · active 개념 ·
 * 저자·개념은 definition + 빈 줄 + usage 합산): 요약 589 · 배경 646 · 문제 504 · 한계 793 · use case 646 · 저자 653 · 개념 468 → 십 단위 반올림.
 * 저자 카드는 2026-12-06부터 소개(definition)만 싣는다(authorIntro) — 저자 650은 소개와 서재 글을 합쳐 잰 값이라 지금 본문은 그보다 짧다(다시 재지 않았다).
 * 중앙값이 바뀌어도 점수는 score.ts가 회차의 중앙값으로 다시 재므로 이 표는 척도일 뿐이다(정확할 필요보다 근거가 있을 필요).
 */
export const READING_MEDIAN_CHARS = {
  paper_claim: 590, note_background: 650, note_problems: 500, note_limitations: 790, note_use_cases: 650, author_intro: 650, concept_definition: 470,
} as const satisfies Partial<Record<KindId, number>>;

/** 본문 글자 수 ÷ 그 종류 중앙값, 상한 1. */
function bodyMagnitude(kind: keyof typeof READING_MEDIAN_CHARS, md: string): number {
  return Math.min(1, [...md].length / READING_MEDIAN_CHARS[kind]);
}

/** 본문의 지문 — 카드 키의 판별자(본문이 다시 생성되면 새 카드). 1차 이름 그대로(요약뿐 아니라 모든 md 본문과 인용 문장에 쓴다).
 *  drizzle/0080이 인용 카드의 옛 키를 SQL로 같은 값(sha256 hex 앞 8자)으로 옮겼다 — 셈을 바꾸면 그 이관과 갈린다. */
export function summaryHash(md: string): string {
  return createHash("sha256").update(md, "utf8").digest("hex").slice(0, 8);
}

/** 지도 위 논문의 정리 노트 — 다섯 수집기 중 둘(요약·절)이 같은 질의를 쓴다. 제목 없는 논문은 뺀다(대상 칸 = 이름). */
async function activeNotes(db: Db) {
  const rows = await db
    .select({ id: papers.id, title: papers.title, sections: paperNotes.sections, updatedAt: paperNotes.updatedAt })
    .from(paperNotes)
    .innerJoin(papers, eq(papers.id, paperNotes.paperId))
    .where(eq(papers.mapStatus, "active"));
  return rows.flatMap((r) => {
    const title = str(r.title);
    return title == null ? [] : [{ id: r.id, title, sections: r.sections as NoteSections, updatedAt: r.updatedAt }];
  });
}

const paperClaim: Collector = {
  name: "paper_claim",
  kinds: ["paper_claim"],
  async collect({ db, anchors }) {
    const out: CardDraft[] = [];
    for (const r of await activeNotes(db)) {
      const su = getNoteSummary(r.sections);
      if (su == null || su.status === "insufficient") continue; // 근거 부족 요약은 홈에 띄우지 않는다(note-view는 "(본문 근거 부족)" 표기로 보인다)
      out.push({
        key: `paper_claim:${r.id}:${summaryHash(su.md)}`, kind: "paper_claim", subjectKind: "paper", subjectId: r.id,
        payload: { title: r.title, md: su.md },
        href: hrefOf.paper(r.id), anchorKey: anchorKeyOf(anchors, [r.id]), occurredAt: r.updatedAt,
        magnitudeRaw: bodyMagnitude("paper_claim", su.md), verify: READING_VERIFY, paperIds: [r.id], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

const noteSections: Collector = {
  name: "note_sections",
  kinds: Object.keys(NOTE_SECTION_KINDS) as NoteSectionKind[],
  async collect({ db, anchors }) {
    const out: CardDraft[] = [];
    for (const r of await activeNotes(db)) {
      for (const [kind, section] of Object.entries(NOTE_SECTION_KINDS) as [NoteSectionKind, NoteSectionKey][]) {
        const sec = r.sections[section];
        // status ok만 — insufficient(근거 부족)·na(해당 없음)는 카드가 아니다. md가 비면 status와 무관하게 없다.
        if (sec == null || sec.status !== "ok" || typeof sec.md !== "string" || sec.md.trim() === "") continue;
        out.push({
          key: `${kind}:${r.id}:${summaryHash(sec.md)}`, kind, subjectKind: "paper", subjectId: r.id,
          payload: { title: r.title, section, md: sec.md } as CardDraft<NoteSectionKind>["payload"],
          // 목적지 = 논문 페이지의 그 절(개요 탭이 기본이고 note-view가 절마다 id를 준다 — noteSectionElementId 한 계약, PDF 역점프와 같은 id)
          href: `${hrefOf.paper(r.id)}#${noteSectionElementId(section)}`, anchorKey: anchorKeyOf(anchors, [r.id]), occurredAt: r.updatedAt,
          magnitudeRaw: bodyMagnitude(kind, sec.md), verify: READING_VERIFY, paperIds: [r.id], actor: "system", subjectAlive: true,
        });
      }
    }
    return out;
  },
};

/** 인용 문장이 카드에 실을 만한가 — 길이 창 ∧ 코드·표·URL 조각 없음 ∧ 영문자+공백 비율. */
export function isReadableReception(text: string): boolean {
  const chars = [...text];
  if (chars.length < RECEPTION_MIN_CHARS || chars.length > RECEPTION_MAX_CHARS) return false;
  if (RECEPTION_CODE_MARKS.some((m) => text.includes(m))) return false;
  const letters = chars.filter((c) => /[A-Za-z ]/.test(c)).length;
  return letters / chars.length >= RECEPTION_MIN_LETTER_RATIO;
}

/**
 * 리드 요약 md의 **첫 문단**(첫 빈 줄 전까지)을 평문으로 — 인용 카드의 보조 문맥(paper_reception.summary). 마크다운 기호를 뗀다: 강조(`**`·`__`) ·
 * 제목 표식(줄머리 `#`) · 백틱 · 링크·이미지 대괄호(`[글](url)` → 글, `![alt](url)` → alt, 남은 `[글]` → 글) · 한 줄 수식 울타리(`$N$` → N — 실DB 요약에
 * 흔하고 평문에 달러 기호가 남으면 잡음이다). 줄바꿈·연속 공백은 한 칸으로. 비면 null(문단이 기호뿐이면 보조 문맥 없음). 문장 단위로 자르지 않는다 —
 * 화면이 남은 높이에서 자르고 흐린다(markdown 본문과 같은 장치).
 */
export function summaryLead(md: string): string | null {
  const first = md.trim().split(/\n[ \t]*\n/)[0] ?? "";
  const plain = first
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]/g, "$1")
    .replace(/\$([^$\n]+)\$/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain === "" ? null : plain;
}

/** 논문별 리드 요약 첫 문단(summaryLead) — insufficient·요약 없음은 빠진다(paper_claim과 같은 잣대: 근거 부족 요약을 홈에 띄우지 않는다).
 *  추천 LLM 가점(src/recommend/llm-hint.ts)의 서재 방법 요약도 이 한 벌을 읽는다. */
export async function summaryLeadsOf(db: Db, paperIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (paperIds.length === 0) return out;
  const rows = await db.select({ paperId: paperNotes.paperId, sections: paperNotes.sections }).from(paperNotes).where(inArray(paperNotes.paperId, paperIds));
  for (const r of rows) {
    const su = getNoteSummary(r.sections as NoteSections);
    if (su == null || su.status === "insufficient") continue;
    const lead = summaryLead(su.md);
    if (lead != null) out.set(r.paperId, lead);
  }
  return out;
}

type ReceptionRow = { paperId: string; title: string; text: string; intent: string | null; citingTitle: string; influential: boolean; createdAt: Date };

/** 논문당 한 건의 순서 — 영향력 인용 → 의도 있음 → 150자에 가까운 순 → 문장 → 인용 논문 제목(결정론 — 다시 받아 행 id가 바뀌어도 같은 문장을 고른다). */
function byReceptionPick(a: ReceptionRow, b: ReceptionRow): number {
  return Number(b.influential) - Number(a.influential)
    || Number(b.intent != null) - Number(a.intent != null)
    || Math.abs([...a.text].length - RECEPTION_IDEAL_CHARS) - Math.abs([...b.text].length - RECEPTION_IDEAL_CHARS)
    || cmpStr(a.text, b.text)
    || cmpStr(a.citingTitle, b.citingTitle);
}

const paperReceptionCollector: Collector = {
  name: "paper_reception",
  kinds: ["paper_reception"],
  async collect({ db, anchors }) {
    const rows = await db
      .select({
        paperId: paperReception.paperId, title: papers.title, text: paperReception.text, intent: paperReception.intent,
        citingTitle: paperReception.citingTitle, influential: paperReception.isInfluential, createdAt: paperReception.createdAt,
      })
      .from(paperReception)
      .innerJoin(papers, eq(papers.id, paperReception.paperId))
      .where(and(eq(papers.mapStatus, "active"), isNotNull(paperReception.citingTitle)));
    const byPaper = new Map<string, ReceptionRow[]>();
    for (const r of rows) {
      const title = str(r.title);
      const citingTitle = str(r.citingTitle?.trim() ?? null);
      const text = r.text.trim();
      if (title == null || citingTitle == null || !isReadableReception(text)) continue;
      const list = byPaper.get(r.paperId) ?? [];
      list.push({ paperId: r.paperId, title, text, intent: str(r.intent), citingTitle, influential: r.influential, createdAt: r.createdAt });
      byPaper.set(r.paperId, list);
    }
    const leads = await summaryLeadsOf(db, [...byPaper.keys()]);
    const out: CardDraft[] = [];
    for (const list of byPaper.values()) {
      const r = [...list].sort(byReceptionPick)[0];
      out.push({
        key: `paper_reception:${r.paperId}:${summaryHash(r.text)}`, kind: "paper_reception", subjectKind: "paper", subjectId: r.paperId,
        payload: { title: r.title, citingTitle: r.citingTitle, intent: r.intent, text: r.text, influential: r.influential, summary: leads.get(r.paperId) ?? null },
        href: paperTabHref(r.paperId, "citedBy"), anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt,
        magnitudeRaw: r.influential ? RECEPTION_MAGNITUDE_INFLUENTIAL : RECEPTION_MAGNITUDE_PLAIN, verify: READING_VERIFY,
        paperIds: [r.paperId], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

/** 엔티티 하나의 소개 본문 — definition 절(+ usage 절이 있으면 빈 줄 하나 뒤에). 공백뿐인 절은 없는 절이다(entity-description.hasContent와 같은 잣대).
 *  definition이 없으면 null(usage만으로는 "누구인가·무엇인가"에 답하지 못한다). 시각 = 두 절 중 늦은 갱신. */
export function joinSections(def: { text: string; updatedAt: Date } | undefined, usage: { text: string; updatedAt: Date } | undefined):
  { md: string; updatedAt: Date } | null {
  const d = def?.text.trim() ?? "";
  if (d === "") return null;
  const u = usage?.text.trim() ?? "";
  const updatedAt = usage && u !== "" && usage.updatedAt > def!.updatedAt ? usage.updatedAt : def!.updatedAt;
  return { md: u === "" ? d : `${d}\n\n${u}`, updatedAt };
}

/** entity_sections의 definition·usage 절을 엔티티별로 모은다(kind 한 갈래 — 다형 표라 kind를 반드시 건다, entity-description.ts 규율). */
async function sectionsOf(db: Db, kind: "author" | "method", ids: string[]) {
  const out = new Map<string, { definition?: { text: string; updatedAt: Date }; usage?: { text: string; updatedAt: Date } }>();
  if (ids.length === 0) return out;
  const rows = await db
    .select({ entityId: entitySections.entityId, sectionKey: entitySections.sectionKey, text: entitySections.text, updatedAt: entitySections.updatedAt })
    .from(entitySections)
    .where(and(eq(entitySections.entityKind, kind), inArray(entitySections.sectionKey, ["definition", "usage"]), inArray(entitySections.entityId, ids)));
  for (const r of rows) {
    const e = out.get(r.entityId) ?? {};
    e[r.sectionKey as "definition" | "usage"] = { text: r.text, updatedAt: r.updatedAt };
    out.set(r.entityId, e);
  }
  return out;
}

/**
 * 저자 소개 카드 — 소개(definition 절)만 싣는다. 2026-12-06 멈춤 — 호출 종류 설계 §4: '내 서재에서'(usage 절)는 LLM이 더 쓰지 않고 저자·기관 페이지
 * 머리에서도 내려, 홈 카드에도 싣지 않는다(저장된 글은 지우지 않았다 — 관리 안 절 보기에 남는다, 설계 §4.4). 그래서 joinSections에 usage를 넘기지 않는다
 * (개념 카드 conceptDefinition은 usage를 계속 싣는다 — joinSections는 그대로). sectionsOf는 저자의 usage도 일부러 계속 읽는다 — 임시 멈춤을 풀 때
 * `joinSections(s.definition, undefined)`의 인자 하나만 `s.usage`로 되돌리면 되게 한다.
 * 키 = 소개 본문의 해시 · occurredAt = 소개 절의 갱신 시각(updatedAt).
 */
const authorIntro: Collector = {
  name: "author_intro",
  kinds: ["author_intro"],
  async collect({ db, anchors }) {
    // 합쳐진 행(저자 스펙 §17)의 소개는 그 행의 것이라 소식이 아니다 — 페이지는 정본으로 간다.
    const rows = await db.select({ id: authors.id, name: authors.name, slug: authors.slug }).from(authors).where(isNull(authors.mergedIntoId));
    const sections = await sectionsOf(db, "author", rows.map((r) => r.id));
    const linked = await linkedPaperIds(db, "author", [...sections.keys()]);
    const out: CardDraft[] = [];
    for (const r of rows) {
      const s = sections.get(r.id);
      const body = s ? joinSections(s.definition, undefined) : null; // usage는 싣지 않는다 — 위 2026-12-06 멈춤
      const name = str(r.name);
      const paperIds = linked.get(r.id) ?? [];
      if (body == null || name == null || paperIds.length === 0) continue; // 서재 논문이 없는 저자의 소개는 서재의 읽을 거리가 아니다
      out.push({
        key: `author_intro:${r.id}:${summaryHash(body.md)}`, kind: "author_intro", subjectKind: "author", subjectId: r.id,
        payload: { name, md: body.md, papers: paperIds.length },
        href: hrefOf.author(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: body.updatedAt,
        magnitudeRaw: bodyMagnitude("author_intro", body.md), verify: READING_VERIFY, paperIds, actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

const conceptDefinition: Collector = {
  name: "concept_definition",
  kinds: ["concept_definition"],
  async collect({ db, anchors }) {
    const rows = await db.select({ id: methods.id, name: methods.name, slug: methods.slug }).from(methods).where(eq(methods.status, "active"));
    const sections = await sectionsOf(db, "method", rows.map((r) => r.id));
    const linked = await linkedPaperIds(db, "method", [...sections.keys()]);
    const out: CardDraft[] = [];
    for (const r of rows) {
      const s = sections.get(r.id);
      const body = s ? joinSections(s.definition, s.usage) : null;
      const name = str(r.name);
      if (body == null || name == null) continue;
      const paperIds = linked.get(r.id) ?? [];
      out.push({
        key: `concept_definition:${r.id}:${summaryHash(body.md)}`, kind: "concept_definition", subjectKind: "method", subjectId: r.id,
        payload: { name, md: body.md, papers: paperIds.length },
        href: hrefOf.method(r.slug), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: body.updatedAt,
        magnitudeRaw: bodyMagnitude("concept_definition", body.md), verify: READING_VERIFY, paperIds, actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

export const READING_COLLECTORS: Collector[] = [paperClaim, noteSections, paperReceptionCollector, authorIntro, conceptDefinition];
