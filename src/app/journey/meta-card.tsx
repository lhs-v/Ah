"use client";

// 메타 확인 카드(스펙 §4.B) — 제목 검색으로 붙은 메타만 사람에게 묻는다(arXiv ID 직행은 무음).
//   [맞음]      → POST /api/papers/[id]/meta-confirm
//   [다른 논문] → POST /api/papers/[id]/retry { arxivId, override: true }(힌트를 먼저 시도하는 경로)
import { useState } from "react";
import type { RefObject } from "react";
import { btn, errLine, inputStyle } from "./card-style";
import type { JourneyCardData } from "@/journey/card-data";
import { apiCall, serverError } from "@/app/api-call";

type MetaData = Extract<JourneyCardData, { stage: "confirm_meta" }>;

/** 근거 표시부 — 붙은 서지(제목·저자·연도·원문 출처·arXiv·S2) vs 본문 추정 제목. 이 카드와 인박스 수집 복구 흐름 카드
 *  (app/inbox/repair-card.tsx — 행동은 무대가 그린다)가 같이 쓴다. */
export function MetaEvidence({ paper: p }: { paper: MetaData["paper"] }) {
  return (
    <>
      <div style={{ fontSize: 13, color: "var(--text)" }}>
        <strong style={{ fontSize: 14 }}>{p.title ?? "(제목 없음)"}</strong>
        <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
          {[p.authors.join(", "), p.year, p.venue].filter(Boolean).join(" · ") || "서지 정보 없음"}
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 2 }}>
          {p.arxivId ? `arXiv:${p.arxivId}` : "arXiv ID 없음"}
          {p.s2Id && (
            <>
              {" · "}
              <a href={`https://www.semanticscholar.org/paper/${p.s2Id}`} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>
                S2
              </a>
            </>
          )}
        </div>
      </div>
      <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 8 }}>
        본문 추정 제목: <span style={{ color: "var(--text)" }}>{p.guessedTitle ?? "(본문 첫 장 없음)"}</span>
      </div>
    </>
  );
}

export default function MetaCard({
  data, onDone, primaryActionRef,
}: {
  data: MetaData;
  onDone?: (paperId: string) => void;
  /** 한 편 모드 Enter가 누를 기본 버튼 — 여기서는 [맞음]이다. */
  primaryActionRef?: RefObject<HTMLButtonElement | null>;
}) {
  const p = data.paper;
  const [arxivId, setArxivId] = useState(p.arxivId ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  // try/finally인 이유(M-6): 요청이 던지면(네트워크 끊김·서버 재시작) busy가 true로 굳어 카드가
  // 영구히 비활성이 된다 — 사람은 새로고침 말고는 손잡이가 없다. apiCall은 던지지 않지만(status 0) 규율은 둔다.
  const post = async (url: string, body: Record<string, unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      const r = await apiCall(url, "POST", body);
      if (r.status === 0) {
        setErr("보내지 못했습니다 — 연결을 확인하고 다시 눌러 주세요");
        return;
      }
      if (!r.ok) {
        setErr(serverError(r) ?? "실패");
        return;
      }
      onDone?.(p.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <MetaEvidence paper={p} />
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <button ref={primaryActionRef} onClick={() => post(`/api/papers/${p.id}/meta-confirm`, {})} disabled={busy} style={btn("approve")}>
          맞음
        </button>
        <input
          value={arxivId}
          onChange={(e) => setArxivId(e.target.value)}
          placeholder="올바른 arXiv ID"
          aria-label="올바른 arXiv ID"
          style={{ ...inputStyle, minWidth: 170 }}
        />
        <button
          onClick={() => post(`/api/papers/${p.id}/retry`, { arxivId: arxivId.trim(), override: true })}
          disabled={busy || arxivId.trim() === ""}
          style={btn("reject")}
        >
          다른 논문 — 이 ID로 다시
        </button>
      </div>
      {err && <div style={errLine}>{err}</div>}
    </div>
  );
}
