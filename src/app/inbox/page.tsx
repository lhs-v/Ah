import { db } from "@/db/client";
import { loadJourneyQueue } from "@/journey/queue";
import { loadJourneyCardData } from "@/journey/card-data";
import { resolveJourneyView, focusedPaperId } from "./journey-view";
import JourneyQueueClient from "./journey-queue-client";

// /inbox = 여정 큐(스펙 §6.1) — "카드 종류별 목록"이 아니라 "아직 안 끝난 논문 목록"(D1).
// 서버는 목록 1방 + **카드 1편분**만 읽는다(펼친 행 또는 한 편 모드의 그 논문 — journey-view.ts).
export const dynamic = "force-dynamic";

export default async function InboxPage(props: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const searchParams = props.searchParams ? await props.searchParams : {};
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  const queue = await loadJourneyQueue(db);
  const view = resolveJourneyView(
    { paper: one(searchParams.paper), mode: one(searchParams.mode), expand: one(searchParams.expand) },
    queue.items,
  );
  const targetId = focusedPaperId(view);
  const card = targetId ? await loadJourneyCardData(db, targetId) : null;
  return <JourneyQueueClient view={view} queue={queue} card={card} />;
}
