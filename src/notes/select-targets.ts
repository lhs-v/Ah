// 생성 대상 선정(H-1 §3) — "노트 없는(또는 무효화된) ready 논문"이 곧 큐: 무저장 파생(가드레일 ④).
// 우선순위: pinned(주력 — §4-1) → 최신 추가순. 프롬프트 버전 불일치도 무효화로 친다(§7).
//
// Pass A/B로 대상이 갈린다(비용이 다르기 때문 — prompts.ts의 버전 분리 주석 참조):
//   A 대상 = 노트 없음 | sourceHash 불일치(원문 변경) | promptVersion 불일치  → 본문 전량 재투입(비쌈)
//   B 대상 = 노트 있음 & passBVersion 불일치(null 포함)                      → 저장된 노트만 재투입(쌈)
// 후보 질의·pinned 우선·limit은 두 경로가 공유한다(술어만 갈린다 — 정렬 규칙이 두 벌이 되면 드리프트).
// 러너는 이 둘을 직접 부르지 않고 selectTargetsForMode(파일 끝)를 부른다 — 회차 예산과 겹침 제외가 거기 산다.
//
// 형제: 개념·분야 보강(Pass D) 쪽 대상 선정은 classify/enrich-targets.ts다. **"limit은 그 회차에
// 손대는 총수"**라는 예산 규칙을 두 파일이 각자 갖고 있다(단위가 논문 vs 개념·분야라 합칠 수 없다) —
// 한쪽을 바꿀 땐 다른 쪽도 같이 볼 것. 조용히 갈리면 회당 `claude -p` 호출 수 예측이 깨진다.
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { papers, paperNotes } from "@/db/schema";
import type { Db } from "@/db/client";
import { sourceHashOf } from "./ingest-note";
import type { PassMode } from "./pass-mode";
import { PASS_A_VERSION, PASS_B_VERSION } from "./prompts";

export type NoteTarget = { id: string; title: string };

type CandidateRow = {
  id: string; title: string | null; fullText: string | null; queueState: string | null;
  noteId: string | null; noteHash: string | null; notePv: string | null; passBVersion: string | null;
};

/** 후보 질의 — 노트 대상이 될 수 있는 논문 전량(ready·active·본문 있음) + 노트 상태 좌조인. */
async function candidates(db: Db): Promise<CandidateRow[]> {
  return db
    .select({
      id: papers.id, title: papers.title, fullText: papers.fullText, queueState: papers.queueState,
      createdAt: papers.createdAt, noteId: paperNotes.paperId, noteHash: paperNotes.sourceHash,
      notePv: paperNotes.promptVersion, passBVersion: paperNotes.passBVersion,
    })
    .from(papers)
    .leftJoin(paperNotes, eq(paperNotes.paperId, papers.id))
    .where(and(eq(papers.status, "ready"), eq(papers.mapStatus, "active"), isNotNull(papers.fullText)))
    .orderBy(desc(papers.createdAt));
}

/** 공통 순위·절단 — pinned 우선, 그룹 내부는 createdAt desc 유지(JS sort는 stable). */
function rank(rows: CandidateRow[], limit: number): NoteTarget[] {
  return rows
    .sort((a, b) => (a.queueState === "pinned" ? 0 : 1) - (b.queueState === "pinned" ? 0 : 1))
    .slice(0, limit)
    .map((r) => ({ id: r.id, title: r.title ?? "(무제)" }));
}

/** Pass A(본문 → 노트) 대상. 기존 selectNoteTargets의 규칙 그대로 — 노트 없음·원문 변경·A 버전 불일치. */
export async function selectPassATargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(
    rows.filter((r) => r.noteId == null || r.noteHash !== sourceHashOf(r.fullText) || r.notePv !== PASS_A_VERSION),
    limit,
  );
}

/** Pass B(노트 → 분류 제안) 대상. 노트가 있어야 하고(입력이 그 노트다), 그 노트를 현행 B가 아직 처리하지
 *  않았을 때만. passBVersion=null(신규 노트·A 재실행으로 무효화)도 `!==`로 자연히 잡힌다. */
export async function selectPassBTargets(db: Db, limit: number): Promise<NoteTarget[]> {
  const rows = await candidates(db);
  return rank(rows.filter((r) => r.noteId != null && r.passBVersion !== PASS_B_VERSION), limit);
}

/** 한 회차가 실제로 손댈 대상 — 러너의 두 루프(A 큐 = A→B, B 큐 = B만)에 그대로 먹인다. */
export type ModeTargets = { aTargets: NoteTarget[]; bTargets: NoteTarget[] };

/**
 * 실행 모드별 대상 선정 — 예산 규칙과 겹침 제외를 여기 한 곳에 모은다(러너에 분기를 흩뿌리지 않는다).
 *   a = A 큐만 · b = B 큐만 · both(기본·예약 러너) = **두 큐 모두**, A 먼저.
 *
 * 예산: limit은 "그 회차에 손대는 논문 총수"다. A를 먼저 채우고 **남은 만큼만** B를 가져온다
 *   (A가 limit을 다 쓰면 B는 0편). 큐마다 limit을 따로 적용하면 한 회차의 `claude -p` 호출 수가
 *   예고 없이 늘어 구독 예측이 깨진다 — A는 논문당 2회(A+B), B는 1회. 사용자의 심상은 "회당 N편".
 *
 * 겹침: 두 큐는 대체로 배타적이지만 PASS_A_VERSION과 PASS_B_VERSION이 동시에 오르면 같은 논문이
 *   양쪽에 뜬다. A 루프가 이미 그 논문의 A→B를 돌므로 B 큐에서는 뺀다(같은 회차 중복 실행 방지).
 *
 * B를 `remaining`이 아니라 `limit`으로 길어오는 이유: 제외 대상은 A 대상뿐이라 상위 `limit`에서
 *   최대 `aTargets.length`편만 빠진다 → 남는 편수 ≥ limit - aTargets.length = remaining. 즉 `limit`이면
 *   항상 충분하고, `remaining`으로 길어오면 겹친 만큼 자리가 빈 채로 회차가 끝난다.
 */
export async function selectTargetsForMode(db: Db, mode: PassMode, limit: number): Promise<ModeTargets> {
  if (mode === "a") return { aTargets: await selectPassATargets(db, limit), bTargets: [] };
  if (mode === "b") return { aTargets: [], bTargets: await selectPassBTargets(db, limit) };

  const aTargets = await selectPassATargets(db, limit);
  const remaining = limit - aTargets.length;
  if (remaining <= 0) return { aTargets, bTargets: [] };
  const aIds = new Set(aTargets.map((t) => t.id));
  const bTargets = (await selectPassBTargets(db, limit)).filter((t) => !aIds.has(t.id)).slice(0, remaining);
  return { aTargets, bTargets };
}
