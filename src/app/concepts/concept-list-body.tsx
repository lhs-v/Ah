import RowLink from "@/app/row-link";
import { COMMON_CONCEPTS_KEY, type ConceptAnchorRow, type ConceptsByAnchor } from "@/classify/lens-queries";
import { RESIDUAL_ANCHOR } from "@/anchors/palette";
import { GENERIC_SHARE } from "@/anchors/vocab";
import { withFrom } from "@/app/nav-back";
import { inboxHref } from "@/inbox/streams";
import {
  AnchorRail,
  AnchorSectionHead,
  ListHead,
  SectionRows,
  ShareBar,
  anchorIndex,
  sectionHref,
  sortColumns,
  sortSectionRows,
  lensRow,
  type AnchorChip,
  type LensNarrow,
  type SectionView,
} from "@/app/anchor-sections";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// /concepts 본문(§2.3 · 목록 재설계 2026-09-25): 앵커 절(/tasks와 같은 부품 — anchor-sections.tsx) → 2편 이상 개념 행 → 절 끝 1편 개념 접힘 줄.
// 카드 그리드를 버린 이유: 개념의 60%가 1편이라 카드 대부분이 이름 하나였다. 1편 개념은 <details>로 접는다(JS 없음 — 서버 컴포넌트).
// 맨 앞 "공통 개념" 절 = 서재의 GENERIC_SHARE 이상에 쓰인 개념(Transformer·Adam 류 — 최대 앵커 절에 쏠리지 않게, conceptListByAnchor).
// ?anchor=<anchorId | common | residual>이면 그 절만(page.tsx가 readSectionView로 읽는다). 구 ?only=single은 무시한다.
// 앵커 레일(필터만)·칩 줄(절 이동)·sticky 절 머리·목록 맨 위 열 머리(편수·앵커·연도 정렬 + "1편 포함" 토글 ?all=1)·
// 전체 화면의 절당 SECTION_ROW_LIMIT행 + "{절} 개념 N개 모두 보기 →"(N = 그 필터 화면이 행으로 보일 수 — 2편+, ?all=1이면 전부; 필터 화면은 캡 없음)은 공용 부품이 맡는다(목록 UX 2026-10-01).
// 앵커 열 정렬: 필터가 앵커면 그 앵커 비율, 전체·공통·잔여면 집중도(max anchorShare — 분모 = 링크 논문 전체).
// 색은 앵커 팔레트(절·anchors의 hue)와 잔여 회색뿐 — 새 색 없음.

const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
const ellipsis: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
// 행 칸: 이름 · 편수 · 앵커 바 · 연도(범위 — 정렬 키는 최근 연도) · 대표 논문. 칸 폭을 고정해 행끼리·열 머리와 세로로 맞춘다.
const ROW_COLUMNS = "minmax(0, 1.3fr) 40px 72px 76px minmax(0, 2fr)";
/** 좁은 칸(600 아래 — 460 폴드 커버) — 앵커 막대·연도를 접고 이름 칸을 넓힌다(대표 논문 칸은 남긴다 — 열 머리의 "1편 포함"이 그 칸에 선다). */
const NARROW: LensNarrow = { cols: "minmax(0, 1.6fr) 40px minmax(0, 1fr)", hide: [3, 4] };
const ROW_LENS = lensRow(ROW_COLUMNS, NARROW);
const ROW_PAD = "0.4rem 0.4rem 0.4rem 17px";
const HEAD_PAD = "0 0.4rem 0 17px";

/** 연도 칸 — 최근 게재 연도(열 머리·정렬 키)를 앞에, 첫 연도는 작게 "· 2019~"로 뒤에. 한 해뿐이면 그 해만. */
function YearsCell({ years }: { years: [number, number] | null }) {
  if (!years) return <span />;
  return (
    <span style={{ ...muted, ...ellipsis, fontVariantNumeric: "tabular-nums" }} title={years[0] === years[1] ? undefined : `${years[0]}–${years[1]}`}>
      {years[1]}
      {years[0] !== years[1] && <span style={{ fontSize: FS_BADGE }}>{` · ${years[0]}~`}</span>}
    </span>
  );
}

function ConceptRow({ c, anchors, selfPath }: { c: ConceptAnchorRow; anchors: ConceptsByAnchor["anchors"]; selfPath: string }) {
  const title = c.topPaper?.title ?? null;
  return (
    <div
      className={ROW_LENS.className}
      style={{
        ...ROW_LENS.style, alignItems: "baseline", columnGap: 10,
        padding: ROW_PAD, borderBottom: "1px solid var(--border)",
      }}
    >
      <RowLink href={`/concepts/${c.slug}`} title={c.name} style={{ ...ellipsis, fontSize: FS[0], fontWeight: 500, color: "var(--text)", textDecoration: "none" }}>
        {c.name}
      </RowLink>
      <span style={{ ...muted, textAlign: "right" }}>{c.paperCount}편</span>
      <ShareBar share={c.anchorShare} anchors={anchors} />
      <YearsCell years={c.years} />
      {c.topPaper ? (
        <RowLink href={withFrom(`/papers/${c.topPaper.id}`, selfPath)} title={title ?? undefined} style={{ ...ellipsis, ...muted, textDecoration: "none" }}>
          {title ?? "(제목 없음)"}
        </RowLink>
      ) : (
        <span />
      )}
    </div>
  );
}

const BASE = "/concepts";

export function ConceptListBody(props: { data: ConceptsByAnchor; view: SectionView; proposalCount: number }) {
  const { data, view, proposalCount } = props;
  const shown = view.anchor ? data.sections.filter((s) => s.key === view.anchor) : data.sections;
  const { total, multi, common, anchored, residual } = data.summary;
  // ?from= 복귀처(nav-back 규약) — 현재 절·보기 옵션을 실어 ← 가 같은 화면으로 돌아오게 한다(library selfPath와 같은 방식).
  const selfPath = sectionHref(BASE, view, {});
  // 칩 = 공통 → 앵커(position 순 — 개념 0인 앵커도 흐린 칩으로) → 잔여. 개수 = 절의 개념 수, 비율 바 = 절 편수 / 링크 논문 전체.
  const bySection = new Map(data.sections.map((s) => [s.key, s] as const));
  const chipOf = (key: string, name: string, hue: string): AnchorChip => {
    const s = bySection.get(key);
    return { key, name, hue, count: s?.conceptCount ?? 0, papers: s?.paperCount ?? 0 };
  };
  const chips: AnchorChip[] = [
    chipOf(COMMON_CONCEPTS_KEY, "공통", RESIDUAL_ANCHOR.hue),
    ...data.anchors.map((a) => chipOf(a.id, a.name, a.hue)),
    chipOf(RESIDUAL_ANCHOR.key, RESIDUAL_ANCHOR.name, RESIDUAL_ANCHOR.hue),
  ];
  const anchorIdx = anchorIndex(view, data.anchors);
  const col = sortColumns(view, data.anchors);

  return (
    <>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
        내 서재 논문이 사용한 방법·개념을 앵커별로 모았습니다.
      </p>

      {total === 0 ? (
        <p style={{ color: "var(--muted)" }}>아직 개념이 없습니다. 논문을 수집하면 노트가 개념을 만들고 여기에 실체화됩니다.</p>
      ) : (
        <AnchorRail
          basePath={BASE}
          view={view}
          total={total}
          totalPapers={data.summary.papers}
          chips={chips}
          anchorCount={data.anchors.length}
          // 제안 진입점(2026-10) — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함)가 1건 이상일 때만 요약 타일 하나(좁은 폭은
          // 요약 줄의 링크). 0이면 자리 자체가 없다. 목적지는 인박스 개념 제안 흐름(2026-10-04 — 구 전용 화면은 redirect).
          stats={[
            { label: "개념", value: total }, { label: "2편 이상", value: multi }, { label: "공통", value: common }, { label: "앵커", value: anchored }, { label: "잔여", value: residual },
            ...(proposalCount > 0 ? [{ label: "제안", value: `${proposalCount}건`, href: withFrom(inboxHref("concept"), selfPath) }] : []),
          ]}
        >
          {data.anchors.length === 0 && <p style={{ ...muted, marginTop: 0 }}>앵커를 지정하면 절이 생깁니다.</p>}
          {shown.length === 0 && <p style={{ color: "var(--muted)" }}>해당 앵커에 개념이 없습니다.</p>}
          <div className="lens-rows">
          {shown.length > 0 && (
            <ListHead
              basePath={BASE}
              view={view}
              columns={ROW_COLUMNS}
              narrow={NARROW}
              padding={HEAD_PAD}
              cells={[{ label: "이름" }, col.papers, col.anchor, col.year, { label: "대표 논문" }]}
              allToggle
            />
          )}

          {shown.map((s) => {
            // ?all=1이면 1편 개념도 행으로, 아니면 절 끝 접힘 줄. 정렬은 열 머리(?sort=papers | anchor | recent).
            const listed = sortSectionRows(view.all ? s.concepts : s.concepts.filter((c) => c.paperCount >= 2), view.sort, (c) => ({
              papers: c.paperCount, year: c.years?.[1] ?? null, name: c.name, share: c.anchorShare,
            }), anchorIdx);
            const singles = view.all ? [] : s.concepts.filter((c) => c.paperCount === 1);
            return (
              <section key={s.key} style={{ marginBottom: 22 }}>
                {/* 앵커 절 머리(sticky): 색점 + 이름 + 개념 수·편수 합 (/tasks와 같은 부품) */}
                <AnchorSectionHead
                  hue={s.hue}
                  name={s.name}
                  meta={`개념 ${s.conceptCount} · ${s.paperCount}편${s.kind === "common" ? ` — 서재의 ${Math.round(GENERIC_SHARE * 100)}% 이상에 쓰인 개념` : ""}`}
                />

                {/* 전체 화면: 절당 상위 SECTION_ROW_LIMIT행 + "모두 보기 →"(그 절 필터 화면 — 정렬·1편 보존). 필터 화면: 캡 없음. */}
                <SectionRows
                  rows={listed}
                  render={(c) => <ConceptRow c={c} anchors={data.anchors} selfPath={selfPath} />}
                  more={view.anchor == null ? { href: sectionHref(BASE, view, { anchor: s.key }), label: `${s.kind === "common" ? "공통" : s.name} 개념 ${listed.length}개 모두 보기` } : undefined}
                />

                {singles.length > 0 && (
                  <details style={{ padding: "0.4rem 0.4rem 0 17px", ...muted }}>
                    <summary style={{ cursor: "pointer" }}>1편 개념 {singles.length}개</summary>
                    <div style={{ marginTop: 6, lineHeight: 1.7 }}>
                      {singles.map((c, i) => (
                        <span key={c.methodId}>
                          {i > 0 && ", "}
                          <RowLink href={`/concepts/${c.slug}`} style={linkStyle}>{c.name}</RowLink>
                        </span>
                      ))}
                    </div>
                  </details>
                )}
              </section>
            );
          })}
          </div>
        </AnchorRail>
      )}
    </>
  );
}
