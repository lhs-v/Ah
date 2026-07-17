"use client";

// 인용 확인(07-18 개편 — 구 "인용 대사/대조/재검토" 명칭 통일 + 사용자 "근거 알아보기 힘듦" 해소):
//   pending은 성격이 다른 두 질문이라 섹션 분리 —
//   A) 신원 확인(matchKey=fuzzy): 3층 퍼지 매칭 — "이 참고문헌 항목이 정말 그 논문인가?" 발췌 대조.
//   B) 성격 판정(LLM 저확신 승격): 신호 0·빗변 아님·Ollama conf<0.7 — "하중인가 명목인가?"
//   근거 칩 = 카드 체크리스트와 동일 공식 용어(Highly Influential·Methods·Mentions) + 빗변·LLM 판정.

import { useEffect, useState } from "react";
import Link from "next/link";

type Signals = {
  matchKey?: string; excerpt?: string;
  influential?: boolean; intents?: string[]; mentionCount?: number; sections?: string[];
  triangleImplied?: boolean;
  llmJudged?: boolean; llmTier?: "load" | "nominal"; llmConfidence?: number;
};
type Item = { citingId: string; citedId: string; citingTitle: string; citedTitle: string; signals: Signals };

const GOLD = "var(--accent-gold)";

function chip(on: boolean, label: string, title?: string) {
  return (
    <span
      key={label}
      title={title}
      style={{
        fontSize: 10, borderRadius: 6, padding: "0 5px", lineHeight: "16px", whiteSpace: "nowrap",
        border: `1px solid ${on ? "#6a5a2a" : "var(--border)"}`,
        color: on ? GOLD : "var(--muted)", opacity: on ? 1 : 0.45,
      }}
    >
      {on ? "✓" : "·"} {label}
    </span>
  );
}

/** 대사 신호 3종 + 빗변 + LLM 판정 — signals에 이미 전부 있다(§2.2). 화면만 못 보여주고 있었다. */
function EvidenceChips({ s }: { s: Signals }) {
  const strongMention = (s.sections ?? []).some((x) => x === "method" || x === "experiment") || (s.mentionCount ?? 0) >= 3;
  const sec = (s.sections ?? []).includes("method") ? " ·Methods§" : (s.sections ?? []).includes("experiment") ? " ·Exp§" : "";
  return (
    <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>
      {chip(!!s.influential, "Highly Influential", "S2 공식 판정 — 인용자가 피인용작에 강하게 의존")}
      {chip((s.intents ?? []).includes("methodology"), "Methods", "S2 인용 의도 분류")}
      {chip(strongMention, `Mentions ${s.mentionCount ?? 0}${sec}`, "로컬 본문 분석 — 방법/실험 섹션 또는 3회+면 신호 성립")}
      {s.triangleImplied && chip(true, "빗변", "A→B→C 간접 경로 존재 — 신호 0이면 명목 확정의 구조 근거")}
      {s.llmJudged && chip(true, `LLM ${s.llmTier ?? "?"} ${(s.llmConfidence ?? 0).toFixed(2)}`, "Ollama 판정(확신<0.7이라 사람 몫으로 승격)")}
    </span>
  );
}

function Card({ it, onDecide }: { it: Item; onDecide: (it: Item, approve: boolean) => void }) {
  return (
    <article style={{ border: "1px solid var(--border)", borderRadius: 8, padding: "0.8rem", marginBottom: 8 }}>
      <div style={{ lineHeight: 1.5 }}>
        <strong>{it.citingTitle}</strong> <span style={{ color: "var(--muted)" }}>→ 인용 →</span> {it.citedTitle}
      </div>
      <div style={{ margin: "6px 0" }}>
        <EvidenceChips s={it.signals} />
      </div>
      {it.signals.excerpt && (
        <div style={{ fontSize: 12, color: "var(--muted)", margin: "6px 0", paddingLeft: 10, borderLeft: "2px solid var(--border)", lineHeight: 1.6 }}>
          참고문헌 발췌: …{it.signals.excerpt}…
        </div>
      )}
      <button onClick={() => onDecide(it, true)} style={{ marginRight: 8 }}>승인</button>
      <button onClick={() => onDecide(it, false)}>거절</button>
    </article>
  );
}

export default function ReconcilePage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState(false);
  const load = () => {
    setError(false);
    fetch("/api/reconcile").then((r) => r.json()).then(setItems).catch(() => setError(true));
  };
  useEffect(() => { load(); }, []);

  const decide = async (it: Item, approve: boolean) => {
    await fetch("/api/reconcile", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ citingId: it.citingId, citedId: it.citedId, approve }),
    });
    load();
  };

  // A: 신원(퍼지) — matchKey=fuzzy. B: 그 외(사실상 LLM 저확신 승격).
  const identity = (items ?? []).filter((i) => i.signals.matchKey === "fuzzy");
  const nature = (items ?? []).filter((i) => i.signals.matchKey !== "fuzzy");

  return (
    <main style={{ maxWidth: 800, margin: "0 auto", padding: "1rem" }}>
      <p style={{ fontSize: 13, marginTop: 0 }}>
        <Link href="/library" style={{ color: "var(--link)" }}>← 라이브러리</Link>
      </p>
      <h1 style={{ marginTop: 0 }}>인용 확인</h1>
      {error ? <p style={{ color: "#e05d5d" }}>목록을 불러오지 못했습니다.</p> : items === null ? <p>불러오는 중…</p> : items.length === 0 ? <p>대기 중인 확인이 없습니다.</p> : (
        <>
          <section>
            <h2 style={{ fontSize: 15, margin: "10px 0 2px" }}>신원 확인 <span style={{ color: "var(--muted)", fontWeight: 400 }}>{identity.length}</span></h2>
            <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>
              참고문헌을 퍼지(3층)로만 매칭 — <strong>이 인용이 정말 그 논문인가?</strong> 발췌를 대조해 승인(지도 간선 반영)·거절(영구 억제).
            </p>
            {identity.length === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>없음</p> : identity.map((it) => <Card key={`${it.citingId}|${it.citedId}`} it={it} onDecide={decide} />)}
          </section>
          <section style={{ marginTop: 18 }}>
            <h2 style={{ fontSize: 15, margin: "10px 0 2px" }}>성격 판정 <span style={{ color: "var(--muted)", fontWeight: 400 }}>{nature.length}</span></h2>
            <p style={{ fontSize: 12, color: "var(--muted)", margin: "0 0 10px" }}>
              신호 0·빗변 아님·LLM도 저확신 — <strong>하중(load)인가 명목인가?</strong> 승인=현재 티어 확정.
            </p>
            {nature.length === 0 ? <p style={{ fontSize: 13, color: "var(--muted)" }}>없음</p> : nature.map((it) => <Card key={`${it.citingId}|${it.citedId}`} it={it} onDecide={decide} />)}
          </section>
        </>
      )}
    </main>
  );
}
