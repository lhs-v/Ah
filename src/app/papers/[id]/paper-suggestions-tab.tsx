"use client";

// 허브 "제안" 탭(§6.2 · RULINGS R4) — 본문은 **여정 suggest 카드 한 장**이다.
//   구 NoteSuggestionCard 3섹션(TASK/CONCEPT/BENCHMARK)과 논문 스코프 로더는 폐지했다:
//   같은 classify_inbox pending을 두 벌의 화면 규칙으로 그리면 승인·거절·해제가 갈린다
//   (여정 카드는 논문 단위 일괄 처리 API 한 곳을 쓰고, 유사 개념·형제 수도 거기서 온다).
//   단계가 suggest가 아니면 정리할 것이 없다 — 탭 라벨의 수(page.tsx)도 같은 groups에서 나오므로
//   "배지 N + 빈 탭"(구 탭이 JSX 가드로 막던 회귀)이 구조적으로 불가능하다.
// onDone은 router.refresh() — 서버 컴포넌트를 다시 태워 다음 단계(보통 done → 빈 문구)로 넘긴다.
//   낙관 제거를 여기 두지 않는 이유는 헤더 카드와 같다: 탭 라벨의 수가 같은 서버 조회에서 오므로
//   본문만 앞질러 비우면 라벨과 어긋난다.
import { useRouter } from "next/navigation";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";

export default function PaperSuggestionsTab({
  journeyCard,
  from,
}: {
  journeyCard: JourneyCardData | null;
  from: string;
}) {
  const router = useRouter();
  if (journeyCard == null || journeyCard.stage !== "suggest") {
    return (
      <p style={{ fontSize: 14, color: "var(--muted)", margin: 0 }}>정리할 제안 없음</p>
    );
  }
  return <JourneyCard data={journeyCard} variant="inline" from={from} onDone={() => router.refresh()} />;
}
