// "누구인가" ③(저자 스펙 §9) — definition 절(ENTITY_MARKDOWN.author = ConceptMarkdown) + 출처 배지. 없으면
// verdict별 문구: ambiguous(정체성 미확정 — 절 미저장이 계약 §5.1) · corrected(교정 회차는 절을 쓰지 않는다 —
// 버킷 2가 스냅샷 후 첫 프로필을 자동 작성) · 그 외 "아직 프로필이 없습니다". 벤치마크 상세 정의 블록 동형.
//   ⚠ corrected 문구는 **profile_snapshot_at_refresh가 아직 null일 때만** — 그 값이 섰다는 것은 갱신 회차가
//     이미 돌았다는 뜻이라(§8.4 base 갱신) "다음 저자 프로필 잡 뒤 자동 작성"은 거짓 약속이 된다. 그 경우엔
//     일반 문구로 떨어뜨린다(절이 잠겼거나 no_change로 끝난 것 — 사용자가 갱신 버튼을 다시 누를 수 있다).

import type { AuthorDetail } from "@/classify/lens-queries";
import { descriptionSourceLabel } from "@/classify/entity-description";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
// 깊이 읽기(2026-10-07 통일 2묶음): 정의 본문의 글 열 640은 home-scale 정본(옛 760) — benchmarks·tasks의 정의 컨테이너와 같은 값.
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";

export function AuthorProfileSection({ detail: d }: { detail: AuthorDetail }) {
  const Markdown = ENTITY_MARKDOWN.author;
  const sourceLabel = descriptionSourceLabel(d.description.source);
  if (d.description.text) {
    return (
      <div style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
        {sourceLabel && <div style={{ fontSize: FS[0], color: "var(--muted)", marginBottom: 6 }}>{sourceLabel}</div>}
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.identityVerdict === "ambiguous"
    ? "정체성 미확정 — 프로필 생략"
    : d.identityVerdict === "corrected" && d.profileSnapshotAtRefresh == null
      ? "교정됨 — 다음 저자 프로필 잡 뒤 자동 작성"
      : "아직 프로필이 없습니다.";
  return <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 16 }}>{text}</p>;
}
