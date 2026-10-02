"use client";

/**
 * 서재 소식 목록(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 11 · SP9) — **지금 도는 덱 그 자체**를 재생 순서대로
 * 그리는 재생 목록이다(사용자 결정 "목록 = 지금 돌고 있는 카드 전부"). 회전은 항목끼리 보일 기회를 나눠 먹는다(NN/g) — 덱의
 * 모든 장을 한눈에 늘어놓아 그 손실을 메우고, "지금" 표시가 위에서 아래로 내려가며 회전이 어디쯤인지 말한다. 덱이 바뀌면
 * 목록도 같이 바뀐다(무대가 쥔 덱을 받는다). 순서·상한(DECK_MAX)은 덱의 것이다 — 여기서 다시 정렬하지 않는다.
 *
 *   행 48px 두 줄: 윗줄 대상 + 오른쪽 끝 시각(폭 고정 — 시각이 한 세로줄로 서야 훑힌다), 아랫줄 종류 낱말 + 변화 값
 *   (/spotlight 표 행과 같은 글자 — 같은 카드를 두 화면이 다르게 말하지 않게).
 *   왼쪽 3px 앵커 막대(0.6, 지금 스포트라이트에 떠 있는 행은 1.0 + --surface 바탕, 앵커 없음은 잔여 회색 — R37).
 *   가 본 대상은 --muted 400으로 흐리게.
 * 상태가 없다 — 무대(SpotlightStage)가 currentId·now·onOpen(클릭 기록)을 넘긴다.
 */
import Link from "next/link";
import type { CardView } from "@/spotlight/types";
import { RESIDUAL_HUE } from "@/anchors/palette";
import { withFrom } from "@/app/nav-back";
import { tKo } from "@/app/terms";
import { BAR_W, FS, FS_BADGE, GAP, LIST_ROW_H, LIST_TIME_W, ROW_BAR_ALPHA } from "./home-scale";
import { cardHref, timeLabel, toneColor } from "./spotlight-rotation";

/** 목록 제목 — 용어 표 한 벌(R9 — /spotlight h1·⌘K와 같은 낱말). */
export const LIST_TITLE = tKo("spotlight");

const oneLine = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 } as const;

export default function SpotlightList({
  cards,
  currentId,
  now = null,
  onOpen,
}: {
  /** 지금 도는 덱(재생 순서). */
  cards: CardView[];
  /** 지금 스포트라이트에 떠 있는 카드 — 그 행을 표시한다. */
  currentId: string | null;
  /** 상대 시각의 기준(ms). null = 마운트 전(시각 칸을 비운다). */
  now?: number | null;
  /** 행 클릭 기록(이동은 막지 않는다). */
  onOpen?: (cardId: string) => void;
}) {
  if (cards.length === 0) return null;
  return (
    <section aria-label={LIST_TITLE} style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: GAP.inner }}>
        <span style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>{LIST_TITLE}</span>
        <Link href={withFrom("/spotlight", "/")} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>
          모두 보기 →
        </Link>
      </div>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {cards.map((c) => {
          const on = c.id === currentId;
          const when = timeLabel(c, now); // 발견 갈래는 빈 글자 — 칸 폭은 남는다
          return (
            <li key={c.id}>
              <Link
                href={cardHref(c.href)}
                className="spot-row"
                aria-current={on ? "true" : undefined}
                onClick={() => onOpen?.(c.id)}
                style={{
                  display: "flex", alignItems: "stretch", height: LIST_ROW_H, boxSizing: "border-box",
                  borderBottom: "1px solid var(--border)", textDecoration: "none", minWidth: 0,
                  background: on ? "var(--surface)" : undefined,
                }}
              >
                <span
                  aria-hidden
                  style={{ width: BAR_W, flex: "0 0 auto", background: c.anchor?.hue ?? RESIDUAL_HUE, opacity: on ? 1 : ROW_BAR_ALPHA }}
                />
                <span
                  style={{
                    flex: 1, minWidth: 0, display: "flex", flexDirection: "column", justifyContent: "center",
                    padding: `0 ${GAP.inner}px`,
                  }}
                >
                  <span style={{ display: "flex", alignItems: "baseline", gap: GAP.inner, minWidth: 0 }}>
                    <span
                      title={c.subject}
                      style={{
                        flex: 1, ...oneLine, fontSize: FS[0],
                        color: c.visited ? "var(--muted)" : "var(--text)", fontWeight: c.visited ? 400 : 600,
                      }}
                    >
                      {c.subject}
                    </span>
                    <span
                      title={when.title}
                      style={{
                        width: LIST_TIME_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[0], color: "var(--muted)",
                        fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", // "23시간 전"이 56px에서 접히지 않게
                      }}
                    >
                      {when.text}
                    </span>
                  </span>
                  <span style={{ ...oneLine, fontSize: FS[0], color: "var(--muted)" }}>
                    {[c.kindLabel, c.payload].filter((s) => s !== "").join(" ")}
                    {c.delta && <span style={{ color: toneColor(c.delta.tone) }}>{` ${c.delta.text}`}</span>}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
