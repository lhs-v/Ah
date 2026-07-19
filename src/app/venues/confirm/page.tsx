"use client";

// 출처(venue) 확정(07-20 — 인용 확인/reconcile 패턴 차용): 정본 미연결 논문을 카드 덱으로 하나씩 확정.
//   지금까지 논문 상세(허브)의 "정본 연결"로 일일이 들어가야 했던 것을 운영 흐름으로.
//   두 섹션(reconcile 신원/성격 분리와 동형, 07-20 사용자):
//     A) 게재처 미연결 — 원문 게재처 문자열이 있음. 자동 매칭 제안(원클릭) + 신규/수기.
//     B) 미게재(arXiv) — 원문이 게재처가 아님(제안 불가). 수기로 "사실 이건 어디 실렸다"를 넣거나 그대로 둠.
//   확정은 기존 POST /api/venues/assign(assignVenueByUser, user 소스 우선순위 4) 재사용 → 지도 즉시 자동 반영.
//   제안 클릭은 바로 확정하지 않고 확인 단계를 거친다(07-20 — 특히 토큰 일치는 약한 매칭이라 오확정 방지).

import { useEffect, useState } from "react";
import Link from "next/link";

type Suggestion = { venueId: string; shortName: string; slug: string; match: "exact" | "prefix" | "token" };
type Item = { paperId: string; title: string | null; venueText: string; year: number | null; suggestions: Suggestion[] };
type Deck = { unlinked: Item[]; unpublished: Item[] };
type AssignBody = { venueId?: string; create?: { shortName: string; kind?: string } };

const btn = (disabled: boolean): React.CSSProperties => ({
  fontSize: 13, padding: "0.25rem 0.7rem", borderRadius: 6,
  border: "1px solid var(--border)", background: "var(--surface)",
  color: disabled ? "var(--muted)" : "var(--text)", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.5 : 1,
});

const MATCH_LABEL: Record<Suggestion["match"], string> = { exact: "정확 일치", prefix: "접두 일치", token: "토큰 일치" };

/** 확정 카드 — 원문 게재처(있으면) + 제안(원클릭→확인) + 신규 생성(수기).
 *  pending: 확인 대기 중인 확정(제안 클릭 또는 수기 생성). 확인 버튼을 눌러야 실제 assign(오확정 방지). */
function ConfirmCard({ it, onAssign, showSuggestions }: {
  it: Item;
  onAssign: (it: Item, body: AssignBody) => void;
  showSuggestions: boolean;
}) {
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [pending, setPending] = useState<{ body: AssignBody; label: string } | null>(null);

  // 확인 대기 상태: "○○로 확정?" + 확정/취소.
  if (pending) {
    return (
      <article style={{ border: "1px solid var(--accent-gold, #6a5a2a)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
        <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 8, lineHeight: 1.5 }}>
          {it.title ?? "(제목 없음)"}{it.year != null ? ` · ${it.year}` : ""}
        </div>
        <div style={{ fontSize: 14, marginBottom: 12 }}>
          이 논문의 출처를 <strong style={{ color: "var(--text)" }}>{pending.label}</strong>{" "}(으)로 확정할까요?
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button style={{ ...btn(false), fontWeight: 600 }} onClick={() => onAssign(it, pending.body)}>확정</button>
          <button style={btn(false)} onClick={() => setPending(null)}>취소</button>
        </div>
      </article>
    );
  }

  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ fontSize: 12, color: "var(--muted)", marginBottom: 6, lineHeight: 1.5 }}>
        <Link href={`/papers/${it.paperId}`} style={{ color: "var(--text)", fontWeight: 700, textDecoration: "none" }}>
          {it.title ?? "(제목 없음)"}
        </Link>
        {it.year != null && <span style={{ marginLeft: 6 }}>· {it.year}</span>}
      </div>
      {it.venueText ? (
        <div style={{ fontSize: 13, marginBottom: 10 }}>
          원문 게재처{" "}
          <span style={{ color: "var(--text)", fontWeight: 600, borderLeft: "2px solid var(--border)", paddingLeft: 8 }}>{it.venueText}</span>
          {" "}— 어느 출처로 확정할까요?
        </div>
      ) : (
        <div style={{ fontSize: 13, marginBottom: 10, color: "var(--muted)" }}>
          게재처 정보 없음(arXiv) — 실제 게재처를 알면 아래에 입력해 확정하세요.
        </div>
      )}

      {/* 자동 매칭 제안(클릭 → 확인 단계) — 게재처 문자열 섹션에서만 */}
      {showSuggestions && it.suggestions.length > 0 && (
        <div style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 10, color: "var(--muted)", marginBottom: 4 }}>기존 출처 제안</div>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            {it.suggestions.map((s) => (
              <button
                key={s.venueId}
                onClick={() => setPending({ body: { venueId: s.venueId }, label: s.shortName })}
                title={`${MATCH_LABEL[s.match]} (${s.slug}) — 클릭하면 확인 후 확정`}
                style={{ ...btn(false), display: "inline-flex", gap: 6, alignItems: "center" }}
              >
                <span style={{ fontWeight: 600 }}>{s.shortName}</span>
                <span style={{ fontSize: 10, color: "var(--muted)" }}>{MATCH_LABEL[s.match]}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 신규 생성(수기) — 클릭 → 확인 단계 */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
        <span style={{ fontSize: 10, color: "var(--muted)" }}>{showSuggestions ? "새 출처" : "게재처"}</span>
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
          style={btn(!newName.trim())}
          disabled={!newName.trim()}
          onClick={() => setPending({ body: { create: { shortName: newName.trim(), kind } }, label: newName.trim() })}
        >
          생성·확정
        </button>
      </div>
    </article>
  );
}

/** 카드 스택 — 한 건 크게, 확정 즉시 다음(reconcile Deck 동형). 섹션마다 자기 커서. */
function DeckView({ title, desc, items, showSuggestions, onAssign }: {
  title: React.ReactNode; desc: React.ReactNode; items: Item[]; showSuggestions: boolean;
  onAssign: (it: Item, body: AssignBody) => void;
}) {
  const [cursor, setCursor] = useState(0);
  const total = items.length;
  const idx = Math.min(cursor, Math.max(0, total - 1)); // 제거로 total 줄면 자동 클램프
  const current = items[idx];
  return (
    <section style={{ marginTop: 18 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, margin: "0 0 4px" }}>
        <div>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{title}</span>
          {total > 0 && <span style={{ fontSize: 13, color: "var(--muted)", marginLeft: 8 }}>{idx + 1} / {total}</span>}
        </div>
        {total > 1 && (
          <div style={{ display: "flex", gap: 6 }}>
            <button style={btn(idx <= 0)} disabled={idx <= 0} onClick={() => setCursor(idx - 1)}>← 이전</button>
            <button style={btn(idx >= total - 1)} disabled={idx >= total - 1} onClick={() => setCursor(idx + 1)}>다음 →</button>
          </div>
        )}
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 12px", lineHeight: 1.6 }}>{desc}</div>
      {total === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>없음 — 모두 처리했습니다.</p>
        : current ? <ConfirmCard key={current.paperId} it={current} onAssign={onAssign} showSuggestions={showSuggestions} /> : null}
    </section>
  );
}

export default function VenueConfirmPage() {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState(false);
  const load = () => {
    setError(false);
    fetch("/api/venues/confirm").then((r) => r.json())
      .then((d) => setDeck({ unlinked: d.unlinked ?? [], unpublished: d.unpublished ?? [] }))
      .catch(() => setError(true));
  };
  useEffect(() => { load(); }, []);

  // 확정 즉시 로컬 제거(낙관적 — 리로드 없이 다음 건). 두 섹션 모두에서 제거(paperId 유일). POST 실패해도 재방문 재동기.
  const remove = (it: Item) => setDeck((prev) => prev ? {
    unlinked: prev.unlinked.filter((x) => x.paperId !== it.paperId),
    unpublished: prev.unpublished.filter((x) => x.paperId !== it.paperId),
  } : prev);

  const assign = async (it: Item, body: AssignBody) => {
    remove(it);
    await fetch("/api/venues/assign", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ paperId: it.paperId, ...body, year: it.year ?? undefined }),
    }).catch(() => {});
  };

  const total = deck ? deck.unlinked.length + deck.unpublished.length : 0;
  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/status" style={{ color: "var(--link)" }}>← 상태</Link>
      </p>
      <h1 style={{ marginTop: 0 }}>출처 확정 <span style={{ fontSize: 14, fontWeight: 400, color: "var(--muted)" }}>Venue Confirm</span></h1>
      {error ? <p style={{ color: "var(--err)" }}>목록을 불러오지 못했습니다.</p>
        : deck === null ? <p>불러오는 중…</p>
        : total === 0 ? <p>확정 대기 중인 출처가 없습니다. 모두 처리했습니다.</p>
        : (
        <>
          <DeckView
            title={<>게재처 미연결 <span style={{ fontWeight: 400, color: "var(--muted)" }}>Unlinked</span></>}
            desc={<>원문 게재처 문자열은 있으나 정본 미연결 — <strong style={{ color: "var(--text)" }}>이 원문이 어느 출처인가?</strong> 제안을 클릭하면 확인 후 확정(지도 즉시 반영)·없으면 새로 생성. 판단하면 다음 건으로.</>}
            items={deck.unlinked}
            showSuggestions
            onAssign={assign}
          />
          <DeckView
            title={<>미게재(arXiv) <span style={{ fontWeight: 400, color: "var(--muted)" }}>Unpublished</span></>}
            desc={<>게재처 정보 없이 arXiv로만 남은 논문 — 대부분 그대로 두면 되지만, <strong style={{ color: "var(--text)" }}>실제로는 어딘가에 실렸다면</strong> 게재처를 입력해 확정하세요. 자동 제안은 없습니다(원문이 게재처가 아니므로).</>}
            items={deck.unpublished}
            showSuggestions={false}
            onAssign={assign}
          />
        </>
      )}
    </main>
  );
}
