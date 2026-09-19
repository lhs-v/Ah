"use client";

// 흡수 알림(§6.3 · D3) — 같은 논문이 다시 올라와 기존 논문에 **무음으로** 접힌 사실을 사람에게
//   알리는 한 줄. 카드가 아니다: 결정할 것이 없고 확인만 하면 되므로 [닫기] 하나뿐이다.
//   [닫기] = POST /api/papers/[id]/events/ack { eventId }(paper_events.acknowledged_at) 이고
//   화면은 응답을 기다리지 않고 **낙관 제거**한다 — 실패해도 다음 조회에 그대로 다시 뜨므로
//   되돌릴 상태가 없다(알림 한 줄의 손실 비용 0). 서버 재조회도 부르지 않는다: 이 줄이 사라지는 것
//   말고는 홈의 어떤 수치도 바뀌지 않는다.

import { useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { fmtDate } from "@/app/format-time";
// 형상의 단일 원천은 여정 큐(T4)다 — 같은 구조를 두 벌 선언하면 한쪽이 바뀌어도 tsc가 조용하다
// (구조적 타이핑). 타입 전용 import라 서버 모듈이 클라이언트 번들에 실리지 않는다.
import type { JourneyQueue } from "@/journey/queue";

export type AbsorbedNotice = JourneyQueue["absorbedNotices"][number];

export default function AbsorbedNotices({ notices }: { notices: AbsorbedNotice[] }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const rows = notices.filter((n) => !dismissed.includes(n.eventId));
  if (rows.length === 0) return null;

  return (
    <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
      {rows.map((n) => (
        <li key={n.eventId} style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: 12, color: "var(--muted)", minWidth: 0 }}>
          <span style={{ flex: "0 0 auto" }}>{fmtDate(n.uploadedAt)}</span>
          <Link
            href={withFrom(`/papers/${n.paperId}`, "/")}
            title={n.title ?? undefined}
            style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}
          >
            {n.title ?? "(제목 인식 중)"}
          </Link>
          <span style={{ flex: "0 0 auto" }}>— 같은 논문이라 기존 논문에 흡수했습니다</span>
          <button
            type="button"
            onClick={() => {
              setDismissed((prev) => [...prev, n.eventId]); // 낙관 제거 먼저 — 응답을 기다리지 않는다
              void fetch(`/api/papers/${n.paperId}/events/ack`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ eventId: n.eventId }),
              }).catch(() => {});
            }}
            style={{
              marginLeft: "auto", flex: "0 0 auto", fontFamily: "inherit", fontSize: 11,
              padding: "1px 8px", borderRadius: 5, border: "1px solid var(--border)",
              background: "none", color: "var(--muted)", cursor: "pointer",
            }}
          >
            닫기
          </button>
        </li>
      ))}
    </ul>
  );
}
