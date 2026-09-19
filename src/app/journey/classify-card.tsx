"use client";

// 분류 카드(스펙 §4.C) — primary 태스크 확인, 0개면 고르기 + 선택 "왜 보는가" 한 줄.
// Area는 사람이 고르지 않는다(D4). [확인]·[건너뛰기] 모두 POST /api/papers/[id]/triage 한 트랜잭션이고
// 그 트랜잭션이 mapStatus를 active로 바꾼다(= 지도 입장, §3.3).
import { useState } from "react";
import type { RefObject } from "react";
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { btn, errLine, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";

type ClassifyData = Extract<JourneyCardData, { stage: "classify" }>;

const WHY_MAX = 300;

export default function ClassifyCard({
  data, from, onDone, primaryActionRef,
}: {
  data: ClassifyData;
  from: string;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [확인]이다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const p = data.paper;
  const [primaryTaskId, setPrimaryTaskId] = useState(data.tasks.find((t) => t.isPrimary)?.id ?? data.tasks[0]?.id ?? "");
  const [taskText, setTaskText] = useState(data.candidate?.taskName ?? "");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const resolveCandidateId = (): string | null => {
    const hit = data.taskOptions.find((t) => t.name === taskText.trim());
    return hit?.id ?? data.candidate?.taskId ?? null;
  };

  // try/finally인 이유(M-6): fetch가 던지면(네트워크 끊김·서버 재시작) busy가 true로 굳어 카드가
  // 영구히 비활성이 된다 — 사람은 새로고침 말고는 손잡이가 없다.
  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/papers/${p.id}/triage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string } | null;
        setErr(d?.error ?? "확인 실패");
        return;
      }
      onDone?.(p.id);
    } catch {
      setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
    } finally {
      setBusy(false);
    }
  };

  const confirm = () => {
    const whyNote = why.trim() === "" ? undefined : why.trim().slice(0, WHY_MAX);
    if (data.tasks.length > 0) {
      send({ primaryTaskId, whyNote });
      return;
    }
    const candidateTaskId = resolveCandidateId();
    if (!candidateTaskId) {
      setErr("태스크를 고르세요");
      return;
    }
    send({ candidateTaskId, whyNote });
  };

  const listId = `journey-tasks-${p.id}`;
  return (
    <div>
      {data.tasks.length > 0 ? (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {data.tasks.map((t) => (
            <label key={t.id} style={{ fontSize: 12, color: "var(--text)", display: "inline-flex", alignItems: "center", gap: 4 }}>
              <input
                type="radio"
                name={`primary-${p.id}`}
                value={t.id}
                checked={primaryTaskId === t.id}
                onChange={() => setPrimaryTaskId(t.id)}
              />
              {t.name}
            </label>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <input
            list={listId}
            value={taskText}
            onChange={(e) => setTaskText(e.target.value)}
            placeholder="태스크 검색…"
            aria-label={`${p.title ?? "논문"} 태스크 선택`}
            style={inputStyle}
          />
          <datalist id={listId}>
            {data.taskOptions.map((t) => (
              <option key={t.id} value={t.name} />
            ))}
          </datalist>
        </div>
      )}
      {/* 후보 한 줄은 **두 갈래 공통**이다: 태스크가 이미 붙은 논문에도 pending 후보 행이 남아 있을 수
          있고(파이프라인이 다른 태스크를 제안한 경우), 그것을 숨기면 사람은 라디오에 없는 제안이
          존재한다는 사실 자체를 못 본다. 표시만 하고 [확인]의 전송 갈래는 바꾸지 않는다(triage의
          primaryTaskId·candidateTaskId는 배타 — logic.ts). */}
      {(data.candidate?.taskName || data.candidate?.signal) && (
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          {data.candidate.taskName && <>제안 후보: {data.candidate.taskName}</>}
          {data.candidate.taskName && data.candidate.signal && " · "}
          {data.candidate.signal && (
            <>신호: {data.candidate.signal === "paper_methods" ? "메서드 기반" : "분야(fieldsOfStudy)"}</>
          )}
        </div>
      )}
      <div style={{ marginTop: 8 }}>
        <label style={{ fontSize: 11, color: "var(--muted)" }} htmlFor={`why-${p.id}`}>
          왜 보는가(선택 · {WHY_MAX}자)
        </label>
        <input
          id={`why-${p.id}`}
          value={why}
          maxLength={WHY_MAX}
          onChange={(e) => setWhy(e.target.value)}
          placeholder="이 논문을 읽는 이유 한 줄"
          style={{ ...inputStyle, display: "block", width: "100%", marginTop: 2 }}
        />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={confirm} disabled={busy} style={btn("approve")}>
          확인
        </button>
        <button onClick={() => send({ skip: true })} disabled={busy} style={btn("reject")}>
          건너뛰기
        </button>
        <Link href={withFrom(`/graph?focus=${encodeURIComponent(p.id)}`, from)} style={{ fontSize: 11, color: "var(--link)" }}>
          그래프에서 보기 →
        </Link>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
