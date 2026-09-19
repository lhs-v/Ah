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

/**
 * 낙관 제거 목록과 서버 재조회분의 화해(§6.1 "처리하면 **다음 단계로 바뀌거나** 사라진다" 두 갈래).
 *
 * 카드를 처리하면 화면은 그 논문을 즉시 줄에서 감춘다(doneIds). 그런데 처리 결과는 두 가지다:
 *   · 여정이 끝났다 → 서버 재조회분에서 사라진다(계속 감춰도 같은 그림)
 *   · **다음 단계로 전진했다**(복구 → 메타 확인 등) → 서버 재조회분에 **여전히 있다**
 * 두 번째를 계속 감추면 그 논문은 목록에서 영구히 증발하고 "남은 N편"이 nav 뱃지와 갈린다.
 * 그래서 새 큐가 도착하면 **아직 큐에 있는 id는 감춤에서 푼다**(새 단계 배지로 다시 보인다).
 * 큐에서 사라진 id는 남겨 둔다 — 감출 대상이 이미 없어 무해하고, 재조회가 늦은 렌더의 깜빡임을 막는다.
 */
export function reconcileDoneIds(doneIds: string[], serverItems: Pick<JourneyQueueItem, "paperId">[]): string[] {
  const live = new Set(serverItems.map((i) => i.paperId));
  return doneIds.filter((id) => !live.has(id));
}

/**
 * 한 편 모드에서 지금 논문을 끝낸 뒤 갈 곳(§6.1 연속 처리 — [차례로 처리]를 다시 누르게 하지 않는다).
 *
 * `lastIndex`는 처리 **직전** 그 논문이 서 있던 자리다. 끝난 논문은 서버 재조회분에서 빠지므로 뒤가
 * 한 칸씩 당겨진다 — 즉 **같은 자리**가 곧 다음 논문이다. 큐가 그보다 짧아졌으면(마지막 편이었다)
 * 그 앞을 집고, 비었으면 null(호출부가 목록으로 보낸다).
 * 전진한 경우에는 같은 논문이 같은 자리에 남아 그 id가 그대로 나온다 — 새 단계 카드로 이어진다.
 */
export function nextFocusAfterDone(items: Pick<JourneyQueueItem, "paperId">[], lastIndex: number): string | null {
  if (items.length === 0 || lastIndex < 0) return null;
  return items[Math.min(lastIndex, items.length - 1)].paperId;
}
