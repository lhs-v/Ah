/**
 * 인박스 기계 차례(LLM 검증 잡이 볼 차례인 대기) — 수·목록·잡 상태 한 벌. 서버 전용.
 *
 * 사람 대기 수(counts.ts)와 겹치지 않는다: 잡이 꺼져 있으면 기계 차례는 0이고 그 대기는 전부 사람 차례다.
 *   citation  citations/awaiting citationAwaitingLlm — 검증기 선별(verify/citation/select)과 같은 술어
 *   venue     loadVenueGap().llmTurn — 검증기 선별과 같은 집합(출처 미연결 후보 + 출처가 없는 논문 + 출처는 있는데 실린 해가 없는 논문)
 * 레일(흐름 줄의 "LLM n")·무대 아래 상태 줄·`?scope=turn` 읽기 전용 목록이 이것만 읽는다.
 */
import { cache } from "react";
import { asc, count, inArray } from "drizzle-orm";
import { citationAwaitingLlm, loadCitationJobOn } from "@/citations/awaiting";
import type { Db } from "@/db/client";
import { citations, papers } from "@/db/schema";
import type { JobId } from "@/jobs/ids";
import { loadJobTurn } from "@/jobs/view";
import { cmpStr } from "@/lib/cmp";
import { loadVenueGap } from "@/ops/venue-confirm";
import { venueTextOf } from "@/ops/venue-awaiting";
import type { LlmTurnState } from "./llm-turn-text";
import { inboxHref } from "./streams";

export type LlmTurnStream = "citation" | "venue";
export const LLM_TURN_STREAMS: readonly LlmTurnStream[] = ["citation", "venue"];
export const LLM_TURN_JOB: Record<LlmTurnStream, JobId> = { citation: "verify.citation", venue: "verify.venue" };
export const LLM_TURN_UNIT: Record<LlmTurnStream, string> = { citation: "쌍", venue: "편" };

/** 읽기 전용 목록의 ?scope= 값과 주소(판단 대기가 아니다 — 무엇이 LLM을 기다리는지만 보여 준다). */
export const LLM_TURN_SCOPE = "turn";
export function llmTurnListHref(stream: LlmTurnStream): string {
  return `${inboxHref(stream)}&scope=${LLM_TURN_SCOPE}`;
}

/** 흐름별 기계 차례 수 — 레일과 상태 줄이 같은 값을 읽게 요청당 1회. */
export const loadInboxLlmTurn = cache(async function loadInboxLlmTurn(db: Db): Promise<Record<LlmTurnStream, number>> {
  const [[citation], gap] = await Promise.all([
    loadCitationJobOn(db).then((on) => db.select({ n: count() }).from(citations).where(citationAwaitingLlm(on))),
    loadVenueGap(db),
  ]);
  return { citation: Number(citation?.n ?? 0), venue: gap.jobOn ? gap.llmTurn.length : 0 };
});

/** 그 흐름을 맡은 잡의 지금 상태(잡 표의 그 행 + 데몬 칸) — 상태 줄 문구(llm-turn-text)의 재료. */
export async function loadLlmTurnState(db: Db, stream: LlmTurnStream, now: Date = new Date()): Promise<LlmTurnState> {
  return loadJobTurn(db, LLM_TURN_JOB[stream], now);
}

/** 목록 한 줄 — title은 논문 제목(링크 대상 paperId), note는 무엇을 확인하려는지 한 마디. */
export type LlmTurnRow = { key: string; paperId: string; title: string; note: string };

/** 기계 차례 목록(읽기 전용) — 인용은 인용한 논문 → 서재 논문, 출처는 논문과 원문 출처 표기. 수는 loadInboxLlmTurn과 같다. */
export async function loadLlmTurnList(db: Db, stream: LlmTurnStream): Promise<LlmTurnRow[]> {
  if (stream === "venue") {
    const gap = await loadVenueGap(db);
    if (!gap.jobOn) return [];
    return gap.llmTurn.map(({ section, row }) => ({
      key: row.id, paperId: row.id, title: row.title ?? "(제목 없음)",
      note: section === "unlinked" ? `원문 출처 "${venueTextOf(row.venue)}" — 정본 출처에 연결할지 확인`
        : section === "yearless" ? `출처 ${row.linked?.shortName ?? "?"} — 실린 해를 확인`
        : "출처 없음 — 게재된 곳이 있는지 확인",
    }));
  }
  const on = await loadCitationJobOn(db);
  const rows = await db
    .select({ citingId: citations.citingId, citedId: citations.citedId })
    .from(citations).where(citationAwaitingLlm(on))
    .orderBy(asc(citations.citingId), asc(citations.citedId));
  if (rows.length === 0) return [];
  const ids = [...new Set(rows.flatMap((r) => [r.citingId, r.citedId]))];
  const titles = await db.select({ id: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, ids));
  const titleOf = new Map(titles.map((p) => [p.id, p.title ?? "(제목 없음)"]));
  return rows
    .map((r) => ({
      key: `${r.citingId}|${r.citedId}`, paperId: r.citingId, title: titleOf.get(r.citingId) ?? "(제목 없음)",
      note: `참고문헌이 서재의 "${titleOf.get(r.citedId) ?? "(제목 없음)"}"인지 확인`,
    }))
    .sort((a, b) => cmpStr(a.title, b.title) || cmpStr(a.key, b.key));
}
