/**
 * 모델 칸(호출 종류 설계 §7.3) — 서버 컴포넌트(지시어·훅 없음). `짧은 모델 · effort` 칩 + 상태 낱말(비교함 <날짜> · 따로 둠 · 새 모델 있음 …).
 * 칩을 누르면 근거가 펼쳐진다(<details> — 클라 상태 없음).
 * 근거의 재료는 KindRowView(why · alerts · primaryText …)와 모델 추천표(비교한 모델 · 보고서 경로 — 한 자리) 둘뿐이다. 추천이 아닌 칸(따로 둠 · 전역 · 기본값)은
 * 비교했다고 말하지 않으므로 근거 줄 · 비교한 모델 · 보고서 경로를 짓지 않는다. 값(달러)은 보이지 않는다(설계 §8).
 */
import type { KindRowView } from "@/jobs/view";
import type { ModelAlert } from "@/jobs/model-watch";
import { RECOMMENDATIONS } from "@/jobs/model-recommendations";
import { TONE_COLOR } from "@/jobs/status-vocab";
import { modelShareText, modelStatusWord } from "./labels";
import { CHIP_MIN_H, FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";

const muted: React.CSSProperties = { color: "var(--muted)" };

/** 알림 글 목록 — 폴백 칸의 알림은 그렇다고 앞에 적는다(글에 칸이 안 실려 있다). 알림이 없으면 아무것도 그리지 않는다. */
function AlertLines({ alerts }: { alerts: readonly ModelAlert[] }) {
  if (alerts.length === 0) return null;
  return (
    <ul data-part="alerts" style={{ margin: 0, paddingLeft: GAP.column / 2, color: TONE_COLOR.warn, fontSize: FS[0] }}>
      {alerts.map((a, i) => <li key={i}>{a.role === "fallback" ? `폴백 칸 — ${a.text}` : a.text}</li>)}
    </ul>
  );
}

/** 비교한 모델 한 줄 — 추천표가 비교에 든 것으로 적은 모델(공급자별). */
const comparedText = (): string =>
  (["codex", "claude"] as const)
    .filter((p) => RECOMMENDATIONS.compared[p].length > 0)
    .map((p) => `${p} ${RECOMMENDATIONS.compared[p].join(" · ")}`)
    .join(" / ");

export default function ModelCell({ row }: { row: KindRowView }) {
  const status = modelStatusWord(row, RECOMMENDATIONS.comparedAt);
  const shares = modelShareText(row.byModelShare);
  const line: React.CSSProperties = { fontSize: FS_BADGE, ...muted };
  return (
    <details data-model-chip>
      <summary style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: GAP.inner, minHeight: CHIP_MIN_H, cursor: "pointer", fontSize: FS[0] }}>
        <span style={{ border: "1px solid var(--border)", borderRadius: RADIUS, padding: "0 6px", whiteSpace: "nowrap" }}>{row.primaryChip}</span>
        <span style={{ fontSize: FS_BADGE, whiteSpace: "nowrap", color: row.alerts.length > 0 ? TONE_COLOR.warn : "var(--muted)" }}>{status}</span>
      </summary>
      <div style={{ display: "flex", flexDirection: "column", gap: 2, padding: `${GAP.inner / 2}px 0` }}>
        <div>{row.primaryText}</div>
        {row.fallbackText != null && <div style={line}>폴백 {row.fallbackText}</div>}
        {shares !== "" && <div style={line}>지난 7일 답한 모델 {shares}</div>}
        <AlertLines alerts={row.alerts} />
        {row.why != null && (
          <>
            <div style={{ fontSize: FS[0] }}>{row.why}</div>
            <div style={line}>비교한 모델 {comparedText()}</div>
            <div style={{ ...line, overflowWrap: "anywhere" }}>보고서 {RECOMMENDATIONS.report}</div>
          </>
        )}
      </div>
    </details>
  );
}
