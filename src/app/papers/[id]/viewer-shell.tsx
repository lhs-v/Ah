"use client";

import { useCallback, useEffect, useState } from "react";
import dynamicImport from "next/dynamic";
import { sortHighlights } from "@/highlights/sort";
import type { ReferenceRow } from "@/citations/references-view";

// PDF.js는 브라우저 전용 — SSR 제외
const PdfViewer = dynamicImport(() => import("./pdf-viewer"), { ssr: false });

export type HighlightRow = {
  id: string;
  page: number;
  position: Record<string, unknown>;
  selectedText: string;
  comment: string | null;
};

export type AnswerRow = {
  id: string;
  highlightId: string;
  question: string;
  answer: string;
  provider: string;
  model: string;
};

export default function ViewerShell({
  paperId,
  initialHighlights,
  initialAnswers,
}: {
  paperId: string;
  initialHighlights: HighlightRow[];
  initialAnswers: AnswerRow[];
}) {
  const [items, setItems] = useState<HighlightRow[]>(initialHighlights);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<{ text: string; meta: string; question: string; provider: string; model: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedAnswers, setSavedAnswers] = useState<AnswerRow[]>(initialAnswers);
  const [savingAnswer, setSavingAnswer] = useState(false);
  // 참고문헌 인용 팝오버 매칭 데이터(§3.4). page.tsx 수정 없이 클라에서 1회 fetch —
  // GET /api/papers/[id]/references 는 paperReferencesView 결과(상태·인용수 정렬)를 준다.
  // 정렬 배열이라 [n] 인덱스 대응은 신뢰 불가 → link-layer는 제목 지문 매칭을 1차로 쓴다.
  const [references, setReferences] = useState<ReferenceRow[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/papers/${paperId}/references`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (!cancelled && Array.isArray(d)) setReferences(d as ReferenceRow[]); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [paperId]);

  // 선택 전환 시 이전 하이라이트의 질문/답변이 새 하이라이트에 오귀속되지 않도록 초기화
  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    setQuestion("");
    setAnswer(null);
    setError(null);
  }, []);

  const addHighlight = useCallback(
    async (input: { page: number; position: Record<string, unknown>; selectedText: string; comment?: string }) => {
      const res = await fetch(`/api/papers/${paperId}/highlights`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (res.ok) {
        const row = (await res.json()) as HighlightRow;
        setItems((prev) => sortHighlights([...prev, row]));
      }
    },
    [paperId],
  );

  async function saveComment(id: string, comment: string) {
    const res = await fetch(`/api/highlights/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ comment }),
    });
    if (res.ok) setItems((prev) => prev.map((h) => (h.id === id ? { ...h, comment } : h)));
  }

  async function removeHighlight(id: string) {
    const res = await fetch(`/api/highlights/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) {
      setItems((prev) => prev.filter((h) => h.id !== id));
      if (selectedId === id) select(null);
    }
  }

  async function ask(h: HighlightRow) {
    setAsking(true);
    setError(null);
    setAnswer(null);
    try {
      const res = await fetch(`/api/papers/${paperId}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question, highlightText: h.selectedText, page: h.page }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        setError(json?.error ?? `요청 실패 (${res.status})`);
      } else {
        setAnswer({
          text: json.answer,
          meta: `${json.provider}/${json.model} · ${(json.ms / 1000).toFixed(1)}s`,
          question,
          provider: json.provider,
          model: json.model,
        });
      }
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
    } finally {
      setAsking(false);
    }
  }

  async function saveCurrentAnswer(h: HighlightRow) {
    if (!answer || savingAnswer) return;
    setSavingAnswer(true);
    try {
      const res = await fetch(`/api/highlights/${h.id}/answers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: answer.question, answer: answer.text, provider: answer.provider, model: answer.model }),
      });
      if (res.ok) {
        const row = (await res.json()) as AnswerRow;
        setSavedAnswers((prev) => [...prev, row]);
      }
    } finally {
      setSavingAnswer(false);
    }
  }

  async function removeAnswer(id: string) {
    const res = await fetch(`/api/answers/${id}`, { method: "DELETE" });
    if (res.ok || res.status === 404) setSavedAnswers((prev) => prev.filter((a) => a.id !== id));
  }

  const selected = items.find((h) => h.id === selectedId) ?? null;

  return (
    <div style={{ display: "flex", flex: 1, minHeight: 0 }}>
      <div style={{ flex: "1 1 65%", position: "relative", borderRight: "1px solid var(--border)" }}>
        <PdfViewer
          pdfUrl={`/api/papers/${paperId}/pdf`}
          highlights={items}
          references={references}
          onCreate={addHighlight}
          onSelect={select}
        />
      </div>
      <aside style={{ flex: "1 1 35%", overflowY: "auto", padding: "1rem" }}>
        <h3 style={{ marginTop: 0 }}>하이라이트 {items.length}개</h3>
        {items.length === 0 && <p style={{ fontSize: 14, color: "var(--muted)" }}>본문에서 문구를 드래그해 하이라이트를 만들어 보세요.</p>}
        {items.map((h) => (
          <div
            key={h.id}
            onClick={() => { if (h.id !== selectedId) select(h.id); }}
            style={{
              border: `1px solid ${h.id === selectedId ? "var(--accent-gold)" : "var(--border)"}`,
              borderRadius: 6,
              padding: "0.5rem",
              marginBottom: "0.5rem",
              cursor: "pointer",
            }}
          >
            <div style={{ fontSize: 13, background: "var(--surface)", padding: 4, borderRadius: 3 }}>
              p.{h.page} — {h.selectedText.length > 120 ? `${h.selectedText.slice(0, 120)}…` : h.selectedText}
            </div>
            <textarea
              defaultValue={h.comment ?? ""}
              placeholder="코멘트…"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                if (e.target.value !== (h.comment ?? "")) void saveComment(h.id, e.target.value);
              }}
              style={{ width: "100%", marginTop: 4, fontSize: 13, minHeight: 40 }}
            />
            <button onClick={(e) => { e.stopPropagation(); void removeHighlight(h.id); }} style={{ fontSize: 12 }}>
              삭제
            </button>
            {savedAnswers.filter((a) => a.highlightId === h.id).map((a) => (
              <div key={a.id} style={{ background: "var(--surface)", borderRadius: 6, padding: "0.5rem", marginTop: 6, fontSize: 13 }}>
                <div style={{ fontWeight: 600 }}>Q. {a.question}</div>
                <div style={{ whiteSpace: "pre-wrap", marginTop: 2 }}>{a.answer}</div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
                  {a.provider}/{a.model}
                  <button onClick={(e) => { e.stopPropagation(); void removeAnswer(a.id); }} style={{ fontSize: 11, marginLeft: 8 }}>
                    삭제
                  </button>
                </div>
              </div>
            ))}
          </div>
        ))}
        {selected && (
          <div style={{ borderTop: "2px solid var(--accent-gold)", paddingTop: "0.75rem", marginTop: "1rem" }}>
            <h4 style={{ margin: 0 }}>AI에게 질문</h4>
            <p style={{ fontSize: 12, color: "var(--muted)" }}>선택된 하이라이트: &quot;{selected.selectedText.slice(0, 60)}…&quot;</p>
            <textarea
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="이 부분이 왜 중요한가요?"
              style={{ width: "100%", fontSize: 13, minHeight: 50 }}
            />
            <button disabled={asking || !question.trim()} onClick={() => void ask(selected)}>
              {asking ? "생각 중…" : "질문하기"}
            </button>
            {error && <p style={{ color: "#e05d5d", fontSize: 13 }}>{error}</p>}
            {answer && (
              <div style={{ background: "var(--surface)", borderRadius: 6, padding: "0.75rem", marginTop: 8 }}>
                <div style={{ whiteSpace: "pre-wrap", fontSize: 14 }}>{answer.text}</div>
                <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>{answer.meta}</div>
                <button disabled={savingAnswer} onClick={() => void saveCurrentAnswer(selected)} style={{ fontSize: 12, marginTop: 6 }}>
                  {savingAnswer ? "저장 중…" : "이 답변을 하이라이트에 저장"}
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
