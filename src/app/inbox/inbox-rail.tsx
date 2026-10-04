/**
 * 인박스 레일(스펙 §3) — 서버 컴포넌트, 순수 props. 맨 위 "판단 대기 N건", 묶음 제목(작은 글자), 흐름 줄(이름 + 수 / 0이면 "없음").
 * 선택된 줄은 왼쪽 막대(좁은 화면은 금색 테두리 칩). 0건 흐름도 남는다(H3 — 비어 있으면 숨기지 않고 상태를 적는다).
 * 수는 loadInboxCounts 한 벌(내비 뱃지·홈 판단 대기·/status와 같은 값). 줄은 링크 — 받은 ?from=을 이어 붙인다
 * (흐름을 옮겨도 백링크의 복귀처를 잃지 않는다). 넓이·막대·칩 전환은 globals.css .inbox-*(960 분기)가 맡는다.
 */
import Link from "next/link";
import { inboxTotal, type InboxCounts } from "@/inbox/counts";
import { STREAM_GROUPS, STREAM_META, type StreamKey } from "@/inbox/streams";
import { tKo } from "@/app/terms";
import { FS, FS_BADGE, GAP, PENDING_COUNT_W, PENDING_ROW_H } from "@/app/home/home-scale";
import { streamHref } from "./stage-parts";

export default function InboxRail({ counts, current, from }: { counts: InboxCounts; current: StreamKey; from: string | null }) {
  const total = inboxTotal(counts);
  return (
    <nav aria-label="판단 흐름" className="inbox-rail">
      <div className="inbox-rail-total" style={{ fontSize: FS[0], color: "var(--text)" }}>
        {tKo("pending")}{" "}
        <strong style={{ color: total > 0 ? "var(--accent-gold)" : "var(--muted)", fontVariantNumeric: "tabular-nums" }}>
          {total > 0 ? `${total}건` : "없음"}
        </strong>
      </div>
      {STREAM_GROUPS.map((g) => (
        <div key={g.key} className="inbox-rail-group">
          <div className="inbox-rail-label" style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>{g.label}</div>
          {g.streams.map((k) => {
            const n = counts[k];
            return (
              <Link
                key={k}
                href={streamHref(k, from)}
                className="inbox-rail-row"
                aria-current={k === current ? "page" : undefined}
                style={{
                  display: "flex", alignItems: "center", gap: GAP.inner, height: PENDING_ROW_H, boxSizing: "border-box",
                  padding: `0 ${GAP.inner}px`, fontSize: FS[0], color: "var(--text)", textDecoration: "none",
                }}
              >
                <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                  {STREAM_META[k].label}
                </span>
                <span
                  style={{
                    minWidth: PENDING_COUNT_W, textAlign: "right", fontVariantNumeric: "tabular-nums",
                    color: n > 0 ? "var(--accent-gold)" : "var(--muted)", fontWeight: n > 0 ? 600 : 400,
                  }}
                >
                  {n > 0 ? n : "없음"}
                </span>
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
