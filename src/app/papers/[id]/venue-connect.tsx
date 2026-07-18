"use client";

// venue 수동 확정(§9, 07-18 사용자 제안) — 정본 없는 논문의 메타 줄 옆 "정본 연결".
// 기존 venues 선택 또는 신규 생성(약칭·유형) + 선택적 연도. 저장은 user 소스(우선순위 최상).
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function VenueConnect({
  paperId,
  options,
}: {
  paperId: string;
  options: { id: string; shortName: string }[];
}) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState("");
  const [newName, setNewName] = useState("");
  const [kind, setKind] = useState("conference");
  const [year, setYear] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const router = useRouter();

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = { paperId };
      if (sel) body.venueId = sel;
      else if (newName.trim()) body.create = { shortName: newName.trim(), kind };
      const y = parseInt(year, 10);
      if (Number.isInteger(y) && y > 1900 && y < 2100) body.year = y;
      const res = await fetch("/api/venues/assign", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setOpen(false);
        router.refresh();
      } else {
        const j = await res.json().catch(() => ({}));
        setErr(j?.error ?? "실패");
      }
    } catch {
      setErr("네트워크 오류"); // fetch 예외 시 busy 고착 방지(07-18 리뷰 — collect-button 관례)
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        title="이 논문의 게재처를 정본(venues)에 연결 — 사람 판단은 자동 채널이 덮지 못합니다"
        style={{ fontSize: 11, color: "var(--link)", background: "none", border: "none", cursor: "pointer", padding: 0, marginLeft: 6 }}
      >
        정본 연결
      </button>
    );
  }
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginLeft: 6, fontSize: 12 }}>
      <select value={sel} onChange={(e) => setSel(e.target.value)} style={{ fontSize: 12 }}>
        <option value="">기존 venue…</option>
        {options.map((v) => (
          <option key={v.id} value={v.id}>
            {v.shortName}
          </option>
        ))}
      </select>
      {!sel && (
        <>
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="또는 새 약칭(TMLR)"
            style={{ fontSize: 12, width: 110 }}
          />
          <select value={kind} onChange={(e) => setKind(e.target.value)} style={{ fontSize: 12 }}>
            <option value="conference">학회</option>
            <option value="journal">저널</option>
            <option value="workshop">워크숍</option>
          </select>
        </>
      )}
      <input value={year} onChange={(e) => setYear(e.target.value)} placeholder="연도" style={{ fontSize: 12, width: 44 }} />
      <button onClick={submit} disabled={busy || (!sel && !newName.trim())} style={{ fontSize: 12 }}>
        {busy ? "…" : "확정"}
      </button>
      <button onClick={() => setOpen(false)} style={{ fontSize: 12 }}>
        취소
      </button>
      {err && <span style={{ color: "#e05d5d", fontSize: 11 }}>{err}</span>}
    </span>
  );
}
