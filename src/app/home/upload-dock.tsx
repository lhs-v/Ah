"use client";

/**
 * 업로드 독(스펙 §3.2 · 결정 H3 · 브리프 §5) — 홈 우상단(Z 패턴의 두 번째 고정점 = 행동).
 *
 * 왜 홈에 있나: 논문을 넣는 일은 /library 폼까지 걸어가야 하는 일이 아니다(Fogg B=MAP — 능력이
 * 높은 행동은 문턱을 없애면 실제로 일어난다). 표적은 크게(드롭존 120px·열 전폭), 입력은 하나로
 * (ID든 abs 링크든 pdf 링크든 같은 칸 — 고르게 하지 않는다. Hick).
 *
 * **묶음 한 번**(브리프 §5): 파일 여러 개 + arXiv ID 여러 개를 모아 두고 [추가] 한 번에 보낸다.
 * 고른 즉시 보내지 않는 이유는 "왜 보나요?" 한 칸이 **묶음 전체**에 붙기 때문이다 — 드롭하자마자
 * 올려 버리면 사람이 이유를 적기 전에 논문이 이미 들어가 있다. 전송은 파일마다 POST /api/papers,
 * ID마다 POST /api/papers/arxiv(순차)이고, 같은 문장이 각 논문에 붙는다.
 *
 * 결과는 **독 안에서** 말한다. 항목마다 한 줄: 올리는 중 → "처리 중" → 큐/논문 링크(또는 오류).
 * 페이지를 갈아치우지 않는 이유는 업로드가 대화의 끝이 아니라서다 — 한 편 넣고 두 편째를 넣는다.
 *
 * 전이·상한 술어는 여기 없다(upload-dock-phase.ts) — 리뷰 라운드 1이 잡은 두 결함이 정확히 그
 * 자리였다: ① `done`을 "수집 끝"으로 읽어 빈 큐로 보낸 것(C1), ② 폴링 effect가 매 틱 재시작돼
 * 3초 주기와 60초 상한이 둘 다 사라진 것(C2 — 의존성이 매 틱 새로 만들어지는 phase 객체였다).
 * 항목이 배열이 된 지금도 같은 규율이다: effect는 **추적 중인 id 목록 문자열** 하나에만 의존하고,
 * 항목별 시작 시각·틱 수는 ref(Map)로 effect 바깥에 둔다 — 한 항목이 끝나 목록이 바뀌며 effect가
 * 다시 서도 남은 항목들의 시계는 젊어지지 않는다.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { withFrom } from "@/app/nav-back";
import { ACTION } from "@/app/terms";
import { parseArxivList } from "@/ingest/arxiv-input";
// 순수 규칙만 가져온다(클라 번들 규율) — corpus/why-note.ts는 drizzle 실물을 든다.
import { WHY_NOTE_MAX } from "@/corpus/why-note-rules";
import { BUTTON_H, BUTTON_PAD_X, DROPZONE_MIN_H, GAP, FS, RADIUS } from "./home-scale";
import {
  dockPhaseFor, shouldKeepPolling, rotateBatch, POLL_MS, POLL_MAX_CONCURRENT, type DockStatusInput,
} from "./upload-dock-phase";

/** 한 항목의 표시 상태. id는 서버가 논문을 만든 뒤에만 있다(busy·error 단계엔 없다). */
type ItemState =
  | { t: "busy" }
  | { t: "tracking" }
  | { t: "queued" }
  | { t: "ready" }
  | { t: "timeout" }
  | { t: "error"; message: string };
type DockItem = { key: string; label: string; id: string | null; title: string | null; state: ItemState };

export default function UploadDock() {
  const router = useRouter();
  const [items, setItems] = useState<DockItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [text, setText] = useState("");
  const [why, setWhy] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // 항목별 폴링 시계 — state로 두면 매 틱 effect가 재시작돼 상한이 영영 안 온다(C2).
  // **첫 조회 때 연다**(리뷰 1 #3): 보낸 순간부터 재면 회전 대기 중인 꼬리 항목이 한 번도 못 묻고
  // 60초 상한에 걸린다. 시계가 없는 id = "아직 한 번도 안 물었다" = 무조건 대상.
  const clocksRef = useRef(new Map<string, { startedAt: number; ticks: number }>());
  // 회전 커서(리뷰 1 #3) — 매 틱 다음 POLL_MAX_CONCURRENT개를 집어 꼬리도 차례가 온다.
  const cursorRef = useRef(0);

  const arxivIds = parseArxivList(text);
  const stagedCount = files.length + arxivIds.length;
  // 추적 중인 id 목록 — effect의 유일한 의존성(문자열이라 같은 집합이면 재시작하지 않는다).
  const trackingKey = items
    .filter((i) => i.state.t === "tracking" && i.id !== null)
    .map((i) => i.id)
    .join(",");

  const patch = (key: string, next: Partial<DockItem>) =>
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, ...next } : it)));

  useEffect(() => {
    if (trackingKey === "") return;
    let alive = true;
    // timer를 먼저 선언한다 — 아래 즉시 1회 tick이 상한에 걸려 stop을 부를 수 있고,
    // 그때 const timer는 아직 초기화 전(TDZ)이라 터진다.
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      alive = false;
      if (timer !== undefined) clearInterval(timer);
    };

    const ask = async (id: string) => {
      try {
        const res = await fetch(`/api/papers/${id}/status`);
        if (!res.ok) return; // 404·일시 오류는 다음 틱에 다시 — 독의 상태를 흔들지 않는다
        const s = (await res.json()) as DockStatusInput & { title: string | null };
        if (!alive) return;
        const next = dockPhaseFor({ status: s.status, stage: s.stage });
        setItems((prev) =>
          prev.map((it) => {
            if (it.id !== id) return it;
            // 제목만 늦게 붙는 경우 — 줄은 갱신하되 단계는 그대로 둔다.
            if (next === "processing") return s.title ? { ...it, title: s.title } : it;
            return { ...it, title: s.title ?? it.title, state: { t: next } };
          }),
        );
        if (next !== "processing") router.refresh(); // 홈 수치(도착·정리 대기)가 방금 바뀌었다
      } catch {
        // 네트워크 끊김 — 다음 틱에 다시 묻는다(상태를 오류로 바꾸지 않는다: 업로드는 이미 됐다)
      }
    };

    const tick = async () => {
      if (!alive) return;
      const now = Date.now();
      const due: string[] = [];
      for (const id of trackingKey.split(",")) {
        const clock = clocksRef.current.get(id);
        // 시계가 없으면 아직 한 번도 안 물은 항목 — 상한 판정 대상이 아니다(첫 조회가 곧 시작).
        if (clock && !shouldKeepPolling(clock.startedAt, now, clock.ticks)) {
          setItems((prev) => prev.map((it) => (it.id === id ? { ...it, state: { t: "timeout" } } : it)));
          continue;
        }
        due.push(id);
      }
      const batch = rotateBatch(due, cursorRef.current, POLL_MAX_CONCURRENT);
      cursorRef.current += batch.length;
      for (const id of batch) {
        const clock = clocksRef.current.get(id) ?? { startedAt: now, ticks: 0 };
        clock.ticks += 1;
        clocksRef.current.set(id, clock);
      }
      await Promise.all(batch.map(ask));
    };

    void tick();
    timer = setInterval(() => void tick(), POLL_MS);
    return stop;
  }, [trackingKey, router]);

  const addFiles = (picked: FileList | File[] | null) => {
    if (!picked) return;
    const list = [...picked];
    const pdfs = list.filter((f) => f.name.toLowerCase().endsWith(".pdf"));
    if (pdfs.length < list.length) setError("PDF 파일만 받습니다");
    else setError(null);
    if (pdfs.length > 0) setFiles((prev) => [...prev, ...pdfs]);
  };

  /** 항목 하나를 추적 시작 — 시계는 **첫 조회 때** 열린다(회전 대기가 상한을 먹지 않게, 리뷰 1 #3). */
  const startTracking = (key: string, id: string, title: string | null) => {
    patch(key, { id, title, state: { t: "tracking" } });
  };

  async function submit() {
    if (busy || stagedCount === 0) return;
    setBusy(true);
    setError(null);
    const whyNote = why.trim().slice(0, WHY_NOTE_MAX);
    const stamp = Date.now();
    const staged: DockItem[] = [
      ...files.map((f, i) => ({
        key: `f${stamp}-${i}`, label: f.name.replace(/\.pdf$/i, ""), id: null, title: null, state: { t: "busy" } as ItemState,
      })),
      ...arxivIds.map((id, i) => ({
        key: `a${stamp}-${i}`, label: id, id: null, title: null, state: { t: "busy" } as ItemState,
      })),
    ];
    setItems((prev) => [...prev, ...staged]);
    // 입력은 **보내기 시작과 함께** 비운다 — 같은 묶음을 두 번 보내는 사고를 막는다.
    setFiles([]);
    setText("");
    if (fileRef.current) fileRef.current.value = "";

    // 순차 전송(브리프 §5) — 파일 열 개를 한꺼번에 던지면 서버가 PDF 열 개를 동시에 쓴다.
    for (let i = 0; i < files.length; i++) {
      const item = staged[i];
      const form = new FormData();
      form.append("file", files[i]);
      if (whyNote !== "") form.append("whyNote", whyNote);
      try {
        const res = await fetch("/api/papers", { method: "POST", body: form });
        const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
        if (!res.ok || !body.id) patch(item.key, { state: { t: "error", message: body.error ?? "업로드 실패" } });
        else startTracking(item.key, body.id, item.label);
      } catch {
        patch(item.key, { state: { t: "error", message: "네트워크 오류 — 서버에 연결할 수 없습니다" } });
      }
    }
    for (let i = 0; i < arxivIds.length; i++) {
      const item = staged[files.length + i];
      try {
        const res = await fetch("/api/papers/arxiv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(whyNote === "" ? { arxivId: arxivIds[i] } : { arxivId: arxivIds[i], whyNote }),
        });
        const body = (await res.json().catch(() => ({}))) as { id?: string; existing?: boolean; error?: string };
        if (!res.ok || !body.id) patch(item.key, { state: { t: "error", message: body.error ?? "추가 실패" } });
        // 이미 있던 논문이면 새로 기다릴 것이 없다 — 다만 그 논문이 큐에 서 있는지는 모르므로
        // 폴링에 맡긴다(한 틱이면 답이 온다). 여기서 ready로 단정하면 C1과 같은 거짓말이 된다.
        else startTracking(item.key, body.id, item.label);
      } catch {
        patch(item.key, { state: { t: "error", message: "네트워크 오류 — 서버에 연결할 수 없습니다" } });
      }
    }
    setBusy(false);
  }

  const label = (it: DockItem) => it.title ?? it.label ?? "(제목 인식 중)";

  return (
    <section style={{ display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0 }}>
      {/* 드롭존 — 열 전폭·최소 120px. label이라 클릭 한 번이 파일 선택이다(표적이 곧 영역 전체).
          여러 개를 한 번에 받는다(multiple + dataTransfer.files 전량). */}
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
          addFiles(e.dataTransfer.files);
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
          multiple
          disabled={busy}
          style={{ display: "none" }}
          onChange={(e) => addFiles(e.target.files)}
        />
        {files.length === 0
          ? "PDF를 여기에 놓거나 눌러서 고르세요(여러 개 가능)"
          : `PDF ${files.length}개 대기 중 — 더 놓을 수 있습니다`}
      </label>

      {/* arXiv 칸 — ID·abs·pdf 링크를 가리지 않고(정규화는 parseArxivInput 한 벌), 줄바꿈·쉼표·
          공백으로 **여러 개**를 받는다(parseArxivList). */}
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        placeholder="arXiv ID 또는 링크(줄바꿈·쉼표로 여러 개)"
        aria-label="arXiv ID 또는 링크"
        style={{
          width: "100%", minWidth: 0, padding: GAP.inner, borderRadius: RADIUS, resize: "vertical",
          border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
          fontFamily: "inherit", fontSize: FS[0],
        }}
      />

      {/* 묶음 한 칸(브리프 §5) — 여기 적은 한 줄이 이번에 넣는 모든 논문에 같이 붙는다. */}
      <input
        value={why}
        maxLength={WHY_NOTE_MAX}
        onChange={(e) => setWhy(e.target.value)}
        placeholder={`왜 보나요?(선택 · ${WHY_NOTE_MAX}자)`}
        aria-label={`왜 보나요?(선택 · ${WHY_NOTE_MAX}자)`}
        style={{
          width: "100%", minWidth: 0, height: BUTTON_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS,
          border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
          fontFamily: "inherit", fontSize: FS[0],
        }}
      />

      <div style={{ display: "flex", alignItems: "center", gap: GAP.inner, minWidth: 0 }}>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || stagedCount === 0}
          style={{
            height: BUTTON_H, padding: `0 ${BUTTON_PAD_X}px`, borderRadius: RADIUS,
            border: "1px solid var(--border)", background: "none",
            color: stagedCount === 0 ? "var(--muted)" : "var(--link)",
            fontFamily: "inherit", fontSize: FS[0], cursor: stagedCount === 0 ? "default" : "pointer",
          }}
        >
          추가
        </button>
        {stagedCount > 0 && (
          <span style={{ fontSize: FS[0], color: "var(--muted)" }}>{stagedCount}편 대기</span>
        )}
      </div>

      {/* 결과는 독 안 항목별 한 줄 — 아무 일도 없었으면 아무 말도 하지 않는다. */}
      {items.map((it) => (
        <p key={it.key} style={{ margin: 0, fontSize: FS[0], color: "var(--muted)" }}>
          {it.state.t === "busy" && <>올리는 중… {it.label}</>}
          {it.state.t === "tracking" && <>도착: {label(it)} — 처리 중(여정 큐에 뜨면 여기서 알림)</>}
          {it.state.t === "queued" && it.id && (
            <Link href={withFrom(`/inbox?paper=${it.id}`, "/")} style={{ color: "var(--link)" }}>
              도착: {label(it)} — 여정에서 열기 →
            </Link>
          )}
          {it.state.t === "ready" && it.id && (
            <Link href={withFrom(`/papers/${it.id}`, "/")} style={{ color: "var(--link)" }}>
              도착: {label(it)} — {ACTION.openPaper}
            </Link>
          )}
          {it.state.t === "timeout" && it.id && (
            <Link href={withFrom(`/inbox?paper=${it.id}`, "/")} style={{ color: "var(--muted)" }}>
              아직 수집 중입니다({label(it)}) — 인박스에서 확인 →
            </Link>
          )}
          {it.state.t === "error" && <span style={{ color: "var(--err)" }}>{it.label}: {it.state.message}</span>}
        </p>
      ))}
      {error && <p style={{ margin: 0, fontSize: FS[0], color: "var(--err)" }}>{error}</p>}
    </section>
  );
}
