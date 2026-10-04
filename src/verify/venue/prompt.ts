/**
 * 출처 검증 프롬프트(2026-10-04 인박스 스펙 §7 verify.venue 열) — **호출 직전 재독**(verifier.ts buildPrompt 계약). 도구는 웹 검색
 * (factory allowedTools ["WebSearch"] — 벤치마크 검증기 관례). 두 조각:
 *   loadVenuePromptInput(db, target)  논문 서지(제목·저자(앞 5명 + 수)·연도(arXiv 기준)·arXiv id·원문 출처 문자열)와 **기존 출처 목록**
 *                                     (id = slug · 약칭 · 정식 이름 · 종류 — LLM이 기존 것을 고르게. slug는 출처의 유일 키라 그대로 id로 쓴다:
 *                                     uuid보다 모델이 옮겨 적기 쉽고, 파서가 이 목록으로 화이트리스트한다). 논문이 사라졌으면 던진다.
 *   assembleVenuePrompt(input)        순수 조립.
 */
import { asc, eq } from "drizzle-orm";
import { authors, paperAuthors, papers, venues, type VenueCheck } from "@/db/schema";
import type { Db } from "@/db/client";
import { yearStr } from "@/lib/year";
import { cmpStr } from "@/lib/cmp";
import type { VenueKind } from "@/ingest/venues";
import type { VenueTarget } from "./select";

/** 프롬프트에 싣는 저자 이름 수(넘치면 "외 N명"). */
const AUTHORS_SHOWN = 5;

export type VenueListEntry = { id: string; shortName: string; fullName: string; kind: VenueKind };

export type VenuePromptInput = {
  target: VenueTarget;
  title: string;
  authorNames: string[];
  authorCount: number;
  year: string | null;
  arxivId: string | null;
  venueText: string;
  /** 지난 확인의 답(90일 재확인일 때 — 참고로만). */
  previous: Pick<VenueCheck, "verdict" | "reason"> | null;
  venues: VenueListEntry[];
};

const VERDICT_SCHEMA = `{"verdict": "assigned|unpublished|unsure", "venueId": "목록의 id 또는 null", "newVenue": {"shortName": "약칭", "name": "정식 이름", "kind": "conference|journal|workshop|other"} 또는 null, "year": 2024 또는 null, "note": "oral|spotlight|poster|findings 등 또는 null", "url": "근거 페이지 URL", "reason": "판정 근거 한 문장"}`;

export async function loadVenuePromptInput(db: Db, target: VenueTarget): Promise<VenuePromptInput> {
  const [p] = await db
    .select({ title: papers.title, pub: papers.publicationDate, arxivId: papers.arxivId, venue: papers.venue, venueCheck: papers.venueCheck })
    .from(papers).where(eq(papers.id, target.paperId));
  if (!p) throw new Error(`논문 없음: ${target.paperId}`);
  const names = await db.select({ name: authors.name }).from(paperAuthors)
    .innerJoin(authors, eq(paperAuthors.authorId, authors.id))
    .where(eq(paperAuthors.paperId, target.paperId)).orderBy(asc(paperAuthors.position));
  const vs = await db.select({ id: venues.slug, shortName: venues.shortName, fullName: venues.fullName, kind: venues.kind }).from(venues);
  return {
    target,
    title: p.title ?? "(제목 미상)",
    authorNames: names.slice(0, AUTHORS_SHOWN).map((n) => n.name),
    authorCount: names.length,
    year: yearStr(p.pub),
    arxivId: p.arxivId,
    venueText: (p.venue ?? "").trim(),
    previous: p.venueCheck ? { verdict: p.venueCheck.verdict, reason: p.venueCheck.reason } : null,
    venues: vs.sort((a, b) => cmpStr(a.id, b.id)),
  };
}

const PREV_LABEL: Record<VenueCheck["verdict"], string> = { assigned: "출처 지정", unpublished: "게재처 없음", unsure: "못 정함" };

export function assembleVenuePrompt(input: VenuePromptInput): string {
  const authorsLine = input.authorNames.length === 0
    ? "(저자 미상)"
    : `${input.authorNames.join(", ")}${input.authorCount > input.authorNames.length ? ` 외 ${input.authorCount - input.authorNames.length}명` : ""}`;
  const paper = [
    `- 제목: "${input.title}"`,
    `- 저자: ${authorsLine}`,
    `- 연도: ${input.year ? `${input.year}(arXiv 게시 기준 — 게재 연도와 다를 수 있다)` : "미상"}`,
    `- arXiv: ${input.arxivId ?? "없음"}`,
    `- 원문 출처 표기(수집 채널이 준 문자열): ${input.venueText ? `"${input.venueText}"` : "없음"}`,
    input.previous ? `- 지난 확인(${input.target.recheck ? "90일 전 이상" : "참고"}): ${PREV_LABEL[input.previous.verdict]} — ${input.previous.reason}` : null,
  ].filter((s): s is string => s != null).join("\n");
  const list = input.venues.length === 0
    ? "(아직 없음)"
    : input.venues.map((v) => `- id ${v.id} · ${v.shortName} · ${v.fullName} · ${v.kind}`).join("\n");
  return [
    "너는 개인 논문 서재의 출처(게재처)를 확인한다. 아래 논문이 어느 학회·저널·워크숍에 실렸는지 웹 검색으로 확인하고 JSON으로만 출력하라(설명·서문 금지).",
    [
      "## 규율",
      "- assigned: 게재가 확인됐다. 아래 기존 출처 목록에 그 출처가 있으면 venueId에 그 id를 그대로 적고 newVenue는 null. 목록에 없을 때만 newVenue(약칭·정식 이름·종류)를 적고 venueId는 null.",
      "- 본회의와 워크숍을 구별하라(워크숍 논문을 본회의로 적지 마라). arXiv·CoRR·OpenReview 투고(심사 중·거절)·SSRN 같은 프리프린트 저장소는 출처가 아니다.",
      "- year는 그 학회 회차·저널 게재 연도(arXiv 게시 연도가 아니다). 확인 못 하면 null. note는 oral·spotlight·poster·findings처럼 발표 형식이 확인될 때만, 아니면 null.",
      "- url은 게재를 직접 보여 주는 페이지(학회 accepted papers·proceedings·저널 논문 페이지·DBLP 항목). 실제로 열리는지 확인한다 — 열리지 않으면 지정하지 않는다.",
      "- unpublished: 찾아봐도 프리프린트뿐이고 게재 기록이 없다(나중에 다시 확인한다). url이 있으면 근거로 적는다.",
      "- unsure: 재료가 모자라거나 출처가 엇갈려 정할 수 없다. 추측해서 assigned를 고르지 마라.",
      "- reason은 한국어 한 문장 — 무엇을 보고 그렇게 판정했는지.",
    ].join("\n"),
    `출력 형식(JSON): ${VERDICT_SCHEMA}`,
    `# 논문\n${paper}`,
    `# 기존 출처 목록(${input.venues.length}곳 — id · 약칭 · 정식 이름 · 종류)\n${list}`,
    "이제 위 출력 형식의 JSON만 출력하라.",
  ].join("\n\n");
}

export async function buildVenuePrompt(db: Db, target: VenueTarget): Promise<{ prompt: string; venueIds: string[] }> {
  const input = await loadVenuePromptInput(db, target);
  return { prompt: assembleVenuePrompt(input), venueIds: input.venues.map((v) => v.id) };
}
