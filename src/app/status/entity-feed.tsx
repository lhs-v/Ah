// /status 내부 피드 "페이지 갱신"(Pass D 프런트 Task 5 · 스펙 §7-6) — LLM(Pass D)·사용자가 우리 층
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
    /* 실행 이력 행과 같은 행 문법 — flex·상대+절대 시각 2줄 84px 열(status/page.tsx runRow). */
    <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 84px", display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{fmtWhen(r.createdAt, now)}</span>
        <span style={{ fontSize: 10, color: "var(--muted)", opacity: 0.75 }}>{fmtAbs(r.createdAt)}</span>
      </span>
      <Link
        href={href}
        title={r.name}
        style={{ flex: "0 0 150px", fontSize: 13, color: "var(--link)", textDecoration: "none", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
      >
        {r.name}
      </Link>
      <span style={{ flex: "0 0 72px", fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {SECTION_LABEL_BY_KIND[r.kind][r.sectionKey]}
      </span>
      {/* actionLabel — FeedRow.action은 string(SQL 필터라 안 좁혀짐)이라 폴백 조회(entity-labels.ts). */}
      <span style={{ flex: "0 0 56px", fontSize: 12, color: "var(--text)" }}>{actionLabel(r.action)}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={detail}>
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
      <h2 style={{ fontSize: 15, fontWeight: 600, marginBottom: 4 }}>페이지 갱신</h2>
      <p style={{ fontSize: 12, color: "var(--muted)", marginTop: 0, marginBottom: 8 }}>
        개념·분야·벤치마크·저자·기관 페이지의 절 본문이 실제로 바뀐 기록 — LLM 보강(Pass D · 저자·기관 검증기)과 내 직접 수정.
      </p>
      <div>{rows.map((r, i) => feedRow(r, i, now))}</div>
    </section>
  );
}
