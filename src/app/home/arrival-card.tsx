"use client";

// 새 논문이 입장 준비됐나? · 도착 이벤트 — 있을 때만 최상단(F-1 §6.6).
//   pending_entry 논문별 준비 체크리스트(✓/△ + 원인 한 줄 + 행동). 전 항목 ✓(정상 통과 포함)면
//   [지도에 입장] 강조(--ok) → POST active → /graph?focus=&arrive=1(낙하+점화). 미완이어도 [그래도 입장] 보조.
//   pending_entry 0이면 부모가 이 카드를 렌더하지 않음(빈 배열이면 여기서도 방어적 null).

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { PendingEntryItem, ReadinessItem } from "@/onboarding/readiness";
import { withFrom } from "@/app/nav-back";

export default function ArrivalCard({ items }: { items: PendingEntryItem[] }) {
  if (items.length === 0) return null;
  return (
    <section
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.7rem 0.9rem",
      }}
    >
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 8 }}>
        <strong style={{ fontSize: 14 }}>도착 라운지</strong>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>새 논문이 입장 준비됐나?</span>
        <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--accent-gold)" }}>{items.length}편 대기</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {items.map((it) => (
          <ArrivalRow key={it.id} item={it} />
        ))}
      </div>
    </section>
  );
}

function ArrivalRow({ item }: { item: PendingEntryItem }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  // 입장: POST active → /graph?focus=&arrive=1(낙하 입장 연출 + 1단계 점화 1회, graph3-client가 소비).
  async function enter() {
    setBusy(true);
    try {
      const res = await fetch(`/api/papers/${item.id}/map-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "active" }),
      });
      if (res.ok) {
        router.push(`/graph?focus=${item.id}&arrive=1`);
        return;
      }
      setBusy(false);
    } catch {
      setBusy(false);
    }
  }

  return (
    <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
        <Link
          href={withFrom(`/papers/${item.id}`, "/")}
          title={item.title}
          style={{
            fontSize: 14, fontWeight: 600, color: "var(--text)", textDecoration: "none",
            overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0,
          }}
        >
          {item.title}
        </Link>
      </div>

      {/* 체크리스트: ✓(ok)·△(부족). 원인 한 줄 + 행동(S2 재시도·분류 인박스). */}
      <ul style={{ margin: "6px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 3 }}>
        {item.readiness.items.map((chk) => (
          <ChecklistLine key={chk.key} item={chk} paperId={item.id} arxivHint={undefined} onRetried={() => router.refresh()} />
        ))}
      </ul>

      {/* 행동 줄: ready면 [지도에 입장] 강조, 아니어도 [그래도 입장] 보조(작게). */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
        {item.readiness.ready ? (
          <button
            onClick={enter}
            disabled={busy}
            style={{
              fontSize: 13, fontWeight: 600, padding: "5px 14px", borderRadius: 6,
              border: "1px solid var(--ok-border)", background: "var(--ok-bg)", color: "var(--ok)",
              cursor: busy ? "not-allowed" : "pointer", whiteSpace: "nowrap",
            }}
          >
            {busy ? "입장 중…" : "지도에 입장 →"}
          </button>
        ) : (
          <>
            <span style={{ fontSize: 12, color: "var(--muted)" }}>준비 미완</span>
            <button
              onClick={enter}
              disabled={busy}
              title="준비가 덜 됐지만 지도에 입장합니다"
              style={{
                fontSize: 11, padding: "3px 8px", borderRadius: 6,
                border: "1px solid var(--border)", background: "none", color: "var(--muted)",
                cursor: busy ? "not-allowed" : "pointer", whiteSpace: "nowrap",
              }}
            >
              {busy ? "입장 중…" : "그래도 입장"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function ChecklistLine({
  item, paperId, onRetried,
}: {
  item: ReadinessItem;
  paperId: string;
  arxivHint?: string;
  onRetried: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const mark = item.ok ? "✓" : "△";
  const markColor = item.ok ? "var(--ok)" : "#f2994a";

  async function retry() {
    setBusy(true);
    try {
      await fetch(`/api/papers/${paperId}/retry`, { method: "POST" });
    } finally {
      setBusy(false);
      onRetried();
    }
  }

  return (
    <li style={{ fontSize: 12, display: "flex", alignItems: "baseline", gap: 6, minWidth: 0 }}>
      <span style={{ color: markColor, flex: "0 0 auto", width: 12 }}>{mark}</span>
      <span style={{ color: "var(--text)", flex: "0 0 auto" }}>{item.label}</span>
      {item.cause && (
        <span style={{ color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }} title={item.cause}>
          · {item.cause}
        </span>
      )}
      {/* 행동: 부족 항목만. retry=S2 재시도(기존 API)·inbox=분류 링크. */}
      {!item.ok && item.action === "retry" && (
        <button
          onClick={retry}
          disabled={busy}
          style={{ marginLeft: "auto", flex: "0 0 auto", fontSize: 11, padding: "1px 8px", borderRadius: 5, border: "1px solid var(--border)", background: "none", color: "var(--link)", cursor: busy ? "not-allowed" : "pointer" }}
        >
          {busy ? "재시도 중…" : "재시도"}
        </button>
      )}
      {!item.ok && item.action === "inbox" && (
        <Link href="/inbox" style={{ marginLeft: "auto", flex: "0 0 auto", fontSize: 11, color: "var(--link)" }}>
          분류 →
        </Link>
      )}
    </li>
  );
}
