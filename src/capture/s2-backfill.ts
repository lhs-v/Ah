/**
 * 대화 포착 원장의 백필(CLI scripts/backfill-capture-s2.ts — 코디네이터가 돌린다) — 미해결 ref를 **포착과 같은 길**로 서재에 맞춘다. 두 번 썼다:
 *   2026-11-24(0078) 아직 S2 답이 없는 ref에 S2의 답을 남긴다 — 묻기는 포착과 같은 identify(DOI 조회 · 제목 match + refMatchesTitle 대조).
 *   2026-11-25(0079) S2가 이미 알아본 ref(s2_record — 그때는 "서재 밖 논문"으로 원장에만 남았다)를 서재 논문으로 들인다 — arXiv에 없는 논문도 서재로
 *                    (포착 스펙 §9). 서지는 원장에 남은 S2 답이 아니라 **지금의 S2**에서 다시 읽는다(묶음 한 번 — s2PaperMetaBatch에 S2 id): 그 사이 arXiv
 *                    판이 생겼거나 공개 PDF가 arXiv 주소인 논문(EarDynamic)은 arXiv 논문으로 들어온다(semantic-scholar s2ArxivIdOf). 묶음이 던지거나
 *                    S2가 그 id를 모르면 원장의 서지로 들인다(다시 부르지 않는다).
 * 쓰기는 다시 묻기와 같은 한 벌(settleS2Answer — 서재에 있으면 잇고 · arXiv ID면 arXiv 입구 · 아니면 수집 입구 collectPaper(공개 PDF가 없으면 서지만
 * 있는 논문) · S2가 모르는 논문이면 답만 남긴다). 입장 경로는 포착과 같은 chat_capture/agent.
 *
 * 대상 = 미해결 행(paper_id null ∧ undone_at null)의 서로 다른 ref(trim) 중 ① 아직 답이 없는 것(s2_checked_at이 찍힌 행이 없다) ② S2가 알아본 것(s2_record가
 * 있다 — 들일 논문). 다시 돌리면 들인 ref는 paper_id가 서서 빠지고 모른다고 답한 ref도 건너뛴다(실린 해 백필의 교훈 2026-11-19 — 다시 돌릴 때마다 앞
 * 행부터 또 묻지 않게). 순서: 다시 묻기 기억이 없는 ref 먼저(먼저 포착한 순), 기억이 있는 ref는 뒤(실패가 적은 순 → 먼저 포착한 순).
 * 갈래: arXiv·빈 ref는 묻지 않는다(skipped — arXiv ID면 포착이 이미 만들었다). 그 사이 서재에 생긴 ref는 S2 없이 잇는다(findLocal — 다시 묻기와 같다).
 * DOI(①)는 먼저 묶음 한 번("DOI:…" — 한 편씩 s2ByDoi와 같은 칸·같은 해석이라 같은 답. 모르는 DOI는 null = "모름" · 묶음이 던지면 그 DOI들은 한 편씩),
 * 알아본 ref(②)도 묶음 한 번(S2 id — 위), 제목(①)은 한 편씩(S2를 부른 ref 사이 paceMs — 운영은 s2 잡과 같은 S2_PACE_MS).
 *
 * 셈(apply = false, 기본)은 쓰기 0 — 묻고 갈래만 센다(answerKind — settleS2Answer와 같은 순서). 적용은 settleS2Answer(다시 묻기 기억도 지운다).
 * S2가 답하지 못하면(429·5xx·망·회로 열림) failed — 적용이면 포착과 같이 다시 묻기 기억에 남긴다(bumpUnitFailure — s2 회차가 이어 묻는다 ·
 * 답이 없으니 다음 백필도 다시 묻는다). limit = 앞에서 몇 개 ref(셈 시험용). shouldStop(429 회로·Ctrl-C)이 서면 S2를 불러야 하는 ref는 세지 않고
 * stopped — 단 묶음으로 이미 받은 답(DOI·S2 id)과 원장의 서지로 들일 ref는 끝까지 쓴다(S2를 다시 부르지 않는다 — 2026-11-24 첫 적용: 제목을 묻다 회로가
 * 28번째 ref에서 서자 받아 둔 DOI 답까지 멈춰, 다시 돌릴 때마다 조금씩만 나아갔다).
 */
import { and, asc, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import { S2_BATCH_MAX, type PaperMeta } from "@/ingest/semantic-scholar";
import { bumpUnitFailure, failingUnits } from "@/jobs/runners/cooldown";
import {
  RECAPTURE_JOB, RECAPTURE_PREFIX, answerKind, findLocal, identify, identityFromMeta, identityFromRecord, recaptureUnitId, resolveRef, settleRef,
  settleS2Answer, wasUndone, type CaptureDeps, type Identity, type ParsedRef, type S2AnswerKind,
} from "./capture";
import type { CaptureS2Record } from "./vocab";
import { refKeyOf } from "./ledger";

export type BackfillClass = S2AnswerKind | "failed";
export const BACKFILL_CLASSES: readonly BackfillClass[] = ["library", "arxiv", "linked", "unknown", "failed"];
/** 출력 이름(CLI) — 갈래마다 한 줄. */
export const BACKFILL_CLASS_LABEL: Record<BackfillClass, string> = {
  library: "arXiv에 없는 논문 — 수집 입구로 서재에 들임(공개 PDF가 있으면 받아 보고, 없거나 받지 못하면 서지만 있는 논문)",
  arxiv: "arXiv 논문 — S2가 arXiv ID를 줌(공개 PDF가 arXiv 주소인 논문 포함) · arXiv 입구로 들임",
  linked: "서재에 있던 논문 — 그 논문에 이음",
  unknown: "S2가 모르는 논문(카드로 남는다 — 사람이 arXiv ID를 찾을 수 있다)",
  failed: "S2가 답하지 못함(429·5xx·망 — 다시 묻기 기억 · 다음 백필이 다시 묻는다)",
};

export type CaptureS2BackfillDeps = CaptureDeps & {
  /** 묶음 조회(s2PaperMetaBatch — "DOI:…" 또는 S2 id 키) — 있으면 DOI ref와 알아본 ref를 S2_BATCH_MAX씩 먼저 한 번에 받는다. 던지면 DOI는 한 편씩(s2ByDoi),
   *  알아본 ref는 원장의 서지로. */
  batch?: (ids: string[]) => Promise<Map<string, PaperMeta | null>>;
  /** 남은 ref를 멈출까(S2 429 회로·종료 신호) — ref 사이마다 묻는다. */
  shouldStop?: () => boolean;
  /** S2를 부른 ref 사이 쉬는 시간 — 운영은 S2_PACE_MS(1100) · 테스트 0. */
  paceMs?: number;
};

export type BackfillExample = { ref: string; title: string | null; note?: string };
export type CaptureS2BackfillReport = {
  apply: boolean;
  /** 대상 ref 전부(이번 limit과 무관) — 아직 답이 없는 ref + S2가 알아본 ref. */
  targets: number;
  /** 그중 S2가 이미 알아본 ref(들일 논문 — 0079 전에는 서재 밖 논문). */
  known: number;
  /** 이번에 본 ref 수(skipped 포함). */
  seen: number;
  /** 묻지 않은 ref(arXiv·빈 ref). */
  skipped: number;
  /** 본 ref의 갈래 — DOI·제목. */
  byKind: { doi: number; title: number };
  counts: Record<BackfillClass, number>;
  /** 갈래마다 앞 EXAMPLES_PER_CLASS개. */
  examples: Record<BackfillClass, BackfillExample[]>;
  /** 묶음 — 물은 id 수(DOI + S2 id) · S2가 아는 수 · 묶음이 던졌나. 묶음을 쓰지 않았으면 null. */
  batch: { asked: number; known: number; failed: boolean } | null;
  /** 알아본 ref 중 지금의 S2 대신 원장의 서지로 들인(셈한) 수 — 묶음이 던졌거나 S2가 그 id를 모른다. */
  fromLedger: number;
  stopped: boolean;
};

export const EXAMPLES_PER_CLASS = 5;

type Target = { ref: string; parsed: ParsedRef | null; firstAt: number; failures: number; record: CaptureS2Record | null };

/** 대상 ref — 순서(머리 주석): 기억 없는 ref(먼저 포착한 순) → 기억 있는 ref(실패가 적은 순 → 먼저 포착한 순). record = 그 ref의 가장 최근 S2 서지(없으면 null).
 *  recheckUnknown이면 S2가 "모름"으로 답한 **제목** ref도 다시 묻는다(2026-11-24 — 출처 꼬리를 붙인 채 물어 S2가 못 찾은 ref를 꼬리를 뗀 제목으로
 *  다시 묻는다. 모르는 DOI는 꼬리가 없으니 다시 묻지 않는다). */
async function loadTargets(db: Db, log: (m: string) => void, recheckUnknown = false): Promise<Target[]> {
  const rows = await db.select({ refRaw: paperCaptures.refRaw, capturedAt: paperCaptures.capturedAt, checkedAt: paperCaptures.s2CheckedAt, record: paperCaptures.s2Record })
    .from(paperCaptures).where(and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id));
  const byRef = new Map<string, { firstAt: number; checked: boolean; record: CaptureS2Record | null; recordAt: number }>();
  for (const r of rows) {
    const k = refKeyOf(r.refRaw);
    const cur = byRef.get(k) ?? { firstAt: r.capturedAt.getTime(), checked: false, record: null, recordAt: -1 };
    cur.checked ||= r.checkedAt != null;
    const at = r.checkedAt?.getTime() ?? 0;
    if (r.record && at >= cur.recordAt) { cur.record = r.record; cur.recordAt = at; }
    byRef.set(k, cur);
  }
  const failures = new Map((await failingUnits(db, RECAPTURE_JOB, RECAPTURE_PREFIX, log)).map((u) => [u.unitId, u.failures] as const));
  return [...byRef]
    .filter(([ref, v]) => !v.checked || v.record != null || (recheckUnknown && resolveRef(ref)?.kind === "title"))
    .map(([ref, v]): Target => ({ ref, parsed: resolveRef(ref), firstAt: v.firstAt, failures: failures.get(recaptureUnitId(ref)) ?? 0, record: v.record }))
    .sort((a, b) => Number(a.failures > 0) - Number(b.failures > 0) || a.failures - b.failures || a.firstAt - b.firstAt);
}

/** 묶음으로 받기 — ids를 S2_BATCH_MAX씩. 받은 것만 넣는다(던진 묶음의 id는 비운다 — 호출측이 그 id를 "못 받음"으로 읽는다). */
async function prefetch(
  deps: CaptureS2BackfillDeps, keys: string[], log: (m: string) => void, report: CaptureS2BackfillReport,
): Promise<Map<string, PaperMeta | null>> {
  const got = new Map<string, PaperMeta | null>();
  if (!deps.batch || keys.length === 0) return got;
  report.batch ??= { asked: 0, known: 0, failed: false };
  report.batch.asked += keys.length;
  for (let i = 0; i < keys.length && !deps.shouldStop?.(); i += S2_BATCH_MAX) {
    const chunk = keys.slice(i, i + S2_BATCH_MAX);
    try {
      const answer = await deps.batch(chunk);
      for (const k of chunk) got.set(k, answer.get(k) ?? null);
    } catch (e) {
      report.batch.failed = true;
      log(`묶음 조회 실패 — DOI는 한 편씩, 알아본 ref는 원장의 서지로: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  report.batch.known += [...got.values()].filter((m) => m != null).length;
  return got;
}

export async function backfillCaptureS2(
  db: Db, deps: CaptureS2BackfillDeps, opts: { apply?: boolean; limit?: number | null; now?: Date; log?: (m: string) => void; recheckUnknown?: boolean } = {},
): Promise<CaptureS2BackfillReport> {
  const apply = opts.apply === true;
  const now = opts.now ?? new Date();
  const log = opts.log ?? ((m: string) => console.warn(`[capture-s2-backfill] ${m}`));
  const targets = await loadTargets(db, log, opts.recheckUnknown === true);
  const picked = opts.limit != null ? targets.slice(0, Math.max(0, opts.limit)) : targets;
  const report: CaptureS2BackfillReport = {
    apply, targets: targets.length, known: targets.filter((t) => t.record != null).length, seen: 0, skipped: 0, byKind: { doi: 0, title: 0 },
    counts: { library: 0, arxiv: 0, linked: 0, unknown: 0, failed: 0 },
    examples: { library: [], arxiv: [], linked: [], unknown: [], failed: [] },
    batch: null, fromLedger: 0, stopped: false,
  };
  const note = (c: BackfillClass, ex: BackfillExample) => {
    report.counts[c] += 1;
    if (report.examples[c].length < EXAMPLES_PER_CLASS) report.examples[c].push(ex);
  };

  // 묶음 먼저(머리 주석) — DOI ref(아직 답이 없는 것)와 알아본 ref(S2 id). 받은 것은 한 편씩 부르지 않는다(모르는 DOI = null도 답이다).
  const doiKey = (d: string) => `DOI:${d}`;
  const dois = [...new Set(picked.flatMap((t) => (t.record == null && t.parsed?.kind === "doi" ? [t.parsed.value] : [])))];
  const s2Ids = [...new Set(picked.flatMap((t) => (t.record?.s2Id ? [t.record.s2Id] : [])))];
  const prefetched = await prefetch(deps, [...dois.map(doiKey), ...s2Ids], log, report);
  // 포착과 같은 deps — DOI는 묶음 답이 있으면 그것, 없으면 한 편씩. S2를 실제로 불렀는지(간격)만 따로 센다.
  let called = false;
  const ask: CaptureDeps = {
    s2MatchByTitle: (t) => { called = true; return deps.s2MatchByTitle(t); },
    s2ByDoi: async (d) => {
      if (prefetched.has(doiKey(d))) return prefetched.get(doiKey(d)) ?? null;
      called = true;
      return deps.s2ByDoi(d);
    },
  };

  for (const t of picked) {
    const parsed = t.parsed;
    // 멈춤(회로·Ctrl-C) 뒤에도 S2를 다시 부르지 않을 ref(묶음으로 받은 DOI · 알아본 ref)는 쓴다 — S2를 불러야 하는 ref만 다음 백필로 남긴다(머리 주석).
    const noCall = t.record != null || (parsed?.kind === "doi" && prefetched.has(doiKey(parsed.value)));
    if (deps.shouldStop?.() && !noCall) { report.stopped = true; continue; }
    report.seen += 1;
    if (parsed === null || parsed.kind === "arxiv") { report.skipped += 1; continue; }
    report.byKind[parsed.kind] += 1;
    // 그 사이 서재에 생겼으면 S2 없이 잇는다(다시 묻기와 같다).
    const local = await findLocal(db, parsed);
    if (local) {
      if (apply) await settleRef(db, t.ref, local.id, parsed.kind, now, await wasUndone(db, local.id));
      note("linked", { ref: t.ref, title: local.title, note: "서재에 있음" });
      continue;
    }
    let ident: Identity;
    if (t.record) {
      // 알아본 ref — 지금의 S2(묶음)로, 없으면 원장의 서지로(같은 논문 — 그때 대조를 넘은 레코드다).
      const fresh = t.record.s2Id ? prefetched.get(t.record.s2Id) : undefined;
      if (fresh) ident = identityFromMeta(parsed, fresh);
      else { ident = identityFromRecord(parsed, t.record); report.fromLedger += 1; }
    } else {
      called = false;
      ident = await identify(parsed, ask);
      if (called && deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
      if (ident.s2Error !== null) {
        if (apply) await bumpUnitFailure(db, RECAPTURE_JOB, recaptureUnitId(t.ref), ident.s2Error, now, log);
        note("failed", { ref: t.ref, title: null, note: ident.s2Error.slice(0, 120) });
        continue;
      }
    }
    const kind = apply ? await settleS2Answer(db, t.ref, parsed, ident, now, log) : await answerKind(db, ident);
    const r = ident.s2Record;
    note(kind, {
      ref: t.ref, title: r?.title ?? ident.title,
      note: r ? [r.year, r.venue, r.doi, ident.arxivId ? `arXiv ${ident.arxivId}` : r.openPdfUrl ? "공개 PDF" : "공개 PDF 없음"].filter((x) => x != null).join(" · ") : undefined,
    });
  }
  return report;
}
