"use client";

// "다음 대기열 →" 순환 링크(W2-2, C2) — 운영 덱(reconcile·inbox·venues/confirm)의 빈 상태 공용.
// 덱을 비우면 남은 건수가 있는 다음 덱으로 이어주고(순환 순서 = /status 대기열 표), 전부 0이면
// "← 운영 상태로"만 남긴다(W1-A7의 정적 링크를 이 컴포넌트가 대체 — 중복 노출 없음).
// 빈 상태에서만 마운트되므로 fetch는 덱당 최대 1회. 로딩·실패 시엔 운영 상태 링크 폴백(막다른 화면 방지).
// 개념 제안(/concepts/proposals)은 순환에 넣지 않는다(2026-10 사용자 결정 — 논문을 한 장씩 넘기는 덱과 성질이 다르다,
// nextQueueTarget 불변). 1건 이상이면 순환 링크 아래 **별도 한 줄**("따로 볼 것: …")로만 알린다 — 0건이면 자리도 없다.
// 부모가 <p>라 블록은 span(display:block)으로 — <div>는 <p> 안에 못 선다.

import { useEffect, useState } from "react";
import Link from "next/link";
import type { StreamKey } from "@/inbox/streams";
import { nextQueueTarget } from "@/ops/queue-cycle";
import { apiCall } from "@/app/api-call";
import { tKo } from "@/app/terms";

/** 흐름별 남은 수(GET /api/ops/queue = loadInboxCounts — 2026-10-04 인박스 태스크 1의 최소 연결). */
type StreamCounts = Record<StreamKey, number>;

/** 상태 없는 몸통(렌더 테스트 경계) — counts null = 아직 못 읽었거나 실패(운영 상태 링크 폴백만). */
export function OpsNextQueueView({ currentHref, counts }: { currentHref: string; counts: StreamCounts | null }) {
  const next = counts ? nextQueueTarget(currentHref, counts) : null;
  return (
    <>
      {next ? (
        // from 미부착(의도): 방금 비운 덱으로 되돌아오는 백링크는 무의미 — 다음 덱은 자기 정적 폴백을 쓴다.
        <Link href={next.href} style={{ color: "var(--link)" }}>
          다음 대기열: {next.label} {next.n}건 →
        </Link>
      ) : (
        <Link href="/status" style={{ color: "var(--link)" }}>← 운영 상태로</Link>
      )}
      {counts != null && counts.concept > 0 && (
        <span style={{ display: "block", marginTop: 6, fontSize: 13, color: "var(--muted)" }}>
          따로 볼 것:{" "}
          <Link href="/concepts/proposals" style={{ color: "var(--link)" }}>
            {tKo("conceptProposals")} {counts.concept}건 →
          </Link>
        </span>
      )}
    </>
  );
}

export default function OpsNextQueue({ currentHref }: { currentHref: string }) {
  const [counts, setCounts] = useState<StreamCounts | null>(null);
  useEffect(() => {
    let cancelled = false;
    void apiCall<StreamCounts>("/api/ops/queue", "GET").then((r) => {
      if (!cancelled && r.ok) setCounts(r.data);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return <OpsNextQueueView currentHref={currentHref} counts={counts} />;
}
