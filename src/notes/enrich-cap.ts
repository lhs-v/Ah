/**
 * Pass D 프롬프트 크기 상한(순수) — 러너가 한 회차에 LLM에 보여줄 논문 수를 자른다.
 *
 * **자르는 곳이 왜 러너인가.** 프롬프트 빌더(`buildPassDPrompt`)는 받은 것을 다 쓴다 — 그게 맞다.
 * "이번 회차에 무엇을 보여줄지"는 회차 정책이고, 그 정책이 빌더에 숨으면 러너가 못 바꾼다
 * (`collectEnrichExcerpts` 헤더가 같은 이유로 논문 집합 선택을 호출자에게 남겼다).
 *
 * **왜 상한이 필요한가.** 실측(2026-08-05, 실DB): 후보 251종 중 최대 프롬프트 30584자
 * (`task/language-modeling` — 논문 58편·발췌 58건). 그 자체는 문제가 아니다(≈8k 토큰). 문제는
 * 상한이 **없다**는 것이다 — 발췌는 논문 수에 선형이라 한 개념에 300편이 붙으면 15만 자가 된다.
 * 꼬리 위험이라 싼 방어를 미리 넣는다. 기본 상한은 오늘의 최대(58편)보다 크므로 **이 상한은 오늘
 * 한 종도 자르지 않는다**(동작 변경 0, 순수한 상한선).
 *
 * ## 자를 때 기준선도 함께 잘라야 한다 — 이 모듈의 존재 이유
 *
 * `ingestPassD`는 `target.allPaperIds`를 그 회차의 **기준선**(`reviewedPaperIds`)으로 저장하고,
 * 게이트(`enrich-targets.ts`)는 `현재 링크 − 기준선`을 새 논문으로 본다. 그러니 논문을 잘라 놓고
 * 기준선에 전량을 적으면 **LLM이 본 적 없는 논문이 "검토했다"로 남아 영영 다시 안 보인다.**
 *
 * 그래서 이 함수는 세 값을 함께 계산한다:
 *   - `shownPaperIds` — 이번에 발췌를 뽑을 논문(LLM이 실제로 보는 것)
 *   - `target.allPaperIds` — 이번 회차 이후의 기준선 = **이미 검토한 것 ∪ 이번에 보여준 것**
 *   - `target.newPaperIds` — 보여준 새 논문만(이력의 `sourcePaperId`가 안 보여준 논문을 지목하지 않게)
 *
 * ⚠ 기준선이 "이번에 보여준 것"만이 아니라 **합집합**인 것이 수렴의 열쇠다. 게이트의 기준선은
 * 엔티티별 최신 이력 1건이라 **덮어쓰기**다 — 보여준 것만 적으면 지난 회차에 본 논문이 도로
 * "새 논문"이 되어 진동한다(전량 100편·상한 60이면 기준선이 60↔40을 오가며 영원히 후보로 남는다).
 * 합집합이면 기준선이 회차마다 단조 증가하고, 새 논문은 회차당 최소 `max`편씩 줄어 ⌈N/max⌉ 회차에
 * 반드시 수렴한다. 상한에 안 걸리는 보통 회차(전량 ≤ 상한)에서는 합집합 = 전량이라 기존 계약과 같다.
 *
 * 선별 순서는 **새 논문 먼저**다. 이번 회차를 촉발한 것이 그들이고, 코드포인트 앞에서부터 자르면
 * 새 논문이 뒤쪽에 몰린 엔티티는 이번 회차에 새 근거를 한 편도 못 보고 no_change를 답하게 된다.
 * 다만 **보여줄 목록과 기준선의 순서는 코드포인트 정렬 그대로** 둔다(선별 규칙 ≠ 나열 순서) —
 * 프롬프트 순서와 이력 순서가 갈리면 안 된다(`collectEnrichExcerpts` 헤더의 계약).
 */
import type { EnrichTarget } from "@/classify/enrich-targets";

/**
 * 한 회차에 한 엔티티가 보여줄 논문 수의 상한. 80편 ≈ 발췌 32K자 + 절·CWC·지시문 ≈ 35K자(≈9k 토큰).
 * 실측 최대(58편)보다 크게 잡아 오늘의 프롬프트를 바꾸지 않으면서, 코퍼스가 늘 때 선형 증가만 막는다.
 */
export const ENRICH_MAX_PAPERS = 80;

export type CappedEnrichTarget = {
  /** 프롬프트·인입에 넘길 대상. `allPaperIds`가 **이 회차 이후의 기준선**이다(위 헤더). */
  target: EnrichTarget;
  /** 이번 회차에 발췌를 뽑을 논문 = LLM이 실제로 보는 것. 코드포인트 정렬. */
  shownPaperIds: string[];
  /** 상한에 걸려 다음 회차로 미룬 논문 수(0이면 아무것도 안 잘렸다 — 로그용). */
  deferred: number;
};

export function capEnrichTarget(
  target: EnrichTarget,
  max: number = ENRICH_MAX_PAPERS,
): CappedEnrichTarget {
  const all = target.allPaperIds;
  if (all.length <= max) return { target, shownPaperIds: all, deferred: 0 };

  const isNew = new Set(target.newPaperIds);
  const shown = new Set<string>();
  for (const id of all) { if (shown.size >= max) break; if (isNew.has(id)) shown.add(id); }
  for (const id of all) { if (shown.size >= max) break; if (!isNew.has(id)) shown.add(id); }

  // 정렬은 입력(all)의 순서를 그대로 물려받는다 — filter는 순서를 보존한다.
  const shownPaperIds = all.filter((id) => shown.has(id));
  const baseline = all.filter((id) => shown.has(id) || !isNew.has(id)); // 이미 검토한 것 ∪ 보여준 것

  return {
    target: {
      ...target,
      allPaperIds: baseline,
      newPaperIds: shownPaperIds.filter((id) => isNew.has(id)),
    },
    shownPaperIds,
    deferred: all.length - shownPaperIds.length,
  };
}
