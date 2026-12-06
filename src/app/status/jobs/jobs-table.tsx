/**
 * /status/jobs 잡 표(스펙 §6-3) — 서버 컴포넌트(지시어 없음). 열 머리 5 + 그룹 2(LLM → 수확).
 * 그룹·순서는 labels.groupRows 한 벌(입력 순서를 믿지 않는다). 행 조작은 JobRow(클라)가 든다.
 * 좁은 화면에서는 표를 가로 스크롤로 감싼다(열 5 + 조작 칸을 접으면 "한 줄에 판단에 필요한 것"이 깨진다).
 * 호출 종류 시안(?kinds=): detail은 종류가 둘 이상인 잡의 펼침 안(kindsSlot), rows는 그 잡 줄 아래 늘 보이는 들여 쓴 줄(kindsBelow)에 놓는다.
 * 종류가 하나뿐인 잡에는 종류 줄을 그리지 않는다(설계 §7.2 — 잡 줄이 곧 그 종류) — 대신 펼침의 "모델" 줄(modelSlot)이 그 종류의 모델 칸(ModelCell)을 보인다. table은 여기 아무것도 놓지 않는다 — 표 한 장은 page가 잡 표 아래에 둔다.
 */
import type { JobId } from "@/jobs/ids";
import type { JobRowView, RunView } from "@/jobs/view";
import JobRow from "./job-row";
import { KindIndentRows, KindTable } from "./kind-rows";
import ModelCell from "./model-cell";
import { JOB_GRID, JOB_HEADERS, JOB_NUM_HEADERS, NUM_CELL, groupRows, type KindsVariant, type ModelVariant } from "./labels";
import { FS, FS_BADGE, GAP, TABLE_ROW_H } from "@/app/home/home-scale";

export default function JobsTable(props: {
  jobs: readonly JobRowView[];
  recentByJob: Partial<Record<JobId, RunView[]>>;
  now: number;
  kinds: KindsVariant;
  modelVariant: ModelVariant;
  /** 종류별 기록이 시작된 날(JobsStateView.kindsSince) — 7일보다 짧으면 표 머리 곁말이 시작 날짜를 밝힌다. */
  since: string | null;
}) {
  const groups = groupRows(props.jobs);
  return (
    <div style={{ overflowX: "auto" }}>
      <div style={{ minWidth: 780 }}>
        {/* 머리도 행과 같은 높이·여백(TABLE_ROW_H·GAP.inner) — 숫자 열 머리는 칸과 같이 우측(NUM_CELL). */}
        <div
          data-part="head"
          style={{
            display: "grid", gridTemplateColumns: JOB_GRID, gap: GAP.inner, alignItems: "center", minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner}px`,
            borderBottom: "1px solid var(--border)", fontSize: FS_BADGE, color: "var(--muted)",
          }}
        >
          {JOB_HEADERS.map((h) => <span key={h} style={JOB_NUM_HEADERS.has(h) ? NUM_CELL : undefined}>{h}</span>)}
          <span />
        </div>
        {groups.map((g) => (
          <section key={g.group} data-group={g.group}>
            <h3 style={{ fontSize: FS[0], fontWeight: 600, margin: "0.8rem 0 0.2rem", color: "var(--text)" }}>{g.label}</h3>
            {g.rows.map((r) => (
              <JobRow
                key={r.id}
                row={r}
                recent={props.recentByJob[r.id] ?? []}
                now={props.now}
                kindsSlot={props.kinds === "detail" && r.kinds.length >= 2
                  ? <KindTable rows={r.kinds} modelVariant={props.modelVariant} since={props.since} now={props.now} />
                  : undefined}
                modelSlot={r.kinds.length === 1 ? <ModelCell row={r.kinds[0]} variant={props.modelVariant} /> : undefined}
                kindsBelow={props.kinds === "rows" && r.kinds.length >= 2
                  ? <KindIndentRows rows={r.kinds} modelVariant={props.modelVariant} since={props.since} now={props.now} />
                  : undefined}
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
