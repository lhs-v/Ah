/**
 * 지도 안의 "내 시간" 렌즈(일지 2묶음, 2026-10-23 — 일지 스펙 §10). 지도의 모드(계보·군집·개념·출처)는 같은 별 위에 **관계**를 바꿔 보는
 * 렌즈이고, 관측 일지는 그 별들이 **언제·어떤 질문으로** 들어왔나라는 다른 축이다. 서버(page.tsx)가 loadJournal → toLens로 줄여
 * 지도 클라에 싣고, 컨트롤 창 "내 시간" 슬라이더·리플레이·노드 카드 입장 줄이 이것만 읽는다.
 *
 * 순수 모듈 — DB import 없음, `"use client"` 없음. sessions.ts(DB를 import한다)에서는 **타입만** 가져온다.
 * 세션 id는 일지 두루마리의 자리(slot, `s<at 오름차순 인덱스>`)와 같다 — `/graph?session=sN` ↔ `/graph/journal?open=sN#sN`이 같은 세션을 가리킨다.
 */
import type { Journal, SessionKind } from "@/journal/sessions";
import { withFrom } from "@/app/nav-back";

export const JOURNAL_PATH = "/graph/journal";

/** 세션 자리(at 오름차순 인덱스) — URL·<details> id. 원래 세션 id는 날짜·surface가 섞여 있어 주소에 그대로 쓰지 않는다. */
export const slotOf = (i: number) => `s${i}`;
/** 주소의 세션 자리 값 검사(`?session=`·`?open=`). */
export const isSlot = (v: unknown): v is string => typeof v === "string" && /^s\d+$/.test(v);

export type LensSession = {
  id: string; kind: SessionKind; label: string; day: string; atMs: number;
  /** 왜(일지 행의 이유 문장) — 관측 기록 한 줄의 둘째 줄(지도 UX §1). 없으면 null. */
  why: string | null;
  /** 이 세션에 별로 선 논문(들어온 순). */
  paperIds: string[];
  /** 이 세션이 다시 본 별(다른 세션의 논문). */
  revisitIds: string[];
  unresolved: number;
};
export type JournalLens = {
  sessions: LensSession[] /* at 오름차순 */;
  /** 내 하늘(지도 UX §4.2) — 열어 본(visited) 별 id(하이라이트는 노드 highlightCount로 따로). 없으면 생략(빈 렌즈). */
  touched?: string[];
};

/** Session → LensSession(Date → ms, 별·다시 본 별은 id만). 순서는 loadJournal 그대로(at 오름차순) — 자리 id가 일지와 같다. */
export function toLens(j: Journal): JournalLens {
  return {
    sessions: j.sessions.map((s, i) => ({
      id: slotOf(i), kind: s.kind, label: s.label, day: s.day, atMs: s.at.getTime(), why: s.why,
      paperIds: s.papers.map((p) => p.id), revisitIds: s.revisits.map((v) => v.paperId), unresolved: s.unresolved,
    })),
    // noteReady는 싣지 않는다 — 실DB 214편 전부 노트가 있어(10-23 실측) 구분력이 0이다(모든 별이 "내 하늘"이 된다). 열어 본 별만.
    touched: j.sessions.flatMap((s) => s.papers.filter((p) => p.visited).map((p) => p.id)),
  };
}

/** paperId → 그 별이 선 세션 id. */
export function sessionOfPaper(lens: JournalLens): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of lens.sessions) for (const id of s.paperIds) m.set(id, s.id);
  return m;
}

/** paperId → 그 별을 다시 본 세션 id들(at 오름차순). */
export function revisitsOfPaper(lens: JournalLens): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const s of lens.sessions) for (const id of s.revisitIds) m.set(id, [...(m.get(id) ?? []), s.id]);
  return m;
}

/** 세션 id → 인덱스. -1 = 선택 없음(null·모르는 id). */
export function sessionIndex(lens: JournalLens, sessionId: string | null): number {
  if (sessionId == null) return -1;
  return lens.sessions.findIndex((s) => s.id === sessionId);
}

/** 그 세션보다 **늦게**(at이 더 큰) 들어온 별들의 id — 관측 시점을 그 세션에 두면 아직 없던 별. 선택 세션 자신과 같은 시각의 다른
 *  세션 별은 보인다. null·모르는 id → 빈 집합. */
export function hiddenAfter(lens: JournalLens, sessionId: string | null): Set<string> {
  const i = sessionIndex(lens, sessionId);
  if (i < 0) return new Set();
  const at = lens.sessions[i].atMs;
  return new Set(lens.sessions.filter((s) => s.atMs > at).flatMap((s) => s.paperIds));
}

/** "내 시간" 리플레이 순서 — 세션 at 순 → 세션 안 별이 들어온 순(paperIds가 이미 그 순서). */
export function lensOrder(lens: JournalLens): string[] {
  return lens.sessions.flatMap((s) => s.paperIds);
}

/** 일지 두루마리 주소 — 세션이 있으면 그 행을 펼치고 그 자리로(`?open=sN#sN`), from은 지도 복귀처(nav-back 규약). */
export function journalHref(sessionId: string | null, from: string): string {
  return withFrom(sessionId ? `${JOURNAL_PATH}?open=${sessionId}#${sessionId}` : JOURNAL_PATH, from);
}
