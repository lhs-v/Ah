// 절 블록 렌더(Pass D 프런트 Task 2) — 개념·분야 상세 공유 서버 컴포넌트.
// 정의 본문은 페이지가 그린다(lens-queries 불변) — 이 컴포넌트는 그 아래 메타 줄부터:
//   ① 정의 인라인 출처 ② "내 서재에서"(usage 절 — 여기가 usage의 첫 화면) ③ CWC 원문 접이식
//   ④ 전체 이력 접이식. 갱신 후보 배너(Task 4)·편집 ✎(Task 3)는 아직 렌더하지 않는다.
// 조회 없는 순수 렌더 — 절 스냅샷·이력은 페이지가 읽어 내려준다(테스트·재사용이 쉬운 쪽).

import Link from "next/link";
import {
  hasContent, type DescriptionSource, type EntityKind, type EntitySectionEntry, type SectionKey,
} from "@/classify/entity-description";
import type { EntityHistoryView, HistoryRow, SectionProvenance } from "@/classify/entity-history";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtDate, fmtWhen } from "@/app/format-time";

/** 절 화면 라벨. prompts.ts의 PASS_D_SECTION_LABEL은 스스로 "화면 라벨이 아니라 프롬프트용 문구"라
 *  밝힌 질문 형태라 재사용하지 않는다 — 화면은 짧은 이름이 맞고, 그 단일 원천이 여기다. */
const SECTION_LABEL: Record<SectionKey, string> = { definition: "정의", usage: "내 서재에서" };

/** action → 화면 라벨. HistoryRow.action이 no_change 빠진 정밀 유니언이라 Record가 전수성을 강제한다 —
 *  action 값이 늘면 여기가 컴파일에서 깨진다(폴백 문자열로 새 값이 조용히 새는 것을 막는다). */
const ACTION_LABEL: Record<HistoryRow["action"], string> = {
  create: "생성", update: "갱신", user_edit: "직접 수정", revert: "되돌림",
};

const metaLineStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)", marginTop: 6 };

/** 절 인라인 출처 한 줄(§6 목업: `08-04 <논문명> 때문에 갱신 ▸`) — 논문명은 그 논문 링크. */
function InlineSource(props: { p: SectionProvenance; backPath: string; locked: boolean }) {
  const { p, backPath, locked } = props;
  if (p.actor === "user") {
    // "잠김"은 출처(마지막 변경 주체)가 아니라 절의 현재 잠금 상태를 따른다 — 사용자가 수정 후
    // 잠금만 해제한 절(Task 3의 unlock)에 "잠김"이 남아 거짓말하는 것을 막는다.
    return <div style={metaLineStyle}>{fmtDate(p.at)} 내가 수정{locked ? " · 잠김" : ""}</div>;
  }
  return (
    <div style={metaLineStyle}>
      {fmtDate(p.at)}{" "}
      {p.sourcePaperId != null && p.sourcePaperTitle != null ? (
        <>
          <Link href={withFrom(`/papers/${p.sourcePaperId}`, backPath)} style={{ color: "var(--link)", textDecoration: "none" }}>
            {p.sourcePaperTitle}
          </Link>
          {" 때문에 갱신 ▸"}
        </>
      ) : (
        // 촉발 논문이 없는 LLM 변경(여러 논문 일괄 반영 등 — sourcePaperId는 단일일 때만 남는다).
        "LLM 갱신"
      )}
    </div>
  );
}

/** 이력 한 행 — /status 실행 이력과 같은 행 문법(flex·상대+절대 시각 2줄). */
function historyRow(r: HistoryRow, i: number, now: number) {
  const detail = [r.sourcePaperTitle, r.reason].filter((x) => x != null).join(" · ");
  return (
    <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 84px", display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>{fmtWhen(r.createdAt, now)}</span>
        <span style={{ fontSize: 10, color: "var(--muted)", opacity: 0.75 }}>{fmtAbs(r.createdAt)}</span>
      </span>
      <span style={{ flex: "0 0 72px", fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {SECTION_LABEL[r.sectionKey]}
      </span>
      <span style={{ flex: "0 0 56px", fontSize: 12, color: "var(--text)" }}>{ACTION_LABEL[r.action]}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: 12, color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={detail}>
        {detail}
      </span>
    </div>
  );
}

export function EntitySectionsView(props: {
  kind: EntityKind;
  slug: string;
  descriptionSource: DescriptionSource | null;
  cwcDescription: string | null;
  sections: EntitySectionEntry;
  view: EntityHistoryView;
}) {
  const { kind, slug, descriptionSource, cwcDescription, sections, view } = props;
  const now = Date.now();
  const backPath = kind === "method" ? `/concepts/${slug}` : `/tasks/${slug}`;
  // 마크다운은 kind로 가른다 — 개념은 KaTeX, 분야는 CWC 내부 링크(/task/…) 재작성이 필요하다.
  const Markdown = kind === "method" ? ConceptMarkdown : TaskMarkdown;
  const usageText = sections.usage?.text;

  return (
    <>
      {/* ① 정의 인라인 출처 — 위에서 페이지가 그린 본문이 우리 층(curated)일 때만. 본문이 CWC
          폴백인데(정의 절이 공백뿐인 경우) 출처 줄을 달면 CWC 글을 LLM·사용자 것으로 오표기한다. */}
      {descriptionSource === "curated" && view.provenance.definition && (
        <InlineSource p={view.provenance.definition} backPath={backPath} locked={sections.definition?.lockedAt != null} />
      )}

      {/* ② "내 서재에서" — usage 절. CWC에 대응 원천이 없는 자리라 없으면 블록째 생략(§4 층 계약). */}
      {hasContent(usageText) && (
        <section style={{ marginTop: 20, maxWidth: 760 }}>
          <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>{SECTION_LABEL.usage}</h2>
          <Markdown content={usageText} />
          {view.provenance.usage && (
            <InlineSource p={view.provenance.usage} backPath={backPath} locked={sections.usage?.lockedAt != null} />
          )}
        </section>
      )}

      {/* ③ CWC 원문 접이식 — 우리 층은 원문을 지우는 게 아니라 가린다(§6). curated가 가리고 있을 때만. */}
      {descriptionSource === "curated" && hasContent(cwcDescription) && (
        <details style={{ marginTop: 16, maxWidth: 760 }}>
          <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>원문(CWC) 보기</summary>
          <Markdown content={cwcDescription} />
        </details>
      )}

      {/* ④ 전체 이력 접이식 — 커밋 로그처럼 실제 변경만(no_change 제외는 읽기 계층의 계약). */}
      {view.history.length > 0 && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ fontSize: 12, color: "var(--muted)", cursor: "pointer" }}>수정 이력 {view.history.length}건</summary>
          {view.history.map((r, i) => historyRow(r, i, now))}
        </details>
      )}
    </>
  );
}
