// 절 블록 렌더(Pass D 프런트 Task 2·3) — 개념·분야 상세 공유 서버 컴포넌트.
// 정의 본문은 페이지가 그린다(lens-queries 불변) — 이 컴포넌트는 그 아래 메타 줄부터:
//   ① 정의 메타 줄(인라인 출처 + 편집 ✎ — **항상 렌더**: CWC-only 페이지가 첫 사용자 편집의
//      주 사용처라, 출처 줄이 없어도 ✎만은 선다) ② "내 서재에서"(usage 절 + 절이 있으면 ✎)
//   ③ CWC 원문 접이식 ④ 전체 이력 접이식. 갱신 후보 배너(Task 4)는 아직 렌더하지 않는다.
// 조회 없는 순수 렌더 — 절 스냅샷·이력은 페이지가 읽어 내려준다(테스트·재사용이 쉬운 쪽).

import Link from "next/link";
import {
  hasContent, type DescriptionSource, type EntityKind, type EntitySectionEntry, type SectionKey,
} from "@/classify/entity-description";
import type { EntityHistoryView, HistoryRow, SectionProvenance } from "@/classify/entity-history";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";
import { SectionEditor } from "@/app/section-editor";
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

const metaTextStyle: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };
/** 절 메타 줄(출처 + ✎)의 공용 컨테이너 — maxWidth는 본문과 같은 760(그 아래 한 줄이므로). */
const metaRowStyle: React.CSSProperties = {
  display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginTop: 6, maxWidth: 760,
};

/** 절 인라인 출처(§6 목업: `08-04 <논문명> 때문에 갱신`) — 논문명은 그 논문 링크. */
function InlineSource(props: { p: SectionProvenance; backPath: string; locked: boolean }) {
  const { p, backPath, locked } = props;
  if (p.actor === "user") {
    // "잠김"은 출처(마지막 변경 주체)가 아니라 절의 현재 잠금 상태를 따른다 — 사용자가 수정 후
    // 잠금만 해제한 절(Task 3의 unlock)에 "잠김"이 남아 거짓말하는 것을 막는다.
    return <span style={metaTextStyle}>{fmtDate(p.at)} 내가 수정{locked ? " · 잠김" : ""}</span>;
  }
  return (
    <span style={{ ...metaTextStyle, minWidth: 0 }}>
      {fmtDate(p.at)}{" "}
      {p.sourcePaperId != null && p.sourcePaperTitle != null ? (
        <>
          <Link
            href={withFrom(`/papers/${p.sourcePaperId}`, backPath)}
            // 긴 제목은 이력 행과 같은 관례로 말줄임+툴팁. maxWidth는 메타 줄(본문과 같은 760) 안에서
            // 날짜·"때문에 갱신"·✎와 한 줄에 앉는 값이다.
            title={p.sourcePaperTitle}
            style={{
              color: "var(--link)", textDecoration: "none", display: "inline-block", maxWidth: 420,
              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "bottom",
            }}
          >
            {p.sourcePaperTitle}
          </Link>
          {" 때문에 갱신"}
        </>
      ) : (
        // 촉발 논문이 없는 LLM 변경(여러 논문 일괄 반영 등 — sourcePaperId는 단일일 때만 남는다).
        "LLM 갱신"
      )}
    </span>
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
  /** 엔티티 uuid — 에디터가 (kind, id, sectionKey)로 저장 API를 부른다. */
  id: string;
  slug: string;
  descriptionSource: DescriptionSource | null;
  /**
   * CWC 원천 층의 원문(층 결합 결과가 아니다). 페이지가 채우는 규칙: curated 페이지는
   * loadCwcDescription 재조회, source가 'cwc'면 **본문이 곧 CWC 원문**이라 그 값을 그대로 넘긴다 —
   * 편집 중 대조(목업 ②)가 어느 페이지에서든 가능해야 해서 폴백이 여기까지 온다.
   */
  cwcDescription: string | null;
  sections: EntitySectionEntry;
  view: EntityHistoryView;
}) {
  const { kind, id, slug, descriptionSource, cwcDescription, sections, view } = props;
  const now = Date.now();
  const backPath = kind === "method" ? `/concepts/${slug}` : `/tasks/${slug}`;
  // 마크다운은 kind로 가른다 — 개념은 KaTeX, 분야는 CWC 내부 링크(/task/…) 재작성이 필요하다.
  const Markdown = kind === "method" ? ConceptMarkdown : TaskMarkdown;
  const usageText = sections.usage?.text;

  return (
    <>
      {/* ① 정의 메타 줄 — **항상 렌더**(첫 사용자 편집의 주 사용처가 CWC-only 페이지라 ✎가 늘 서야
          한다). 출처 줄만은 curated일 때로 한정 — 본문이 CWC 폴백인데 출처를 달면 CWC 글을
          LLM·사용자 것으로 오표기한다. */}
      <div style={metaRowStyle}>
        {descriptionSource === "curated" && view.provenance.definition && (
          <InlineSource p={view.provenance.definition} backPath={backPath} locked={sections.definition?.lockedAt != null} />
        )}
        <SectionEditor
          kind={kind}
          id={id}
          sectionKey="definition"
          currentText={sections.definition?.text ?? null}
          locked={sections.definition?.lockedAt != null}
          cwcText={cwcDescription}
        />
      </div>

      {/* ② "내 서재에서" — usage 절. CWC에 대응 원천이 없는 자리라 없으면 블록째 생략(§4 층 계약 —
          절 없는 usage에 "추가" 진입점을 둘지는 스펙에 없어 이번 범위 밖). */}
      {hasContent(usageText) && (
        <section style={{ marginTop: 20, maxWidth: 760 }}>
          <h2 style={{ fontSize: 14, color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>{SECTION_LABEL.usage}</h2>
          <Markdown content={usageText} />
          <div style={metaRowStyle}>
            {view.provenance.usage && (
              <InlineSource p={view.provenance.usage} backPath={backPath} locked={sections.usage?.lockedAt != null} />
            )}
            {/* cwcText가 null인 이유: usage는 CWC에 대응 원천이 없어(§4) 대조할 원문 자체가 없다. */}
            <SectionEditor
              kind={kind}
              id={id}
              sectionKey="usage"
              currentText={sections.usage?.text ?? null}
              locked={sections.usage?.lockedAt != null}
              cwcText={null}
            />
          </div>
        </section>
      )}

      {/* ③ CWC 원문 접이식 — 우리 층은 원문을 지우는 게 아니라 가린다(§6). curated가 가리고 있을 때만
          (source가 'cwc'면 본문 자체가 CWC 원문이라 접이식은 중복이다). */}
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
