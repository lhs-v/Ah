/**
 * 관측 일지(2026-10-21 "관측 일지" 스펙 — docs/superpowers/specs/2026-10-21-journal-design.md) — 서재가 "언제·어떤 질문으로"
 * 자랐나를 **관측 세션** 단위로 파생한다. 새 표 없음 — 읽을 때 계산(papers·paper_captures·recommendations(·batches)·anchors·
 * citations·paper_notes·entity_visits). 화면은 /graph/journal(서버 렌더만).
 *
 * 세션 = 하나의 질문(또는 행동)이 망원경을 돌려 담아 온 별(논문)들의 묶음. 논문은 **입장 경로(entry_via)·시각** 한 곳에만 별로 선다:
 * - seed → 초기 성도 한 덩어리.
 * - chat_capture → 그 논문의 **첫** 포착 행(되돌림 제외)의 topic + 그날(로컬 날짜). topic이 없으면 같은 날 topic 없는 포착끼리 한 세션,
 *   이름은 첫 이유 문장 앞 24자. 첫 포착 행이 없으면(원장이 끊김) 직접 추가로 떨어진다.
 * - recommend → 수집 행(action collected)의 묶음(batch). 행이 없으면 직접 추가로 떨어진다.
 * - dock_pdf·dock_arxiv(·경로 미상 null) → manual, gap_collect → gap — 같은 날 한 세션, 이름은 이유(why_note)가 있으면 그것.
 * 서재에서 내린 논문(map_status shelved — 포착 되돌림 포함)은 일지에 그리지 않는다(별도, 다시 본 별도 아니다).
 *
 * ── 다시 들어온 논문(사용자 질문 "이미 있는 논문을 다른 이유로 다시 넣으면?"에 대한 답 — 스펙 §3) ──
 * 서재에 이미 있는 논문을 다른 질문이 다시 가리키면 그것은 **새 별이 아니라 "다시 본 별"**이다. 논문은 처음 들어온 세션에만 별로 서고
 * (그래서 별 수 = 서재의 논문 수), 다시 가리킨 세션에는 revisits로 "이 질문도 그 별을 다시 봤다"를 남긴다. 재료는 둘 —
 * 포착 원장(paper_captures — 추가 전용이라 재포착도 행이 하나 더 는다)과 추천 수집 행(이미 있던 논문을 [+ 수집]하면 paper_id가 그 논문).
 * 되돌린 포착(undone_at)은 재료가 아니다. 시드 96편을 대화에서 다시 다룬 것도 같다(from = 초기 성도 세션).
 * 이유 문장은 원장에 전부 남아 논문 페이지 "왜" 칸에 이어진다(포착 규칙 — 여기서는 지우지도 합치지도 않는다).
 * 일지에서 재관측 수는 세션 간 실(kind revisit)이 된다 — 같은 별을 여러 질문이 다시 본다는 것은 그 별이 관심의 교차점이라는 뜻이라
 * 머리 수 줄에도 "다시 본 별 N"으로 센다. 재관측만 있고 새 별이 없는 질문도 세션으로 선다(papers 0 · revisits n).
 *
 * 실(Thread) 두 종류 — 둘 다 { from, to, kind, n }:
 * - cite: 나중 세션의 별이 앞 세션의 별을 인용한 확정 인용(citations auto·approved) 수. from = 앞 세션, to = 나중 세션.
 * - revisit: to 세션이 from 세션의 별을 다시 본 수(서로 다른 논문 수).
 * 미해결 포착(paper_id null·되돌림 아님)은 같은 topic·날짜 묶음의 세션에 unresolved로 붙고, 묶음이 없으면 "못 찾은 별" 세션 하나에 모인다.
 */
import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { citations, entityVisits, paperCaptures, paperNotes, papers, recommendationBatches, recommendations } from "@/db/schema";
import type { Db } from "@/db/client";
import { loadPaperAnchors, paperAnchorOf } from "@/anchors/load";
import { CONFIRMED_CITATION_STATUSES } from "@/citations/tier";
import { fmtDate, fmtYmd } from "@/app/format-time";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { cmpStr } from "@/lib/cmp";

export type SessionKind = "seed" | "chat" | "recommend" | "manual" | "gap";
export type JournalStar = { id: string; title: string; anchorId: string | null; hue: string; createdAt: Date; noteReady: boolean; visited: boolean };
/** 다시 본 별 — 다른 세션(fromSessionId)의 별을 이 세션의 재료가 다시 가리켰다. 표시용으로 그 별의 제목·앵커 색을 싣는다. */
export type Revisit = { paperId: string; fromSessionId: string; title: string; anchorId: string | null; hue: string; at: Date };
/** 추천 묶음 세션의 측정 한 줄(스펙 §D) — 묶음 크기(원장 행 수)와 그중 수집 수. 다른 종류는 null. */
export type BatchTally = { collected: number; size: number };
export type Session = {
  id: string; kind: SessionKind; label: string; why: string | null; at: Date; day: string;
  papers: JournalStar[]; revisits: Revisit[]; unresolved: number; batch: BatchTally | null;
};
export type ThreadKind = "cite" | "revisit";
export type Thread = { from: string; to: string; kind: ThreadKind; n: number };
export type JournalAnchor = { id: string; name: string; hue: string };
export type JournalTotals = { stars: number; revisitedStars: number; revisits: number; unresolved: number };
export type Journal = { sessions: Session[]; threads: Thread[]; anchors: JournalAnchor[]; totals: JournalTotals };

/** "못 찾은 별" 세션 id — 미해결 포착인데 같은 topic·날짜의 세션이 없을 때 모이는 곳(하나). */
export const UNFOUND_SESSION = "chat:unfound";

/** 이유 문장 앞 n자 — 세션 이름. 넘치면 말줄임. */
export function headOf(text: string, n = 24): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** 대화 세션 키 — 포착 행의 로컬 날짜 + topic(없으면 빈 칸 — 같은 날 topic 없는 포착끼리 한 세션). */
export function chatSessionKey(capturedAt: Date, topic: string | null): string {
  return `chat:${fmtYmd(capturedAt)}:${topic ?? ""}`;
}

export const recommendSessionKey = (batchId: string) => `recommend:${batchId}`;

type Draft = {
  id: string; kind: SessionKind; label: string | null; why: string | null; batchAt: Date | null;
  papers: JournalStar[]; revisits: Revisit[]; whyNotes: string[]; times: number[]; unresolvedRefs: Set<string>;
};

export async function loadJournal(db: Db): Promise<Journal> {
  const [paperRows, captureRows, recRows, noteRows, visitRows, citeRows, unresolvedRows, view] = await Promise.all([
    db.select({ id: papers.id, title: papers.title, entryVia: papers.entryVia, createdAt: papers.createdAt, whyNote: papers.whyNote })
      .from(papers).where(ne(papers.mapStatus, "shelved")),
    db.select({ paperId: paperCaptures.paperId, topic: paperCaptures.topic, why: paperCaptures.why, capturedAt: paperCaptures.capturedAt })
      .from(paperCaptures).where(and(isNotNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt))),
    db.select({ batchId: recommendations.batchId, action: recommendations.action, paperId: recommendations.paperId, actedAt: recommendations.actedAt, batchAt: recommendationBatches.createdAt })
      .from(recommendations).innerJoin(recommendationBatches, eq(recommendationBatches.id, recommendations.batchId)),
    db.select({ paperId: paperNotes.paperId }).from(paperNotes),
    db.select({ id: entityVisits.entityId }).from(entityVisits).where(eq(entityVisits.entityKind, "paper")),
    db.select({ citingId: citations.citingId, citedId: citations.citedId }).from(citations)
      .where(inArray(citations.status, CONFIRMED_CITATION_STATUSES)),
    db.select({ ref: paperCaptures.refRaw, topic: paperCaptures.topic, why: paperCaptures.why, capturedAt: paperCaptures.capturedAt })
      .from(paperCaptures).where(and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt))),
    loadPaperAnchors(db),
  ]);
  return buildJournal({ paperRows, captureRows, recRows, noteRows, visitRows, citeRows, unresolvedRows, view });
}

type Rows = {
  paperRows: { id: string; title: string | null; entryVia: string | null; createdAt: Date; whyNote: string | null }[];
  captureRows: { paperId: string | null; topic: string | null; why: string; capturedAt: Date }[];
  recRows: { batchId: string; action: string | null; paperId: string | null; actedAt: Date | null; batchAt: Date }[];
  noteRows: { paperId: string }[];
  visitRows: { id: string }[];
  citeRows: { citingId: string; citedId: string }[];
  unresolvedRows: { ref: string; topic: string | null; why: string; capturedAt: Date }[];
  view: Awaited<ReturnType<typeof loadPaperAnchors>>;
};

const byTime = <T>(at: (x: T) => Date) => (x: T, y: T) => at(x).getTime() - at(y).getTime();

function buildJournal(r: Rows): Journal {
  // 시간 순(같은 시각은 들어온 순 그대로 — Array.sort는 안정 정렬). "첫 포착"·"첫 수집"이 이 순서에 기댄다.
  const captures = [...r.captureRows].sort(byTime((c) => c.capturedAt));
  const collectedRows = r.recRows.filter((x) => x.action === "collected" && x.paperId != null)
    .sort(byTime((x) => x.actedAt ?? x.batchAt));
  const firstCapture = new Map<string, (typeof captures)[number]>();
  for (const c of captures) if (c.paperId && !firstCapture.has(c.paperId)) firstCapture.set(c.paperId, c);
  const firstCollect = new Map<string, (typeof collectedRows)[number]>();
  for (const x of collectedRows) if (!firstCollect.has(x.paperId!)) firstCollect.set(x.paperId!, x);
  const noted = new Set(r.noteRows.map((x) => x.paperId));
  const visited = new Set(r.visitRows.map((x) => x.id));

  const drafts = new Map<string, Draft>();
  const draft = (id: string, kind: SessionKind, init: Partial<Pick<Draft, "label" | "why" | "batchAt">> = {}): Draft => {
    let d = drafts.get(id);
    if (!d) {
      d = { id, kind, label: init.label ?? null, why: init.why ?? null, batchAt: init.batchAt ?? null, papers: [], revisits: [], whyNotes: [], times: [], unresolvedRefs: new Set() };
      drafts.set(id, d);
    }
    if (d.why == null && init.why) d.why = init.why;
    return d;
  };
  const recLabel = (batchAt: Date) => `추천 ${fmtDate(batchAt)} 묶음`;

  // ① 별 — 논문마다 입장 세션 한 곳.
  const sessionOf = new Map<string, string>();
  const starOf = new Map<string, JournalStar>();
  for (const p of r.paperRows) {
    const a = paperAnchorOf(r.view, p.id);
    const star: JournalStar = {
      id: p.id, title: p.title ?? "(제목 없음)", anchorId: a.anchorId, hue: a.hue, createdAt: p.createdAt,
      noteReady: noted.has(p.id), visited: visited.has(p.id),
    };
    const cap = p.entryVia === "chat_capture" ? firstCapture.get(p.id) : undefined;
    const rec = p.entryVia === "recommend" ? firstCollect.get(p.id) : undefined;
    let d: Draft;
    if (p.entryVia === "seed") d = draft("seed", "seed", { label: "초기 성도" });
    else if (cap) {
      d = draft(chatSessionKey(cap.capturedAt, cap.topic), "chat", { label: cap.topic, why: cap.why });
      star.createdAt = cap.capturedAt;
    } else if (rec) d = draft(recommendSessionKey(rec.batchId), "recommend", { label: recLabel(rec.batchAt), batchAt: rec.batchAt });
    else {
      const kind: SessionKind = p.entryVia === "gap_collect" ? "gap" : "manual";
      d = draft(`${kind}:${fmtYmd(p.createdAt)}`, kind);
    }
    if (p.whyNote) d.whyNotes.push(p.whyNote);
    d.papers.push(star);
    d.times.push(star.createdAt.getTime());
    sessionOf.set(p.id, d.id);
    starOf.set(p.id, star);
  }

  // ② 다시 본 별 — 포착 원장·추천 수집 행이 가리키는 논문이 다른 세션의 별이면. 같은 세션·같은 논문은 한 번만.
  const revisitSeen = new Set<string>();
  const addRevisit = (d: Draft, paperId: string, at: Date) => {
    const star = starOf.get(paperId);
    const from = sessionOf.get(paperId);
    if (!star || !from) return; // 내린 논문(shelved)·지워진 논문 — 별이 없으면 다시 볼 별도 없다
    d.times.push(at.getTime());
    if (from === d.id) return; // 자기 세션 안의 반복은 재관측이 아니다
    const k = `${d.id}\u0000${paperId}`;
    if (revisitSeen.has(k)) return;
    revisitSeen.add(k);
    d.revisits.push({ paperId, fromSessionId: from, title: star.title, anchorId: star.anchorId, hue: star.hue, at });
  };
  for (const c of captures) {
    if (!c.paperId || !starOf.has(c.paperId)) continue;
    const id = chatSessionKey(c.capturedAt, c.topic);
    if (sessionOf.get(c.paperId) === id) continue; // 이 세션의 별 자신(첫 포착 또는 같은 묶음의 반복)
    addRevisit(draft(id, "chat", { label: c.topic, why: c.why }), c.paperId, c.capturedAt);
  }
  for (const x of collectedRows) {
    if (!starOf.has(x.paperId!)) continue;
    const id = recommendSessionKey(x.batchId);
    if (sessionOf.get(x.paperId!) === id) continue;
    addRevisit(draft(id, "recommend", { label: recLabel(x.batchAt), batchAt: x.batchAt }), x.paperId!, x.actedAt ?? x.batchAt);
  }

  // ③ 아직 못 찾은 별 — 같은 topic·날짜 세션에 붙이고, 없으면 "못 찾은 별" 세션 하나.
  for (const u of [...r.unresolvedRows].sort(byTime((x) => x.capturedAt))) {
    const id = chatSessionKey(u.capturedAt, u.topic);
    const d = drafts.get(id) ?? draft(UNFOUND_SESSION, "chat", { label: "못 찾은 별" });
    d.unresolvedRefs.add(u.ref);
    d.times.push(u.capturedAt.getTime());
  }

  // ④ 추천 묶음 측정(스펙 §D) — 원장 행 수(묶음 크기)와 수집 수.
  const tally = new Map<string, BatchTally>();
  for (const x of r.recRows) {
    const t = tally.get(x.batchId) ?? { collected: 0, size: 0 };
    t.size++;
    if (x.action === "collected") t.collected++;
    tally.set(x.batchId, t);
  }

  // 대화 세션의 이유 = 그 묶음에서 **가장 이른** 포착 행의 이유(논문을 읽는 순서에 따라 바뀌지 않게). 미해결 행도 그 질문의 문장이다.
  const firstWhy = new Map<string, string>();
  for (const c of [...captures, ...r.unresolvedRows].sort(byTime((x) => x.capturedAt))) {
    const k = chatSessionKey(c.capturedAt, c.topic);
    if (!firstWhy.has(k)) firstWhy.set(k, c.why);
  }

  const sessions: Session[] = [...drafts.values()].map((d) => {
    d.papers.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || cmpStr(x.id, y.id));
    d.revisits.sort((x, y) => x.at.getTime() - y.at.getTime() || cmpStr(x.paperId, y.paperId));
    const at = new Date(Math.min(...d.times));
    let label = d.label;
    let why = d.kind === "chat" ? firstWhy.get(d.id) ?? d.why : d.why;
    if (label == null) {
      if (d.kind === "chat") label = headOf(why ?? "질문 미상");
      else {
        why = why ?? d.whyNotes[0] ?? null;
        label = why ? headOf(why) : d.kind === "gap" ? `빈틈 수집 ${fmtDate(at)}` : `직접 추가 ${fmtDate(at)}`;
      }
    }
    const batch = d.kind === "recommend" ? tally.get(d.id.slice("recommend:".length)) ?? null : null;
    return { id: d.id, kind: d.kind, label, why, at, day: fmtYmd(at), papers: d.papers, revisits: d.revisits, unresolved: d.unresolvedRefs.size, batch };
  }).sort((x, y) => x.at.getTime() - y.at.getTime() || cmpStr(x.id, y.id));

  // 실 — cite(나중 세션의 별이 앞 세션의 별을 인용: "이 질문은 저 질문에서 자랐다") · revisit(세션당 from별 재관측 수).
  const order = new Map(sessions.map((s, i) => [s.id, i]));
  const count = new Map<string, number>();
  const bump = (from: string, to: string, kind: ThreadKind) => {
    const k = `${kind}\u0000${from}\u0000${to}`;
    count.set(k, (count.get(k) ?? 0) + 1);
  };
  for (const c of r.citeRows) {
    const to = sessionOf.get(c.citingId), from = sessionOf.get(c.citedId);
    if (!to || !from || to === from) continue;
    if (order.get(to)! <= order.get(from)!) continue;
    bump(from, to, "cite");
  }
  for (const s of sessions) for (const v of s.revisits) bump(v.fromSessionId, s.id, "revisit");
  const threads: Thread[] = [...count].map(([k, n]) => {
    const [kind, from, to] = k.split("\u0000");
    return { from, to, kind: kind as ThreadKind, n };
  }).sort((x, y) => y.n - x.n || cmpStr(x.kind, y.kind) || cmpStr(x.from, y.from) || cmpStr(x.to, y.to));

  const anchors: JournalAnchor[] = [
    ...[...r.view.anchors].sort((x, y) => x.position - y.position).map((a) => ({ id: a.id, name: a.name, hue: a.hue })),
    { id: RESIDUAL_ANCHOR.key, name: RESIDUAL_ANCHOR.name, hue: RESIDUAL_ANCHOR.hue },
  ];
  const revisitCount = sessions.reduce((n, s) => n + s.revisits.length, 0);
  const totals: JournalTotals = {
    stars: sessions.reduce((n, s) => n + s.papers.length, 0),
    revisitedStars: new Set(sessions.flatMap((s) => s.revisits.map((v) => v.paperId))).size,
    revisits: revisitCount,
    unresolved: sessions.reduce((n, s) => n + s.unresolved, 0),
  };
  return { sessions, threads, anchors, totals };
}
