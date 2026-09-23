import Link from "next/link";
import type { ConceptListItem } from "@/classify/lens-queries";

// /concepts 본문(§2.3): 카드 그리드 + "이 논문에서만" 필터 토글 + 큐레이터 제안 배지.
// 필터가 searchParams인 이유: 토글 상태가 URL에 있어야 공유·뒤로가기가 성립한다(리포 관례 — ?mode=focus).
// 필터링을 서버 쿼리가 아니라 여기서 하는 이유: 모집단이 147종 규모라 두 번째 쿼리를 둘 이유가 없다.
// 문구가 "2편 이상"에서 바뀐 이유: 자동 승인(§2.1) 뒤로 1편 개념이 예외가 아니라 정상 상태다(D-T9-3).
export function ConceptListBody(props: { rows: ConceptListItem[]; onlySingle: boolean; proposalCount: number }) {
  const { rows, onlySingle, proposalCount } = props;
  const shown = onlySingle ? rows.filter((c) => c.count === 1) : rows;
  const soloCount = rows.filter((c) => c.count === 1).length;
  const linkStyle: React.CSSProperties = { color: "var(--link)", textDecoration: "none" };
  const pillStyle: React.CSSProperties = {
    ...linkStyle, border: "1px solid var(--border)", borderRadius: 999, padding: "1px 8px",
  };

  return (
    <>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재 논문이 사용한 방법·개념입니다.
        {/* 제안 배지 — 큐레이터가 사람 판단을 기다리는 수(§3.2 강등분 포함). 0이면 아예 안 선다.
            목적지는 잡 관리 — 제안 카드가 실행 구조 리뉴얼(§6-4)로 /status에서 /status/jobs로 이사했다. */}
        {proposalCount > 0 && (
          <Link href="/status/jobs" style={{ ...pillStyle, color: "var(--accent-gold)" }}>
            큐레이터 제안 {proposalCount}
          </Link>
        )}
        <span style={{ marginLeft: "auto" }}>개념 {shown.length}개</span>
        {/* 토글은 Link 한 줄 — 상태가 URL에 있으니 클라 컴포넌트가 필요 없다. */}
        <Link href={onlySingle ? "/concepts" : "/concepts?only=single"} style={pillStyle}>
          {onlySingle ? "전체 보기" : `이 논문에서만 ${soloCount}`}
        </Link>
      </p>

      {shown.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>
          {onlySingle
            ? "이 논문에서만 쓰인 개념이 없습니다."
            : "아직 개념이 없습니다. 논문을 수집하면 노트가 개념을 만들고 여기에 실체화됩니다."}
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
            gap: 10,
            marginTop: 12,
          }}
        >
          {shown.map((c) => (
            <Link
              key={c.methodId}
              href={`/concepts/${c.slug}`}
              style={{ textDecoration: "none", color: "inherit" }}
            >
              <article
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  background: "var(--surface)",
                  padding: "12px 14px",
                  display: "flex",
                  gap: 10,
                  alignItems: "flex-start",
                  minHeight: 64,
                }}
              >
                {c.imageUrl ? (
                  // 소형 썸네일 — 실패 시 alt만(레이아웃 불변). 다크 배경 대비 surface 배경.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={c.imageUrl}
                    alt=""
                    style={{ width: 40, height: 40, objectFit: "contain", borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", flex: "0 0 auto" }}
                  />
                ) : (
                  // 썸네일 없음 — 동일 크기 placeholder(정렬 고정).
                  <div style={{ width: 40, height: 40, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", flex: "0 0 auto" }} />
                )}
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text)", lineHeight: 1.3 }}>{c.name}</div>
                  <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4, display: "flex", gap: 8, flexWrap: "wrap" }}>
                    <span>{c.count}편</span>
                    {c.introducedYear != null && <span>· {c.introducedYear}</span>}
                    {/* 1편 배지 — 개념 페이지 헤더와 같은 술어(링크 편수)다(§2.3). */}
                    {c.count === 1 && <span style={{ color: "var(--accent-gold)" }}>· 이 논문에서만</span>}
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
