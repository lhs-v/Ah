// 질문: "뭘 더하고 정리해야 하지?" · 근거: 2차 행동 — 점진 공개(하단 접이식) (스펙 §6).
// 수집 후보 Top3(빈틈 gaps)·최근 추가 3·인박스 잔량(classifyInbox pending + citations pending).
// native <details>로 접이식(JS 불필요) — 기본 접힘. 데이터는 서버가 /api/home 로직으로 1방 로드해 전달.

import Link from "next/link";
import { CollectButton } from "../collect-button";
import type { HomeGap, HomeRecent } from "./home-data";
import { withFrom } from "@/app/nav-back";

export default function SecondaryRow({
  gaps,
  recent,
  inbox,
}: {
  gaps: HomeGap[];
  recent: HomeRecent[];
  inbox: { classify: number; citations: number };
}) {
  const inboxTotal = inbox.classify + inbox.citations;
  return (
    <details
      style={{
        background: "var(--surface)",
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.6rem 0.9rem",
      }}
    >
      <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--muted)", listStyle: "revert" }}>
        더하고 정리하기
        {inboxTotal > 0 && <span style={{ color: "var(--accent-gold)" }}> · 인박스 {inboxTotal}</span>}
      </summary>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          marginTop: 12,
        }}
      >
        {/* 수집 후보 Top3(gaps) */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>수집 후보(빈틈) Top3</div>
          {gaps.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>아직 없습니다</div>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {gaps.map((g, i) => (
                <li key={g.arxivId ?? i} style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                  <span
                    style={{
                      fontSize: 12,
                      color: "var(--text)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      flex: 1,
                      minWidth: 0,
                    }}
                    title={g.title ?? g.arxivId ?? ""}
                  >
                    {g.title ?? g.arxivId ?? "(제목 없음)"}
                  </span>
                  <span style={{ fontSize: 11, color: "var(--muted)", flex: "0 0 auto" }}>{g.citers}</span>
                  {g.arxivId && <CollectButton input={{ arxivId: g.arxivId, title: g.title }} />}
                </li>
              ))}
            </ul>
          )}
          <Link href={withFrom("/gaps", "/")} style={{ fontSize: 12, color: "var(--link)", display: "inline-block", marginTop: 6 }}>
            전체 빈틈 →
          </Link>
        </div>

        {/* 최근 추가 3 */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>최근 추가</div>
          {recent.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--muted)" }}>아직 없습니다</div>
          ) : (
            <ul style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 6 }}>
              {recent.map((p) => (
                <li key={p.id} style={{ minWidth: 0 }}>
                  <Link
                    href={withFrom(`/papers/${p.id}`, "/")}
                    style={{
                      fontSize: 12,
                      color: "var(--text)",
                      textDecoration: "none",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      display: "block",
                    }}
                    title={p.title}
                  >
                    {p.title}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/library" style={{ fontSize: 12, color: "var(--link)", display: "inline-block", marginTop: 6 }}>
            서재 →
          </Link>
        </div>

        {/* 인박스 잔량 */}
        <div>
          <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>인박스 잔량</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontSize: 12, color: "var(--text)" }}>
              <Link href={withFrom("/inbox", "/")} style={{ color: "inherit", textDecoration: "none" }}>
                분류 대기 <span style={{ color: "var(--accent-gold)", fontWeight: 600 }}>{inbox.classify}</span> →
              </Link>
            </div>
            <div style={{ fontSize: 12, color: "var(--text)" }}>
              <Link href={withFrom("/reconcile", "/")} style={{ color: "inherit", textDecoration: "none" }}>
                인용 확인 <span style={{ color: "var(--accent-gold)", fontWeight: 600 }}>{inbox.citations}</span> →
              </Link>
            </div>
            <div style={{ fontSize: 12 }}>
              <Link href="/status" style={{ color: "var(--link)", textDecoration: "none" }}>
                운영 상태 →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </details>
  );
}
