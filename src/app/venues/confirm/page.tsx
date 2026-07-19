"use client";

// 출처(venue) 확정(07-20 — 인용 확인/reconcile 패턴 차용): 정본 미연결이나 원문 게재처 문자열이 유의미한
//   논문을 카드 덱으로 하나씩 확정한다. 지금까지 논문 상세(허브)의 "정본 연결"로 일일이 들어가야 했던 것을
//   운영 흐름으로. 자동 매칭 제안(기존 venue와 slug 근접)을 원클릭 확정 + 신규/수기 입력 지원.
//   확정은 기존 POST /api/venues/assign(assignVenueByUser, user 소스 우선순위 4) 재사용 → 지도 즉시 자동 반영.

import { useEffect, useState } from "react";
import Link from "next/link";

type Suggestion = { venueId: string; shortName: string; slug: string; match: "exact" | "prefix" | "token" };
type Item = { paperId: string; title: string | null; venueText: string; year: number | null; suggestions: Suggestion[] };

const navBtn = (disabled: boolean): React.CSSProperties => ({
  fontSize: 13, padding: "0.25rem 0.7rem", borderRadius: 6,
  border: "1px solid var(--border)", background: "var(--surface)",
  color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
});

const MATCH_LABEL: Record<Suggestion["match"], string> = { exact: "정확 일치", prefix: "접두 일치", token: "토큰 일치" };

/** 확정 카드 — 원문 게재처 문자열 + 자동 매칭 제안(원클릭) + 신규 생성(수기). "이 논문의 '{원문}' = 어느 출처?" */
function ConfirmCard({ it, onAssign }: {
  it: Item;
  onAssign: (it: Item, body: { venueId?: string; create?: { shortName: string; kind?: string } }) => void;
}) {
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6, lineHeight: 1.5 }}>
        <Link href={`/papers/${it.paperId}`} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
          {it.title ?? "(제목 없음)"}
        </Link>
        {it.year != null && <span style={{ marginLeft: 6 }}>· {it.year}</span>}
      </div>
      <div style={{ fontSize: 13, marginBottom: 10 }}>
        원문 게재처{" "}
        <span style={{ color: "var(--text)", fontWeight: 600, borderLeft: "2px solid var(--border)", paddingLeft: 8 }}>
          {it.venueText}
        </span>
        {" "}— 어느 출처로 확정할까요?
      </div>

      {/* 자동 매칭 제안(원클릭 확정) */}
      {it.suggestions.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>기존 출처 제안</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {it.suggestions.map((s) => (
              <button
                key={s.venueId}
                onClick={() => onAssign(it, { venueId: s.venueId })}
                title={`${MATCH_LABEL[s.match]} (${s.slug})`}
                style={{ ...navBtn(false), display: "inline-flex", gap: 6, alignItems: "center" }}
              >
                <span style={{ fontWeight: 600 }}>{s.shortName}</span>
                <span style={{ fontSize: 10, color: "var(--muted)" }}>{MATCH_LABEL[s.match]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 신규 생성(수기) — 제안이 없거나 새 출처일 때 */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontSize: 10, color: "var(--muted)" }}>새 출처</span>
        <input
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="약칭 (예: NeurIPS)"
          style={{ fontSize: 13, padding: "0.25rem 0.5rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)", width: 160 }}
        />
        <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ fontSize: 12, padding: "0.25rem", borderRadius: 6, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)" }}>
          <option value="conference">학회</option>
          <option value="journal">저널</option>
          <option value="workshop">워크숍</option>
          <option value="other">기타</option>
        </select>
        <button
          style={navBtn(!newName.trim())}
          disabled={!newName.trim()}
          onClick={() => onAssign(it, { create: { shortName: newName.trim(), kind } })}
        >
          생성·확정
        </button>
      </div>
    </article>
  );
}

/** 카드 스택 — 한 건 크게, 확정 즉시 다음(reconcile Deck 동형). */
function Deck({ items, renderCard }: { items: Item[]; renderCard: (it: Item) => React.ReactNode }) {
  const [cursor, setCursor] = useState(0);
  const total = items.length;
  const idx = Math.min(cursor, Math.max(0, total - 1)); // 제거로 total 줄면 자동 클램프
  const current = items[idx];
  return (
    <section style={{ marginTop: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "0 0 12px" }}>
        <span style={{ fontSize: 13, color: "var(--muted)" }}>{total > 0 ? `${idx + 1} / ${total}` : ""}</span>
        {total > 1 && (
          <div style={{ display: "flex", gap: 6 }}>
            <button style={navBtn(idx <= 0)} disabled={idx <= 0} onClick={() => setCursor(idx - 1)}>← 이전</button>
            <button style={navBtn(idx >= total - 1)} disabled={idx >= total - 1} onClick={() => setCursor(idx + 1)}>다음 →</button>
          </div>
        )}
      </div>
      {total === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>없음 — 모두 처리했습니다.</p> : current ? renderCard(current) : null}
    </section>
  );
}

export default function VenueConfirmPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const load = () => {
    setError(false);
    fetch("/api/venues/confirm").then((r) => r.json()).then((d) => setItems(d.items ?? [])).catch(() => setError(true));
  };
  useEffect(() => { load(); }, []);

  // 확정 즉시 로컬 제거(낙관적 — 리로드 없이 다음 건). 서버 POST 실패해도 재방문 load()가 재동기.
  const remove = (it: Item) => setItems((prev) => (prev ? prev.filter((x) => x.paperId !== it.paperId) : prev));

  const assign = async (it: Item, body: { venueId?: string; create?: { shortName: string; kind?: string } }) => {
    remove(it);
    await fetch("/api/venues/assign", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ paperId: it.paperId, ...body, year: it.year ?? undefined }),
    }).catch(() => {});
  };

  const list = items ?? [];
  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/status" style={{ color: "var(--link)" }}>← 상태</Link>
      </p>
      <h1 style={{ marginTop: 0 }}>출처 확정 <span style={{ fontSize: 14, fontWeight: 400, color: "var(--muted)" }}>Venue Confirm</span></h1>
      <p style={{ fontSize: 12, color: "var(--muted)", lineHeight: 1.6, marginTop: 4 }}>
        정본 미연결이나 게재처 문자열이 있는 논문 — <strong style={{ color: "var(--text)" }}>이 원문 게재처가 어느 출처인가?</strong>{" "}
        기존 출처 제안을 원클릭하거나 새 출처를 만들어 확정합니다. 확정하면 지도(출처 지도)에 즉시 반영됩니다.
      </p>
      {error ? <p style={{ color: "var(--err)" }}>목록을 불러오지 못했습니다.</p>
        : items === null ? <p>불러오는 중…</p>
        : list.length === 0 ? <p>확정 대기 중인 출처가 없습니다. 모두 처리했습니다.</p>
        : <Deck items={list} renderCard={(it) => <ConfirmCard key={it.paperId} it={it} onAssign={assign} />} />}
    </main>
  );
}
