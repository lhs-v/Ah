// 피인용 탭(07-17 사용자 — 구 "세상의 밑줄" 대체): 이 논문을 인용한 논문들을 참고문헌 탭과
// 대칭인 목록으로. 그룹 = 인용 논문 1편(reception-view.groupReception), 본문 = 그 논문이 이
// 논문을 인용하며 쓴 문장들(S2 인용 문맥 — 위치 매핑 없이 문장 자체를 정보로).
// 서버 컴포넌트(상호작용 없음 — 링크만).

import type { CitedByGroup } from "@/citations/reception-view";
import { FS, FS_BADGE } from "@/app/home/home-scale";
import { fmtYmd } from "@/app/format-time";

// S2 공식 intent 분류명 그대로(07-17d — 우리말 의역 대신 원용어).
const INTENT_LABEL: Record<string, string> = { methodology: "Methods", background: "Background", result: "Results" };

function groupHref(g: CitedByGroup): string | null {
  if (g.localId) return `/papers/${g.localId}`;
  if (g.arxivId) return `https://arxiv.org/abs/${g.arxivId}`;
  if (g.url) return g.url;
  if (g.s2Id) return `https://www.semanticscholar.org/paper/${g.s2Id}`;
  return null;
}

export function CitedByTab({ groups, citationCount, fetchedAt, citingWindow }: {
  groups: CitedByGroup[];
  citationCount: number | null;
  // 이 문장들을 받은 때(loadCitedBy — 가장 늦은 created_at) · S2 인용 목록 첫 쪽 크기(semantic-scholar.ts S2_CITATIONS_PAGE).
  fetchedAt: Date | null;
  citingWindow: number;
}) {
  if (groups.length === 0) {
    return <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 수집된 피인용 문맥이 없습니다.</p>;
  }
  // 표본 고지(2026-11-26 — 사실대로): S2 인용 목록은 최신순이고 우리는 첫 쪽(citingWindow편)만 본다 — 그 안에서 Highly Influential 먼저 문장을
  //   고른다(s2CitationContexts). 옛 "Highly Influential 우선 상위 N문장"은 전체 피인용에서 영향력 순으로 고른 것처럼 읽혔다. 피인용이 첫 쪽 이하면
  //   그 쪽이 곧 전부다. 받은 날은 절대 날짜 — 꽉 찬 논문은 30일에 한 번만 다시 받는다(harvest.ts receptionWanted).
  const sentences = groups.reduce((s, g) => s + g.sentences.length, 0);
  const notice =
    `전체 피인용 ${citationCount != null ? `${citationCount.toLocaleString()}편` : "?"}(S2 — 인용한 논문 수)` +
    (citationCount != null && citationCount <= citingWindow ? " 전부에서" : ` 중 최근에 나온 인용 논문 ${citingWindow}편에서`) +
    ` 고른 ${sentences}문장(Highly Influential 먼저) · 출처 ${groups.length}편(같은 논문끼리 묶음)` +
    (fetchedAt ? ` · ${fmtYmd(fetchedAt)}에 받음` : "") +
    ".";
  return (
    <div>
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 14px", lineHeight: 1.6 }}>{notice}</p>
      {groups.map((g, i) => {
        const href = groupHref(g);
        return (
          <div key={`${g.s2Id ?? g.arxivId ?? g.title}-${i}`} style={{ marginBottom: 16, paddingBottom: 12, borderBottom: "1px solid var(--border)" }}>
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}>
              {href ? (
                <a
                  href={href}
                  target={g.localId ? undefined : "_blank"}
                  rel={g.localId ? undefined : "noopener noreferrer"}
                  style={{ fontSize: FS[0], color: "var(--link)", textDecoration: "none", lineHeight: 1.4 }}
                >
                  {g.title}
                </a>
              ) : (
                <span style={{ fontSize: FS[0], color: "var(--text)", lineHeight: 1.4 }}>{g.title}</span>
              )}
              {g.localId && (
                <span style={{ fontSize: FS_BADGE, color: "var(--accent-teal)", border: "1px solid var(--ok-border)", borderRadius: 6, padding: "0 5px" }}>서재</span>
              )}
              {g.isInfluential && (
                <span
                  title="S2 공식 판정(Highly Influential Citation) — 이 인용 논문이 본 논문에 강하게 의존"
                  style={{ fontSize: FS_BADGE, color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 6, padding: "0 5px" }}
                >
                  ⚡ Highly Influential
                </span>
              )}
              {g.intents.map((it) => (
                <span key={it} style={{ fontSize: FS_BADGE, color: "var(--muted)", border: "1px solid var(--border)", borderRadius: 6, padding: "0 5px" }}>
                  {INTENT_LABEL[it] ?? it}
                </span>
              ))}
            </div>
            {/* 인용 문장들 — 좌측 teal 보더 인용 블록(피인용=청록 문법). */}
            <div style={{ marginTop: 6 }}>
              {g.sentences.map((s, j) => (
                <p key={j} style={{ margin: "4px 0 0", paddingLeft: 10, borderLeft: "2px solid rgba(78,206,203,0.45)", fontSize: FS[0], lineHeight: 1.6, color: "var(--text)" }}>
                  {s}
                </p>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
