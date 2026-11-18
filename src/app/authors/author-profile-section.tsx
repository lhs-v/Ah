// 자동으로 쓴 소개 전문(기관 스펙 §17.4 저자 — 2단계: 읽는 흐름 밖, `▸ 관리` 안). definition 절(ENTITY_MARKDOWN.author = ConceptMarkdown)을 그대로
// 보이고, 출처·✎·수정 이력은 그 아래 EntitySectionsView가 잇는다(기관 관리 "자동으로 쓴 소개 전문"과 같은 자리). 옛 출처 배지("정리됨" — 내부 말)는 없다.
// 없을 때의 문구는 **왜 없는지**를 쉬운 말로 말한다(§17.1 규칙 3 — 잡·러너 대신): 신원이 모호해 쓰지 않음 · 신원을 바로잡은 뒤 다음 자동 처리에서 씀 ·
// 아직 없음.
//   ⚠ "바로잡은 뒤 다음 자동 처리에서 씀"은 **profile_snapshot_at_refresh가 아직 null일 때만** — 그 값이 섰다는 것은 갱신 회차가 이미 돌았다는 뜻이라
//     약속이 거짓이 된다. 그 경우엔 일반 문구로 떨어뜨린다(절이 잠겼거나 변화 없음으로 끝난 것 — 사용자가 갱신 요청을 다시 누를 수 있다).

import type { AuthorDetail } from "@/classify/lens-queries";
import { ENTITY_MARKDOWN } from "@/app/entity-kind-ui";
// 깊이 읽기(2026-10-07 통일 2묶음): 정의 본문의 글 열 640은 home-scale 정본(옛 760) — benchmarks·tasks의 정의 컨테이너와 같은 값.
import { FS, READ_MEASURE_W } from "@/app/home/home-scale";

export const PROFILE_AMBIGUOUS_TEXT = "신원이 모호해 소개를 쓰지 않았습니다.";
export const PROFILE_CORRECTED_TEXT = "신원을 바로잡았습니다 — 다음 자동 처리에서 소개를 씁니다.";
export const PROFILE_NONE_TEXT = "아직 자동으로 쓴 소개가 없습니다.";

export function AuthorProfileSection({ detail: d }: { detail: AuthorDetail }) {
  const Markdown = ENTITY_MARKDOWN.author;
  if (d.description.text) {
    return (
      <div style={{ maxWidth: READ_MEASURE_W }}>
        <Markdown content={d.description.text} />
      </div>
    );
  }
  const text = d.identityVerdict === "ambiguous"
    ? PROFILE_AMBIGUOUS_TEXT
    : d.identityVerdict === "corrected" && d.profileSnapshotAtRefresh == null
      ? PROFILE_CORRECTED_TEXT
      : PROFILE_NONE_TEXT;
  return <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>{text}</p>;
}
