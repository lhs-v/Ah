"use client";

// "다음 대기열 →" 순환 링크(W2-2, C2) — 운영 덱(reconcile·inbox·venues/confirm)의 빈 상태 공용.
// 덱을 비우면 남은 건수가 있는 다음 덱으로 이어주고(순환 순서 = /status 대기열 표), 전부 0이면
// "← 운영 상태로"만 남긴다(W1-A7의 정적 링크를 이 컴포넌트가 대체 — 중복 노출 없음).
// 빈 상태에서만 마운트되므로 fetch는 덱당 최대 1회. 로딩·실패 시엔 운영 상태 링크 폴백(막다른 화면 방지).

import { useEffect, useState } from "react";
import Link from "next/link";
import type { OpsQueueCounts } from "@/ops/status-data";
import { nextQueueTarget } from "@/ops/queue-cycle";

export default function OpsNextQueue({ currentHref }: { currentHref: string }) {
  const [counts, setCounts] = useState<OpsQueueCounts | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ops/queue")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: OpsQueueCounts | null) => {
        if (!cancelled && d) setCounts(d);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const next = counts ? nextQueueTarget(currentHref, counts) : null;
  if (next) {
    return (
      // from 미부착(의도): 방금 비운 덱으로 되돌아오는 백링크는 무의미 — 다음 덱은 자기 정적 폴백을 쓴다.
      <Link href={next.href} style={{ color: "var(--link)" }}>
        다음 대기열: {next.label} {next.n}건 →
      </Link>
    );
  }
  return (
    <Link href="/status" style={{ color: "var(--link)" }}>← 운영 상태로</Link>
  );
}
