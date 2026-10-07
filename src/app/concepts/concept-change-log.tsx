import { fmtAbs } from "@/app/format-time";
import type { TimelineRow } from "@/curate/history";
import { RevertButton } from "./revert-button";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// 개념 페이지 ⑥ 변경 이력(§3.3 K5): 절 이력과 큐레이터 원장을 합친 한 타임라인. 병합 규칙·라벨은
// 전부 loadConceptTimeline이 정했고 여기는 그리기만 한다(같은 규칙이 화면에도 살면 두 벌이 된다).
const ACTOR_LABEL: Record<TimelineRow["actor"], string> = { llm: "LLM", user: "내가" };

export function ConceptChangeLog(props: { methodId: string; rows: TimelineRow[] }) {
  const { methodId, rows } = props;
  if (rows.length === 0) return null; // 이력이 없는 개념(갓 만들어진 것)은 블록째 없다
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>변경 이력</h2>
      {rows.map((r, i) => (
        <div
          key={r.revisionId ?? `s${i}`}
          style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}
        >
          <span style={{ flex: "0 0 84px", fontSize: FS_BADGE, color: "var(--muted)" }}>{fmtAbs(r.at)}</span>
          <span style={{ flex: "0 0 36px", fontSize: FS_BADGE, color: "var(--muted)" }}>{ACTOR_LABEL[r.actor]}</span>
          <span style={{ flex: "0 0 auto", fontSize: FS[0], color: "var(--text)" }}>{r.label}</span>
          <span
            style={{ flex: "1 1 auto", minWidth: 0, fontSize: FS[0], color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
            title={r.reason ?? undefined}
          >
            {r.reason}
          </span>
          {/* 되돌리기는 원장 행에만, 그중 **method_id별 최신 applied merge|rename** 한 행에만 선다
              (loadConceptTimeline revertable · R16) — 화면 술어와 T6 API 술어가 같아야 죽은 버튼이 없다. */}
          {r.revertable && r.revisionId != null && (
            <RevertButton methodId={methodId} revisionId={r.revisionId} />
          )}
        </div>
      ))}
    </section>
  );
}
