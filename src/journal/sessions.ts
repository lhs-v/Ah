/**
 * 관측 일지(2026-10-21 "관측 일지" 스펙 — docs/superpowers/specs/2026-10-21-journal-design.md) — 서재가 "언제·어떤 질문으로"
 * 자랐나를 **관측 세션** 단위로 파생한다. 새 표 없음 — 읽을 때 계산(papers·paper_captures·recommendations(·batches)·anchors·
 * citations·paper_notes·entity_visits). 화면은 /graph/journal(서버 렌더만).
 *
 * 세션 = 하나의 질문(또는 행동)이 망원경을 돌려 담아 온 별(논문)들의 묶음. 논문은 **입장 경로(entry_via)·시각** 한 곳에만 별로 선다:
 * - seed → 초기 성도 한 덩어리.
 * - chat_capture → 그 논문의 **첫** 포착 행(되돌림 제외)이 속한 **대화 세션**. 첫 포착 행이 없으면(원장이 끊김) 직접 추가로 떨어진다.
 *   대화 세션 경계는 **서버가 관측할 수 있는 것(surface + 시간 간격)**으로만 정한다(2026-10-23 사용자 결정): 포착 행(해결·미해결 모두,
 *   되돌림 제외)을 surface별(없으면 none)로 시각 순에 놓고, 앞 행과 SESSION_GAP_MS(30분) 넘게 떨어지면 새 세션 — 키
 *   `chat:<surface>:<첫 행 captured_at ISO>`. topic은 키에 쓰지 않는다(모델이 호출마다 topic을 조금씩 달리 적어 한 대화가 13분 사이
 *   세션 5행이 됐다 — 10-22 실측). 프로젝트로도 가르지 않는다(질문은 Code·모바일 앱·다른 모델에서도 MCP로 온다).
 *   이름은 세션 안 첫 topic(없으면 첫 이유 문장 앞 24자), 이유는 첫 행의 이유. 자정을 넘긴 대화도 간격만 보므로 한 세션이다.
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
 * 미해결 포착(paper_id null·되돌림 아님)은 그 행이 속한 대화 세션에 unresolved(서로 다른 ref 수)로 붙는다 — 모든 포착 행이 어떤
 * 세션에든 속하므로 따로 모이는 "못 찾은 별" 세션은 없다. 그중 서재 밖 논문(S2가 알아봤는데 arXiv 판이 없다 — s2_record, 2026-11-24 포착 스펙
 * §9)은 못 찾은 것이 아니라 서재에 들이지 않는 논문이라 outside로 따로 센다(S2 논문 단위 — DOI ref와 제목 ref가 같은 논문이면 하나, 인박스 회색
 * 목록과 같은 열쇠 capture/ledger outsideKeyOf).
 */
import { and, eq, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { citations, entityVisits, paperCaptures, paperNotes, papers, recommendationBatches, recommendations } from "@/db/schema";
import type { Db } from "@/db/client";
import { outsideKeyOf } from "@/capture/ledger";
import type { CaptureS2Record } from "@/capture/vocab";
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
  /** 대화 세션의 서로 다른 topic(들어온 순, 최대 CHAT_TOPICS_MAX) — 라벨 title용. 다른 종류는 []. */
  topics: string[];
  papers: JournalStar[]; revisits: Revisit[];
  /** 아직 못 찾은 별 — 포착했지만 arXiv ID를 얻지 못한 서로 다른 ref 수(서재 밖 논문 제외). */
  unresolved: number;
  /** 서재 밖 논문 — 포착했지만 arXiv에 없는 논문(S2 확인)의 서로 다른 논문 수. 서재에 들이지 않는다(대화 기록만). */
  outside: number;
  batch: BatchTally | null;
};
export type ThreadKind = "cite" | "revisit";
export type Thread = { from: string; to: string; kind: ThreadKind; n: number };
export type JournalAnchor = { id: string; name: string; hue: string };
export type JournalTotals = { stars: number; revisitedStars: number; revisits: number; unresolved: number; outside: number };
export type Journal = { sessions: Session[]; threads: Thread[]; anchors: JournalAnchor[]; totals: JournalTotals };

/** 대화 세션 경계 — 같은 surface의 앞 포착 행과 이보다 더 떨어지면 새 세션(머리 주석, 2026-10-23). */
export const SESSION_GAP_MS = 30 * 60_000;
/** 대화 세션 라벨 title에 싣는 서로 다른 topic 수 상한. */
export const CHAT_TOPICS_MAX = 5;

/** 이유 문장 앞 n자 — 세션 이름. 넘치면 말줄임. */
export function headOf(text: string, n = 24): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

/** 대화 세션 키 — surface(없으면 none) + 세션 첫 행의 captured_at(ISO). topic은 쓰지 않는다. */
export function chatSessionKey(surface: string | null, firstAt: Date): string {
  return `chat:${surface ?? "none"}:${firstAt.toISOString()}`;
}

type ChatRow = { surface: string | null; topic: string | null; why: string; capturedAt: Date };
type ChatMeta = { label: string; why: string; topics: string[] };

/**
 * 포착 행(해결·미해결, 되돌림 제외) → 대화 세션. 입력은 **시각 순**(같은 시각은 들어온 순). surface별로 앞 행과 SESSION_GAP_MS 넘게
 * 떨어지면 새 세션. 돌려주는 것: 행 객체 → 세션 id, 세션 id → 이름(첫 topic, 없으면 첫 이유 앞 24자)·이유(첫 행)·서로 다른 topic.
 */
export function chatSessions<T extends ChatRow>(rows: readonly T[]): { sessionOf: Map<T, string>; meta: Map<string, ChatMeta> } {
  const sessionOf = new Map<T, string>();
  const meta = new Map<string, ChatMeta>();
  const open = new Map<string, { id: string; at: number }>(); // surface → 이어지는 중인 세션과 그 마지막 행 시각
  for (const c of rows) {
    const lane = c.surface ?? "none";
    const t = c.capturedAt.getTime();
    const cur = open.get(lane);
    let id: string;
    if (cur && t - cur.at <= SESSION_GAP_MS) id = cur.id;
    else {
      id = chatSessionKey(c.surface, c.capturedAt);
      meta.set(id, { label: "", why: c.why, topics: [] });
    }
    open.set(lane, { id, at: t });
    const m = meta.get(id)!;
    const topic = c.topic?.trim() || null;
    if (topic && !m.topics.includes(topic) && m.topics.length < CHAT_TOPICS_MAX) m.topics.push(topic);
    sessionOf.set(c, id);
  }
  for (const m of meta.values()) m.label = m.topics[0] ?? headOf(m.why);
  return { sessionOf, meta };
}

export const recommendSessionKey = (batchId: string) => `recommend:${batchId}`;

type Draft = {
  id: string; kind: SessionKind; label: string | null; why: string | null; batchAt: Date | null;
  papers: JournalStar[]; revisits: Revisit[]; whyNotes: string[]; times: number[]; unresolvedRefs: Set<string>; outsideRefs: Set<string>;
};

export async function loadJournal(db: Db): Promise<Journal> {
  const [paperRows, captureRows, recRows, noteRows, visitRows, citeRows, unresolvedRows, view] = await Promise.all([
    db.select({ id: papers.id, title: papers.title, entryVia: papers.entryVia, createdAt: papers.createdAt, whyNote: papers.whyNote })
      .from(papers).where(ne(papers.mapStatus, "shelved")),
    db.select({ paperId: paperCaptures.paperId, surface: paperCaptures.surface, topic: paperCaptures.topic, why: paperCaptures.why, capturedAt: paperCaptures.capturedAt })
      .from(paperCaptures).where(and(isNotNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt))),
    db.select({ batchId: recommendations.batchId, action: recommendations.action, paperId: recommendations.paperId, actedAt: recommendations.actedAt, batchAt: recommendationBatches.createdAt })
      .from(recommendations).innerJoin(recommendationBatches, eq(recommendationBatches.id, recommendations.batchId)),
    db.select({ paperId: paperNotes.paperId }).from(paperNotes),
    db.select({ id: entityVisits.entityId }).from(entityVisits).where(eq(entityVisits.entityKind, "paper")),
    db.select({ citingId: citations.citingId, citedId: citations.citedId }).from(citations)
      .where(inArray(citations.status, CONFIRMED_CITATION_STATUSES)),
    db.select({
      ref: paperCaptures.refRaw, surface: paperCaptures.surface, topic: paperCaptures.topic, why: paperCaptures.why, capturedAt: paperCaptures.capturedAt,
      s2Record: paperCaptures.s2Record,
    }).from(paperCaptures).where(and(isNull(paperCaptures.paperId), isNull(paperCaptures.undoneAt))),
    loadPaperAnchors(db),
  ]);
  return buildJournal({ paperRows, captureRows, recRows, noteRows, visitRows, citeRows, unresolvedRows, view });
}

type Rows = {
  paperRows: { id: string; title: string | null; entryVia: string | null; createdAt: Date; whyNote: string | null }[];
  captureRows: { paperId: string | null; surface: string | null; topic: string | null; why: string; capturedAt: Date }[];
  recRows: { batchId: string; action: string | null; paperId: string | null; actedAt: Date | null; batchAt: Date }[];
  noteRows: { paperId: string }[];
  visitRows: { id: string }[];
  citeRows: { citingId: string; citedId: string }[];
  /** s2Record 있음 = 서재 밖 논문(S2 논문 단위로 센다 — 인박스 회색 목록과 같은 열쇠 outsideKeyOf) · 없으면 못 찾은 별(ref 단위). */
  unresolvedRows: { ref: string; surface: string | null; topic: string | null; why: string; capturedAt: Date; s2Record?: CaptureS2Record | null }[];
  view: Awaited<ReturnType<typeof loadPaperAnchors>>;
};

const byTime = <T>(at: (x: T) => Date) => (x: T, y: T) => at(x).getTime() - at(y).getTime();

function buildJournal(r: Rows): Journal {
  // 시간 순(같은 시각은 들어온 순 그대로 — Array.sort는 안정 정렬). "첫 포착"·"첫 수집"이 이 순서에 기댄다.
  const captures = [...r.captureRows].sort(byTime((c) => c.capturedAt));
  const unresolvedRows = [...r.unresolvedRows].sort(byTime((x) => x.capturedAt));
  // 대화 세션 — 해결·미해결 포착 행을 한 줄로 놓고 surface별 시간 간격으로 자른다(머리 주석).
  const chat = chatSessions<(typeof captures)[number] | (typeof unresolvedRows)[number]>(
    [...captures, ...unresolvedRows].sort(byTime((x) => x.capturedAt)),
  );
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
      d = {
        id, kind, label: init.label ?? null, why: init.why ?? null, batchAt: init.batchAt ?? null, papers: [], revisits: [], whyNotes: [], times: [],
        unresolvedRefs: new Set(), outsideRefs: new Set(),
      };
      drafts.set(id, d);
    }
    if (d.why == null && init.why) d.why = init.why;
    return d;
  };
  const recLabel = (batchAt: Date) => `추천 ${fmtDate(batchAt)} 묶음`;
  const chatDraft = (id: string): Draft => {
    const m = chat.meta.get(id)!;
    return draft(id, "chat", { label: m.label, why: m.why });
  };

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
      d = chatDraft(chat.sessionOf.get(cap)!);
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
    const id = chat.sessionOf.get(c)!;
    if (sessionOf.get(c.paperId) === id) continue; // 이 세션의 별 자신(첫 포착 또는 같은 대화 안의 반복 — topic이 달라도)
    addRevisit(chatDraft(id), c.paperId, c.capturedAt);
  }
  for (const x of collectedRows) {
    if (!starOf.has(x.paperId!)) continue;
    const id = recommendSessionKey(x.batchId);
    if (sessionOf.get(x.paperId!) === id) continue;
    addRevisit(draft(id, "recommend", { label: recLabel(x.batchAt), batchAt: x.batchAt }), x.paperId!, x.actedAt ?? x.batchAt);
  }

  // ③ 아직 못 찾은 별(ref 단위 — trim) · 서재 밖 논문(S2 논문 단위) — 그 행이 속한 대화 세션에 붙인다(별이 없는 대화면 그 세션이 미해결만으로 선다).
  for (const u of unresolvedRows) {
    const d = chatDraft(chat.sessionOf.get(u)!);
    if (u.s2Record) d.outsideRefs.add(outsideKeyOf(u.s2Record, u.ref));
    else d.unresolvedRefs.add(u.ref.trim());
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

  // 대화 세션의 이름·이유는 chatSessions가 정했다(이유 = 세션에서 **가장 이른** 포착 행의 이유 — 미해결 행도 그 질문의 문장이다).
  const sessions: Session[] = [...drafts.values()].map((d) => {
    d.papers.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime() || cmpStr(x.id, y.id));
    d.revisits.sort((x, y) => x.at.getTime() - y.at.getTime() || cmpStr(x.paperId, y.paperId));
    const at = new Date(Math.min(...d.times));
    let label = d.label;
    let why = d.why;
    if (label == null) {
      why = why ?? d.whyNotes[0] ?? null;
      label = why ? headOf(why) : d.kind === "gap" ? `빈틈 수집 ${fmtDate(at)}` : `직접 추가 ${fmtDate(at)}`;
    }
    const topics = d.kind === "chat" ? chat.meta.get(d.id)?.topics ?? [] : [];
    const batch = d.kind === "recommend" ? tally.get(d.id.slice("recommend:".length)) ?? null : null;
    return {
      id: d.id, kind: d.kind, label, why, at, day: fmtYmd(at), topics, papers: d.papers, revisits: d.revisits,
      unresolved: d.unresolvedRefs.size, outside: d.outsideRefs.size, batch,
    };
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
    outside: sessions.reduce((n, s) => n + s.outside, 0),
  };
  return { sessions, threads, anchors, totals };
}
