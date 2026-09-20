/**
 * 정리 칩(스펙 §3.3 · 결정 H1 "정리(여정)는 메인이 아니다").
 *
 * 앞 사이클의 홈은 정리 블록을 맨 위에 두었다 — "한 편이 실제로 끝나는 유일한 자리"라는 이유였다.
 * 이번 비율 설계는 그 자리를 읽기에 내준다: 끝내는 일은 중요하지만 **매번 첫 번째로 중요하지는
 * 않고**, 97편이 밀린 날 홈을 열면 첫 화면이 통째로 잡무가 된다. 그래서 자리를 F/Z 패턴의 마지막
 * 고정점(우하단)으로 옮기고 — 계열 위치 효과로 "끝에 본 것"이 잡무로 남는다 — 양에 따라 모양을 바꾼다.
 *
 *   0편    침묵: 할 일이 없으면 자리도 차지하지 않는다("정리할 것 없음"조차 말하지 않는다)
 *   1~3편  현행 TriageBlock 그대로: 몇 편 안 되면 지금 끝내는 것이 칩을 누르는 것보다 싸다
 *   4편+   칩 한 줄: 목록을 펴지 않고 "얼마나 밀렸는지"만 말하고 /inbox 한 편 모드로 보낸다
 *
 * 흡수 알림은 어느 분기에서도 사라지지 않는다 — 무음 흡수를 사람이 알 유일한 자리다(§6.3 D3).
 */
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { tFull } from "@/app/terms";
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
}: {
  notices: AbsorbedNotice[];
  first: JourneyCardData | null;
  /** 여정 큐 논문 수(= nav 뱃지의 inbox 칸) — 모양을 가르는 유일한 술어다. */
  remaining: number;
}) {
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

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <AbsorbedNotices notices={notices} />
      <Link
        href={withFrom("/inbox?mode=focus", "/")}
        style={{
          display: "inline-flex", alignItems: "center", alignSelf: "flex-start", gap: GAP.inner / 2,
          minHeight: CHIP_MIN_H, padding: `0 ${BUTTON_PAD_X}px`, borderRadius: CHIP_MIN_H / 2,
          border: "1px solid var(--border)", fontSize: FS[0], color: "var(--link)", textDecoration: "none",
        }}
      >
        <span style={{ color: "var(--muted)" }}>{tFull("triage")}</span>
        정리 대기 {remaining}편 → 차례로 처리
      </Link>
    </section>
  );
}
