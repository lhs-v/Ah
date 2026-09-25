import Link from "next/link";
import { db } from "@/db/client";
import { benchmarkList } from "@/classify/lens-queries";
import { tFull } from "@/app/terms";
import LensTabs from "@/app/lens-tabs";

// 벤치마크 목록 /benchmarks (벤치마크 플랜 Task 6): tasks 목록의 행 문법(이름·편수·대표작) —
// 단 앵커 그룹이 없다(벤치마크는 태스크 트리 소속이 아니라 평평한 카탈로그). 감사 B5 A112: 렌즈 탭 6칸의 한 칸.
export const dynamic = "force-dynamic";

export default async function BenchmarksPage() {
  const list = await benchmarkList(db);

  return (
    <main style={{ maxWidth: 900, margin: "0 auto", padding: "1rem" }}>
      <LensTabs current="benchmarks" />
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginBottom: 4 }}>{tFull("benchmarks")}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        내 서재의 논문이 평가에 사용한 벤치마크입니다.
        <span style={{ marginLeft: "auto" }}>벤치마크 {list.length}종</span>
      </p>

      {list.length === 0 && (
        <p style={{ color: "var(--muted)" }}>아직 실체화된 벤치마크가 없습니다.</p>
      )}

      {list.map((b) => (
        <Link
          key={b.benchmarkId}
          href={`/benchmarks/${b.slug}`}
          style={{ textDecoration: "none", color: "inherit", display: "block" }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "baseline",
              gap: 10,
              padding: "0.45rem 0.4rem",
              borderBottom: "1px solid var(--border)",
              minWidth: 0,
            }}
          >
            <span style={{ fontSize: 14, fontWeight: 500, color: "var(--text)", flex: "0 0 auto" }}>{b.name}</span>
            <span style={{ fontSize: 12, color: "var(--muted)", flex: "0 0 auto" }}>{b.count}편</span>
            {b.topTitle && (
              <span
                style={{
                  fontSize: 12,
                  color: "var(--muted)",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  flex: 1,
                  minWidth: 0,
                  textAlign: "right",
                }}
                title={b.topTitle}
              >
                {b.topTitle}
              </span>
            )}
          </div>
        </Link>
      ))}
    </main>
  );
}
