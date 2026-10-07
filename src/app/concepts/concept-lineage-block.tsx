import Link from "next/link";
import { CollectButton } from "@/app/collect-button";
import { withFrom } from "@/app/nav-back";
import { ACTION } from "@/app/terms";
import { createdByLabel } from "@/app/entity-labels";
import { fmtDate } from "@/app/format-time";
import type { ConceptDetail } from "@/classify/lens-queries";
import type { ConceptLineageInfo } from "@/curate/history";
import { FS } from "@/app/home/home-scale";

// 개념 페이지 ③ 계보(§2.2): 처음 나온 논문·근거 인용 2개·만든 주체·시각. 구 "도입 논문"(CWC
// source_paper_arxiv_id) 블록을 여기로 흡수했다(§4 마지막 줄) — 같은 질문("이 개념은 어디서 왔나")에
// 두 블록이 따로 답하고 있었다. 인용을 2개로 자르는 것은 화면의 몫이다(로더는 전량을 내린다).
const LINEAGE_QUOTE_MAX = 2;

export function ConceptLineageBlock(props: { detail: ConceptDetail; lineage: ConceptLineageInfo }) {
  const { detail, lineage } = props;
  const backPath = `/concepts/${detail.slug}`;
  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const muted: React.CSSProperties = { fontSize: FS[0], color: "var(--muted)" };
  const arxivUrl = detail.sourcePaperArxivId ? `https://arxiv.org/abs/${detail.sourcePaperArxivId}` : null;

  return (
    <section style={{ marginTop: 20 }}>
      <h2 style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 8px", letterSpacing: 0.3 }}>계보</h2>

      {/* 처음 나온 논문 — 인박스 원장(자동 승인 경로)이나 methods.first_paper_id에서 온다. 둘 다
          없으면 이 줄만 빠진다(모른다를 지어내지 않는다). */}
      {lineage.firstPaper && (
        <div style={{ fontSize: FS[0], marginBottom: 6 }}>
          처음 나온 논문:{" "}
          <Link href={withFrom(`/papers/${lineage.firstPaper.id}`, backPath)} style={linkStyle}>
            {lineage.firstPaper.title ?? "(제목 인식 중)"}
          </Link>
        </div>
      )}

      {/* 근거 인용 — 그때 이 개념을 붙인 문장. 2개까지만 세운다(계보는 읽는 줄이지 읽히는 글이 아니다). */}
      {lineage.quotes.slice(0, LINEAGE_QUOTE_MAX).map((q, i) => (
        <blockquote
          key={i}
          style={{ ...muted, margin: "0 0 6px", paddingLeft: 10, borderLeft: "2px solid var(--border)", lineHeight: 1.6 }}
        >
          {q}
        </blockquote>
      ))}

      <div style={muted}>
        {createdByLabel(lineage.createdBy)} · {fmtDate(lineage.createdAt)}
        {lineage.createdReason && ` · ${lineage.createdReason}`}
      </div>

      {/* CWC 도입 논문(구 "도입 논문" 블록의 마크업 그대로): 코퍼스 매칭 시 허브 링크, 밖이면
          arXiv 외부 링크 + 수집 버튼. 계보의 한 줄로 내려앉았을 뿐 판정은 그대로다. */}
      {detail.sourcePaperArxivId && (
        <div style={{ fontSize: FS[0], marginTop: 6, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ color: "var(--muted)" }}>CWC 도입 논문:</span>
          {detail.sourcePaperId ? (
            <Link href={withFrom(`/papers/${detail.sourcePaperId}`, backPath)} style={linkStyle}>
              {ACTION.openPaper} <span style={{ color: "var(--muted)" }}>(arXiv:{detail.sourcePaperArxivId})</span>
            </Link>
          ) : (
            <>
              {arxivUrl && (
                <a href={arxivUrl} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                  arXiv:{detail.sourcePaperArxivId} ↗
                </a>
              )}
              <span style={{ color: "var(--muted)" }}>코퍼스 밖</span>
              <CollectButton input={{ arxivId: detail.sourcePaperArxivId, title: detail.name }} />
            </>
          )}
        </div>
      )}
    </section>
  );
}
