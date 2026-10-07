// 피인용 탭(07-17 사용자 — 구 "세상의 밑줄" 대체): 이 논문을 인용한 논문들을 참고문헌 탭과
// 대칭인 목록으로. 그룹 = 인용 논문 1편(reception-view.groupReception), 본문 = 그 논문이 이
// 논문을 인용하며 쓴 문장들(S2 인용 문맥 — 위치 매핑 없이 문장 자체를 정보로).
// 서버 컴포넌트(상호작용 없음 — 링크만).

import type { CitedByGroup } from "@/citations/reception-view";
import { FS, FS_BADGE } from "@/app/home/home-scale";

// S2 공식 intent 분류명 그대로(07-17d — 우리말 의역 대신 원용어).
const INTENT_LABEL: Record<string, string> = { methodology: "Methods", background: "Background", result: "Results" };

function groupHref(g: CitedByGroup): string | null {
  if (g.localId) return `/papers/${g.localId}`;
  if (g.arxivId) return `https://arxiv.org/abs/${g.arxivId}`;
  if (g.url) return g.url;
  if (g.s2Id) return `https://www.semanticscholar.org/paper/${g.s2Id}`;
  return null;
}

export function CitedByTab({ groups, citationCount }: { groups: CitedByGroup[]; citationCount: number | null }) {
  if (groups.length === 0) {
    return <p style={{ fontSize: FS[0], color: "var(--muted)", margin: 0 }}>아직 수집된 피인용 문맥이 없습니다.</p>;
  }
  return (
    <div>
      {/* 표본 고지: S2 전체 피인용(논문 수) 중 영향력 인용 우선 상위 30문장 표본(수확 §2.4). */}
      <p style={{ fontSize: FS[0], color: "var(--muted)", margin: "0 0 14px", lineHeight: 1.6 }}>
        전체 피인용 {citationCount != null ? `${citationCount.toLocaleString()}편` : "?"}(S2 — 인용한 논문 수) 중
        표본: Highly Influential 우선 상위 {groups.reduce((s, g) => s + g.sentences.length, 0)}문장 · 출처 {groups.length}편(같은 논문끼리 묶음).
      </p>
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
