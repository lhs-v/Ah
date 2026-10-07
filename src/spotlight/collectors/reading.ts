/**
 * 수집기 — 읽을 거리 갈래(2026-10-07 시안 C — 홈 스포트라이트 스펙 §3 reading 3행). 변화가 아니라 지도 위 논문(`map_status='active'`)의
 * **내용**을 카드로 낸다(mine.ts와 같은 관례 — "있는 것"이 곧 카드, 수집기가 내는 집합이 살아 있는 집합이고 옛 키는 expireMissing이 닫는다):
 *   paper_claim      정리 노트 리드 요약(getNoteSummary)의 첫 문장 + 첫 앵커 인용(요약 → principles → experiments 절) — 둘 다 있는 논문 전부.
 *                    키 = paper_claim:<paperId>:<요약 md sha256 앞 8자> — 요약이 다시 생성되면 새 카드(노출 기록도 새로).
 *   paper_reception  이 논문을 인용한 문장(paper_reception) 중 논문당 **한 건**: citing_title 있음 ∧ 본문 60~300자 ∧ 코드·표 조각 아님
 *                    (`//`·`{`·`;`·`|`·`http` 없음, 영문자+공백 비율 ≥ 0.8) 중 영향력 인용(is_influential) → 의도(intent) 있음 → 길이가 150자에
 *                    가까운 순(동률은 id). 맞는 행이 없으면 그 논문은 카드 없음. 키 = paper_reception:<paperId>:<receptionId>.
 *   bench_contrast   papers.bench_evals에서 같은 리더보드(dataset·task·metric)에 지도 위 논문이 둘 이상이면 **순위(rank) 1·2위 짝** 한 장
 *                    (동률은 제목순). 값(value)은 원문 문자열 그대로 싣는다 — 낮을수록 좋은 지표(FID)도 rank가 방향을 말하므로 값을 해석하지
 *                    않는다. 리더보드당 1장. 키 = bench_contrast:<dataset|task|metric 정규화>:<aId>:<bId>. 목적지는 우리 벤치마크 slug(이름 또는
 *                    별칭이 맞는 활성 행)가 있으면 /benchmarks/<slug>(대상 benchmark — 방문·가 봤나가 그 페이지를 가리킨다), 없으면 a 논문.
 * 세 종류 모두 반감기 null(kinds.ts — 내용은 늙지 않는다)이라 되돌아볼 창이 없고, actor "system"(사람의 변경이 아니다 — mine.ts와 같은 이유),
 * verify 1.0, subjectAlive true(active 논문만 읽는다). 크기(magnitudeRaw, 0~1): 핵심 주장 = 요약 문장 길이 ÷ CLAIM_MAX_CHARS · 남들은 =
 * 영향력 1.0 / 0.6 · 대결 = (b.rank − a.rank) ÷ max(total, b.rank)(순위 격차가 리더보드에서 차지하는 몫). score.ts가 같은 종류의 중앙값 대비
 * 로그 척도로 0.6~1.6에 넣는다.
 * 제목 없는 논문(title null·빈 문자열)은 카드가 없다 — 대상 칸이 목적지의 이름이어야 하는데(스펙 §5 요소 6) 이름이 없다.
 * 수집기 하나 = 실패 격리 단위(run.ts)라 세 종류를 세 수집기로 둔다 — bench_evals 한 행의 모양이 깨져도 핵심 주장·인용 카드는 산다.
 */
import { createHash } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { benchmarks, paperNotes, paperReception, papers } from "@/db/schema";
import { getNoteSummary, type NoteAnchor, type NoteSections } from "@/notes/types";
import type { BenchEval } from "@/ingest/cwc";
import { cmpStr } from "@/lib/cmp";
import type { CardDraft } from "@/spotlight/types";
import { anchorKeyOf, hrefOf, num, str, type Collector } from "./ctx";

/** 요약 첫 문장의 최대 글자(코드 포인트) — 넘으면 말줄임. 카드 본문은 2줄로 접고 전문은 도움말이 보인다(spotlight-card). */
export const CLAIM_MAX_CHARS = 160;
/** 앵커 인용의 최대 글자 — 메타 줄(13px 한 줄)에 들어가는 근거 조각. */
export const CLAIM_QUOTE_MAX_CHARS = 120;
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

/** 공백(줄바꿈 포함)을 하나로 접고 max 글자(코드 포인트)를 넘으면 max 글자 + "…"(text.ts clip과 같은 규칙 — 재료를 여기서 자른다). */
function clip(s: string, max: number): string {
  const one = s.replace(/\s+/g, " ").trim();
  const chars = [...one];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : one;
}

/**
 * 리드 요약(마크다운)의 첫 문장 — 기호(펜스·백틱·링크·목록·강조)를 벗기고 제목 줄(#)은 줄째 뺀 뒤 첫 줄바꿈 전에서 첫 `.`·`。`까지. `.`은 뒤에 공백이나
 * 끝이 올 때만 문장 끝이다("3.5B"·"e.g. x"의 소수점·약어를 지키려고 — 요약은 한국어 문장이라 "다. "가 끝을 말한다). 문장 끝이 없으면
 * 첫 줄 전부. 빈 요약은 빈 문자열.
 */
export function leadSentence(md: string): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+.*$/gm, "") // 제목 줄은 문장이 아니다 — 줄째 뺀다
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .trim();
  const firstLine = (plain.split(/\r?\n/).find((l) => l.trim() !== "") ?? "").replace(/[ \t]+/g, " ");
  const m = firstLine.match(/^.*?(?:。|\.(?=\s|$))/);
  return (m ? m[0] : firstLine).trim();
}

/** 요약의 첫 앵커(인용이 비지 않은 것), 없으면 principles → experiments 절의 첫 앵커. 셋 다 없으면 null — 인용 없는 주장은 카드가 아니다. */
function pickAnchor(sections: NoteSections): NoteAnchor | null {
  const su = getNoteSummary(sections);
  const lists: (NoteAnchor[] | undefined)[] = [su?.anchors, sections.principles?.anchors, sections.experiments?.anchors];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    const a = list.find((x) => typeof x?.quote === "string" && x.quote.trim() !== "");
    if (a) return a;
  }
  return null;
}

/** 요약 본문의 지문 — 카드 키의 판별자(요약이 다시 생성되면 새 카드). */
export function summaryHash(md: string): string {
  return createHash("sha256").update(md, "utf8").digest("hex").slice(0, 8);
}

const paperClaim: Collector = {
  name: "paper_claim",
  kinds: ["paper_claim"],
  async collect({ db, anchors }) {
    const rows = await db
      .select({ id: papers.id, title: papers.title, sections: paperNotes.sections, updatedAt: paperNotes.updatedAt })
      .from(paperNotes)
      .innerJoin(papers, eq(papers.id, paperNotes.paperId))
      .where(eq(papers.mapStatus, "active"));
    const out: CardDraft[] = [];
    for (const r of rows) {
      const title = str(r.title);
      if (title == null) continue;
      const sections = r.sections as NoteSections;
      const su = getNoteSummary(sections);
      if (su == null) continue;
      const lead = leadSentence(su.md);
      const anchor = pickAnchor(sections);
      if (lead === "" || anchor == null) continue;
      const summary = clip(lead, CLAIM_MAX_CHARS);
      out.push({
        key: `paper_claim:${r.id}:${summaryHash(su.md)}`, kind: "paper_claim", subjectKind: "paper", subjectId: r.id,
        payload: { title, summary, quote: clip(anchor.quote, CLAIM_QUOTE_MAX_CHARS), page: num(anchor.page) },
        href: hrefOf.paper(r.id), anchorKey: anchorKeyOf(anchors, [r.id]), occurredAt: r.updatedAt,
        magnitudeRaw: Math.min(1, [...lead].length / CLAIM_MAX_CHARS), verify: READING_VERIFY, paperIds: [r.id],
        actor: "system", subjectAlive: true,
      });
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

type ReceptionRow = { id: string; paperId: string; title: string; text: string; intent: string | null; citingTitle: string; influential: boolean; createdAt: Date };

/** 논문당 한 건의 순서 — 영향력 인용 → 의도 있음 → 150자에 가까운 순 → id(결정론). */
function byReceptionPick(a: ReceptionRow, b: ReceptionRow): number {
  return Number(b.influential) - Number(a.influential)
    || Number(b.intent != null) - Number(a.intent != null)
    || Math.abs([...a.text].length - RECEPTION_IDEAL_CHARS) - Math.abs([...b.text].length - RECEPTION_IDEAL_CHARS)
    || cmpStr(a.id, b.id);
}

const paperReceptionCollector: Collector = {
  name: "paper_reception",
  kinds: ["paper_reception"],
  async collect({ db, anchors }) {
    const rows = await db
      .select({
        id: paperReception.id, paperId: paperReception.paperId, title: papers.title, text: paperReception.text, intent: paperReception.intent,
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
      list.push({ id: r.id, paperId: r.paperId, title, text, intent: str(r.intent), citingTitle, influential: r.influential, createdAt: r.createdAt });
      byPaper.set(r.paperId, list);
    }
    const out: CardDraft[] = [];
    for (const list of byPaper.values()) {
      const r = [...list].sort(byReceptionPick)[0];
      out.push({
        key: `paper_reception:${r.paperId}:${r.id}`, kind: "paper_reception", subjectKind: "paper", subjectId: r.paperId,
        payload: { title: r.title, citingTitle: r.citingTitle, intent: r.intent, text: r.text, influential: r.influential },
        href: hrefOf.paper(r.paperId), anchorKey: anchorKeyOf(anchors, [r.paperId]), occurredAt: r.createdAt,
        magnitudeRaw: r.influential ? RECEPTION_MAGNITUDE_INFLUENTIAL : RECEPTION_MAGNITUDE_PLAIN, verify: READING_VERIFY,
        paperIds: [r.paperId], actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

/** 리더보드 이름 조각의 정규화 — 소문자·비영숫자 → 대시·양끝 정리. harvest-cwc.ts benchmarkSlug와 **동형의 지역 함수**(이 저장소의 slugify는
 *  모듈마다 지역 함수다 — 그 머리주석·verify/benchmark/parse.ts와 같은 판단). 벤치마크 slug·별칭 대조와 카드 키의 리더보드 조각에 쓴다. */
export function benchSlug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

type BenchEntry = { paperId: string; title: string; value: string; rank: number; total: number | null };
type Board = { dataset: string; task: string; metric: string; entries: Map<string, BenchEntry> };

const benchContrast: Collector = {
  name: "bench_contrast",
  kinds: ["bench_contrast"],
  async collect({ db, anchors, now }) {
    const rows = await db
      .select({ id: papers.id, title: papers.title, evals: papers.benchEvals })
      .from(papers)
      .where(and(eq(papers.mapStatus, "active"), isNotNull(papers.benchEvals)));
    // 우리 벤치마크(활성) — slug와 별칭의 정규화 → slug·id. 같은 정규화 값이 둘이면 먼저 온 것(slug 오름차순)이 이긴다.
    const vocab = await db.select({ id: benchmarks.id, slug: benchmarks.slug, aliases: benchmarks.aliases })
      .from(benchmarks).where(eq(benchmarks.status, "active")).orderBy(benchmarks.slug);
    const bySlugKey = new Map<string, { id: string; slug: string }>();
    for (const b of vocab) {
      for (const k of [b.slug, ...b.aliases.map(benchSlug)]) if (k !== "" && !bySlugKey.has(k)) bySlugKey.set(k, { id: b.id, slug: b.slug });
    }
    const boards = new Map<string, Board>();
    for (const r of rows) {
      const title = str(r.title);
      if (title == null || !Array.isArray(r.evals)) continue;
      for (const raw of r.evals as Partial<BenchEval>[]) {
        const dataset = str(raw?.dataset);
        const metric = str(raw?.metric);
        const value = str(raw?.value);
        const rank = num(raw?.rank);
        if (dataset == null || metric == null || value == null || rank == null) continue; // 값·순위가 없는 항목은 비교할 수 없다
        const task = str(raw?.task) ?? "";
        const key = `${benchSlug(dataset)}|${benchSlug(task)}|${benchSlug(metric)}`;
        let board = boards.get(key);
        if (!board) {
          board = { dataset, task, metric, entries: new Map() };
          boards.set(key, board);
        }
        const cur = board.entries.get(r.id);
        if (!cur || rank < cur.rank) board.entries.set(r.id, { paperId: r.id, title, value, rank, total: num(raw?.total) });
      }
    }
    const out: CardDraft[] = [];
    for (const [key, board] of boards) {
      if (board.entries.size < 2) continue;
      const es = [...board.entries.values()].sort((x, y) => x.rank - y.rank || cmpStr(x.title, y.title) || cmpStr(x.paperId, y.paperId));
      const [a, b] = es;
      const total = es.reduce<number | null>((m, e) => (e.total != null && (m == null || e.total > m) ? e.total : m), null);
      const bench = bySlugKey.get(benchSlug(board.dataset)) ?? null;
      const paperIds = [a.paperId, b.paperId];
      out.push({
        key: `bench_contrast:${key}:${a.paperId}:${b.paperId}`, kind: "bench_contrast",
        subjectKind: bench ? "benchmark" : "paper", subjectId: bench ? bench.id : a.paperId,
        payload: {
          dataset: board.dataset, task: board.task, metric: board.metric, slug: bench?.slug ?? null,
          a: { title: a.title, paperId: a.paperId, value: a.value, rank: a.rank },
          b: { title: b.title, paperId: b.paperId, value: b.value, rank: b.rank },
          total,
        },
        href: bench ? hrefOf.benchmark(bench.slug) : hrefOf.paper(a.paperId), anchorKey: anchorKeyOf(anchors, paperIds), occurredAt: now,
        magnitudeRaw: (b.rank - a.rank) / Math.max(total ?? 0, b.rank), verify: READING_VERIFY, paperIds, actor: "system", subjectAlive: true,
      });
    }
    return out;
  },
};

export const READING_COLLECTORS: Collector[] = [paperClaim, paperReceptionCollector, benchContrast];
