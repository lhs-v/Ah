// 절 블록 렌더(Pass D 프런트 Task 2·3·4) — 개념·분야 상세 공유 서버 컴포넌트.
// 정의 본문은 페이지가 그린다(lens-queries 불변) — 이 컴포넌트는 그 아래 메타 줄부터:
//   ① 정의 메타 줄(인라인 출처 + 편집 ✎ — **항상 렌더**: CWC-only 페이지가 첫 사용자 편집의
//      주 사용처라, 출처 줄이 없어도 ✎만은 선다) + 갱신 후보 배너(잠긴 절 · 목업 ④)
//   ② "내 서재에서"(usage 절 + 절이 있으면 ✎ + 같은 배너 — 절별 독립 판정)
//   ③ CWC 원문 접이식 ④ 전체 이력 접이식.
// 조회 없는 순수 렌더 — 절 스냅샷·이력은 페이지가 읽어 내려준다(테스트·재사용이 쉬운 쪽).

import Link from "next/link";
import {
  hasContent, type DescriptionSource, type EntityKind, type EntitySectionEntry,
} from "@/classify/entity-description";
import type {
  EntityHistoryView, HistoryRow, SectionProvenance, UpdateCandidate,
} from "@/classify/entity-history";
import { ConceptMarkdown, TaskMarkdown } from "@/app/lens-markdown";
import { SectionEditor } from "@/app/section-editor";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtDate, fmtWhen } from "@/app/format-time";
// 라벨은 entity-labels.ts로 추출(Task 5) — /status 내부 피드와 단일 원천. 전수성 장치는 그쪽의
// `Record<HistoryRow["action"], string>` 타입 주석 자체다(action 값이 늘면 정의 지점이 컴파일에서
// 깨진다 — F-Task 5 리뷰 무력화 실측). 여기 직접 인덱싱은 그 정밀 타입의 수혜자다.
import { ACTION_LABEL, SECTION_LABEL } from "@/app/entity-labels";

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

/** 갱신 후보 배너의 제목 표시 상한(목업 ④) — 3편까지 이름을 부르고 나머지는 "외 N편" 숫자로. */
const BANNER_TITLE_MAX = 3;

/**
 * 배너 표시 목록 자르기(순수 — tests/home/entity-sections-banner.test.ts).
 * rest는 음수가 없다(상한 이하면 0) — "외 0편"을 세울지 말지는 소비처가 rest > 0로 거른다.
 */
export function splitBannerTitles(
  candidates: readonly UpdateCandidate[],
): { shown: UpdateCandidate[]; rest: number } {
  return {
    shown: candidates.slice(0, BANNER_TITLE_MAX),
    rest: Math.max(0, candidates.length - BANNER_TITLE_MAX),
  };
}

/** 배너 블록 — gold 배지 테두리(#6a5a2a, globals.css 공유 상수)에 surface 배경으로 "주의하되 덜 튀게"
 *  (H-1c와 같은 판단 — accent-gold 면적을 넓히면 본문보다 배너가 강조된다). 메타 줄과 별도 블록인
 *  이유: 그 줄엔 이미 말줄임 출처 링크(maxWidth 420)+✎가 앉아 있어 배너까지 넣으면 줄바꿈 경쟁이 난다. */
const bannerStyle: React.CSSProperties = {
  marginTop: 8, maxWidth: 760, padding: "6px 10px", borderRadius: 6,
  border: "1px solid #6a5a2a", background: "var(--surface)",
  fontSize: 12.5, lineHeight: 1.7, color: "var(--text)",
};
/** 배너 속 논문 링크 — 인라인 출처 링크와 같은 말줄임 문법, 여러 편이 한 블록에 앉으므로 더 짧게. */
const bannerLinkStyle: React.CSSProperties = {
  color: "var(--link)", textDecoration: "none", display: "inline-block", maxWidth: 260,
  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "bottom",
};

/**
 * 잠긴 절의 갱신 후보 배너(목업 ④ · 스펙 §7-5). 잠긴 절은 Pass D가 요청 자체를 안 해 조용히
 * 낡으므로, 새 논문이 붙었다는 **표시만** 한다 — LLM 대안 생성·"제안 보기"는 §7-5가 표시만으로
 * 확정(Pass D 변경이라 후속). 볼지 말지는 사용자가 정한다.
 *
 * 판정은 키 존재가 아니라 길이다 — updateCandidates의 계약이 "키 존재 = 잠김"(후보 0이어도 빈
 * 배열 키가 있다, entity-history.ts)이라, 키 존재로 판정하면 잠긴 무후보 절에 빈 배너가 선다.
 */
function UpdateBanner(props: { candidates: UpdateCandidate[] | undefined; backPath: string }) {
  const { candidates, backPath } = props;
  if (candidates == null || candidates.length === 0) return null;
  const { shown, rest } = splitBannerTitles(candidates);
  return (
    <div style={bannerStyle}>
      <span style={{ color: "var(--accent-gold)" }}>◆</span> 이 절과 관련된 새 논문 {candidates.length}편
      {" — "}
      {shown.map((c, i) => (
        <span key={c.paperId}>
          {i > 0 && ", "}
          <Link href={withFrom(`/papers/${c.paperId}`, backPath)} title={c.title} style={bannerLinkStyle}>
            {c.title}
          </Link>
        </span>
      ))}
      {rest > 0 && ` 외 ${rest}편`}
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
  const backPath =
    kind === "method" ? `/concepts/${slug}`
    : kind === "task" ? `/tasks/${slug}`
    : `/benchmarks/${slug}`;
  // 마크다운은 kind로 가른다 — 분야만 CWC 내부 링크(/task/…) 재작성이 필요하고(TaskMarkdown),
  // 개념·벤치마크는 ConceptMarkdown(KaTeX)이다. benchmark가 개념 쪽인 근거(Task 6 Step 1b ②):
  // 벤치마크 절에는 수식·지표(정확도 식·pass@k류)가 오고, CWC 문서 원천 자체가 없어(스키마 주석 —
  // benchmarks엔 description 컬럼이 없다) 재작성할 내부 링크가 애초에 없다.
  const Markdown = kind === "task" ? TaskMarkdown : ConceptMarkdown;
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
      <UpdateBanner candidates={view.updateCandidates.definition} backPath={backPath} />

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
          {/* definition과 독립 판정 — 사용자가 definition만 잠갔으면 usage엔 후보 키 자체가 없다. */}
          <UpdateBanner candidates={view.updateCandidates.usage} backPath={backPath} />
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
