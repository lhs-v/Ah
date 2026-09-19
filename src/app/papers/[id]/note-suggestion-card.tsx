"use client";

// 허브 "제안" 탭 전용 단건 카드 — /inbox는 여정 suggest 카드(app/journey/suggest-card.tsx)로 옮겨
// 갔다. 단건 `/api/classify` 경로는 스펙 §10에서 유지된다. **이 파일은 T5가 지운다** — T5가 탭 본문을
// suggest 단계 JourneyCard로 대체하면서 이 카드와 NoteSuggestionRow를 함께 치운다(D-T4-1).
//
// ── 아래는 구 app/inbox/inbox-client.tsx의 NoteSuggestionCard 블록을 그대로 옮긴 것이다 ──
// 정리 노트 제안 카드(H-2a) — note_task_link·note_concept_link·note_benchmark_link 공용.
// benchmark(벤치마크 엔티티 Task 4)도 같은 카드다 — 승인/거절·교정 접이식은 kind 무관 공통이고
// (같은 /api/classify 왕복, 서버가 row.kind로 분기), kind는 라벨·문구 분기에만 쓰인다.
import { useState } from "react";
import { labelFromSlug } from "@/notes/label-from-slug";
import { Card, btn } from "@/app/journey/card-style";
import type { NoteSuggestionRow } from "./paper-suggestions-data";

export function NoteSuggestionCard({
  row,
  kind,
  onDone,
}: {
  row: NoteSuggestionRow;
  kind: "task" | "concept" | "benchmark";
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // E-1 Task 4: 승인 시점 교정(접이식 — 기본 UX는 그대로 승인 1클릭, 펼쳐야만 보인다).
  const defaultName = labelFromSlug(row.slug);
  const [correctOpen, setCorrectOpen] = useState(false);
  const [slugInput, setSlugInput] = useState(row.slug);
  const [nameInput, setNameInput] = useState(defaultName);

  const approve = async () => {
    setBusy(true);
    setErr(null);
    // 값이 기본값과 다를 때만 override로 전송 — 그대로 승인한 카드는 기존 요청과 바이트 단위로 동일.
    const trimmedSlug = slugInput.trim();
    const trimmedName = nameInput.trim();
    const body: { approve: string; slug?: string; name?: string } = { approve: row.id };
    if (trimmedSlug !== "" && trimmedSlug !== row.slug) body.slug = trimmedSlug;
    if (trimmedName !== "" && trimmedName !== defaultName) body.name = trimmedName;
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "승인 실패");
      setBusy(false);
      return;
    }
    onDone();
  };
  // 유사 후보 칩 클릭 → 즉시 승인하지 않고 교정 입력에 slug만 채운 뒤 펼쳐서 사용자가 확인하게.
  const pickSimilar = (slug: string) => {
    setSlugInput(slug);
    setCorrectOpen(true);
  };
  const reject = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reject: row.id, reason }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "거절 실패");
      setBusy(false);
      return;
    }
    onDone();
  };

  // Task 3 리뷰 인계: 이분(task ? A : B)이었던 라벨 — benchmark가 "개념 연결"로 오표기되지 않게 3분기.
  const kindLabel = kind === "task" ? "태스크 연결" : kind === "concept" ? "개념 연결" : "벤치마크 연결";

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: 11,
            color: "var(--muted)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "0 6px",
            flex: "0 0 auto",
          }}
        >
          {kindLabel}
        </span>
        <strong style={{ fontSize: 14, color: "var(--text)" }}>{row.slug}</strong>
        {row.isNew && (
          <span
            style={{
              fontSize: 11,
              color: "var(--accent-gold)",
              border: "1px solid var(--border)",
              borderRadius: 8,
              padding: "0 6px",
            }}
          >
            신규
          </span>
        )}
        {row.isNew && kind !== "task" && (
          // E-1 Task 4: isNew=발명(카탈로그에 없던 개념/벤치마크)임을 사용자가 인지하게. task는
          // CWC 고정 어휘라 "생성"이 아니라 인박스 확장일 뿐이라 문구가 오해를 줄 수 있어 제외.
          // benchmark(Task 4): 승인이 benchmarks 행을 실제로 생성(origin promoted)하므로 개념과 동형 표기.
          <span style={{ fontSize: 11, color: "var(--muted)" }}>
            {kind === "concept" ? "새 개념 생성" : "새 벤치마크 생성"}
          </span>
        )}
        <span style={{ fontSize: 12, color: "var(--muted)", flex: "1 1 160px", minWidth: 0 }}>
          {row.paperTitle ?? "(제목 없음)"}
        </span>
      </div>
      {row.reason && <p style={{ fontSize: 12, color: "var(--text)", margin: "6px 0 0" }}>{row.reason}</p>}
      {row.quotes.length > 0 && (
        <ul style={{ fontSize: 11, color: "var(--muted)", margin: "4px 0 0", paddingLeft: 16 }}>
          {row.quotes.map((q, i) => (
            <li key={i}>“{q}”</li>
          ))}
        </ul>
      )}
      {row.similar && row.similar.length > 0 && (
        // E-1 Task 4: dedup(결정론)이 일부러 놓치는 "의미 유사" 후보 — 클릭하면 교정 입력에 slug만
        // 채운다(즉시 승인 아님, 사용자가 확인 후 승인 버튼을 눌러야 반영).
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
          <span style={{ fontSize: 11, color: "var(--muted)" }}>유사:</span>
          {row.similar.map((s) => (
            <button
              key={s.slug}
              type="button"
              onClick={() => pickSimilar(s.slug)}
              title={s.name}
              style={{
                fontSize: 11,
                padding: "1px 6px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                cursor: "pointer",
              }}
            >
              {s.slug}
            </button>
          ))}
        </div>
      )}
      <div style={{ marginTop: 6 }}>
        <button
          type="button"
          onClick={() => setCorrectOpen((v) => !v)}
          aria-expanded={correctOpen}
          style={{
            fontSize: 11,
            color: "var(--muted)",
            background: "none",
            border: "none",
            padding: 0,
            cursor: "pointer",
            textDecoration: "underline",
          }}
        >
          {correctOpen ? "교정 접기" : "교정"}
        </button>
        {correctOpen && (
          <div style={{ display: "flex", gap: 6, marginTop: 4, flexWrap: "wrap" }}>
            <input
              value={slugInput}
              onChange={(e) => setSlugInput(e.target.value)}
              placeholder="slug"
              aria-label={`${row.slug} 교정 slug`}
              style={{
                fontSize: 12,
                padding: "3px 6px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                minWidth: 160,
              }}
            />
            <input
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="표시명"
              aria-label={`${row.slug} 교정 표시명`}
              style={{
                fontSize: 12,
                padding: "3px 6px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                minWidth: 160,
              }}
            />
          </div>
        )}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button onClick={approve} disabled={busy} style={btn("approve")}>
          승인
        </button>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="거절 사유(선택)"
          aria-label={`${row.slug} 거절 사유`}
          style={{
            fontSize: 12,
            padding: "3px 6px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "var(--bg)",
            color: "var(--text)",
            minWidth: 140,
          }}
        />
        <button onClick={reject} disabled={busy} style={btn("reject")}>
          거절
        </button>
      </div>
      {err && <div style={{ fontSize: 11, color: "var(--err)", marginTop: 4 }}>{err}</div>}
    </Card>
  );
}
