// /inbox 화면 모드(스펙 §6.1 · D-T4-4) — 순수 판정. 서버 page와 렌더 테스트가 같은 규칙을 쓴다.
//   ?paper=<id>  → 그 논문 한 편 모드(**기존 링크 계약** — insights/paper-next-action.ts가 만든다)
//   ?mode=focus  → 큐 첫 항목부터 한 편 모드([차례로 처리])
//   ?expand=<id> → 목록 안 인라인 펼침(신설)
//   없음         → 목록 + 첫 항목 펼침
// 어느 모드든 카드 데이터는 **한 편분만** 필요하다(loadJourneyCardData 1회) — 목록 N편 전량 로드 금지.
import type { JourneyQueueItem } from "@/journey/queue";

export type JourneyView =
  | { mode: "list"; expandedPaperId: string | null }
  | { mode: "focus"; paperId: string; index: number };

export function resolveJourneyView(
  params: { paper?: string | null; mode?: string | null; expand?: string | null },
  items: Pick<JourneyQueueItem, "paperId">[],
): JourneyView {
  const indexOf = (id: string) => items.findIndex((i) => i.paperId === id);
  if (params.paper) return { mode: "focus", paperId: params.paper, index: indexOf(params.paper) };
  if (params.mode === "focus" && items.length > 0) return { mode: "focus", paperId: items[0].paperId, index: 0 };
  if (params.expand && indexOf(params.expand) >= 0) return { mode: "list", expandedPaperId: params.expand };
  return { mode: "list", expandedPaperId: items[0]?.paperId ?? null };
}

/** 화면이 카드를 띄울 논문(없으면 카드 로드를 건너뛴다). */
export function focusedPaperId(view: JourneyView): string | null {
  return view.mode === "focus" ? view.paperId : view.expandedPaperId;
}
