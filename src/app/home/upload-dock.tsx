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
 *
 * 전이·상한 술어는 여기 없다(upload-dock-phase.ts) — 리뷰 라운드 1이 잡은 두 결함이 정확히 그
 * 자리였다: ① `done`을 "수집 끝"으로 읽어 빈 큐로 보낸 것(C1), ② 폴링 effect가 매 틱 재시작돼
 * 3초 주기와 60초 상한이 둘 다 사라진 것(C2 — 의존성이 매 틱 새로 만들어지는 phase 객체였다).
 * 그래서 effect는 **추적 대상 id 하나**에만 의존하고, 시작 시각·틱 수는 ref로 effect 바깥에 둔다.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { parseArxivInput } from "@/ingest/arxiv-input";
import { BUTTON_H, BUTTON_PAD_X, DROPZONE_MIN_H, GAP, FS, RADIUS } from "./home-scale";
import { dockPhaseFor, shouldKeepPolling, POLL_MS, type DockStatusInput } from "./upload-dock-phase";

type Phase =
  | { t: "idle" }
  | { t: "busy" }
  | { t: "tracking"; id: string; title: string | null }
  | { t: "queued"; id: string; title: string | null }
  | { t: "ready"; id: string; title: string | null }
  | { t: "timeout"; id: string };

export default function UploadDock() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>({ t: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [text, setText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  // 폴링 시계 — state로 두면 매 틱 effect가 재시작돼 상한이 영영 안 온다(C2).
  const startedAtRef = useRef(0);
  const ticksRef = useRef(0);

  const busy = phase.t === "busy";
  const trackingId = phase.t === "tracking" ? phase.id : null;

  /**
   * 도착한 논문의 단계를 3초마다 묻는다. 의존성은 **추적 id 하나**다 — 제목이 늦게 붙어 phase가
   * 갱신돼도 타이머는 그대로 살아 있어야 간격이 지켜진다.
   */
  useEffect(() => {
    if (trackingId === null) return;
    const id = trackingId;
    startedAtRef.current = Date.now();
    ticksRef.current = 0;
    let alive = true;
    // timer를 먼저 선언한다 — 아래 즉시 1회 tick이 상한에 걸려 stop을 부를 수 있고,
    // 그때 const timer는 아직 초기화 전(TDZ)이라 터진다.
    let timer: ReturnType<typeof setInterval> | undefined;

    const stop = () => {
      alive = false;
      if (timer !== undefined) clearInterval(timer);
    };

    const tick = async () => {
      if (!alive) return;
      if (!shouldKeepPolling(startedAtRef.current, Date.now(), ticksRef.current)) {
        stop();
        setPhase({ t: "timeout", id });
        return;
      }
      ticksRef.current += 1;
      try {
        const res = await fetch(`/api/papers/${id}/status`);
        if (!res.ok) return; // 404·일시 오류는 다음 틱에 다시 — 독의 상태를 흔들지 않는다
        const s = (await res.json()) as DockStatusInput & { title: string | null };
        if (!alive) return;
        const next = dockPhaseFor({ status: s.status, stage: s.stage });
        if (next === "processing") {
          // 제목만 늦게 붙는 경우 — 줄은 갱신하되 타이머는 건드리지 않는다.
          if (s.title) setPhase((p) => (p.t === "tracking" && p.id === id ? { ...p, title: s.title } : p));
          return;
        }
        stop();
        setPhase({ t: next, id, title: s.title });
        router.refresh(); // 홈 수치(도착·정리 대기)가 방금 바뀌었다
      } catch {
        // 네트워크 끊김 — 다음 틱에 다시 묻는다(상태를 오류로 바꾸지 않는다: 업로드는 이미 됐다)
      }
    };

    void tick();
    timer = setInterval(() => void tick(), POLL_MS);
    return stop;
  }, [trackingId, router]);

  async function sendPdf(file: File) {
    if (busy) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("PDF 파일만 받습니다");
      return;
    }
    setError(null);
    setPhase({ t: "busy" });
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
      setPhase({ t: "tracking", id: body.id, title: file.name.replace(/\.pdf$/i, "") });
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
      setPhase({ t: "idle" });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function sendArxiv(raw: string) {
    if (busy) return;
    const arxivId = parseArxivInput(raw);
    if (arxivId === null) {
      setError("arXiv ID 또는 링크가 아닙니다 (예: 2312.11805)");
      return;
    }
    setError(null);
    setPhase({ t: "busy" });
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
      // 이미 있던 논문이면 새로 기다릴 것이 없다 — 다만 그 논문이 큐에 서 있는지는 모르므로
      // 폴링에 맡긴다(한 틱이면 답이 온다). 여기서 ready로 단정하면 C1과 같은 거짓말이 된다.
      setPhase({ t: "tracking", id: body.id, title: arxivId });
    } catch {
      setError("네트워크 오류 — 서버에 연결할 수 없습니다");
      setPhase({ t: "idle" });
    }
  }

  const label = (title: string | null) => title ?? "(제목 인식 중)";

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 드롭존 — 열 전폭·최소 120px. label이라 클릭 한 번이 파일 선택이다(표적이 곧 영역 전체).
          올리는 중에는 표적을 닫는다: 두 번째 파일이 첫 번째의 추적을 덮어쓰면 첫 논문의 행방을
          독이 더 이상 말하지 못한다(리뷰 라운드 1 Minor 12). */}
      <label
        onDragOver={(e) => {
          if (busy) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (busy) return;
          const f = e.dataTransfer.files?.[0];
          if (f) void sendPdf(f);
        }}
        aria-disabled={busy}
        style={{
          minHeight: DROPZONE_MIN_H,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          padding: GAP.block,
          borderRadius: RADIUS,
          border: `1px dashed ${over ? "var(--link)" : "var(--border)"}`,
          background: over ? "var(--surface)" : "transparent",
          color: "var(--muted)",
          fontSize: FS[0],
          cursor: busy ? "default" : "pointer",
          opacity: busy ? 0.5 : 1,
        }}
      >
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf"
          disabled={busy}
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
            flex: 1, minWidth: 0, height: BUTTON_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS,
            border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
            fontFamily: "inherit", fontSize: FS[0],
          }}
        />
        <button
          type="submit"
          disabled={busy}
          style={{
            height: BUTTON_H, padding: `0 ${BUTTON_PAD_X}px`, borderRadius: RADIUS,
            border: "1px solid var(--border)", background: "none", color: "var(--link)",
            fontFamily: "inherit", fontSize: FS[0], cursor: "pointer",
          }}
        >
          추가
        </button>
      </form>

      {/* 상태는 독 안 한 줄 — 아무 일도 없었으면 아무 말도 하지 않는다. */}
      {phase.t === "busy" && <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)" }}>올리는 중…</p>}
      {phase.t === "tracking" && (
        <p style={{ margin: 0, fontSize: FS[0], color: "var(--muted)" }}>
          도착: {label(phase.title)} — 처리 중(여정 큐에 뜨면 여기서 알림)
        </p>
      )}
      {phase.t === "queued" && (
        <p style={{ margin: 0, fontSize: FS[0] }}>
          <Link href={withFrom(`/inbox?paper=${phase.id}`, "/")} style={{ color: "var(--link)" }}>
            도착: {label(phase.title)} — 여정에서 열기 →
          </Link>
        </p>
      )}
      {phase.t === "ready" && (
        <p style={{ margin: 0, fontSize: FS[0] }}>
          <Link href={withFrom(`/papers/${phase.id}`, "/")} style={{ color: "var(--link)" }}>
            도착: {label(phase.title)} — 논문 열기 →
          </Link>
        </p>
      )}
      {phase.t === "timeout" && (
        <p style={{ margin: 0, fontSize: FS[0] }}>
          <Link href={withFrom(`/inbox?paper=${phase.id}`, "/")} style={{ color: "var(--muted)" }}>
            아직 수집 중입니다 — 인박스에서 확인 →
          </Link>
        </p>
      )}
      {error && <p style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
    </section>
  );
}
