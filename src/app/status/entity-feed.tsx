// /status 내부 피드 "페이지 갱신"(Pass D 프런트 Task 5 · 스펙 §7-6) — LLM(절 보강)·사용자가 우리 층
// (개념·분야·벤치마크 절)의 **본문을 실제로 바꾼** 기록. "변경 소식(Events)"과 별도 섹션인 이유: 그쪽은 외부가
// 논문에 대해 알려온 것(피인용·게재 — paper_events)이고 여기는 내부 변경이라 축이 다르다(사용자 확정
// §7-6 — 한 피드에 섞지 않는다). 잠금 해제는 여기 못 나온다 — 해제는 이력 무기록이 계약이다
// (section-edit.ts unlockSection: 본문 불변이라 행을 안 남긴다).
//
// 페이지에서 분리한 순수 렌더 컴포넌트 — rows는 페이지가 recentEntityRevisions로 읽어 내려준다.
// 페이지 전체는 async 서버 컴포넌트라 renderToStaticMarkup이 못 돌므로, 정적 렌더 테스트
// (tests/home/entity-feed-render.test.tsx)가 서려면 이 경계가 필요하다.

import Link from "next/link";
import type { FeedRow } from "@/classify/entity-history";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { SECTION_LABEL_BY_KIND, actionLabel } from "@/app/entity-labels";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtWhen } from "@/app/format-time";
import { FS, FS_BADGE, GAP, TABLE_ROW_H } from "@/app/home/home-scale";

// /status 화면 공용 치수(10-07 통일 3묶음 — 상태 화면은 글자 리터럴까지 홈 표 값으로). page.tsx(실행 이력·절 머리)가 같이 쓴다 —
// page.tsx는 Next 규약상 다른 값을 export할 수 없어 피드 부품 파일이 정본 자리다.
/** 절 제목 — 홈 표의 섹션 라벨(FS_BADGE 11 · 자간 0.8 · 대문자 · 흐린색; pending-block·next-read-block과 같은 글자). 옛 15px 600. */
export const SECTION_H2: React.CSSProperties = {
  fontSize: FS_BADGE, fontWeight: 600, letterSpacing: 0.8, textTransform: "uppercase", color: "var(--muted)", margin: `0 0 ${GAP.inner}px`,
};
/** 이력·피드 행 — 견주기(표)와 같은 한 줄 행(TABLE_ROW_H 32 · 좌우 GAP.inner · 위아래 여백 0 · 본문 FS[0]). 옛 "0.45rem 0.4rem"·12/10/13px. */
export const LINE_ROW: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: GAP.inner, minHeight: TABLE_ROW_H, padding: `0 ${GAP.inner}px`,
  borderBottom: "1px solid var(--border)", minWidth: 0, fontSize: FS[0],
};
/** 시각 칸 폭 — 한 줄 행이라 상대·절대를 "3분 전 · 09-23 11:57" 한 줄로 병기(절대 병기는 사용자 요청 08-06): 13px ≈ 19자 → 152(8pt). 옛 84 두 줄. */
export const TIME_COL_W = 152;
export const timeCell: React.CSSProperties = { flex: `0 0 ${TIME_COL_W}px`, color: "var(--muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };
export const clip: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

function feedRow(r: FeedRow, i: number, now: number) {
  // 뒷부분(논문명 · reason)은 **LLM 행에만** — user_edit 행은 sourcePaperTitle·reason이 계약상
  // null(section-edit.ts:87)이고, 설령 값이 있어도 사용자 행위에 "~때문에"류 인과 덧말을 붙이면
  // 거짓이 된다(앞 리뷰 경고 1). user 행은 action 라벨 "직접 수정"이 전부다.
  const detail = r.actor === "llm" ? [r.sourcePaperTitle, r.reason].filter((x) => x != null).join(" · ") : "";
  // 엔티티 이름 → 그 페이지(개념/분야/벤치마크). ?from=으로 백링크가 상태로 복귀(W2-1 규약).
  // href는 kind 화면 테이블에서(entity-kind-ui.ts — E-Task 1). 삼항 시절 benchmark 갈래가 빠지면
  // 이분 폴백이 /tasks/<slug> 404로 흘렸다(Task 1 리뷰가 찾은 구멍 — 이제 Record 전수성이 컴파일에서
  // 막고, href 계약 자체는 여전히 여기 렌더 테스트가 못박는다).
  const href = withFrom(ENTITY_PAGE_HREF[r.kind](r.slug), "/status");
  return (
    /* 실행 이력 행과 같은 행 문법(LINE_ROW — status/page.tsx runRow) — 시각 한 줄 병기 열 TIME_COL_W. 이름 150·절 72·행위 56은 그 칸의 가장 긴 글자가
       한 줄에 드는 폭(열 순서 = 중요도: 언제 → 무엇이 → 어느 절이 → 어떻게 → 근거). */
    <div key={i} style={LINE_ROW}>
      <span style={timeCell}>{fmtWhen(r.createdAt, now)} · {fmtAbs(r.createdAt)}</span>
      <Link href={href} title={r.name} style={{ flex: "0 0 150px", color: "var(--link)", textDecoration: "none", ...clip }}>
        {r.name}
      </Link>
      <span style={{ flex: "0 0 72px", color: "var(--muted)", ...clip }}>
        {SECTION_LABEL_BY_KIND[r.kind][r.sectionKey]}
      </span>
      {/* actionLabel — FeedRow.action은 string(SQL 필터라 안 좁혀짐)이라 폴백 조회(entity-labels.ts). */}
      <span style={{ flex: "0 0 56px", color: "var(--text)" }}>{actionLabel(r.action)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--muted)", ...clip }} title={detail}>
        {detail}
      </span>
    </div>
  );
}

export function EntityFeedSection(props: { rows: FeedRow[]; now: number }) {
  const { rows, now } = props;
  if (rows.length === 0) return null; // 0건이면 섹션 자체 생략 — 빈 틀은 정보가 없다(변경 소식과 같은 판단)
  return (
    <section>
      <h2 style={SECTION_H2}>페이지 갱신</h2>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0, marginBottom: GAP.inner }}>
        개념·태스크·벤치마크·저자·기관 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(절 보강 · 저자·기관 검증기)과 내 직접 수정.
      </p>
      <div>{rows.map((r, i) => feedRow(r, i, now))}</div>
    </section>
  );
}
