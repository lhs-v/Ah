"use client";

/**
 * 업로드 독(스펙 §3.2 · 결정 H3) — 홈 우상단(Z 패턴의 두 번째 고정점 = 행동).
 *
 * 왜 홈에 있나: 논문을 넣는 일은 /library 폼까지 걸어가야 하는 일이 아니다(Fogg B=MAP — 능력이
 * 높은 행동은 문턱을 없애면 실제로 일어난다). 표적은 크게(드롭존 120px·열 전폭), 입력은 하나로
 * (ID든 abs 링크든 pdf 링크든 같은 칸 — 고르게 하지 않는다. Hick).
 *
 * 결과는 **독 안에서** 말한다. 4단: 대기 → 올리는 중 → "도착: … 처리 중" → 링크.
 * 페이지를 갈아치우지 않는 이유는 업로드가 대화의 끝이 아니라서다 — 한 편 넣고 두 편째를 넣는다.
 * 처리 중 갱신은 3초 폴링(GET /api/papers/[id]/status)이고 **60초에서 멈춘다**: 수집은 분 단위로
 * 걸릴 수 있어 무한 폴링은 홈을 열어 둔 내내 서버를 찌른다. 멈추면 "인박스에서 확인" 링크로 바꾼다
 * (사람이 기다릴 곳을 알면 폴링은 할 일이 없다).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { BUTTON_H, DROPZONE_MIN_H, GAP, FS } from "./home-scale";

/** 폴링 주기·상한(§3.2). 상한은 "포기"가 아니라 "기다릴 곳을 알려주고 물러남"이다. */
const POLL_MS = 3000;
const POLL_CAP_MS = 60_000;

type Phase =
  | { t: "idle" }
  | { t: "busy"; label: string }
  | { t: "tracking"; id: string; title: string | null; hint: string }
  | { t: "ready"; id: string; title: string | null }
  | { t: "timeout"; id: string };

export default function UploadDock() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ t: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [text, setText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const track = useCallback((id: string, title: string | null, hint: string) => {
    setPhase({ t: "tracking", id, title, hint });
  }, []);

  /** 도착한 논문의 단계를 3초마다 묻는다. ready이거나 여정 큐에 서면(=repair를 벗어나면) 링크로. */
  useEffect(() => {
    if (phase.t !== "tracking") return;
    const id = phase.id;
    const startedAt = Date.now();
    let alive = true;
    const tick = async () => {
      if (!alive) return;
      if (Date.now() - startedAt > POLL_CAP_MS) {
        setPhase({ t: "timeout", id });
        return;
      }
      try {
        const res = await fetch(`/api/papers/${id}/status`);
        if (!res.ok) return; // 404·일시 오류는 다음 틱에 다시 — 독의 상태를 흔들지 않는다
        const s = (await res.json()) as { status: string; title: string | null; stage: string };
        if (!alive) return;
        if (s.status === "ready" || s.stage !== "repair") {
          setPhase({ t: "ready", id, title: s.title });
          router.refresh(); // 홈 수치(도착·정리 대기)가 방금 바뀌었다
        } else if (s.title) {
          setPhase((p) => (p.t === "tracking" && p.id === id ? { ...p, title: s.title } : p));
        }
      } catch {
        // 네트워크 끊김 — 다음 틱에 다시 묻는다(상태를 오류로 바꾸지 않는다: 업로드는 이미 됐다)
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [phase, router]);

  async function sendPdf(file: File) {
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("PDF 파일만 받습니다");
      return;
    }
    setError(null);
    setPhase({ t: "busy", label: "올리는 중…" });
    const form = new FormData();
    form.append("file", file);
    try {
      const res = await fetch("/api/papers", { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
      if (!res.ok || !body.id) {
        setError(body.error ?? "업로드 실패");
        setPhase({ t: "idle" });
        return;
      }
      track(body.id, file.name.replace(/\.pdf$/i, ""), "처리 중(여정 큐에 뜨면 여기서 알림)");
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
      setPhase({ t: "idle" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function sendArxiv(raw: string) {
    const arxivId = parseArxivInput(raw);
    if (arxivId === null) {
      setError("arXiv ID 또는 링크가 아닙니다 (예: 2312.11805)");
      return;
    }
    setError(null);
    setPhase({ t: "busy", label: "올리는 중…" });
    try {
      const res = await fetch("/api/papers/arxiv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ arxivId }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; existing?: boolean; error?: string };
      if (!res.ok || !body.id) {
        setError(body.error ?? "추가 실패");
        setPhase({ t: "idle" });
        return;
      }
      setText("");
      // 이미 있던 논문이면 기다릴 것이 없다 — 곧장 그 논문으로 가는 링크를 보인다.
      if (body.existing) setPhase({ t: "ready", id: body.id, title: arxivId });
      else track(body.id, arxivId, "처리 중(여정 큐에 뜨면 여기서 알림)");
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
      setPhase({ t: "idle" });
    }
  }

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 드롭존 — 열 전폭·최소 120px. label이라 클릭 한 번이 파일 선택이다(표적이 곧 영역 전체). */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void sendPdf(f);
        }}
        style={{
          minHeight: DROPZONE_MIN_H,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          padding: GAP.block,
          borderRadius: 8,
          border: `1px dashed ${over ? "var(--link)" : "var(--border)"}`,
          background: over ? "var(--surface)" : "transparent",
          color: "var(--muted)",
          fontSize: FS[0],
          cursor: "pointer",
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf"
          style={{ display: "none" }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void sendPdf(f);
          }}
        />
        PDF를 여기에 놓거나 눌러서 고르세요
      </label>

      {/* arXiv 한 입력 — ID·abs·pdf 링크를 가리지 않는다(정규화는 parseArxivInput 한 벌). */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendArxiv(text);
        }}
        style={{ display: "flex", gap: GAP.inner, minWidth: 0 }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="arXiv ID 또는 링크"
          aria-label="arXiv ID 또는 링크"
          style={{
            flex: 1, minWidth: 0, height: BUTTON_H, padding: "0 10px", borderRadius: 6,
            border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
            fontFamily: "inherit", fontSize: FS[0],
          }}
        />
        <button
          type="submit"
          disabled={phase.t === "busy"}
          style={{
            height: BUTTON_H, padding: "0 14px", borderRadius: 6, border: "1px solid var(--border)",
            background: "none", color: "var(--link)", fontFamily: "inherit", fontSize: FS[0], cursor: "pointer",
          }}
        >
          추가
        </button>
      </form>

      {/* 상태는 독 안 한 줄 — 아무 일도 없었으면 아무 말도 하지 않는다. */}
      {phase.t === "busy" && <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>{phase.label}</p>}
      {phase.t === "tracking" && (
        <p style={{ margin: 0, fontSize: 12, color: "var(--muted)" }}>
          도착: {phase.title ?? "(제목 인식 중)"} — {phase.hint}
        </p>
      )}
      {phase.t === "ready" && (
        <p style={{ margin: 0, fontSize: 12 }}>
          <Link href={withFrom(`/inbox?paper=${phase.id}`, "/")} style={{ color: "var(--link)" }}>
            도착: {phase.title ?? "(제목 인식 중)"} — 여정에서 열기 →
          </Link>
        </p>
      )}
      {phase.t === "timeout" && (
        <p style={{ margin: 0, fontSize: 12 }}>
          <Link href={withFrom(`/inbox?paper=${phase.id}`, "/")} style={{ color: "var(--muted)" }}>
            아직 수집 중입니다 — 인박스에서 확인 →
          </Link>
        </p>
      )}
      {error && <p style={{ margin: 0, fontSize: 12, color: "var(--err)" }}>{error}</p>}
    </section>
  );
}
