"use client";

// 흡수 알림(§6.3 · D3) — 같은 논문이 다시 올라와 기존 논문에 **무음으로** 접힌 사실을 사람에게
//   알리는 한 줄. 카드가 아니다: 결정할 것이 없고 확인만 하면 되므로 [닫기] 하나뿐이다.
//   한 벌 — 홈 정리 블록·칩과 인박스 수집 복구 흐름(카드 위 줄 — src/app/inbox/page.tsx)이 같은 컴포넌트를 쓴다
//   (2026-10-04 최종 리뷰 S10b: 인박스에 따로 있던 구현을 합쳤다). from = 제목 링크의 복귀처(홈 "/" · 인박스 흐름 주소).
//   [닫기] = POST /api/papers/[id]/events/ack { eventId }(paper_events.acknowledged_at) 이고
//   화면은 응답을 기다리지 않고 **낙관 제거**한다. 실패하면 그 줄을 되살리고 한 줄 오류를 적는다(닫힌 줄 알고 떠나지 않게).
//   서버 재조회는 부르지 않는다: 이 줄이 사라지는 것 말고는 어떤 수치도 바뀌지 않는다(흡수 알림은 대기 수 밖).

import { useState } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { fmtDate } from "@/app/format-time";
// 형상의 단일 원천은 여정 큐(T4)다 — 같은 구조를 두 벌 선언하면 한쪽이 바뀌어도 tsc가 조용하다
// (구조적 타이핑). 타입 전용 import라 서버 모듈이 클라이언트 번들에 실리지 않는다.
import type { JourneyQueue } from "@/journey/queue";
import { apiCall } from "@/app/api-call";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export type AbsorbedNotice = JourneyQueue["absorbedNotices"][number];

export default function AbsorbedNotices({ notices, from = "/" }: { notices: AbsorbedNotice[]; from?: string }) {
  const [dismissed, setDismissed] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const rows = notices.filter((n) => !dismissed.includes(n.eventId));
  if (rows.length === 0) return null;

  const dismiss = (n: AbsorbedNotice) => {
    setDismissed((prev) => [...prev, n.eventId]); // 낙관 제거 먼저 — 응답을 기다리지 않는다
    setError(null);
    void apiCall(`/api/papers/${n.paperId}/events/ack`, "POST", { eventId: n.eventId }).then((r) => {
      if (r.ok) return;
      setDismissed((prev) => prev.filter((x) => x !== n.eventId));
      setError(`닫지 못했습니다(${r.error})`);
    });
  };

  return (
    <>
      <ul aria-label="흡수 알림" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 4 }}>
        {rows.map((n) => (
          <li key={n.eventId} style={{ display: "flex", alignItems: "baseline", gap: 6, fontSize: FS[0], color: "var(--muted)", minWidth: 0 }}>
            <span style={{ flex: "0 0 auto" }}>{fmtDate(new Date(n.uploadedAt))}</span>
            <Link
              href={withFrom(`/papers/${n.paperId}`, from)}
              title={n.title ?? undefined}
              style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}
            >
              {n.title ?? "(제목 인식 중)"}
            </Link>
            <span style={{ flex: "0 0 auto" }}>— 같은 논문이라 기존 논문에 흡수했습니다</span>
            <button
              type="button"
              onClick={() => dismiss(n)}
              style={{
                marginLeft: "auto", flex: "0 0 auto", fontFamily: "inherit", fontSize: FS_BADGE,
                padding: "1px 8px", borderRadius: 5, border: "1px solid var(--border)",
                background: "none", color: "var(--muted)", cursor: "pointer",
              }}
            >
              닫기
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
    </>
  );
}
