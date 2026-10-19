// /status 내부 피드 "페이지 갱신"(Pass D 프런트 Task 5 · 스펙 §7-6) — LLM(절 보강)·사용자가 우리 층
// (개념·분야·벤치마크 절)의 **본문을 실제로 바꾼** 기록. "변경 소식(Events)"과 별도 섹션인 이유: 그쪽은 외부가
// 논문에 대해 알려온 것(피인용·게재 — paper_events)이고 여기는 내부 변경이라 축이 다르다(사용자 확정
// §7-6 — 한 피드에 섞지 않는다). 잠금 해제는 여기 못 나온다 — 해제는 이력 무기록이 계약이다
// (section-edit.ts unlockSection: 본문 불변이라 행을 안 남긴다).
//
// 페이지에서 분리한 순수 렌더 컴포넌트 — rows는 페이지가 recentEntityRevisions로 읽어 내려준다.
// 페이지 전체는 async 서버 컴포넌트라 renderToStaticMarkup이 못 돌므로, 정적 렌더 테스트
// (tests/home/entity-feed-render.test.tsx)가 서려면 이 경계가 필요하다.
//
// 2026-10-19 /status 한 화면(상태 살피기 — Few "single screen" · Shneiderman "overview first, details on demand"): /status는 최근
// PREVIEW_ROWS건 + "모두 보기 N →"만 보이고, 전체는 드릴다운 /status/feed가 같은 행 부품(FeedLine)으로 보인다. /status의 피드는
// 2열의 오른쪽 열(38%)에 서므로 행이 좁은 꼴(compact — 시각은 상대만·근거 칸 없음)을 쓴다.

import Link from "next/link";
import type { FeedRow } from "@/classify/entity-history";
import { ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { SECTION_LABEL_BY_KIND, actionLabel } from "@/app/entity-labels";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtRecent, fmtWhen } from "@/app/format-time";
import { FS, FS_BADGE, GAP, LIST_TIME_W, TABLE_ROW_H } from "@/app/home/home-scale";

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
/** 좁은 열(/status 오른쪽 38%)의 시각 칸 — 홈 목록 행과 같은 LIST_TIME_W 56("12분 전"·"09-26")·상대만, 절대 시각은 title(호버). */
export const compactTimeCell: React.CSSProperties = {
  flex: `0 0 ${LIST_TIME_W}px`, color: "var(--muted)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", overflow: "hidden",
};
export const clip: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };

// ── 한 화면 + 드릴다운(2026-10-19) — 수는 목록 길이라 치수 표(home-scale) 밖이다 ─────────────────────────────
/** /status 변경 소식·페이지 갱신이 보이는 최근 건수 — 오른쪽 열 두 절이 실행 이력(RUN_PREVIEW_ROWS) 높이 **안에** 서는 수.
 *  2026-10-19 실측(1440×900, 운영 모드): 3건이면 오른쪽 열 = 절 둘(제목 24 + 행 33×3) + 간격 24 = 270 > 왼쪽 실행 이력 222 → 전체 920(20 넘침).
 *  2건이면 204 ≤ 222라 왼쪽이 줄 높이를 정하고 전체 ≈ 872. 살피기 목적엔 "새 일이 있나" 두 줄이면 되고 나머지는 "모두 보기 N →". */
export const PREVIEW_ROWS = 2;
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

/** 0건 줄 — 0건이어도 절 제목과 "없음"을 남긴다(인박스 0건 흐름 규칙과 같다: 자리가 사라지면 격자가 흔들린다). 행과 같은 높이. */
export function EmptyLine() {
  return <div style={{ ...LINE_ROW, borderBottom: "none", color: "var(--muted)" }}>없음</div>;
}

/**
 * 페이지 갱신 한 행 — /status(compact)와 /status/feed(전폭)가 같은 부품을 쓴다. from = 이 행이 사는 화면(엔티티 링크의 ?from=).
 * 전폭: 시각(상대 · 절대 TIME_COL_W) · 이름 150 · 절 72 · 행위 56 · 근거(나머지). compact: 시각(상대 LIST_TIME_W) · 이름(나머지) · 절 · 행위.
 */
export function FeedLine(props: { r: FeedRow; now: number; from: string; compact?: boolean }) {
  const { r, now, from, compact = false } = props;
  // 뒷부분(논문명 · reason)은 **LLM 행에만** — user_edit 행은 sourcePaperTitle·reason이 계약상
  // null(section-edit.ts:87)이고, 설령 값이 있어도 사용자 행위에 "~때문에"류 인과 덧말을 붙이면
  // 거짓이 된다(앞 리뷰 경고 1). user 행은 action 라벨 "직접 수정"이 전부다.
  const detail = r.actor === "llm" ? [r.sourcePaperTitle, r.reason].filter((x) => x != null).join(" · ") : "";
  // 엔티티 이름 → 그 페이지(개념/분야/벤치마크). ?from=으로 백링크가 이 화면으로 복귀(W2-1 규약).
  // href는 kind 화면 테이블에서(entity-kind-ui.ts — E-Task 1). 삼항 시절 benchmark 갈래가 빠지면
  // 이분 폴백이 /tasks/<slug> 404로 흘렸다(Task 1 리뷰가 찾은 구멍 — 이제 Record 전수성이 컴파일에서
  // 막고, href 계약 자체는 여전히 여기 렌더 테스트가 못박는다).
  const href = withFrom(ENTITY_PAGE_HREF[r.kind](r.slug), from);
  const when = fmtRecent(r.createdAt, now);
  return (
    /* 실행 이력 행과 같은 행 문법(LINE_ROW) — 이름 150·절 72·행위 56은 그 칸의 가장 긴 글자가 한 줄에 드는 폭
       (열 순서 = 중요도: 언제 → 무엇이 → 어느 절이 → 어떻게 → 근거). */
    <div style={LINE_ROW}>
      {compact
        ? <span style={compactTimeCell} title={when.abs}>{when.text}</span>
        : <span style={timeCell}>{fmtWhen(r.createdAt, now)} · {fmtAbs(r.createdAt)}</span>}
      <Link href={href} title={r.name} style={{ flex: compact ? "1 1 auto" : "0 0 150px", minWidth: 0, color: "var(--link)", textDecoration: "none", ...clip }}>
        {r.name}
      </Link>
      <span style={{ flex: "0 0 72px", color: "var(--muted)", ...clip }}>
        {SECTION_LABEL_BY_KIND[r.kind][r.sectionKey]}
      </span>
      {/* actionLabel — FeedRow.action은 string(SQL 필터라 안 좁혀짐)이라 폴백 조회(entity-labels.ts). */}
      <span style={{ flex: "0 0 56px", color: "var(--text)" }} title={compact && detail !== "" ? detail : undefined}>{actionLabel(r.action)}</span>
      {!compact && (
        <span style={{ flex: "1 1 auto", minWidth: 0, color: "var(--muted)", ...clip }} title={detail}>
          {detail}
        </span>
      )}
    </div>
  );
}

/** 드릴다운 /status/feed의 표 — 열 머리(행과 같은 LINE_ROW·열 폭) + 전폭 행. 0건이면 "없음". */
export function FeedTable(props: { rows: FeedRow[]; now: number }) {
  const { rows, now } = props;
  if (rows.length === 0) return <EmptyLine />;
  return (
    <div>
      <div style={{ ...LINE_ROW, fontSize: FS_BADGE, color: "var(--muted)" }}>
        <span style={timeCell}>언제</span>
        <span style={{ flex: "0 0 150px" }}>이름</span>
        <span style={{ flex: "0 0 72px" }}>절</span>
        <span style={{ flex: "0 0 56px" }}>행위</span>
        <span style={{ flex: "1 1 auto", minWidth: 0 }}>근거</span>
      </div>
      {rows.map((r, i) => <FeedLine key={i} r={r} now={now} from="/status/feed" />)}
    </div>
  );
}

/** /status의 페이지 갱신 절 — 최근 PREVIEW_ROWS건(좁은 행) + "모두 보기 N →" /status/feed. 0건이면 제목 + "없음". */
export function EntityFeedSection(props: { rows: FeedRow[]; total: number; now: number }) {
  const { rows, total, now } = props;
  return (
    <section>
      <SectionHead title="페이지 갱신" about={FEED_ABOUT} more={{ href: "/status/feed", n: total }} />
      {rows.length === 0
        ? <EmptyLine />
        : <div>{rows.slice(0, PREVIEW_ROWS).map((r, i) => <FeedLine key={i} r={r} now={now} from="/status" compact />)}</div>}
    </section>
  );
}
