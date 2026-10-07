"use client";

// 여정 카드 공용 셸·버튼(구 app/inbox/inbox-client.tsx의 Card·btn을 바이트 이동한 것 — 새 토큰 발명 없음).
// 카드 2종(repair·meta)·목록 행·논문 페이지 collapsed가 같은 문법을 쓰게 하는 한 곳.
import type { CSSProperties, ReactNode } from "react";
import { FS, FS_BADGE } from "@/app/home/home-scale";

export function Card({ children }: { children: ReactNode }) {
  return (
    <article
      style={{
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.7rem 0.8rem",
        marginBottom: 8,
        background: "var(--surface)",
      }}
    >
      {children}
    </article>
  );
}

export const btn = (variant: "approve" | "reject"): CSSProperties => ({
  fontSize: FS[0],
  padding: "6px 12px",
  borderRadius: 6,
  cursor: "pointer",
  minHeight: 32,
  border: variant === "approve" ? "1px solid var(--ok-border)" : "1px solid var(--border)",
  background: variant === "approve" ? "var(--ok-bg)" : "var(--bg)",
  color: variant === "approve" ? "var(--ok)" : "var(--muted)",
});

export const inputStyle: CSSProperties = {
  fontSize: FS[0],
  padding: "3px 6px",
  borderRadius: 6,
  border: "1px solid var(--border)",
  background: "var(--bg)",
  color: "var(--text)",
  minWidth: 160,
};

export const chip = (tone: "muted" | "gold" | "err" = "muted"): CSSProperties => ({
  fontSize: FS_BADGE,
  color: tone === "gold" ? "var(--accent-gold)" : tone === "err" ? "#e05d5d" : "var(--muted)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  padding: "0 6px",
  flex: "0 0 auto",
});

export const errLine: CSSProperties = { fontSize: FS_BADGE, color: "var(--err)", marginTop: 4 };

/** 단계 배지 문구 — 목록 행·collapsed 카드가 같은 말을 쓴다(여정 §3.1 단계 이름의 화면 어휘).
 *  정리(suggest)는 개념 층 K6에서 단계째 폐지됐다 — 라벨도 함께 사라진다. */
export const STAGE_LABEL = {
  repair: "복구", confirm_meta: "메타 확인",
} as const;
