// 변경 소식 카드(§9 소비자, 07-18) — 주간 수확이 감지한 변화(게재 전환·피인용 급증·순위 개선).
// 이벤트 title은 방출 시점의 완성문 — 여기서 재구성하지 않는다(paper_events가 사실 로그).
import Link from "next/link";
import type { RecentEvent } from "@/events/paper-events";
import { withFrom } from "@/app/nav-back";

const KIND_LABEL: Record<RecentEvent["kind"], string> = {
  venue_change: "게재",
  citation_surge: "급증",
  rank_change: "순위",
};

export default function NewsCard({ events }: { events: RecentEvent[] }) {
  return (
    <section style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "0.9rem 1rem" }}>
      <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 8 }}>변경 소식 — 최근 14일</div>
      {events.length === 0 ? (
        <div style={{ fontSize: 12, color: "var(--muted)" }}>
          아직 소식이 없습니다 — 주간 수확이 게재 전환·피인용 급증·순위 개선을 여기로 보냅니다.
        </div>
      ) : (
        <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
          {events.map((e) => (
            <li key={e.id} style={{ display: "flex", alignItems: "baseline", gap: 8, minWidth: 0 }}>
              <span style={{ fontSize: 10, color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 5, padding: "0 4px", flex: "0 0 auto" }}>
                {KIND_LABEL[e.kind]}
              </span>
              <Link
                href={withFrom(`/papers/${e.paperId}`, "/")}
                title={e.title}
                style={{ fontSize: 12, color: "var(--text)", textDecoration: "none", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
              >
                {e.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
