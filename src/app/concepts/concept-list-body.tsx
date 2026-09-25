import Link from "next/link";
import { COMMON_CONCEPTS_KEY, type ConceptAnchorRow, type ConceptsByAnchor } from "@/classify/lens-queries";
import { RESIDUAL_ANCHOR, RESIDUAL_HUE } from "@/anchors/palette";
import { GENERIC_SHARE } from "@/anchors/vocab";
import { withFrom } from "@/app/nav-back";
import {
  AnchorRail,
  AnchorSectionHead,
  SectionRows,
  sectionHref,
  sortSectionRows,
  type AnchorChip,
  type SectionView,
} from "@/app/anchor-sections";

// /concepts 본문(§2.3 · 목록 재설계 2026-09-25): 앵커 절(/tasks와 같은 부품 — anchor-sections.tsx) → 2편 이상 개념 행 → 절 끝 1편 개념 접힘 줄.
// 카드 그리드를 버린 이유: 개념의 60%가 1편이라 카드 대부분이 이름 하나였다. 1편 개념은 <details>로 접는다(JS 없음 — 서버 컴포넌트).
// 맨 앞 "공통 개념" 절 = 서재의 GENERIC_SHARE 이상에 쓰인 개념(Transformer·Adam 류 — 최대 앵커 절에 쏠리지 않게, conceptListByAnchor).
// ?anchor=<anchorId | common | residual>이면 그 절만(page.tsx가 readSectionView로 읽는다). 구 ?only=single은 무시한다.
// 앵커 레일·칩 줄(절 이동)·sticky 절 머리·절당 SECTION_ROW_LIMIT행 + "더 보기"·?sort=recent·?all=1(1편도 행으로)은 공용 부품이 맡는다.
// 색은 앵커 팔레트(절·anchors의 hue)와 잔여 회색뿐 — 새 색 없음.

const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
const muted: React.CSSProperties = { fontSize: 12, color: "var(--muted)" };
const ellipsis: React.CSSProperties = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 };
// 행 칸: 이름 · 편수 · 앵커 바 · 연도 · 대표 논문. 칸 폭을 고정해 행끼리 세로로 맞춘다.
const ROW_COLUMNS = "minmax(0, 1.3fr) 40px 72px 76px minmax(0, 2fr)";

const pct = (s: number) => `${(s * 100).toFixed(1)}%`;

/** 앵커 비율 미니 바 — 앵커 구간은 팔레트 색, 나머지(잔여 논문)는 바탕 회색이 그대로 보인다(지도 카드 AnchorBar 문법). */
function ShareBar({ share, anchors }: { share: number[]; anchors: ConceptsByAnchor["anchors"] }) {
  const parts = share.map((s, i) => ({ s, i })).filter((x) => x.s > 0);
  const rest = 1 - parts.reduce((sum, x) => sum + x.s, 0);
  const label = [
    ...parts.map(({ s, i }) => `${anchors[i]?.name ?? ""} ${Math.round(s * 100)}%`),
    ...(rest > 1e-9 ? [`잔여 ${Math.round(rest * 100)}%`] : []),
  ].join(" · ");
  return (
    <span
      title={label}
      aria-label={label}
      style={{ display: "flex", width: 72, height: 6, borderRadius: 3, overflow: "hidden", background: RESIDUAL_HUE, alignSelf: "center" }}
    >
      {parts.map(({ s, i }) => (
        <span key={i} style={{ flex: `0 0 ${pct(s)}`, background: anchors[i]?.hue ?? RESIDUAL_HUE }} />
      ))}
    </span>
  );
}

function yearsText(years: [number, number] | null): string {
  if (!years) return "";
  return years[0] === years[1] ? String(years[0]) : `${years[0]}–${years[1]}`;
}

function ConceptRow({ c, anchors, selfPath }: { c: ConceptAnchorRow; anchors: ConceptsByAnchor["anchors"]; selfPath: string }) {
  const title = c.topPaper?.title ?? null;
  return (
    <div
      style={{
        display: "grid", gridTemplateColumns: ROW_COLUMNS, alignItems: "baseline", columnGap: 10,
        padding: "0.4rem 0.4rem 0.4rem 17px", borderBottom: "1px solid var(--border)",
      }}
    >
      <Link href={`/concepts/${c.slug}`} title={c.name} style={{ ...ellipsis, fontSize: 14, fontWeight: 500, color: "var(--text)", textDecoration: "none" }}>
        {c.name}
      </Link>
      <span style={{ ...muted, textAlign: "right" }}>{c.paperCount}편</span>
      <ShareBar share={c.anchorShare} anchors={anchors} />
      <span style={{ ...muted, fontVariantNumeric: "tabular-nums" }}>{yearsText(c.years)}</span>
      {c.topPaper ? (
        <Link href={withFrom(`/papers/${c.topPaper.id}`, selfPath)} title={title ?? undefined} style={{ ...ellipsis, ...muted, textDecoration: "none" }}>
          {title ?? "(제목 없음)"}
        </Link>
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
  const pillStyle: React.CSSProperties = {
    ...linkStyle, border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px",
  };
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

  return (
    <>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재 논문이 사용한 방법·개념을 앵커별로 모았습니다.
        {/* 제안 배지 — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함). 0이면 아예 안 선다.
            목적지는 잡 관리 — 제안 카드가 실행 구조 리뉴얼(§6-4)로 /status에서 /status/jobs로 이사했다. */}
        {proposalCount > 0 && (
          <Link href="/status/jobs" style={{ ...pillStyle, color: "var(--accent-gold)" }}>
            큐레이터 제안 {proposalCount}
          </Link>
        )}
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
          summary={[`개념 ${total}`, `2편 이상 ${multi}`, `공통 ${common}`, `앵커 ${anchored}`, `잔여 ${residual}`]}
        >
          {data.anchors.length === 0 && <p style={{ ...muted, marginTop: 0 }}>앵커를 지정하면 절이 생깁니다.</p>}
          {shown.length === 0 && <p style={{ color: "var(--muted)" }}>해당 앵커에 개념이 없습니다.</p>}

          {shown.map((s) => {
            // ?all=1이면 1편 개념도 행으로, 아니면 절 끝 접힘 줄. 정렬은 ?sort=(편수순 | 최근 사용순).
            const listed = sortSectionRows(view.all ? s.concepts : s.concepts.filter((c) => c.paperCount >= 2), view.sort, (c) => ({
              papers: c.paperCount, year: c.years?.[1] ?? null, name: c.name,
            }));
            const singles = view.all ? [] : s.concepts.filter((c) => c.paperCount === 1);
            return (
              <section key={s.key} style={{ marginBottom: 22 }}>
                {/* 앵커 절 머리(sticky): 색점 + 이름 + 개념 수·편수 합 (/tasks와 같은 부품) */}
                <AnchorSectionHead
                  hue={s.hue}
                  name={s.name}
                  meta={`개념 ${s.conceptCount} · ${s.paperCount}편${s.kind === "common" ? ` — 서재의 ${Math.round(GENERIC_SHARE * 100)}% 이상에 쓰인 개념` : ""}`}
                />

                <SectionRows rows={listed} render={(c) => <ConceptRow c={c} anchors={data.anchors} selfPath={selfPath} />} />

                {singles.length > 0 && (
                  <details style={{ padding: "0.4rem 0.4rem 0 17px", ...muted }}>
                    <summary style={{ cursor: "pointer" }}>1편 개념 {singles.length}개</summary>
                    <div style={{ marginTop: 6, lineHeight: 1.7 }}>
                      {singles.map((c, i) => (
                        <span key={c.methodId}>
                          {i > 0 && ", "}
                          <Link href={`/concepts/${c.slug}`} style={linkStyle}>{c.name}</Link>
                        </span>
                      ))}
                    </div>
                  </details>
                )}
              </section>
            );
          })}
        </AnchorRail>
      )}
    </>
  );
}
