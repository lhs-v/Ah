"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { backLabel, backLinkRedundant, backTarget, withFrom } from "@/app/nav-back";
import { NAV_TAB_HREFS } from "@/app/nav-tabs";
import { tFull } from "@/app/terms";
import OpsNextQueue from "@/app/ops-next-queue";
import { labelFromSlug } from "@/notes/label-from-slug";
import type {
  InboxPayload,
  UnmappedRow,
  UnclassifiedRow,
  EvolutionRow,
  StalledPaper,
  InboxAreaChoice,
  InboxTaskOption,
  NoteSuggestionRow,
} from "./inbox-data";

// 공용 카드 셸(reconcile 문법 계승 — border·surface 토큰).
function Card({ children }: { children: React.ReactNode }) {
  return (
    <article
      style={{
        border: "1px solid var(--border)",
        borderRadius: 8,
        padding: "0.7rem 0.8rem",
        marginBottom: 8,
        background: "var(--surface)",
      }}
    >
      {children}
    </article>
  );
}

function SectionHeader({ title, count, hint }: { title: string; count: number; hint: string }) {
  return (
    <div style={{ margin: "18px 0 8px" }}>
      <h2 style={{ fontSize: 16, margin: 0, display: "flex", alignItems: "baseline", gap: 8 }}>
        {title}
        <span style={{ fontSize: 13, color: "var(--accent-gold)", fontWeight: 600 }}>{count}</span>
      </h2>
      <p style={{ fontSize: 12, color: "var(--muted)", margin: "2px 0 0" }}>{hint}</p>
    </div>
  );
}

function InboxGroupLabel({ children }: { children: string }) {
  return (
    <div
      role="heading"
      aria-level={2}
      style={{
        margin: "22px 0 6px",
        paddingTop: 8,
        borderTop: "1px solid var(--border)",
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: "0.02em",
        color: "var(--muted)",
      }}
    >
      {children}
    </div>
  );
}

const btn = (variant: "approve" | "reject"): React.CSSProperties => ({
  fontSize: 12,
  padding: "6px 12px",
  borderRadius: 6,
  cursor: "pointer",
  minHeight: 32,
  border: variant === "approve" ? "1px solid var(--ok-border)" : "1px solid var(--border)",
  background: variant === "approve" ? "var(--ok-bg)" : "var(--bg)",
  color: variant === "approve" ? "var(--ok)" : "var(--muted)",
});

// ── ① 미매핑 태스크 행 ────────────────────────────────────────────────────
function UnmappedRowView({
  row,
  areaChoices,
  onDone,
}: {
  row: UnmappedRow;
  areaChoices: InboxAreaChoice[];
  onDone: () => void;
}) {
  const [areaId, setAreaId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const approve = async () => {
    if (!areaId) return;
    setBusy(true);
    setErr(null);
    // payload.myAreaId를 채워 승인 — 서버는 taskAreaMap upsert(source=inbox).
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approve: row.id, myAreaId: areaId }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "승인 실패");
      setBusy(false);
      return;
    }
    onDone();
  };
  const reject = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reject: row.id }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "거부 실패");
      setBusy(false);
      return;
    }
    onDone();
  };

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span style={{ fontSize: 14, color: "var(--text)", flex: "1 1 200px", minWidth: 0 }}>{row.taskName}</span>
        <select
          value={areaId}
          onChange={(e) => setAreaId(e.target.value)}
          aria-label={`${row.taskName} Area 선택`}
          style={{
            fontSize: 12,
            padding: "3px 6px",
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "var(--bg)",
            color: "var(--text)",
          }}
        >
          <option value="">Area 선택…</option>
          {areaChoices.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button onClick={approve} disabled={busy || !areaId} style={btn("approve")}>
          승인
        </button>
        <button onClick={reject} disabled={busy} style={btn("reject")}>
          거부
        </button>
      </div>
      {err && <div style={{ fontSize: 11, color: "var(--err)", marginTop: 4 }}>{err}</div>}
    </Card>
  );
}

// ── ② 미분류 논문 행 ──────────────────────────────────────────────────────
function UnclassifiedRowView({
  row,
  taskOptions,
  onDone,
}: {
  row: UnclassifiedRow;
  taskOptions: InboxTaskOption[];
  onDone: () => void;
}) {
  // 후보 태스크명 기본값 — datalist로 86종 검색 선택 가능.
  const [taskText, setTaskText] = useState<string>(row.candidateTaskName ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const resolveTaskId = (): string | null => {
    const hit = taskOptions.find((t) => t.name === taskText.trim());
    return hit?.id ?? row.candidateTaskId ?? null;
  };

  const approve = async () => {
    const taskId = resolveTaskId();
    if (!taskId) return;
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ approve: row.id, candidateTaskId: taskId }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "승인 실패");
      setBusy(false);
      return;
    }
    onDone();
  };
  const reject = async () => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reject: row.id }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "거부 실패");
      setBusy(false);
      return;
    }
    onDone();
  };

  const listId = `tasks-dl-${row.id}`;
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Link
          href={withFrom(`/papers/${row.paperId}`, "/inbox")}
          style={{ fontSize: 14, color: "var(--link)", textDecoration: "none", flex: "1 1 200px", minWidth: 0 }}
          title={row.title ?? ""}
        >
          {row.title ?? "(제목 없음)"}
        </Link>
        <input
          list={listId}
          value={taskText}
          onChange={(e) => setTaskText(e.target.value)}
          placeholder="태스크 검색…"
          aria-label={`${row.title ?? "논문"} 태스크 선택`}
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
        <datalist id={listId}>
          {taskOptions.map((t) => (
            <option key={t.id} value={t.name} />
          ))}
        </datalist>
        <button onClick={approve} disabled={busy || !resolveTaskId()} style={btn("approve")}>
          승인
        </button>
        <button onClick={reject} disabled={busy} style={btn("reject")}>
          거부
        </button>
      </div>
      {err && <div style={{ fontSize: 11, color: "var(--err)", marginTop: 4 }}>{err}</div>}
      {row.signal && (
        <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 4 }}>
          신호: {row.signal === "paper_methods" ? "메서드 기반" : "분야(fieldsOfStudy)"}
        </div>
      )}
    </Card>
  );
}

// ── ③ 진화 제안 행 ────────────────────────────────────────────────────────
function EvolutionRowView({ row, onDone }: { row: EvolutionRow; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const act = async (approve: boolean) => {
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/classify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(approve ? { approve: row.id } : { reject: row.id }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setErr(data?.error ?? "실패");
      setBusy(false);
      return;
    }
    onDone();
  };

  const label = row.kind === "split_proposal" ? "분화" : "병합";
  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: 11,
            color: row.kind === "split_proposal" ? "var(--accent-teal)" : "var(--accent-gold)",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "0 6px",
            flex: "0 0 auto",
          }}
        >
          {label}
        </span>
        <span style={{ fontSize: 13, color: "var(--text)", flex: "1 1 200px", minWidth: 0 }}>{row.reason}</span>
        <button onClick={() => act(true)} disabled={busy} style={btn("approve")}>
          승인
        </button>
        <button onClick={() => act(false)} disabled={busy} style={btn("reject")}>
          거부
        </button>
      </div>
      {err && <div style={{ fontSize: 11, color: "var(--err)", marginTop: 4 }}>{err}</div>}
    </Card>
  );
}

// ── 정리 노트 제안 카드(H-2a) — note_task_link·note_concept_link·note_benchmark_link 공용 ───────
// A-1b: 허브 "제안" 탭(paper-suggestions-tab.tsx)이 재사용하도록 export — 전역 인박스와
// 동일 카드로 파편화 0(승인/거절 액션·스타일 모두 여기 한 곳에서만 정의).
// benchmark(벤치마크 엔티티 Task 4)도 같은 카드다 — 승인/거절·교정 접이식은 kind 무관 공통이고
// (같은 /api/classify 왕복, 서버가 row.kind로 분기), kind는 라벨·문구 분기에만 쓰인다.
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

// ── ④ 재개 대기 행(needs_review·failed) ────────────────────────────────────
function StalledRowView({ paper, onDone }: { paper: StalledPaper; onDone: () => void }) {
  const [arxivId, setArxivId] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const retry = async () => {
    setBusy(true);
    setMsg(null);
    const res = await fetch(`/api/papers/${paper.id}/retry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(arxivId.trim() ? { arxivId: arxivId.trim() } : {}),
    });
    if (!res.ok) {
      setMsg("재시도 실패");
      setBusy(false);
      return;
    }
    onDone();
  };

  const upload = async (file: File) => {
    setBusy(true);
    setMsg(null);
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`/api/papers/${paper.id}/attach`, { method: "POST", body: form });
    if (!res.ok) {
      setMsg("업로드 실패(PDF만)");
      setBusy(false);
      return;
    }
    onDone();
  };

  return (
    <Card>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: 11,
            color: paper.status === "needs_review" ? "var(--accent-gold)" : "#e05d5d",
            border: "1px solid var(--border)",
            borderRadius: 8,
            padding: "0 6px",
            flex: "0 0 auto",
          }}
        >
          {paper.status === "needs_review" ? "메타 미해소" : "실패"}
        </span>
        <Link
          href={withFrom(`/papers/${paper.id}`, "/inbox")}
          style={{ fontSize: 14, color: "var(--link)", textDecoration: "none", flex: "1 1 200px", minWidth: 0 }}
          title={paper.title ?? ""}
        >
          {paper.title ?? "(제목 없음)"}
        </Link>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
        {/* needs_review: arxivId 수동 입력 후 재큐잉 / 제목 재검색 */}
        {paper.status === "needs_review" && (
          <>
            <input
              value={arxivId}
              onChange={(e) => setArxivId(e.target.value)}
              placeholder="arXiv ID (예: 2401.00001)"
              aria-label="arXiv ID 수동 입력"
              style={{
                fontSize: 12,
                padding: "3px 6px",
                borderRadius: 6,
                border: "1px solid var(--border)",
                background: "var(--bg)",
                color: "var(--text)",
                minWidth: 170,
              }}
            />
            <button onClick={retry} disabled={busy} style={btn("approve")}>
              {arxivId.trim() ? "arXiv로 재해소" : "제목 재검색"}
            </button>
          </>
        )}
        {/* failed && !pdf: PDF 업로드(기존 attach 재사용) */}
        {paper.status === "failed" && (
          <label style={{ ...btn("approve"), display: "inline-flex", alignItems: "center" }}>
            PDF 업로드
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) upload(f);
              }}
              style={{ display: "none" }}
            />
          </label>
        )}
        {msg && <span style={{ fontSize: 11, color: "var(--err)" }}>{msg}</span>}
      </div>
    </Card>
  );
}

// ── 통합 클라이언트 ────────────────────────────────────────────────────────
export default function InboxClient({ initial, filteredPaperId }: { initial: InboxPayload; filteredPaperId?: string | null }) {
  // W2-1(?from= 규약): 발신처(홈·상태 등)로 1단계 복귀 — 무효/부재면 홈 폴백(기존 정적 백링크 유지).
  //   마운트 후 window 1회 시딩(graph3 ?h= 패턴) — useSearchParams의 Suspense 경계 요구 회피.
  const [back, setBack] = useState("/");
  useEffect(() => {
    setBack(backTarget(new URLSearchParams(window.location.search).get("from"), "/"));
  }, []);
  const [unmapped, setUnmapped] = useState(initial.unmapped);
  const [unclassified, setUnclassified] = useState(initial.unclassified);
  const [evolution, setEvolution] = useState(initial.evolution);
  const [stalled, setStalled] = useState(initial.stalled);
  const [noteTaskLinks, setNoteTaskLinks] = useState(initial.noteTaskLinks);
  const [noteConceptLinks, setNoteConceptLinks] = useState(initial.noteConceptLinks);
  const [noteBenchmarkLinks, setNoteBenchmarkLinks] = useState(initial.noteBenchmarkLinks);

  const empty =
    unmapped.length === 0 &&
    unclassified.length === 0 &&
    evolution.length === 0 &&
    stalled.length === 0 &&
    noteTaskLinks.length === 0 &&
    noteConceptLinks.length === 0 &&
    noteBenchmarkLinks.length === 0;

  // P2 개인 루프: 그룹 라벨은 그룹당 1회만 뜬다 — 그래서 섹션을 그룹 순서대로 모아 둔다
  //   (운영: 미매핑·진화 제안·재개 대기 / 개인: 미분류 논문·정리 노트 제안).
  //   각 그룹 안의 상대 순서는 기존 그대로라 옮겨간 것은 그룹 경계뿐이다.
  //   ?paper= 필터에선 미매핑·진화 제안이 비지만 **재개 대기는 논문 단위라 살아남는다**
  //   (filterInboxPayloadForPaper가 stalled를 id === paperId로 남긴다) — 그래서 운영 라벨은
  //   "그 논문이 재개 대기일 때만" 뜬다. 그룹이 통째로 비면 라벨도 생략(빈 제목 금지).
  const opsAny = unmapped.length > 0 || evolution.length > 0 || stalled.length > 0;
  const personalAny =
    unclassified.length > 0 ||
    noteTaskLinks.length > 0 ||
    noteConceptLinks.length > 0 ||
    noteBenchmarkLinks.length > 0;

  return (
    <main style={{ maxWidth: 820, margin: "0 auto", padding: "1rem" }}>
      {/* G-3 3라운드(사용자 "Inbox에 ← Home이 남아있네"): 전역 nav가 보이는 화면이라 규약 2를
          백링크에도 — nav 탭 맨 경로 복귀(← Home 등)는 순수 중복이라 숨김, 컨텍스트 실린 복귀만 생존. */}
      {!backLinkRedundant(back, NAV_TAB_HREFS) && (
        <p style={{ fontSize: 13, marginTop: 0 }}>
          <Link href={back} style={{ color: "var(--link)" }}>{backLabel(back)}</Link>
        </p>
      )}
      {/* G-3 용어: h1=tFull(영어 Base + 한국어 부가, terms.ts 단일 원천). */}
      <h1 style={{ marginTop: 0, marginBottom: 4 }}>{tFull("inbox")}</h1>
      <p style={{ fontSize: 13, color: "var(--muted)", marginTop: 0 }}>
        {filteredPaperId
          ? "이 논문과 관련된 분류·정리 작업만 보여줍니다. 처리한 항목은 즉시 사라집니다."
          : "미매핑 태스크·미분류 논문·Area 진화 제안·재개 대기를 한곳에서 처리합니다. 처리한 항목은 즉시 사라집니다."}
        {/* 필터 해제 — ?from은 그대로 안고 간다(허브에서 왔으면 허브로 돌아갈 수 있게). */}
        {filteredPaperId && (
          <>
            {" "}
            <Link href={withFrom("/inbox", back)} style={{ color: "var(--link)" }}>
              전체 인박스 보기 →
            </Link>
          </>
        )}
      </p>

      {empty && (
        // W2-2: 빈 덱 → 잔량 있는 다음 대기열로 순환(전부 0이면 "← 운영 상태로"만).
        <p style={{ color: "var(--muted)", marginTop: 24 }}>
          처리할 항목이 없습니다 — 모두 처리했습니다. <OpsNextQueue currentHref="/inbox" />
        </p>
      )}

      {opsAny && <InboxGroupLabel>운영·코퍼스 처리</InboxGroupLabel>}

      {unmapped.length > 0 && (
        <>
          <SectionHeader
            title="미매핑 태스크"
            count={unmapped.length}
            hint={
              "시드 룰이 Area를 못 정한 태스크입니다. 합리적인 Area를 골라 승인하세요." +
              (initial.unmappedHiddenOrphans > 0
                ? ` (코퍼스에서 쓰이는 것만 — 고아 ${initial.unmappedHiddenOrphans}건 숨김)`
                : "")
            }
          />
          {unmapped.map((r) => (
            <UnmappedRowView
              key={r.id}
              row={r}
              areaChoices={initial.areaChoices}
              onDone={() => setUnmapped((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}

      {evolution.length > 0 && (
        <>
          <SectionHeader
            title="진화 제안"
            count={evolution.length}
            hint="과밀 Area 분화·위축 Area 병합 제안입니다. 승인하면 즉시 지도에 반영됩니다."
          />
          {evolution.map((r) => (
            <EvolutionRowView
              key={r.id}
              row={r}
              onDone={() => setEvolution((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}

      {stalled.length > 0 && (
        <>
          <SectionHeader
            title="재개 대기"
            count={stalled.length}
            hint="메타 해소에 실패했거나 본문이 없는 논문입니다. arXiv ID를 넣거나 PDF를 올려 재개하세요."
          />
          {stalled.map((p) => (
            <StalledRowView
              key={p.id}
              paper={p}
              onDone={() => setStalled((xs) => xs.filter((x) => x.id !== p.id))}
            />
          ))}
        </>
      )}

      {personalAny && <InboxGroupLabel>개인 연구 작업</InboxGroupLabel>}

      {unclassified.length > 0 && (
        <>
          <SectionHeader
            title="미분류 논문"
            count={unclassified.length}
            hint="태스크가 아직 붙지 않은 논문입니다. 후보를 확인하거나 태스크를 검색해 승인하세요."
          />
          {unclassified.map((r) => (
            <UnclassifiedRowView
              key={r.id}
              row={r}
              taskOptions={initial.taskOptions}
              onDone={() => setUnclassified((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}

      {(noteTaskLinks.length > 0 || noteConceptLinks.length > 0 || noteBenchmarkLinks.length > 0) && (
        <>
          <SectionHeader
            title="정리 노트 제안"
            count={noteTaskLinks.length + noteConceptLinks.length + noteBenchmarkLinks.length}
            hint="논문 정리 노트에서 추출한 태스크·개념·벤치마크 연결 제안입니다. 근거 인용을 확인하고 승인·거절하세요."
          />
          {noteTaskLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="task"
              onDone={() => setNoteTaskLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
          {noteConceptLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="concept"
              onDone={() => setNoteConceptLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
          {/* 벤치마크 카드(벤치마크 엔티티 Task 4) — 개념 카드와 같은 문법·같은 API 왕복(서버가 kind 분기) */}
          {noteBenchmarkLinks.map((r) => (
            <NoteSuggestionCard
              key={r.id}
              row={r}
              kind="benchmark"
              onDone={() => setNoteBenchmarkLinks((xs) => xs.filter((x) => x.id !== r.id))}
            />
          ))}
        </>
      )}

    </main>
  );
}
