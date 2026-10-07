"use client";

// 홈 **정리**(§6.3 — 1~3편일 때 TriageChip이 펼치는 카드) — 홈에서 논문 한 편을 실제로 끝낼 수 있는 유일한 자리.
// 2026-09-20 개념 층 K6 — 이 블록이 세는 것은 이제 **복구·메타 확인 둘**뿐이다(정리 단계 폐지).
//   술어(remaining = 여정 큐 items.length)는 그대로라 코드가 아니라 뜻만 줄었다.
//   흡수 알림(확인만) → 여정 큐 **첫 논문** 한 장(펼쳐진 inline 카드) → "남은 N편 → 차례로 처리".
//   목록을 여기 펴지 않는 이유(D1·D7): 홈은 "지금 한 편"이고 나머지는 /inbox 수집 복구 흐름(카드 무대)이 가진다.
//   처리하면 onDone → router.refresh()로 서버가 큐를 다시 계산한다(다음 논문이 올라오거나 블록이
//   "정리할 것 없음"으로 접힌다) — 낙관 갱신은 /inbox 무대의 일이고 여기선 한 장뿐이라 이득이 없다.

import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import { tFull } from "@/app/terms";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import AbsorbedNotices, { type AbsorbedNotice } from "./absorbed-notice";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export default function TriageBlock({
  notices,
  first,
  remaining,
}: {
  notices: AbsorbedNotice[];
  /** 여정 큐 첫 논문의 카드 데이터. **null이 "큐가 비었다"는 뜻은 아니다**(리뷰 라운드 1) —
   *  loadJourneyCardData는 items[0]이 있어도 null을 돌려줄 수 있다(그 사이 논문이 지워졌거나
   *  단계가 done으로 넘어간 경우). "비었다"의 술어는 remaining 하나뿐이다. */
  first: JourneyCardData | null;
  /** 여정 큐 논문 수(= 인박스 수집 복구 흐름의 수 loadInboxCounts.repair — nav 뱃지는 여섯 흐름의 합이라 그 한 칸) —
   *  화면에 선 1편을 포함한 총수다. */
  remaining: number;
}) {
  const router = useRouter();
  // 링크에 적는 편수: 카드가 섰으면 그 1편을 뺀 나머지("남은 N편"), 카드가 없으면 총수 그대로
  //   ("정리할 N편"). 술어를 remaining으로 통일했으므로 카드 유무가 문구만 가르고 링크 자체는 남는다.
  const rest = Math.max(0, remaining - 1);
  const linkLabel = first
    ? rest > 0 ? `남은 ${rest}편 → 차례로 처리` : "차례로 처리 →"
    : `정리할 ${remaining}편 → 차례로 처리`;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
      <span style={{ fontSize: FS_BADGE, textTransform: "uppercase", letterSpacing: 0.8, color: "var(--muted)" }}>
        {tFull("triage")}
      </span>

      <AbsorbedNotices notices={notices} />

      {remaining === 0 ? (
        <div style={{ fontSize: FS[0], color: "var(--muted)" }}>정리할 것 없음</div>
      ) : (
        <>
          {/* key = 논문 id: 한 편을 끝내고 router.refresh()가 **같은 자리에 다른 논문**을 실어 오면
              React는 기본적으로 인스턴스를 재사용해 앞 논문의 내부 state(펼침·교정 입력·busy)가
              뒤 논문에 얹힌다. key가 바뀌면 카드가 통째로 새로 마운트된다.
              정적 렌더로는 못 잡는 회귀라(state가 없다) 이 주석이 그 자리의 핀이다. */}
          {first && (
            <JourneyCard key={first.paper.id} data={first} variant="inline" from="/" onDone={() => router.refresh()} />
          )}
          <Link href={withFrom(inboxHref("repair"), "/")} style={{ fontSize: FS[0], color: "var(--link)" }}>
            {linkLabel}
          </Link>
        </>
      )}
    </section>
  );
}
