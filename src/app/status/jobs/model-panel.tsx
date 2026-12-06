/**
 * "모델 점검" 카드(모델 근거 시안 `?model=panel`, 호출 종류 설계 §7.3) — 서버 컴포넌트. 잡 표 위에 한 장 두고, **알림이 있는 종류만** 모은다(할 일만 모은 목록 —
 * GitHub 보안 탭 Dependabot 알림 관례). 잡 표는 그대로다. 종류마다 이름 · 지금 도는 값 · 알림 글을 보인다. 알림이 하나도 없으면 그렇다고 적는다.
 */
import type { KindRowView } from "@/jobs/view";
import { AlertLines } from "./model-cell";
import { FS, FS_BADGE, GAP, RADIUS } from "@/app/home/home-scale";

export default function ModelPanel({ rows }: { rows: readonly KindRowView[] }) {
  const flagged = rows.filter((r) => r.alerts.length > 0);
  return (
    <section
      data-part="model-panel"
      aria-label="모델 점검"
      style={{ border: "1px solid var(--border)", borderRadius: RADIUS, padding: GAP.inner, background: "var(--surface)" }}
    >
      <h2 style={{ fontSize: FS[1], fontWeight: 600, margin: `0 0 ${GAP.inner / 2}px` }}>모델 점검</h2>
      {flagged.length === 0 ? (
        <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)" }}>다시 볼 종류가 없습니다.</p>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: GAP.inner }}>
          {flagged.map((r) => (
            <li key={r.id} data-kind={r.id} style={{ fontSize: FS[0] }}>
              <div>
                <span style={{ fontWeight: 600 }}>{r.label}</span>
                <span style={{ color: "var(--muted)", fontSize: FS_BADGE }}> · {r.primaryText}</span>
              </div>
              <AlertLines alerts={r.alerts} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
