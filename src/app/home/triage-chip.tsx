"use client";

/**
 * 정리 칩(스펙 §3.3 · 결정 H1 "정리(여정)는 메인이 아니다").
 *
 * 2026-09-20 개념 층 K6 — 이 칩이 세는 것은 이제 **복구·메타 확인 둘**뿐이다(정리 단계 폐지).
 * 술어(remaining = 여정 큐 items.length)는 그대로라 코드가 아니라 뜻만 줄었다.
 *
 * 앞 사이클의 홈은 정리 블록을 맨 위에 두었다 — "한 편이 실제로 끝나는 유일한 자리"라는 이유였다.
 * 이번 비율 설계는 그 자리를 읽기에 내준다: 끝내는 일은 중요하지만 **매번 첫 번째로 중요하지는
 * 않고**, 97편이 밀린 날 홈을 열면 첫 화면이 통째로 잡무가 된다. 그래서 자리를 F/Z 패턴의 마지막
 * 고정점(우하단)으로 옮기고 — 계열 위치 효과로 "끝에 본 것"이 잡무로 남는다 — 양에 따라 모양을 바꾼다.
 *
 *   0편    침묵: 할 일이 없으면 자리도 차지하지 않는다("정리할 것 없음"조차 말하지 않는다)
 *   1~3편  현행 TriageBlock 그대로: 몇 편 안 되면 지금 끝내는 것이 칩을 누르는 것보다 싸다
 *   4편+   칩 한 줄 + **펼치기**(사용자 결정 09-20 "1번"): 칩을 누르면 그 자리에 첫 논문 카드
 *          1장이 펼쳐지고, 처리하면 다음 편이 같은 자리에 온다(진행 공개 — 잡무가 화면을 점령하지
 *          않으면서 나가지 않고 한 편씩). "차례로 처리 →" 링크는 펼친 카드 옆에 남는다.
 *
 * 흡수 알림은 어느 분기에서도 사라지지 않는다 — 무음 흡수를 사람이 알 유일한 자리다(§6.3 D3).
 */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import { tFull } from "@/app/terms";
import JourneyCard from "@/app/journey/journey-card";
import type { JourneyCardData } from "@/journey/card-data";
import AbsorbedNotices, { type AbsorbedNotice } from "./absorbed-notice";
import TriageBlock from "./triage-block";
import { BUTTON_PAD_X, CHIP_MIN_H, FS, GAP, TRIAGE_INLINE_MAX } from "./home-scale";

export type TriageMode = "silent" | "inline" | "chip";

/** 분기 술어 — 순수. 화면 셋이 각자 임계를 적지 않도록 여기 한 벌(경계는 §2 표의 TRIAGE_INLINE_MAX). */
export function triageMode(remaining: number): TriageMode {
  if (remaining <= 0) return "silent";
  return remaining <= TRIAGE_INLINE_MAX ? "inline" : "chip";
}

export default function TriageChip({
  notices,
  first,
  remaining,
  initialOpen = false,
}: {
  notices: AbsorbedNotice[];
  first: JourneyCardData | null;
  /** 여정 큐 논문 수(= 인박스 수집 복구 흐름의 수 loadInboxCounts.repair — nav 뱃지는 여섯 흐름의 합) — 모양을 가르는
   *  유일한 술어다. */
  remaining: number;
  /** 칩 분기의 초기 펼침 — 정적 렌더 테스트가 펼친 마크업을 보기 위한 이음새(기본 접힘). */
  initialOpen?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(initialOpen);
  const mode = triageMode(remaining);

  // 침묵 — 단 흡수 알림이 있으면 그것만 남긴다(확인만 하면 되는 한 줄이고, 여기서 지우면
  // 사용자가 "같은 논문이 접혔다"는 사실을 알 자리가 홈에 없다).
  if (mode === "silent") {
    return notices.length > 0 ? <AbsorbedNotices notices={notices} /> : null;
  }

  // 1~3편 — 현행 블록을 그대로 쓴다(카드 문법·onDone refresh 계약을 복제하지 않는다).
  if (mode === "inline") {
    return <TriageBlock notices={notices} first={first} remaining={remaining} />;
  }

  const chipStyle = {
    display: "inline-flex", alignItems: "center", gap: GAP.inner / 2,
    minHeight: CHIP_MIN_H, padding: `0 ${BUTTON_PAD_X}px`, borderRadius: CHIP_MIN_H / 2,
    border: "1px solid var(--border)", fontSize: FS[0], color: "var(--link)", textDecoration: "none",
    background: "none", cursor: "pointer",
  } as const;

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <AbsorbedNotices notices={notices} />
      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, flexWrap: "wrap" }}>
        {/* 칩 = 토글 버튼. 펼치면 아래에 첫 카드가 서고, 접으면 다시 한 줄이다. */}
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} style={chipStyle}>
          <span style={{ color: "var(--muted)" }}>{tFull("triage")}</span>
          정리 대기 {remaining}편 {open ? "· 접기" : "· 여기서 처리"}
        </button>
        <Link href={withFrom(inboxHref("repair"), "/")} style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none" }}>
          차례로 처리 →
        </Link>
      </div>
      {open && first && (
        // key = 논문 id: 처리 뒤 refresh로 다음 논문이 같은 자리에 오면 앞 논문의 카드 내부 상태
        // (교정 입력·busy)가 얹히지 않게 인스턴스를 새로 세운다(정적 렌더로는 못 잡는 회귀 — triage-block과 같은 이유).
        <JourneyCard key={first.paper.id} data={first} variant="inline" from="/" onDone={() => router.refresh()} />
      )}
      {open && !first && (
        <span style={{ fontSize: FS[0], color: "var(--muted)" }}>
          카드를 불러오지 못했습니다 — <Link href={withFrom(inboxHref("repair"), "/")} style={{ color: "var(--link)" }}>인박스에서 보기 →</Link>
        </span>
      )}
    </section>
  );
}
