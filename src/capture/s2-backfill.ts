/**
 * 대화 포착 원장의 S2 답 백필(2026-11-24 — 한 번, 코디네이터가 돌린다 · CLI scripts/backfill-capture-s2.ts). 0078 전의 미해결 ref에는 S2가 무엇이라
 * 답했는지가 남아 있지 않다 — 그 ref를 **포착과 같은 길**(identify — DOI 조회 · 제목 match + refMatchesTitle 대조)로 S2에 묻고, 답은 다시 묻기와
 * 같은 한 벌(settleS2Answer — 서재에 있으면 잇고 · arXiv ID면 만들고 · 아니면 답을 원장에 남긴다: 알아본 논문이면 서재 밖 논문)로 쓴다.
 *
 * 대상 = 미해결 행(paper_id null ∧ undone_at null)의 서로 다른 ref(trim) 중 아직 답이 없는 것(s2_checked_at이 찍힌 행이 없다). 다시 돌리면 이미
 * 답을 받은 ref는 건너뛴다 — 실린 해 백필의 첫 적용이 다시 돌 때마다 앞 행부터 또 물어 나아가지 못했던 교훈(2026-11-19). 순서: 다시 묻기 기억이
 * 없는 ref 먼저(먼저 포착한 순), 기억이 있는 ref는 뒤(실패가 적은 순 → 먼저 포착한 순) — 429에 걸린 ref가 매번 앞을 막지 않게.
 * 갈래: arXiv·빈 ref는 묻지 않는다(skipped — arXiv ID면 포착이 이미 만들었다). 그 사이 서재에 생긴 ref는 S2 없이 잇는다(findLocal — 다시 묻기와
 * 같다). DOI는 먼저 묶음 한 번(deps.batch = s2PaperMetaBatch "DOI:…" — 한 편씩 s2ByDoi와 같은 칸·같은 해석이라 같은 답. 모르는 DOI는 null = "모름"
 * · 묶음이 던지면 그 DOI들은 한 편씩), 제목은 한 편씩(S2를 부른 ref 사이 paceMs — 운영은 s2 잡과 같은 S2_PACE_MS).
 *
 * 셈(apply = false, 기본)은 쓰기 0 — 묻고 갈래만 센다(answerKind — settleS2Answer와 같은 순서). 적용은 settleS2Answer(다시 묻기 기억도 지운다).
 * S2가 답하지 못하면(429·5xx·망·회로 열림) failed — 적용이면 포착과 같이 다시 묻기 기억에 남긴다(bumpUnitFailure — s2 회차가 이어 묻는다 ·
 * 답이 없으니 다음 백필도 다시 묻는다). limit = 앞에서 몇 개 ref(셈 시험용). shouldStop(429 회로·Ctrl-C)이 서면 S2를 불러야 하는 ref는 세지 않고
 * stopped — 단 묶음으로 이미 받은 DOI 답은 끝까지 쓴다(S2를 다시 부르지 않는다 — 2026-11-24 첫 적용: 제목을 묻다 회로가 28번째 ref에서 서자 받아 둔
 * DOI 답까지 멈춰, 다시 돌릴 때마다 조금씩만 나아갔다).
 */
import { and, asc, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { paperCaptures } from "@/db/schema";
import { S2_BATCH_MAX, type PaperMeta } from "@/ingest/semantic-scholar";
import { bumpUnitFailure, failingUnits } from "@/jobs/runners/cooldown";
import {
  RECAPTURE_JOB, RECAPTURE_PREFIX, answerKind, findLocal, identify, recaptureUnitId, resolveRef, settleRef, settleS2Answer, wasUndone,
  type CaptureDeps, type ParsedRef, type S2AnswerKind,
} from "./capture";
import { refKeyOf } from "./ledger";

export type BackfillClass = S2AnswerKind | "failed";
export const BACKFILL_CLASSES: readonly BackfillClass[] = ["outside", "unknown", "resolved", "failed"];
/** 출력 이름(CLI) — 갈래마다 한 줄. */
export const BACKFILL_CLASS_LABEL: Record<BackfillClass, string> = {
  outside: "서재 밖 논문(S2가 알아봤는데 arXiv 판 없음 — 카드에서 회색 목록으로)",
  unknown: "S2가 모르는 논문(카드로 남는다 — 사람이 arXiv ID를 찾을 수 있다)",
  resolved: "서재 논문에 닿음(서재에 있음·S2가 arXiv ID를 줌 — 그 논문에 잇는다)",
  failed: "S2가 답하지 못함(429·5xx·망 — 다시 묻기 기억 · 다음 백필이 다시 묻는다)",
};

export type CaptureS2BackfillDeps = CaptureDeps & {
  /** 묶음 조회(s2PaperMetaBatch — "DOI:…" 키) — 있으면 DOI ref를 S2_BATCH_MAX씩 먼저 한 번에 받는다. 던지면 그 DOI들은 한 편씩(s2ByDoi). */
  batch?: (ids: string[]) => Promise<Map<string, PaperMeta | null>>;
  /** 남은 ref를 멈출까(S2 429 회로·종료 신호) — ref 사이마다 묻는다. */
  shouldStop?: () => boolean;
  /** S2를 부른 ref 사이 쉬는 시간 — 운영은 S2_PACE_MS(1100) · 테스트 0. */
  paceMs?: number;
};

export type BackfillExample = { ref: string; title: string | null; note?: string };
export type CaptureS2BackfillReport = {
  apply: boolean;
  /** 아직 답이 없는 미해결 ref 전부(이번 limit과 무관). */
  targets: number;
  /** 이번에 본 ref 수(skipped 포함). */
  seen: number;
  /** 묻지 않은 ref(arXiv·빈 ref). */
  skipped: number;
  /** 본 ref의 갈래 — DOI·제목. */
  byKind: { doi: number; title: number };
  counts: Record<BackfillClass, number>;
  /** 갈래마다 앞 EXAMPLES_PER_CLASS개. */
  examples: Record<BackfillClass, BackfillExample[]>;
  /** DOI 묶음 — 물은 DOI 수 · S2가 아는 DOI 수 · 묶음이 던졌나. 묶음을 쓰지 않았으면 null. */
  batch: { asked: number; known: number; failed: boolean } | null;
  stopped: boolean;
};

export const EXAMPLES_PER_CLASS = 5;

type Target = { ref: string; parsed: ParsedRef | null; firstAt: number; failures: number };

/** 아직 답이 없는 미해결 ref — 순서(머리 주석): 기억 없는 ref(먼저 포착한 순) → 기억 있는 ref(실패가 적은 순 → 먼저 포착한 순).
 *  recheckUnknown이면 S2가 "모름"으로 답한 **제목** ref도 다시 묻는다(2026-11-24 — 출처 꼬리를 붙인 채 물어 S2가 못 찾은 ref를 꼬리를 뗀 제목으로
 *  다시 묻는다. 모르는 DOI는 꼬리가 없으니 다시 묻지 않는다). */
async function loadTargets(db: Db, log: (m: string) => void, recheckUnknown = false): Promise<Target[]> {
  const rows = await db.select({ refRaw: paperCaptures.refRaw, capturedAt: paperCaptures.capturedAt, checkedAt: paperCaptures.s2CheckedAt, record: paperCaptures.s2Record })
    .from(paperCaptures).where(and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt)))
    .orderBy(asc(paperCaptures.capturedAt), asc(paperCaptures.id));
  const byRef = new Map<string, { firstAt: number; checked: boolean; known: boolean }>();
  for (const r of rows) {
    const k = refKeyOf(r.refRaw);
    const cur = byRef.get(k) ?? { firstAt: r.capturedAt.getTime(), checked: false, known: false };
    cur.checked ||= r.checkedAt != null;
    cur.known ||= r.record != null;
    byRef.set(k, cur);
  }
  const failures = new Map((await failingUnits(db, RECAPTURE_JOB, RECAPTURE_PREFIX, log)).map((u) => [u.unitId, u.failures] as const));
  return [...byRef].filter(([ref, v]) => !v.checked || (recheckUnknown && !v.known && resolveRef(ref)?.kind === "title"))
    .map(([ref, v]): Target => ({ ref, parsed: resolveRef(ref), firstAt: v.firstAt, failures: failures.get(recaptureUnitId(ref)) ?? 0 }))
    .sort((a, b) => Number(a.failures > 0) - Number(b.failures > 0) || a.failures - b.failures || a.firstAt - b.firstAt);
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
    apply, targets: targets.length, seen: 0, skipped: 0, byKind: { doi: 0, title: 0 },
    counts: { outside: 0, unknown: 0, resolved: 0, failed: 0 }, examples: { outside: [], unknown: [], resolved: [], failed: [] },
    batch: null, stopped: false,
  };
  const note = (c: BackfillClass, ex: BackfillExample) => {
    report.counts[c] += 1;
    if (report.examples[c].length < EXAMPLES_PER_CLASS) report.examples[c].push(ex);
  };

  // DOI 묶음 먼저(머리 주석) — 받은 DOI는 한 편씩 부르지 않는다(모르는 DOI = null도 답이다).
  const prefetched = new Map<string, PaperMeta | null>();
  const dois = [...new Set(picked.flatMap((t) => (t.parsed?.kind === "doi" ? [t.parsed.value] : [])))];
  if (deps.batch && dois.length > 0) {
    report.batch = { asked: dois.length, known: 0, failed: false };
    for (let i = 0; i < dois.length && !deps.shouldStop?.(); i += S2_BATCH_MAX) {
      const chunk = dois.slice(i, i + S2_BATCH_MAX);
      try {
        const got = await deps.batch(chunk.map((d) => `DOI:${d}`));
        for (const d of chunk) prefetched.set(d, got.get(`DOI:${d}`) ?? null);
      } catch (e) {
        report.batch.failed = true; // 이 묶음의 DOI는 아래에서 한 편씩(같은 칸·같은 해석)
        log(`DOI 묶음 조회 실패 — 한 편씩 묻는다: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    report.batch.known = [...prefetched.values()].filter((m) => m != null).length;
  }
  // 포착과 같은 deps — DOI는 묶음 답이 있으면 그것, 없으면 한 편씩. S2를 실제로 불렀는지(간격)만 따로 센다.
  let called = false;
  const ask: CaptureDeps = {
    s2MatchByTitle: (t) => { called = true; return deps.s2MatchByTitle(t); },
    s2ByDoi: async (d) => {
      if (prefetched.has(d)) return prefetched.get(d) ?? null;
      called = true;
      return deps.s2ByDoi(d);
    },
  };

  for (const t of picked) {
    const parsed = t.parsed;
    // 멈춤(회로·Ctrl-C) 뒤에도 묶음으로 받은 DOI 답은 쓴다 — S2를 불러야 하는 ref만 다음 백필로 남긴다(머리 주석).
    if (deps.shouldStop?.() && !(parsed?.kind === "doi" && prefetched.has(parsed.value))) { report.stopped = true; continue; }
    report.seen += 1;
    if (parsed === null || parsed.kind === "arxiv") { report.skipped += 1; continue; }
    report.byKind[parsed.kind] += 1;
    // 그 사이 서재에 생겼으면 S2 없이 잇는다(다시 묻기와 같다).
    const local = await findLocal(db, parsed);
    if (local) {
      if (apply) await settleRef(db, t.ref, local.id, parsed.kind, now, await wasUndone(db, local.id));
      note("resolved", { ref: t.ref, title: local.title, note: "서재에 있음" });
      continue;
    }
    called = false;
    const ident = await identify(parsed, ask);
    if (called && deps.paceMs) await new Promise((r) => setTimeout(r, deps.paceMs));
    if (ident.s2Error !== null) {
      if (apply) await bumpUnitFailure(db, RECAPTURE_JOB, recaptureUnitId(t.ref), ident.s2Error, now, log);
      note("failed", { ref: t.ref, title: null, note: ident.s2Error.slice(0, 120) });
      continue;
    }
    const kind = apply ? await settleS2Answer(db, t.ref, parsed, ident, now, log) : await answerKind(db, ident);
    const r = ident.s2Record;
    note(kind, { ref: t.ref, title: r?.title ?? ident.title, note: r ? [r.year, r.venue, r.doi, r.openPdfUrl ? "공개 PDF" : null].filter((x) => x != null).join(" · ") : undefined });
  }
  return report;
}
