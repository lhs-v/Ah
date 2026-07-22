import Link from "next/link";
import { db } from "@/db/client";
import { conceptList } from "@/classify/lens-queries";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";

// 개념 렌즈 /concepts (E-3 §4): 카드 그리드(이름·편수·도입연도·이미지 있으면 소형).
// 자동 실체화 = 내 서재 2편 이상 메서드. mentions 승격(promoted)은 E-4(크론) 몫 — 빈 상태 문구만.
export const dynamic = "force-dynamic";

export default async function ConceptsPage() {
  const concepts = await conceptList(db);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 E: Explore 렌즈 허브 — 4렌즈 인접 전환 탭(nav Explore 1칸이 정면 진입로). */}
      <LensTabs current="concepts" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("concepts")}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재에서 2편 이상 논문이 사용한 방법·개념입니다.
        <span style={{ marginLeft: "auto" }}>개념 {concepts.length}개</span>
      </p>

      {concepts.length === 0 ? (
        <p style={{ color: "var(--muted)" }}>
          아직 2편 이상 사용된 개념이 없습니다. 논문을 더 수집하면 개념이 자동으로 실체화됩니다.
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
          {concepts.map((c) => (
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
                  </div>
                </div>
              </article>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
