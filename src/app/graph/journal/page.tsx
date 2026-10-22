import { db } from "@/db/client";
import { loadJournal } from "@/journal/sessions";
import { backTarget } from "@/app/nav-back";
import JournalView from "./journal-view";

export const dynamic = "force-dynamic";

// 관측 일지(2026-10-21 스펙 docs/superpowers/specs/2026-10-21-journal-design.md) — 서재가 언제·어떤 질문으로 자랐나.
// /graph 컨트롤 창 "내 시간" 그룹의 `일지 →`·노드 카드 입장 줄(?from=/graph…, 2026-10-23 일지 2묶음)과 ⌘K로 온다. 서버 렌더만 — 라벨 클릭은 ?open=sN#sN로 그 행의 <details>를 연다.
export default async function JournalPage(props: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await props.searchParams;
  const open = typeof sp.open === "string" && /^s\d+$/.test(sp.open) ? sp.open : null;
  const back = backTarget(sp.from, "/graph");
  const journal = await loadJournal(db);
  return <JournalView journal={journal} open={open} back={back} />;
}
