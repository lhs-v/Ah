"use client";

// 노트 목차(H-1e C+D) — 가시 섹션을 순번·라벨 칩으로 나열, 클릭 시 해당 섹션으로 scrollIntoView.
// 서버 렌더(note-view)는 섹션 id를 심고 목차는 그 id로 점프한다(sticky 아니어도 됨 — 스펙). 순수 클라 동작.
import { NOTE_GROUP_LABEL, type NoteSectionGroup } from "@/notes/types";

export type TocItem = { id: string; num: number; label: string; group: NoteSectionGroup };

export default function NoteToc({ items }: { items: TocItem[] }) {
  if (items.length === 0) return null;
  // 그룹 경계에서 소제목(동기·접근·결과·평가)을 끼워 목차도 서사 단계로 읽히게.
  return (
    <nav
      aria-label="정리 노트 목차"
      style={{
        display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6,
        padding: "10px 12px", border: "1px solid var(--border)", borderRadius: 8,
        background: "var(--surface)",
      }}
    >
      {items.map((it, i) => {
        const isGroupStart = i === 0 || items[i - 1].group !== it.group;
        return (
          <span key={it.id} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            {isGroupStart && (
              <span style={{ fontSize: 10.5, fontWeight: 700, color: "var(--muted)", letterSpacing: 0.3, marginLeft: i === 0 ? 0 : 6 }}>
                {NOTE_GROUP_LABEL[it.group]}
              </span>
            )}
            <button
              type="button"
              onClick={() => document.getElementById(it.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}
              style={{
                font: "inherit", fontSize: 11.5, padding: "2px 9px", borderRadius: 999,
                border: "1px solid var(--border)", background: "var(--bg)", color: "var(--text)",
                cursor: "pointer", whiteSpace: "nowrap",
              }}
            >
              {it.num}. {it.label}
            </button>
          </span>
        );
      })}
    </nav>
  );
}
