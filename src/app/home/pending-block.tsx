/**
 * 판단 대기(2026-10-02 "홈 재설계 — 스포트라이트 모듈" 스펙 §5 요소 12 · §6) — 사람이 판단해야 끝나는 덱의 남은 수.
 * 카드가 아니라 고정 자리다(SP2). 서버 컴포넌트, 순수 props — 수는 loadOpsQueueCounts 그대로(nav 뱃지·/status와 같은
 * 계산 한 벌, 홈 요청에서 한 번만 부른다).
 *
 *   행 40px: 수(17px 600 --accent-gold, 폭 40 오른쪽 정렬) + 이름 + →. 수가 정보라 먼저, 이름이 목적지(정보 향기).
 *   순서 고정(자리 기억) — 앞 셋은 덱 순환 표(QUEUE_DECKS) 그대로, 넷째 큐레이터 제안은 덱 순환에 없는 덱이라 여기서 잇는다.
 *   0건 행은 없고 전부 0이면 블록도 없다(Material badge — 0이면 숨김). 상태 한 줄의 "대기열 N" 합계를 이 블록이 이름으로 대신한다.
 */
import Link from "next/link";
import type { OpsQueueCounts } from "@/ops/status-data";
import { QUEUE_DECKS, type QueueDeck } from "@/ops/queue-cycle";
import { withFrom } from "@/app/nav-back";
import { tKo } from "@/app/terms";
import { FS, FS_BADGE, GAP, PENDING_COUNT_W, PENDING_ROW_H } from "./home-scale";

/** 블록 제목 — 용어 표 한 벌(R9). */
export const PENDING_TITLE = tKo("pending");

/** 인용 확인 · 인박스 여정 · 출처 확정(덱 순환과 같은 표) · 개념 제안(→ /concepts/proposals — status-data OpsQueueCounts.curate). */
export const PENDING_ROWS: QueueDeck[] = [
  ...QUEUE_DECKS,
  { key: "curate", href: "/concepts/proposals", label: tKo("conceptProposals") },
];

export default function PendingBlock({ counts }: { counts: OpsQueueCounts }) {
  const rows = PENDING_ROWS.filter((r) => counts[r.key] > 0);
  if (rows.length === 0) return null; // 기다리는 판단이 없으면 자리도 없다
  return (
    <section aria-label={PENDING_TITLE} style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      <span style={{ fontSize: FS_BADGE, letterSpacing: 0.8, color: "var(--muted)" }}>{PENDING_TITLE}</span>
      <ul style={{ margin: 0, padding: 0, listStyle: "none" }}>
        {rows.map((r) => (
          <li key={r.key}>
            <Link
              href={withFrom(r.href, "/")}
              className="pending-row"
              style={{
                display: "flex", alignItems: "center", gap: GAP.inner, height: PENDING_ROW_H, boxSizing: "border-box",
                borderBottom: "1px solid var(--border)", textDecoration: "none", paddingRight: GAP.inner,
              }}
            >
              <span
                style={{
                  width: PENDING_COUNT_W, flex: "0 0 auto", textAlign: "right", fontSize: FS[1], fontWeight: 600,
                  fontVariantNumeric: "tabular-nums", color: "var(--accent-gold)",
                }}
              >
                {counts[r.key]}
              </span>
              <span style={{ flex: 1, minWidth: 0, fontSize: FS[0], color: "var(--text)" }}>{r.label}</span>
              <span aria-hidden style={{ fontSize: FS[0], color: "var(--muted)" }}>→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
