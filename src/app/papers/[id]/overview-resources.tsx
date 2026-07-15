// 개요 탭 자원 블록 (E-3 §3): 공식 저장소 행 · 커뮤니티 상위 2 접이식 · HF 모델/데이터셋 카드
// · 벤치 성적 한 줄. 서버 컴포넌트(정적 Link/span만 — 상호작용은 <details> 네이티브).
// 색·타이포는 다크 토큰만(새 스타일 발명 금지).

import type { PaperRepoRow, PaperArtifactRow } from "./paper-hub-data";

function starLabel(stars: number | null): string | null {
  if (stars == null || stars <= 0) return null;
  return stars >= 1000 ? `${(stars / 1000).toFixed(1)}k` : String(stars);
}

function repoName(r: PaperRepoRow): string {
  if (r.owner && r.name) return `${r.owner}/${r.name}`;
  return r.name ?? r.owner ?? r.url.replace(/^https?:\/\//, "");
}

// HF 아티팩트 URL 폴백(url 없으면 hfId로 huggingface.co 조립).
function artifactHref(a: PaperArtifactRow): string | null {
  if (a.url) return a.url;
  if (a.hfId) return `https://huggingface.co/${a.hfId}`;
  return null;
}

const KIND_LABEL: Record<string, string> = { model: "모델", dataset: "데이터셋", space: "스페이스" };

const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };

export function OverviewResources({
  officialRepos,
  communityRepos,
  artifacts,
  bench,
}: {
  officialRepos: PaperRepoRow[];
  communityRepos: PaperRepoRow[];
  artifacts: PaperArtifactRow[];
  // 벤치 성적 한 줄 — bestRank 있을 때만. "{dataset} #{rank} ({metric})"
  bench: { dataset: string | null; rank: number; metric: string | null } | null;
}) {
  const models = artifacts.filter((a) => a.kind === "model");
  const datasets = artifacts.filter((a) => a.kind === "dataset");
  const otherArtifacts = artifacts.filter((a) => a.kind !== "model" && a.kind !== "dataset");
  const hasAnything =
    officialRepos.length > 0 ||
    communityRepos.length > 0 ||
    artifacts.length > 0 ||
    bench != null;
  if (!hasAnything) return null;

  const communityTop = communityRepos.slice(0, 2);

  const artifactCard = (a: PaperArtifactRow) => {
    const href = artifactHref(a);
    const label = a.hfId ?? href ?? "(HF)";
    const body = (
      <>
        <span style={{ color: "var(--muted)", fontSize: 11 }}>{KIND_LABEL[a.kind ?? ""] ?? a.kind ?? "HF"}</span>
        <span style={{ marginLeft: 6 }}>{label}</span>
      </>
    );
    return (
      <div
        key={a.id}
        style={{
          fontSize: 12,
          padding: "4px 10px",
          borderRadius: 8,
          border: "1px solid var(--border)",
          background: "var(--surface)",
          whiteSpace: "nowrap",
        }}
      >
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" style={linkStyle}>
            {body}
          </a>
        ) : (
          <span style={{ color: "var(--text)" }}>{body}</span>
        )}
      </div>
    );
  };

  return (
    <div style={{ marginTop: 20 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8, letterSpacing: 0.3 }}>자원</div>

      {/* 공식 저장소 행(owner/name · ★스타 · 외부 링크) */}
      {officialRepos.map((r) => {
        const s = starLabel(r.stars);
        return (
          <div key={r.id} style={{ fontSize: 13, marginBottom: 6, display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11, color: "var(--accent-gold)", border: "1px solid #6a5a2a", borderRadius: 8, padding: "0 5px" }}>
              공식
            </span>
            <a href={r.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>
              {repoName(r)}
            </a>
            {s && <span style={{ color: "var(--accent-gold)", fontSize: 12 }}>★{s}</span>}
          </div>
        );
      })}

      {/* 커뮤니티 상위 2 + "전체 N개" 접이식 */}
      {communityTop.length > 0 && (
        <details style={{ marginBottom: 6 }}>
          <summary style={{ cursor: "pointer", fontSize: 12, color: "var(--muted)", listStyle: "none" }}>
            커뮤니티 저장소 {communityRepos.length}개
          </summary>
          <div style={{ marginTop: 4 }}>
            {communityRepos.map((r) => {
              const s = starLabel(r.stars);
              return (
                <div key={r.id} style={{ fontSize: 13, marginBottom: 3, display: "flex", alignItems: "center", gap: 6 }}>
                  <a href={r.url} target="_blank" rel="noopener noreferrer" style={linkStyle}>
                    {repoName(r)}
                  </a>
                  {s && <span style={{ color: "var(--muted)", fontSize: 12 }}>★{s}</span>}
                </div>
              );
            })}
          </div>
        </details>
      )}

      {/* HF 모델·데이터셋 카드 */}
      {(models.length > 0 || datasets.length > 0 || otherArtifacts.length > 0) && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
          {[...models, ...datasets, ...otherArtifacts].map(artifactCard)}
        </div>
      )}

      {/* 벤치 성적 한 줄(muted 1줄) */}
      {bench && (
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 10 }}>
          {bench.dataset ?? "벤치마크"} #{bench.rank}
          {bench.metric ? ` (${bench.metric})` : ""}
        </div>
      )}
    </div>
  );
}
