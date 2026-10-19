/**
 * 대화 포착 본체(2026-10-19 "대화에서 서재로 — MCP 커넥터 포착" 스펙 §4) — MCP 도구 `capture_paper`가 부르는 **결정론** 경로.
 * "다뤘는가"의 판단은 호출 측(Claude)이 끝냈다(§1 "LLM은 회색지대만") — 여기는 식별·중복·생성·이유·원장만 한다.
 *
 *   1 식별   resolveRef(ref) — arXiv ID/URL(parseArxivInput) → DOI(10.…) → 제목, 순서대로 첫 갈래. 제목·DOI는 S2 레코드를 얻어
 *            externalIds.ArXiv가 있으면 arXiv ID로 환원한다(identify). arXiv 갈래도 S2를 한 번 본다(있으면 — s2_id 중복 재료).
 *   2 중복   findExisting — papers.arxiv_id → papers.s2_id → 정규화 제목(소문자·구두점·연속 공백 제거) 완전 일치. 있으면 exists.
 *   3 생성   arXiv ID가 있을 때만 createExternalPaper(업로드 독의 arXiv 경로와 같은 입구 — 인입 체인·여정·정리 노트가 그대로 돈다).
 *            arXiv ID가 없으면 unresolved(paper_id null 원장 행 — 인박스 수집 복구 카드, 비arXiv 인입은 §8 이월).
 *   4 이유   why_note가 비면 채우고, 차 있으면 `\n\n[YYYY-MM-DD 대화] <why>`로 **이어 쓴다**(사용자 소유 칸 — 덮지 않는다).
 *   5 원장   status와 무관하게 **항상 한 행**(재포착도 — 관심의 반복이 신호다, §7).
 *   6 되돌림 같은 논문의 원장에 undone_at이 있으면(서재 소식 [되돌리기]) exists + previouslyUndone — 다시 살리지 않는다: 이유도
 *            보태지 않고, 새 원장 행은 **태어날 때부터 되돌려진** 행(undone_at = now)이다 — 수집기(captured_from_chat)가 그 행으로
 *            카드를 다시 띄우지 않게.
 *
 * S2가 던지면(망·스로틀 상한) 식별 없이 진행한다 — arXiv 갈래는 ID만으로 생성되고, 제목·DOI 갈래는 로컬 제목 중복만 본 뒤
 * unresolved(인박스 카드에서 사람이 arXiv ID를 넣는다). 대화 한가운데서 도구가 실패하는 것보다 원장에 남는 편이 낫다.
 */
import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures, papers } from "@/db/schema";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { s2ByDoi, s2MatchByTitle, type PaperMeta } from "@/ingest/semantic-scholar";
import { createExternalPaper } from "@/corpus/external-paper";
import { normalizeWhyNote } from "@/corpus/why-note";
import { localDayKey } from "@/spotlight/kinds";
import type { CaptureResolvedBy, CaptureSurface } from "./vocab";
import { paperUrl } from "./urls";

export type ParsedRef = { kind: "arxiv" | "doi" | "title"; value: string };

/** arXiv가 발급하는 DOI(10.48550/arXiv.<id>) — DOI 모양이지만 곧 arXiv ID다. */
const ARXIV_DOI_RE = /^10\.48550\/arxiv\.(\d{4}\.\d{4,5})(v\d+)?$/i;
/** DOI 접두(doi:·https://doi.org/·dx.doi.org) 뒤의 `10.<등록자>/<접미>`. 접미에 공백이 없어야 DOI다. */
const DOI_RE = /^(?:doi:\s*|https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,9}\/\S+)$/i;

/**
 * ref 한 줄 → 갈래(스펙 §4-1). 순서: arXiv ID/URL → DOI → 제목. 빈 문자열(공백뿐)은 null.
 * 제목은 공백을 하나로 접은 원문 — 대소문자·구두점은 그대로 둔다(S2 검색어이고, 중복 비교의 정규화는 findExisting이 한다).
 */
export function resolveRef(ref: string): ParsedRef | null {
  const raw = ref.trim();
  if (raw === "") return null;
  const arxiv = parseArxivInput(raw);
  if (arxiv !== null) return { kind: "arxiv", value: arxiv };
  const doi = DOI_RE.exec(raw);
  if (doi) {
    const value = doi[1].replace(/[.,;]+$/, ""); // 문장 끝 구두점이 붙어 온 DOI("… 10.1145/3292500.3330701.")
    const ax = ARXIV_DOI_RE.exec(value);
    return ax ? { kind: "arxiv", value: ax[1] } : { kind: "doi", value };
  }
  return { kind: "title", value: raw.replace(/\s+/g, " ") };
}

/** 중복 비교용 제목 정규화 — NFKC → 소문자 → 구두점을 공백으로 → 연속 공백 하나 → trim. "Self-Attention"과 "self attention"은 같다. */
export function normalizeTitle(title: string): string {
  return title.normalize("NFKC").toLowerCase().replace(/\p{P}/gu, " ").replace(/\s+/g, " ").trim();
}

export type CaptureDeps = {
  /** arXiv 갈래의 S2 조회(s2_id 중복 재료) — 없으면 건너뛴다(ID만으로 충분히 생성된다). */
  s2ByArxivId?: (arxivId: string) => Promise<PaperMeta | null>;
  s2MatchByTitle: (title: string) => Promise<PaperMeta | null>;
  s2ByDoi: (doi: string) => Promise<PaperMeta | null>;
};

/** 운영 deps — 실 S2 호출(모듈 단일 레이트 게이트를 탄다). arXiv 갈래는 **S2를 부르지 않는다**(2026-10-19 실측: 앱에서 온 포착 10건이
 *  건당 15~28초 — S2 1초 게이트·429 재시도가 전부 이 조회였고, 결과는 생성에 쓰이지 않는다. 중복은 arxiv_id로 충분하고 제목·s2_id는
 *  인입 메타 단계가 채운다). 제목·DOI 갈래만 S2로 arXiv ID에 닿는다. */
export const DEFAULT_CAPTURE_DEPS: CaptureDeps = { s2MatchByTitle, s2ByDoi };

export type Identity = { arxivId: string | null; s2Id: string | null; title: string | null; resolvedBy: CaptureResolvedBy };

/**
 * 식별(스펙 §4-1) — 갈래별 S2 레코드로 arXiv ID·s2_id·제목을 모은다. S2가 던지면 그 갈래가 이미 아는 것만 남긴다(머리 주석).
 * resolvedBy는 **무엇으로 arXiv ID에 닿았나**다: arxiv(ref 자체) · doi · title. arXiv ID가 없으면 none(unresolved 후보 —
 * 로컬 중복으로 exists가 될 수는 있다).
 */
export async function identify(parsed: ParsedRef, deps: CaptureDeps): Promise<Identity> {
  const safe = async (f: () => Promise<PaperMeta | null>): Promise<PaperMeta | null> => {
    try {
      return await f();
    } catch (e) {
      console.warn(`[capture] S2 조회 실패 — 식별 없이 진행: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  };
  if (parsed.kind === "arxiv") {
    const lookup = deps.s2ByArxivId;
    const meta = lookup ? await safe(() => lookup(parsed.value)) : null;
    return { arxivId: parsed.value, s2Id: meta?.s2Id ?? null, title: meta?.title ?? null, resolvedBy: "arxiv" };
  }
  const meta = parsed.kind === "doi"
    ? await safe(() => deps.s2ByDoi(parsed.value))
    : await safe(() => deps.s2MatchByTitle(parsed.value));
  const arxivId = meta?.arxivId ? parseArxivInput(meta.arxivId) : null; // S2의 ArXiv 값도 같은 규칙으로 접는다(판본 접미 등)
  return {
    arxivId,
    s2Id: meta?.s2Id ?? null,
    // 제목 갈래는 S2가 못 찾아도 ref가 곧 제목이다(로컬 중복 재료)
    title: meta?.title ?? (parsed.kind === "title" ? parsed.value : null),
    resolvedBy: arxivId === null ? "none" : parsed.kind,
  };
}

export type ExistingPaper = { id: string; title: string | null };

/**
 * 서재에 이미 있나(스펙 §4-2) — arxiv_id → s2_id → 정규화 제목 완전 일치, 앞 단계에서 찾으면 멈춘다. 같은 단계에 여럿이면
 * 먼저 들어온 논문(created_at, id 순 — 결정론). 제목 단계는 제목 있는 논문 전량을 읽어 JS로 정규화한다(서재 규모 수백~수천 편 —
 * SQL 정규식과 JS 정규화가 갈리는 위험보다 싸다).
 */
export async function findExisting(
  db: Db, key: { arxivId?: string | null; s2Id?: string | null; title?: string | null },
): Promise<ExistingPaper | null> {
  const cols = { id: papers.id, title: papers.title };
  const order = [asc(papers.createdAt), asc(papers.id)];
  if (key.arxivId) {
    const [hit] = await db.select(cols).from(papers).where(eq(papers.arxivId, key.arxivId)).orderBy(...order).limit(1);
    if (hit) return hit;
  }
  if (key.s2Id) {
    const [hit] = await db.select(cols).from(papers).where(eq(papers.s2Id, key.s2Id)).orderBy(...order).limit(1);
    if (hit) return hit;
  }
  const want = key.title ? normalizeTitle(key.title) : "";
  if (want !== "") {
    const rows = await db.select(cols).from(papers).where(isNotNull(papers.title)).orderBy(...order);
    const hit = rows.find((r) => r.title != null && normalizeTitle(r.title) === want);
    if (hit) return hit;
  }
  return null;
}

/**
 * 이유 쓰기(스펙 §4-4) — why_note가 비었으면(null·공백뿐) 채우고, 차 있으면 빈 줄 + `[YYYY-MM-DD 대화] ` + 이유를 덧붙인다.
 * 이유는 normalizeWhyNote(앞뒤 trim·WHY_NOTE_MAX자)로 접는다 — 빈 이유면 아무것도 안 한다. 같은 이유가 이미 들어 있으면(같은 대화의 재호출)
 * 다시 붙이지 않는다. 날짜는 서버 로컬 달력 하루(localDayKey — 스포트라이트 "하루"와 같은 규칙).
 */
export async function appendWhyNote(db: Db, paperId: string, why: string, now: Date): Promise<void> {
  const note = normalizeWhyNote(why);
  if (note === null) return;
  const [row] = await db.select({ whyNote: papers.whyNote }).from(papers).where(eq(papers.id, paperId));
  if (!row) return;
  const current = row.whyNote ?? "";
  if (current.trim() === "") {
    await db.update(papers).set({ whyNote: note }).where(eq(papers.id, paperId));
    return;
  }
  if (current.includes(note)) return;
  await db.update(papers).set({ whyNote: `${current}\n\n[${localDayKey(now)} 대화] ${note}` }).where(eq(papers.id, paperId));
}

/** 이 논문을 되돌린 적이 있나 — 같은 paper_id의 원장 행 중 undone_at이 선 것이 하나라도. */
export async function wasUndone(db: Db, paperId: string): Promise<boolean> {
  const [hit] = await db.select({ id: paperCaptures.id }).from(paperCaptures)
    .where(and(eq(paperCaptures.paperId, paperId), isNotNull(paperCaptures.undoneAt))).limit(1);
  return hit != null;
}

export type CaptureInput = { ref: string; why: string; surface?: CaptureSurface | null; topic?: string | null };
export type CaptureStatus = "created" | "exists" | "unresolved";
export type CaptureResult = {
  status: CaptureStatus;
  /** 이번에 남긴 원장 행. */
  captureId: string;
  paperId?: string;
  title?: string | null;
  url?: string;
  /** exists인데 그 논문을 되돌린 적이 있다 — 살리지 않았다(응답 문장이 그렇게 알린다). */
  previouslyUndone?: true;
};

/** 원장 한 행 — 모든 갈래가 여기로 끝난다(스펙 §4-5). */
async function record(
  db: Db, input: CaptureInput, paperId: string | null, resolvedBy: CaptureResolvedBy, now: Date, undone: boolean,
): Promise<string> {
  const [row] = await db.insert(paperCaptures).values({
    paperId, refRaw: input.ref.trim(), resolvedBy, why: input.why.trim(),
    surface: input.surface ?? null, topic: input.topic?.trim() || null,
    capturedAt: now, undoneAt: undone ? now : null,
  }).returning({ id: paperCaptures.id });
  return row.id;
}

/** 포착 한 건(머리 주석 1~6). now는 인자(테스트 결정성 — 원장 시각·이어 쓰기 날짜). */
export async function capturePaper(
  db: Db, input: CaptureInput, deps: CaptureDeps = DEFAULT_CAPTURE_DEPS, now: Date = new Date(),
): Promise<CaptureResult> {
  const parsed = resolveRef(input.ref);
  if (parsed === null) {
    return { status: "unresolved", captureId: await record(db, input, null, "none", now, false) };
  }
  const ident = await identify(parsed, deps);
  const existing = await findExisting(db, ident);
  if (existing) {
    const undone = await wasUndone(db, existing.id);
    if (!undone) await appendWhyNote(db, existing.id, input.why, now);
    // 로컬 제목 중복으로 찾았으면(arXiv ID 없이) 무엇으로 찾았는지가 resolved_by다 — 갈래 그대로(title·doi).
    const by: CaptureResolvedBy = ident.resolvedBy === "none" ? parsed.kind : ident.resolvedBy;
    const captureId = await record(db, input, existing.id, by, now, undone);
    return {
      status: "exists", captureId, paperId: existing.id, title: existing.title ?? ident.title, url: paperUrl(existing.id),
      ...(undone ? { previouslyUndone: true as const } : {}),
    };
  }
  if (ident.arxivId === null) {
    return { status: "unresolved", captureId: await record(db, input, null, "none", now, false), title: ident.title };
  }
  const created = await createExternalPaper(db, { arxivId: ident.arxivId, entry: { via: "chat_capture", by: "agent" } });
  await appendWhyNote(db, created.id, input.why, now);
  const captureId = await record(db, input, created.id, ident.resolvedBy, now, false);
  return {
    // findExisting과 생성 사이에 같은 arxiv_id가 들어왔으면(동시 호출) createExternalPaper가 기존 행을 돌려준다 — 생성이 아니다.
    status: created.existing ? "exists" : "created", captureId, paperId: created.id,
    title: created.row.title ?? ident.title, url: paperUrl(created.id),
  };
}
