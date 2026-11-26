// /status 내부 피드 "페이지 갱신"(Pass D 프런트 Task 5 · 스펙 §7-6) — LLM(절 보강)·사용자가 우리 층
// (개념·분야·벤치마크 절)의 **본문을 실제로 바꾼** 기록. "변경 소식(Events)"과 별도 섹션인 이유: 그쪽은 외부가
// 논문에 대해 알려온 것(피인용·게재 — paper_events)이고 여기는 내부 변경이라 축이 다르다(사용자 확정
// §7-6 — 한 피드에 섞지 않는다). 잠금 해제는 여기 못 나온다 — 해제는 이력 무기록이 계약이다
// (section-edit.ts unlockSection: 본문 불변이라 행을 안 남긴다).
//
// 페이지에서 분리한 순수 렌더 컴포넌트 — 줄 재료는 페이지가 recentEntityRevisions로 읽어 change-groups.ts로 묶어 내려준다.
// 페이지 전체는 async 서버 컴포넌트라 renderToStaticMarkup이 못 돌므로, 정적 렌더 테스트
// (tests/home/entity-feed-render.test.tsx)가 서려면 이 경계가 필요하다.
//
// 2026-10-19 /status 한 화면(상태 살피기 — Few "single screen" · Shneiderman "overview first, details on demand"): /status는 최근
// PREVIEW_ROWS줄 + "모두 보기 N →"만 보이고, 전체는 드릴다운 /status/feed가 같은 줄 부품(change-log.tsx FeedRows — 2026-11-26)으로 보인다.
// 줄 꼴은 칸 폭이 정한다(globals.css .cl-* 컨테이너 질의) — /status 오른쪽 열(38%)에서는 두 줄 꼴이 된다.

import Link from "next/link";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import type { FeedGroup } from "./change-groups";
import { FeedRows } from "./change-log";

// /status 화면 공용 치수(10-07 통일 3묶음 — 상태 화면은 글자 리터럴까지 홈 표 값으로). page.tsx(실행 이력·절 머리)가 같이 쓴다 —
// page.tsx는 Next 규약상 다른 값을 export할 수 없어 피드 부품 파일이 정본 자리다.
/** 절 제목 — 홈 표의 섹션 라벨(FS_BADGE 11 · 자간 0.8 · 대문자 · 흐린색; pending-block·next-read-block과 같은 글자). 옛 15px 600. */
export const SECTION_H2: React.CSSProperties = {
  fontSize: FS_BADGE, fontWeight: 600, letterSpacing: 0.8, textTransform: "uppercase", color: "var(--muted)", margin: `0 0 ${GAP.inner}px`,
};
export const clip: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

// ── 한 화면 + 드릴다운(2026-10-19) — 수는 목록 길이라 치수 표(home-scale) 밖이다 ─────────────────────────────
/** /status 변경 소식·페이지 갱신이 보이는 최근 줄 수(2026-11-26부터 묶은 줄 — 같은 논문의 같은 소식·한 번에 고친 절들이 한 줄) — 오른쪽 열 두 절이 실행 이력(RUN_PREVIEW_ROWS) 높이 **안에** 서는 수.
 *  2026-10-19 실측(1440×900, 운영 모드): 3건이면 오른쪽 열 = 절 둘(제목 24 + 행 33×3) + 간격 24 = 270 > 왼쪽 실행 이력 222 → 전체 920(20 넘침).
 *  2건이면 204 ≤ 222라 왼쪽이 줄 높이를 정하고 전체 ≈ 872. 살피기 목적엔 "새 일이 있나" 두 줄이면 되고 나머지는 "모두 보기 N →". */
export const PREVIEW_ROWS = 2;
/** 미리보기 줄을 묶으려고 읽는 행 수 — 페이지 갱신 한 줄은 절 넷까지 묶으므로 PREVIEW_ROWS × 8이면 두 줄을 채운다. */
export const PREVIEW_LOAD = PREVIEW_ROWS * 8;
/** /status 실행 이력 행 수 — 접힘(details) 없이 고정(목록이 자라도 화면 높이 불변). 전체는 /status/jobs 이력 표. */
export const RUN_PREVIEW_ROWS = 5;
/** 드릴다운(/status/events·/status/feed) 한 화면의 상한 — 넘으면 머리가 "N건 중 최근 M건"이라 말한다. */
export const DRILL_LIMIT = 500;
/** 변경 소식의 창(일) — /status 미리보기·"모두 보기 N"·/status/events가 같은 창을 센다(옛 /status 14일 → 드릴다운과 한 벌). */
export const EVENTS_DAYS = 90;

/** 드릴다운 머리의 건수 — 상한에서 잘렸으면 "N건 중 최근 M건", 아니면 "N건"(몇 건을 못 보는지 숨기지 않는다). */
export function drillCountText(total: number, shown: number): string {
  return shown < total ? `${total}건 중 최근 ${shown}건` : `${total}건`;
}

/** 페이지 갱신이 무엇인지 — /status에서는 절 제목의 title(호버), /status/feed에서는 머리 설명 문단. */
export const FEED_ABOUT = "개념·태스크·벤치마크·저자·기관 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(절 보강 · 저자·기관 검증기)과 내 직접 수정.";

/** 절 머리 — 제목 + (있으면) "모두 보기 N →" 드릴다운 링크. 실행 이력·변경 소식·페이지 갱신이 같은 머리를 쓴다. */
export function SectionHead(props: { title: string; about?: string; more?: { href: string; n: number } }) {
  const { title, about, more } = props;
  return (
    <h2 style={SECTION_H2} title={about}>
      {title}
      {more && (
        <>
          {" "}
          <Link href={more.href} style={{ fontWeight: 400, color: "var(--link)", textDecoration: "none" }}>모두 보기 {more.n} →</Link>
        </>
      )}
    </h2>
  );
}

/** /status의 페이지 갱신 절 — 최근 PREVIEW_ROWS줄(한 페이지를 한 번에 고친 절들은 한 줄) + "모두 보기 N →" /status/feed. 0건이면 제목 + "없음".
 *  줄은 드릴다운 /status/feed와 같은 부품(change-log.tsx FeedRows) · 재료는 change-groups.ts(2026-11-26 — 옛 FeedLine·FeedTable 걷음). */
export function EntityFeedSection(props: { groups: FeedGroup[]; total: number }) {
  const { groups, total } = props;
  return (
    <section>
      <SectionHead title="페이지 갱신" about={FEED_ABOUT} more={{ href: "/status/feed", n: total }} />
      <FeedRows groups={groups} />
    </section>
  );
}
