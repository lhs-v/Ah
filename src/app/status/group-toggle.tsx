import Link from "next/link";

/**
 * 시안 토글(AGENTS §1 — 고를 것이 있으면 실제 주소에 두고 사람이 고른 뒤 걷는다 · 2026-11-26): /status/events·/status/feed의
 * 묶어 보기(기본 — 같은 논문의 같은 소식·한 번에 고친 절이 한 줄) ↔ 하나씩 보기(?group=0 — 기록 하나가 한 줄). 백링크 좌표(?from=)는 그대로 잇는다.
 */
export function GroupToggle(props: { path: string; from?: string; merge: boolean }) {
  const { path, from, merge } = props;
  const q = new URLSearchParams();
  if (from) q.set("from", from);
  if (merge) q.set("group", "0");
  const qs = q.toString();
  return (
    <Link href={qs ? `${path}?${qs}` : path} prefetch={false} style={{ color: "var(--link)", textDecoration: "none" }}>
      {merge ? "하나씩 보기" : "묶어 보기"}
    </Link>
  );
}
