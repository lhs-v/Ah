// 절 블록 렌더(Pass D 프런트 Task 2·3·4) — 개념·분야 상세 공유 서버 컴포넌트.
// 정의 본문은 페이지가 그린다(lens-queries 불변) — 이 컴포넌트는 그 아래 메타 줄부터:
//   ① 정의 메타 줄(인라인 출처 + 편집 ✎ — **항상 렌더**: CWC-only 페이지가 첫 사용자 편집의
//      주 사용처라, 출처 줄이 없어도 ✎만은 선다) + 갱신 후보 배너(잠긴 절 · 목업 ④)
//   ② "서재에서의 쓰임"(usage 절 + 절이 있으면 ✎ + 같은 배너 — 절별 독립 판정. 라벨 문구의 단일
//      원천은 app/entity-labels.ts SECTION_LABEL_BY_KIND이고 kind별로 갈린다 — 저자·기관은 "내 서재에서")
//   ③ CWC 원문 접이식 ④ 전체 이력 접이식.
// 조회 없는 순수 렌더 — 절 스냅샷·이력은 페이지가 읽어 내려준다(테스트·재사용이 쉬운 쪽).

import RowLink from "@/app/row-link";
import {
  hasContent, type DescriptionSource, type EntityKind, type EntitySectionEntry, type SectionKey,
} from "@/classify/entity-description";
// 절 키 **값** 배열 — 이 파일은 서버 컴포넌트(자식 SectionEditor만 클라)라 schema 값 import가 허용된다
// (같은 파일이 이미 @/classify/entity-description의 값을 쓴다).
import { SECTION_KEYS } from "@/db/schema";
import { ENRICH_SCHEDULE, PROMPT_SECTION_KEYS } from "@/classify/entity-kind-tables";
import type {
  EntityHistoryView, HistoryRow, SectionProvenance, UpdateCandidate,
} from "@/classify/entity-history";
import { ENTITY_MARKDOWN, ENTITY_PAGE_HREF } from "@/app/entity-kind-ui";
import { SectionEditor } from "@/app/section-editor";
import { withFrom } from "@/app/nav-back";
import { fmtAbs, fmtDayKo } from "@/app/format-time";
// 라벨은 entity-labels.ts로 추출(Task 5) — /status 내부 피드와 단일 원천. 전수성 장치는 그쪽의
// `Record<HistoryRow["action"], string>` 타입 주석 자체다(action 값이 늘면 정의 지점이 컴파일에서
// 깨진다 — F-Task 5 리뷰 무력화 실측). 여기 직접 인덱싱은 그 정밀 타입의 수혜자다.
import { ACTION_LABEL, SECTION_LABEL_BY_KIND } from "@/app/entity-labels";
// 깊이 읽기 화면(2026-10-07 통일 2묶음): 절 글 열 640·본문 글자 15/1.7은 home-scale 정본(옛 760·12.5). 절 밖(이력 행·접이식
// summary)의 글자 리터럴 12·10은 다음 묶음.
import { FS, FS_BADGE, FS_READ, READ_LINE_H, READ_MEASURE_W } from "@/app/home/home-scale";

const metaTextStyle: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
/** 절 메타 줄(출처 + ✎)의 공용 컨테이너 — maxWidth는 본문과 같은 글 열 READ_MEASURE_W(그 아래 한 줄이므로). */
const metaRowStyle: React.CSSProperties = {
  display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap", marginTop: 6, maxWidth: READ_MEASURE_W,
};

/** 절 인라인 출처(§6 목업: `08-04 <논문명> 때문에 갱신` → 2단계 `2026년 8월 4일 <논문명> 때문에 갱신` — 기관 스펙 §17.1 규칙 2, 해 없는 날짜를 걷었다) — 논문명은 그 논문 링크. */
function InlineSource(props: { p: SectionProvenance; backPath: string; locked: boolean; autoLabel: string }) {
  const { p, backPath, locked, autoLabel } = props;
  if (p.actor === "user") {
    // "잠김"은 출처(마지막 변경 주체)가 아니라 절의 현재 잠금 상태를 따른다 — 사용자가 수정 후
    // 잠금만 해제한 절(Task 3의 unlock)에 "잠김"이 남아 거짓말하는 것을 막는다.
    return <span style={metaTextStyle}>{fmtDayKo(p.at)} 내가 수정{locked ? " · 잠김" : ""}</span>;
  }
  return (
    <span style={{ ...metaTextStyle, minWidth: 0 }}>
      {fmtDayKo(p.at)}{" "}
      {p.sourcePaperId != null && p.sourcePaperTitle != null ? (
        <>
          <RowLink
            href={withFrom(`/papers/${p.sourcePaperId}`, backPath)}
            // 긴 제목은 이력 행과 같은 관례로 말줄임+툴팁. maxWidth는 메타 줄(본문과 같은 글 열 640) 안에서
            // 날짜·"때문에 갱신"·✎와 한 줄에 앉는 값이고, 부모 폭을 넘지 않는다(2026-11-27 Reflow — 420 고정이 412 이하 화면을 넘쳤다).
            title={p.sourcePaperTitle}
            style={{
              color: "var(--link)", textDecoration: "none", display: "inline-block", maxWidth: "min(420px, 100%)",
              overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", verticalAlign: "bottom",
            }}
          >
            {p.sourcePaperTitle}
          </RowLink>
          {" 때문에 갱신"}
        </>
      ) : (
        // 촉발 논문이 없는 LLM 변경(여러 논문 일괄 반영 등 — sourcePaperId는 단일일 때만 남는다).
        autoLabel
      )}
    </span>
  );
}

/**
 * 잠금 해제 확인창의 뒷말(section-editor.tsx unlock) — 해제하면 그 절을 언제 다시 쓰는가. 가르는 것은 서버 표다(사람이 손으로 맞출 문구가 없다 — 표를 고치면 말이 따라온다):
 *   - 프롬프트가 묻는 절(PROMPT_SECTION_KEYS) + 주기 보강(ENRICH_SCHEDULE periodic — 개념·분야·벤치마크): 새 논문이 붙거나 프롬프트가 개정될 때 다시 다듬는다.
 *   - 묻는 절 + on_demand(저자·기관의 소개): 프로필 갱신을 요청할 때만 — 새 논문이 붙어도 저절로 다시 쓰지 않는다.
 *   - 묻지 않는 절(저자·기관의 '내 서재에서' 등 — 2026-12-06 멈춤, 호출 종류 설계 §4): 어떤 일로도 다시 쓰이지 않는다 — 해제해도 글은 그대로다.
 * 옛 한 문장("새 논문이 붙거나 프롬프트가 개정될 때")은 첫째에만 맞다 — 개념 쪽 문장은 그대로 두고, 저자·기관 문장은 사람·기관 화면이라 "LLM"을 쓰지 않는다(기관 스펙 §17.1 규칙 3).
 * 에디터는 클라 번들이라 서버 표를 값으로 못 읽어, 완성된 말을 prop(unlockNote)으로 받는다.
 */
export function unlockNoteOf(kind: EntityKind, key: SectionKey): string {
  if (!PROMPT_SECTION_KEYS[kind].includes(key)) return "이 절은 자동으로 쓰이지 않아 해제해도 글은 그대로입니다.";
  if (ENRICH_SCHEDULE[kind] === "on_demand") return "해제하면 프로필 갱신을 요청할 때 이 절도 다시 쓰일 수 있습니다.";
  return "해제하면 새 논문이 붙거나 프롬프트가 개정될 때 LLM이 이 절을 다시 다듬을 수 있습니다.";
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
  marginTop: 8, maxWidth: READ_MEASURE_W, padding: "6px 10px", borderRadius: 6,
  border: "1px solid #6a5a2a", background: "var(--surface)",
  // 글 열 안의 문단이라 본문과 같은 글자(옛 12.5/1.7).
  fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--text)",
};
/** 배너 속 논문 링크 — 인라인 출처 링크와 같은 말줄임 문법, 여러 편이 한 블록에 앉으므로 더 짧게. */
const bannerLinkStyle: React.CSSProperties = {
  color: "var(--link)", textDecoration: "none", display: "inline-block", maxWidth: "min(260px, 100%)",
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
          <RowLink href={withFrom(`/papers/${c.paperId}`, backPath)} title={c.title} style={bannerLinkStyle}>
            {c.title}
          </RowLink>
        </span>
      ))}
      {rest > 0 && ` 외 ${rest}편`}
    </div>
  );
}

/** 이력 한 행 — /status 실행 이력과 같은 행 문법(flex · 날짜 + 시각 2줄). 날짜는 절대 날짜 "2026년 10월 20일"(기관 스펙 §17.1 규칙 2 —
 *  옛 상대 시각 "29일 전"은 읽는 날마다 뜻이 바뀐다 · 2단계, 이 부품이 서는 모든 페이지). 절 라벨은 kind별(SECTION_LABEL_BY_KIND)이라 kind를 받는다. */
function historyRow(r: HistoryRow, i: number, kind: EntityKind) {
  const detail = [r.sourcePaperTitle, r.reason].filter((x) => x != null).join(" · ");
  return (
    <div key={i} style={{ display: "flex", alignItems: "baseline", gap: 8, padding: "0.45rem 0.4rem", borderBottom: "1px solid var(--border)", minWidth: 0 }}>
      <span style={{ flex: "0 0 112px", display: "flex", flexDirection: "column", gap: 1 }}>
        <span style={{ fontSize: FS[0], color: "var(--muted)", whiteSpace: "nowrap" }}>{fmtDayKo(r.createdAt)}</span>
        <span style={{ fontSize: FS_BADGE, color: "var(--muted)", opacity: 0.75 }}>{fmtAbs(r.createdAt).slice(6)}</span>
      </span>
      <span style={{ flex: "0 0 96px", fontSize: FS[0], color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {SECTION_LABEL_BY_KIND[kind][r.sectionKey]}
      </span>
      <span style={{ flex: "0 0 56px", fontSize: FS[0], color: "var(--text)" }}>{ACTION_LABEL[r.action]}</span>
      <span style={{ flex: "1 1 auto", minWidth: 0, fontSize: FS[0], color: "var(--muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }} title={detail}>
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
  /** 개념 페이지(§4 ⑥)는 절 이력을 큐레이터 원장과 합친 "변경 이력" 블록이 대신 그린다 — 같은 화면에
   *  두 이력이 서면 같은 사건이 두 번 보인다. 다른 페이지는 이 접이식이 유일한 이력이라 기본은 렌더다. */
  hideHistory?: boolean;
  /** 본문 **렌더 전용** 변환(개념 페이지 related 절의 slug 링크 해석 — 코디네이터 판정 (a)). 절 텍스트
   *  자체는 손대지 않는다: 에디터(✎)·저장 API에는 언제나 원문이 가야 하고(변환 결과를 저장하면 링크가
   *  본문으로 굳어 개념이 병합·폐기된 뒤 404가 박제된다), 화면만 볼 때마다 다시 푼다. 기본은 항등. */
  renderText?: (key: SectionKey, text: string) => string;
  /** 촉발 논문 없는 자동 변경의 출처 말 — 기본 "LLM 갱신". 기관 페이지 `▸ 관리`는 "자동 갱신"(기관 스펙 §17.1 규칙 3 — LLM을 화면에 쓰지 않는다). */
  autoLabel?: string;
}) {
  const { kind, id, slug, descriptionSource, cwcDescription, sections, view, hideHistory, renderText } = props;
  const autoLabel = props.autoLabel ?? "LLM 갱신";
  // href·렌더러 선택은 kind 화면 테이블에서(entity-kind-ui.ts — E-Task 1: 삼항·이분이던 자리.
  // "분야만 TaskMarkdown"의 근거는 ENTITY_MARKDOWN 항목 주석에 이사).
  const backPath = ENTITY_PAGE_HREF[kind](slug);
  const Markdown = ENTITY_MARKDOWN[kind];

  return (
    <>
      {/* ① 정의 메타 줄 — **항상 렌더**(첫 사용자 편집의 주 사용처가 CWC-only 페이지라 ✎가 늘 서야
          한다). 출처 줄만은 curated일 때로 한정 — 본문이 CWC 폴백인데 출처를 달면 CWC 글을
          LLM·사용자 것으로 오표기한다. */}
      <div style={metaRowStyle}>
        {descriptionSource === "curated" && view.provenance.definition && (
          <InlineSource p={view.provenance.definition} backPath={backPath} locked={sections.definition?.lockedAt != null} autoLabel={autoLabel} />
        )}
        <SectionEditor
          kind={kind}
          id={id}
          sectionKey="definition"
          currentText={sections.definition?.text ?? null}
          locked={sections.definition?.lockedAt != null}
          cwcText={cwcDescription}
          unlockNote={unlockNoteOf(kind, "definition")}
        />
      </div>
      <UpdateBanner candidates={view.updateCandidates.definition} backPath={backPath} />

      {/* ② definition 외 절들 — **SECTION_KEYS 순서**(= 화면 순서, 개념 층 §4 ②)로 돌고 빈 절은
          블록째 생략한다. 하드코딩 usage 한 절이던 자리: 절이 4개로 늘면서(definition·history·
          usage·related) 같은 JSX를 세 벌 복붙할 이유가 없어졌고, 절이 또 늘어도 여기는 무변이다.
          author·institution은 그 kind 프롬프트가 소개(definition) 한 절만 묻는다(빈 절은 스킵). usage("내 서재에서")는 2026-12-06 멈춤 —
          호출 종류 설계 §4로 더 쓰지 않지만, 저장된 글은 사람이 고쳐 잠근 글까지 지우지 않아 여기서 본문 · 출처 · ✎와 함께 그대로 보인다(설계 §4.4).
          cwcText가 null인 이유: CWC 원천이 대응하는 절은 definition뿐이다(§4 층 계약). */}
      {SECTION_KEYS.filter((key) => key !== "definition").map((key) => {
        const text = sections[key]?.text;
        if (!hasContent(text)) return null;
        return (
          <section key={key} style={{ marginTop: 20, maxWidth: READ_MEASURE_W }}>
            <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>
              {SECTION_LABEL_BY_KIND[kind][key]}
            </h2>
            <Markdown content={renderText ? renderText(key, text) : text} />
            <div style={metaRowStyle}>
              {view.provenance[key] && (
                <InlineSource p={view.provenance[key]!} backPath={backPath} locked={sections[key]?.lockedAt != null} autoLabel={autoLabel} />
              )}
              <SectionEditor
                kind={kind}
                id={id}
                sectionKey={key}
                currentText={sections[key]?.text ?? null}
                locked={sections[key]?.lockedAt != null}
                cwcText={null}
                unlockNote={unlockNoteOf(kind, key)}
              />
            </div>
            {/* 절마다 독립 판정 — definition만 잠갔으면 다른 절엔 후보 키 자체가 없다. */}
            <UpdateBanner candidates={view.updateCandidates[key]} backPath={backPath} />
          </section>
        );
      })}

      {/* ③ CWC 원문 접이식 — 우리 층은 원문을 지우는 게 아니라 가린다(§6). curated가 가리고 있을 때만
          (source가 'cwc'면 본문 자체가 CWC 원문이라 접이식은 중복이다). */}
      {descriptionSource === "curated" && hasContent(cwcDescription) && (
        <details style={{ marginTop: 16, maxWidth: READ_MEASURE_W }}>
          <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>원문(CWC) 보기</summary>
          <Markdown content={cwcDescription} />
        </details>
      )}

      {/* ④ 전체 이력 접이식 — 커밋 로그처럼 실제 변경만(no_change 제외는 읽기 계층의 계약). */}
      {!hideHistory && view.history.length > 0 && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ fontSize: FS[0], color: "var(--muted)", cursor: "pointer" }}>수정 이력 {view.history.length}건</summary>
          {view.history.map((r, i) => historyRow(r, i, kind))}
        </details>
      )}
    </>
  );
}
