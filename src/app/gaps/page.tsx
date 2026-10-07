import Link from "next/link";
import { inArray } from "drizzle-orm";
import { db } from "@/db/client";
import { papers } from "@/db/schema";
import { citationGaps, gapAnchorId } from "@/citations/gaps";
import { commonPriorWorks, commonFollowUps, type CommonRefRow } from "@/insights/common-refs";
import { CollectButton } from "@/app/collect-button";
import { backLabel, backLinkRedundant, backTarget } from "@/app/nav-back";
import { NAV_BAR_H, NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import { CONTENT_MAX_W, FS, GAP, PAGE_PAD, READ_MEASURE_W, TABLE_ROW_H } from "@/app/home/home-scale";
import { GapEvidence, GapTitle } from "./gap-cells";

type TitleOf = (id: string) => { id: string; title: string | null };

export const dynamic = "force-dynamic";

// 견주기(표) 규격(홈 비율 설계 §2 "견주기(표)" 행 — 10-07 통일 3묶음): 세 표가 같은 칸 문법을 쓴다.
//   행 높이 TABLE_ROW_H 32(tr의 height는 표에서 최소 높이 — "N편" 펼침은 내용만큼 자란다) · 칸 여백 GAP.inner 기반(위아래 반 칸·좌우 한 칸, 옛 4px/6px 8px)
//   · 숫자 열(#·인용수)은 머리·칸이 우측 + tabular-nums · 제목 칸은 글 열 READ_MEASURE_W 640(옛 380 — 본문 1120이라 한 줄에 더 들어간다; 글 열과 같은 폭).
const cell: React.CSSProperties = { padding: `${GAP.inner / 2}px ${GAP.inner}px` };
const numCell: React.CSSProperties = { ...cell, textAlign: "right", fontVariantNumeric: "tabular-nums" };
const mutedNumCell: React.CSSProperties = { ...numCell, color: "var(--muted)" };
const titleCell: React.CSSProperties = { ...cell, maxWidth: READ_MEASURE_W };
const headRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "2px solid var(--border)", color: "var(--muted)", textAlign: "left" };
const bodyRow: React.CSSProperties = { height: TABLE_ROW_H, borderBottom: "1px solid var(--border)" };
const table: React.CSSProperties = { width: "100%", borderCollapse: "collapse", fontSize: FS[0] };

// G-2d 기능 2 — 공통 선행/후속 표(기존 gaps 표 문법 동형). 근거 수치("내 서재 N편") 필수 노출.
function CommonRefTable({ rows, evidenceLabel, titleOf }: { rows: CommonRefRow[]; evidenceLabel: string; titleOf: TitleOf }) {
  return (
    <table style={table}>
      <thead>
        <tr style={headRow}>
          <th style={numCell}>#</th>
          <th style={cell}>제목</th>
          <th style={numCell}>인용수</th>
          <th style={cell}>{evidenceLabel}</th>
          <th style={cell}></th>
        </tr>
      </thead>
      <tbody>
        {rows.map((g, i) => {
          const isCollectable = g.arxivId != null || g.openAccessPdfUrl != null;
          return (
            <tr key={g.s2Id ?? g.arxivId ?? g.title ?? i} style={bodyRow}>
              <td style={mutedNumCell}>{i + 1}</td>
              <td style={titleCell}>
                <GapTitle title={g.title} year={g.year} arxivId={g.arxivId} s2Id={g.s2Id} />
              </td>
              <td style={mutedNumCell}>
                {g.citationCount != null ? g.citationCount.toLocaleString() : "—"}
              </td>
              {/* 근거 수치 — 블랙박스 금지: 내 서재의 몇 편이 이 문헌과 공통으로 엮이는가 */}
              <td style={cell}><GapEvidence papers={g.citedBy.map(titleOf)} /></td>
              <td style={cell}>
                {isCollectable && (
                  <CollectButton
                    input={{ s2Id: g.s2Id, arxivId: g.arxivId, title: g.title, openAccessPdfUrl: g.openAccessPdfUrl }}
                  />
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export default async function GapsPage(props: { searchParams: Promise<{ from?: string }> }) {
  const { from } = await props.searchParams;
  // W2-1(?from= 규약): 발신처로 1단계 복귀 — 무효/부재면 /status 폴백(감사 B5 A93 — 운영 덱과 같은 모체, 구 서재).
  const back = backTarget(from, "/status");
  // 요청 시 계산·캐시 금지(가드레일 ④) — 수백 편 규모 in-memory 집계.
  const [gaps, priors, followUps] = await Promise.all([
    citationGaps(db, 50),
    commonPriorWorks(db, { min: 3, limit: 20 }),
    commonFollowUps(db, { min: 3, limit: 20 }),
  ]);
  // "N편" 펼침의 근거 논문 제목(감사 B5 A107) — 세 표의 근거 id를 모아 한 번에 읽는다.
  const ids = [...new Set([...gaps.flatMap((g) => g.citerIds), ...priors.flatMap((r) => r.citedBy), ...followUps.flatMap((r) => r.citedBy)])];
  const titles = new Map(
    ids.length === 0 ? [] : (await db.select({ id: papers.id, title: papers.title }).from(papers).where(inArray(papers.id, ids))).map((p) => [p.id, p.title] as const),
  );
  const titleOf: TitleOf = (id) => ({ id, title: titles.get(id) ?? null });

  return (
    <main style={{ maxWidth: CONTENT_MAX_W, margin: "0 auto", padding: PAGE_PAD }}>
      {/* G-3 3라운드: nav 탭 맨 경로 복귀는 중복이라 숨김 — /status(정면 거처)발 복귀는 nav 밖이라 생존. */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: FS[0], marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4, marginTop: 0 }}>{tFull("gaps")}</h1>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
        코퍼스 논문들이 공통으로 인용하지만 아직 수집되지 않은 논문입니다.
      </p>
      {gaps.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>아직 빈틈이 없습니다 — 참고문헌 데이터가 쌓이면 여기로 옵니다.</p>
      ) : (
        <table style={table}>
          <thead>
            <tr style={headRow}>
              <th style={numCell}>#</th>
              <th style={cell}>제목</th>
              <th style={numCell}>인용수</th>
              <th style={cell}>코퍼스 인용</th>
              <th style={cell}></th>
            </tr>
          </thead>
          <tbody>
            {gaps.map((g, i) => {
              const isCollectable = g.citedArxivId != null || g.citedOpenAccessPdfUrl != null;
              return (
                // id = 수집 후보 카드의 목적지(/gaps#gap-…) — 그 행으로 바로 온다. 여백은 sticky 내비 높이 + 한 칸(GAP.inner) — 행이 내비 밑에 가리지 않게.
                <tr
                  key={g.citedS2Id ?? g.citedArxivId ?? i}
                  id={gapAnchorId(g)}
                  style={{ ...bodyRow, scrollMarginTop: NAV_BAR_H + GAP.inner }}
                >
                  <td style={mutedNumCell}>{i + 1}</td>
                  {/* G-2b 클램프 2규칙: 제목=1줄 ellipsis+title 툴팁(긴 제목이 표 행을 다단으로 키우던 지점). */}
                  <td style={titleCell}>
                    <GapTitle title={g.citedTitle} year={g.citedYear} arxivId={g.citedArxivId} s2Id={g.citedS2Id} />
                  </td>
                  <td style={mutedNumCell}>
                    {g.citedCitationCount != null
                      ? g.citedCitationCount.toLocaleString()
                      : "—"}
                  </td>
                  <td style={cell}>
                    <GapEvidence papers={g.citerIds.map(titleOf)} />
                  </td>
                  <td style={cell}>
                    {isCollectable && (
                      <CollectButton
                        input={{
                          s2Id: g.citedS2Id,
                          arxivId: g.citedArxivId,
                          title: g.citedTitle,
                          openAccessPdfUrl: g.citedOpenAccessPdfUrl,
                        }}
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {/* G-2d 기능 2 — 공통 선행 문헌(Connected Papers식): 제목 지문 그룹핑이라 식별자 결손 참고문헌도
          한 문헌으로 합산된다(위 표는 식별자 키). N≥3만 — "내 서재 N편이 공통 인용"이 근거. */}
      <h2 style={{ fontSize: FS[1], marginTop: 32, marginBottom: 4 }}>공통 선행 문헌</h2>
      <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
        내 서재 3편 이상이 공통으로 인용하는 서재 밖 문헌입니다(제목 기준 합산).
      </p>
      {priors.length === 0 ? (
        <p style={{ color: "var(--muted)", fontSize: FS[0] }}>아직 3편 이상 겹치는 선행 문헌이 없습니다.</p>
      ) : (
        <CommonRefTable rows={priors} evidenceLabel="내 서재 공통 인용" titleOf={titleOf} />
      )}

      {/* 공통 후속: paperReception(인용자 샘플) 동형 집계 — 표본이 얇아 결과가 있을 때만 그린다. */}
      {followUps.length > 0 && (
        <>
          <h2 style={{ fontSize: FS[1], marginTop: 32, marginBottom: 4 }}>공통 후속 문헌</h2>
          <p style={{ fontSize: FS[0], color: "var(--muted)", marginTop: 0 }}>
            서재 밖에서 내 서재 3편 이상을 공통으로 인용하는 문헌입니다.
          </p>
          <CommonRefTable rows={followUps} evidenceLabel="내 서재 피인용" titleOf={titleOf} />
        </>
      )}
    </main>
  );
}
