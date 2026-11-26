import RowLink from "@/app/row-link";
import { withFrom } from "@/app/nav-back";
import type { ConceptDetail } from "@/classify/lens-queries";
import { UnlinkAutoButton } from "./unlink-auto-button";
import { FS } from "@/app/home/home-scale";

// 개념 페이지 ④ 사용 타임라인(연도순) + 행마다 [자동 링크 빼기](§5). 버튼은 source='note_auto' 행에만
// 선다 — 사람이 승인한 링크(note)·재수확 링크(cwc·mentions)는 "묻지 않고 붙은 것"이 아니라 대상이 아니다.
//
// ⚠ 행 전체를 <RowLink>로 감싸지 않는다: 그 안에 버튼을 넣으면 클릭이 링크에 먹혀 [빼기]가 눌리는 대신
// 논문 페이지로 이동한다(중첩 인터랙티브 요소). 그래서 행은 <div>이고 **제목만** 링크다.
export function ConceptUsageTimeline(props: { detail: ConceptDetail }) {
  const { detail } = props;
  const backPath = `/concepts/${detail.slug}`;
  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>사용 타임라인</h2>
      {detail.usage.length === 0 ? (
        <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 서재에 사용 논문이 없습니다.</p>
      ) : (
        detail.usage.map((u) => (
          <div
            key={u.id}
            style={{ display: "flex", alignItems: "baseline", gap: 10, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}
          >
            <span style={{ fontSize: FS[0], color: "var(--muted)", flex: "0 0 auto", width: 40 }}>{u.year ?? "—"}</span>
            <RowLink
              href={withFrom(`/papers/${u.id}`, backPath)}
              style={{ fontSize: FS[0], color: "var(--text)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", flex: 1, minWidth: 0 }}
            >
              {u.title ?? "(제목 인식 중)"}
            </RowLink>
            {u.source === "note_auto" && <UnlinkAutoButton methodId={detail.methodId} paperId={u.id} />}
          </div>
        ))
      )}
    </section>
  );
}
