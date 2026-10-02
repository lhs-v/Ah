/**
 * 경보 줄(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 2 · §6) — 운영 이상이 있을 때만 맨 위 전폭 한 줄.
 * 카드가 아니라 고정 자리다(SP2: 알아야 할 것은 회전시키지 않는다). 서버 컴포넌트, 순수 props —
 * 무엇을 경보로 볼지·등급·"외 N건"은 src/spotlight/alerts.ts(loadHomeAlert)가 정하고 이 부품은 값의 뜻을 모른다.
 *
 *   ● + 등급 낱말 + 무슨 일 + 링크 1개. 색만으로 말하지 않는다(WCAG 1.4.1 — 낱말 병기).
 *   닫기 없음: 해결되면 사라진다. 여러 건이면 가장 심각한 것 하나 + "외 N건"(Primer·Carbon — 한 화면에 1개, 행동 1개).
 */
import Link from "next/link";
import type { HomeAlert } from "@/spotlight/alerts";
import { withFrom } from "@/app/nav-back";
import { tKo } from "@/app/terms";
import { ALERT_H, BAR_W, FS, GAP, RADIUS } from "./home-scale";

/** 링크 낱말 = 목적지 이름(정보 향기). 로더가 주는 목적지는 둘(스펙 §6 표) — 모르는 경로가 와도 줄은 선다.
 *  모르는 경로는 운영 화면 어딘가이므로 상위 이름("운영 상태")으로 — "자세히"는 목적지를 말하지 않는다(terms 한 벌). */
const STATUS_LABEL = `${tKo("status")} →`;
const LINK_LABEL: Record<string, string> = {
  "/status/jobs": `${tKo("jobs")} →`,
  "/status": STATUS_LABEL,
};

export function alertLinkLabel(href: string): string {
  return LINK_LABEL[href.split(/[?#]/)[0]] ?? STATUS_LABEL;
}

export default function AlertRow({ alert }: { alert: HomeAlert | null }) {
  if (!alert) return null; // 정상일 때 조용하게 — 자리도 차지하지 않는다(calm technology)
  const tone = alert.severity === "action" ? "var(--err)" : "var(--accent-gold)";
  const more = alert.more > 0 ? ` · 외 ${alert.more}건` : "";
  return (
    <section
      aria-label="운영 경보"
      data-severity={alert.severity}
      style={{
        height: ALERT_H, boxSizing: "border-box", display: "flex", alignItems: "center", gap: GAP.inner,
        padding: `0 ${GAP.inner * 2}px`, background: "var(--surface)", border: "1px solid var(--border)",
        borderLeft: `${BAR_W}px solid ${tone}`, borderRadius: RADIUS, fontSize: FS[0], minWidth: 0,
      }}
    >
      <span aria-hidden style={{ color: tone, flex: "0 0 auto" }}>●</span>
      {/* 한 줄을 넘으면 말줄임 — 전문은 title에(40px 고정 높이가 깨지지 않게). */}
      <span
        title={`${alert.label} — ${alert.text}${more}`}
        style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        <strong style={{ color: tone, fontWeight: 600 }}>{alert.label}</strong>
        <span style={{ color: "var(--text)" }}>{` — ${alert.text}`}</span>
        {more !== "" && <span style={{ color: "var(--muted)" }}>{more}</span>}
      </span>
      <Link href={withFrom(alert.href, "/")} style={{ color: "var(--link)", textDecoration: "none", flex: "0 0 auto" }}>
        {alertLinkLabel(alert.href)}
      </Link>
    </section>
  );
}
