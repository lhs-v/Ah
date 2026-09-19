"use client";

// 오늘의 관측 ①**정리**(§6.3) — 홈에서 논문 한 편을 실제로 끝낼 수 있는 유일한 자리.
//   흡수 알림(확인만) → 여정 큐 **첫 논문** 한 장(펼쳐진 inline 카드) → "남은 N편 → 차례로 처리".
//   목록을 여기 펴지 않는 이유(D1·D7): 홈은 "지금 한 편"이고 목록·한 편 모드는 /inbox가 가진다.
//   처리하면 onDone → router.refresh()로 서버가 큐를 다시 계산한다(다음 논문이 올라오거나 블록이
//   "정리할 것 없음"으로 접힌다) — 낙관 갱신은 /inbox 큐의 일이고 여기선 한 장뿐이라 이득이 없다.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import AbsorbedNotices, { type AbsorbedNotice } from "./absorbed-notice";

export default function TriageBlock({
  notices,
  first,
  remaining,
}: {
  notices: AbsorbedNotice[];
  /** 여정 큐 첫 논문의 카드 데이터. null ⟺ remaining 0(loadJourneyQueue.items가 비었다). */
  first: JourneyCardData | null;
  /** 여정 큐 논문 수(= nav 뱃지의 inbox 칸과 같은 수) — 화면에 선 1편을 포함한 총수다. */
  remaining: number;
}) {
  const router = useRouter();
  const rest = Math.max(0, remaining - 1); // 화면에 선 첫 편을 뺀 나머지

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <span style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
        {tFull("triage")}
      </span>

      <AbsorbedNotices notices={notices} />

      {first ? (
        <>
          <JourneyCard data={first} variant="inline" from="/" onDone={() => router.refresh()} />
          <Link href={withFrom("/inbox?mode=focus", "/")} style={{ fontSize: 12, color: "var(--link)" }}>
            {rest > 0 ? `남은 ${rest}편 → 차례로 처리` : "차례로 처리 →"}
          </Link>
        </>
      ) : (
        <div style={{ fontSize: 13, color: "var(--muted)" }}>정리할 것 없음</div>
      )}
    </section>
  );
}
