"use client";

/**
 * 개념 제안 흐름 카드(2026-10-04 "인박스 — 사람 판단 한곳" 스펙 §2 concept 행) — 무대 계약(stage-contract.ts)만 지킨다.
 * 구 /concepts/proposals 목록(그 화면은 2026-10-05에 지웠다)의 동작·guard 라벨을 옮기고, 한 줄에 접혀 있던 것을 펼쳤다:
 *   질문 "이 정리를 적용할까?" — 근거: 동작 · **무엇에서 → 무엇으로**(병합 "A → B에 합침" · 개명 "옛 이름 → 새 이름" · 분리 조각 목록 ·
 *   폐기 "개념에서 뺀다") · 사유(전문) · 왜 자동이 아니었나(guard — 강등된 병합·개명만) · 영향 논문 수 · 개념 페이지 링크.
 * 행동 1 적용 · 2 무시 — 기존 POST /api/concepts/proposals/[revisionId] { apply } | { dismiss }.
 * 되돌리기: 병합·개명 적용 → POST /api/concepts/[id]/revert { revisionId }(적용이 같은 원장 행을 applied로 굳힌다 — 그 행을 되감는다.
 *   경로 id는 제안 대상 개념 = 병합의 from이라 라우트의 주인 검사를 통과한다) · 분리·폐기 적용은 되돌릴 수 없다(누르기 전에 표시) ·
 *   무시 → { undismiss: true }(dismissed → proposed).
 *   계약 예외: 병합·개명 적용을 되돌리면 원장 행이 reverted가 돼 이 제안 카드는 **다시 서지 않는다**(무대 계약의 "되돌린 카드는
 *   다시 지금 카드가 된다"가 여기선 성립하지 않는다 — 다음 큐레이션 회차가 같은 정리를 다시 제안으로 낸다). 최근 결정 줄의 요약이
 *   누르기 전에 그렇게 적는다(UndoResult에는 문구 칸이 없다).
 */
import Link from "next/link";
import { withFrom } from "@/app/nav-back";
import { apiCall } from "@/app/api-call";
import type { ConceptItem } from "@/inbox/load-concept"; // 타입만(로더는 서버 모듈)
import type { ProposalAction, ProposalGuard } from "@/curate/proposals"; // 타입만
import { BAR_W, FS, FS_BADGE, GAP, TAG_RADIUS } from "@/app/home/home-scale";
import type { StageAction, StageResult, StreamCard, UndoResult } from "./stage-contract";
import { mutedLine } from "./stage-parts";

export const ACTION_LABEL: Record<ProposalAction, string> = { merge: "병합", rename: "개명", split: "분리", discard: "폐기" };

/** guard(R15) — 강등 사유의 사람이 읽는 말. 분리·폐기는 guard가 null이라 이 맵을 안 거친다(애초에 자동 후보가 아니다). */
export const GUARD_LABEL: Record<ProposalGuard, string> = {
  user_touched: "사용자가 손댄 개념이라 자동으로 하지 않고 제안으로 넘겼다",
  cwc_pair: "CWC 개념끼리라 자동으로 하지 않고 제안으로 넘겼다",
};

/** 되돌릴 수 있는 적용 — 원장 되돌리기는 병합·개명만(src/curate/revert.ts UNSUPPORTED_ACTION_ERROR). */
const REVERTIBLE: ReadonlySet<ProposalAction> = new Set(["merge", "rename"]);

const fieldLabel = { fontSize: FS_BADGE, color: "var(--muted)" } as const;
const strong = { color: "var(--text)", fontWeight: 700 } as const;
const arrow = <span style={{ color: "var(--muted)" }}> → </span>;

/** before → after 한 덩어리(스펙 §2 "무엇에서 무엇으로"). */
function BeforeAfter({ it, from }: { it: ConceptItem; from: string }) {
  const name = <span style={strong}>{it.methodName}</span>;
  const a = it.after;
  if (a.kind === "merge") {
    return (
      <p style={{ margin: 0, fontSize: FS[1] }}>
        {name}{arrow}
        {a.toName == null ? (
          <span style={{ color: "var(--muted)" }}>(흡수처를 읽을 수 없음)</span>
        ) : a.toHref ? (
          <Link href={withFrom(a.toHref, from)} style={{ ...strong, textDecoration: "none" }}>{a.toName}</Link>
        ) : (
          <span style={strong}>{a.toName}</span>
        )}
        에 합침
      </p>
    );
  }
  if (a.kind === "rename") {
    return (
      <p style={{ margin: 0, fontSize: FS[1] }}>
        {name}{arrow}
        {a.name == null ? <span style={{ color: "var(--muted)" }}>(새 이름 없음 — 적용할 수 없는 제안)</span> : <span style={strong}>{a.name}</span>}
      </p>
    );
  }
  if (a.kind === "split") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <p style={{ margin: 0, fontSize: FS[1] }}>{name}{arrow}{a.parts.length}개로 나눔</p>
        {a.parts.length === 0 ? (
          <p style={mutedLine}>조각이 비어 있다 — 적용할 수 없는 제안</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: GAP.block, fontSize: FS[0], lineHeight: 1.6 }}>
            {a.parts.map((p, i) => (
              <li key={`${i}:${p.name}`}>
                <strong>{p.name}</strong> <span style={{ color: "var(--muted)" }}>— 옮겨 갈 논문 {p.paperCount}편</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }
  return <p style={{ margin: 0, fontSize: FS[1] }}>{name}{arrow}개념에서 뺀다</p>;
}

/** 영향 논문 수 한 줄 — 동작마다 무엇이 바뀌는지. */
function impactLine(it: ConceptItem): string {
  const n = it.paperCount;
  switch (it.after.kind) {
    case "merge":
      return `연결 논문 ${n}편 — 흡수처로 옮겨 갈 논문 ${it.movedCount ?? 0}편(나머지는 흡수처에 이미 연결)`;
    case "rename":
      return `연결 논문 ${n}편 — 링크는 그대로, 이름만 바뀐다`;
    case "split": {
      const moved = it.after.parts.reduce((s, p) => s + p.paperCount, 0);
      return `연결 논문 ${n}편 — 조각으로 옮겨 갈 논문 ${moved}편${moved >= n ? "(원 개념은 카탈로그에서 내린다)" : ""}`;
    }
    case "discard":
      return `연결 논문 ${n}편의 링크가 끊긴다`;
  }
}

function ConceptEvidence({ it, from }: { it: ConceptItem; from: string }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, fontSize: FS[0], lineHeight: 1.5 }}>
      <span style={{ display: "inline-flex", alignItems: "center", gap: GAP.inner, flexWrap: "wrap" }}>
        <span
          style={{
            fontSize: FS_BADGE, borderRadius: TAG_RADIUS, padding: `0 ${GAP.inner}px`,
            border: "1px solid var(--warn-soft)", color: "var(--accent-gold)",
          }}
        >
          {ACTION_LABEL[it.action]}
        </span>
        <Link href={withFrom(it.pageHref, from)} style={{ color: "var(--link)" }}>개념 페이지 →</Link>
      </span>
      <BeforeAfter it={it} from={from} />
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner }}>
        <span style={fieldLabel}>사유</span>
        <p style={{ margin: 0, paddingLeft: GAP.inner, borderLeft: `${BAR_W}px solid var(--border)`, whiteSpace: "pre-wrap" }}>
          {it.reason ?? "(사유 없음)"}
        </p>
      </div>
      {it.guard && <p style={mutedLine}>{GUARD_LABEL[it.guard]}</p>}
      <p style={mutedLine}>{impactLine(it)}</p>
    </div>
  );
}

const short = (t: string, n = 40) => (t.length > n ? `${t.slice(0, n)}…` : t);
const proposalUrl = (it: ConceptItem) => `/api/concepts/proposals/${it.revisionId}`;

async function apply(it: ConceptItem): Promise<StageResult> {
  const r = await apiCall(proposalUrl(it), "POST", { apply: true });
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    summary: REVERTIBLE.has(it.action)
      ? `${short(it.methodName)} · ${ACTION_LABEL[it.action]} 적용 — 되돌리면 적용만 무른다(제안은 다음 큐레이션에서 다시 온다)`
      : `${short(it.methodName)} · ${ACTION_LABEL[it.action]} 적용`,
    undo: REVERTIBLE.has(it.action)
      ? async (): Promise<UndoResult> => {
          const u = await apiCall(`/api/concepts/${it.methodId}/revert`, "POST", { revisionId: it.revisionId });
          return u.ok ? { ok: true } : { ok: false, error: u.error };
        }
      : undefined,
  };
}

async function dismiss(it: ConceptItem): Promise<StageResult> {
  const r = await apiCall(proposalUrl(it), "POST", { dismiss: true });
  if (!r.ok) return { ok: false, error: r.error };
  return {
    ok: true,
    summary: `${short(it.methodName)} · ${ACTION_LABEL[it.action]} 무시`,
    undo: async (): Promise<UndoResult> => {
      const u = await apiCall(proposalUrl(it), "POST", { undismiss: true });
      return u.ok ? { ok: true } : { ok: false, error: u.error };
    },
  };
}

function actions(it: ConceptItem): StageAction[] {
  return [
    {
      label: "적용",
      title: REVERTIBLE.has(it.action)
        ? "제안대로 개념을 고친다 — 최근 결정·개념 페이지 변경 이력에서 되돌릴 수 있다(되돌려도 이 제안 카드는 다시 서지 않는다)"
        : "제안대로 개념을 고친다 — 분리·폐기는 되돌릴 수 없다",
      irreversible: !REVERTIBLE.has(it.action),
      run: () => apply(it),
    },
    { label: "무시", title: "이 제안을 치운다 — 큐레이터가 같은 제안을 다시 내지 않는다", run: () => dismiss(it) },
  ];
}

export const conceptCard: StreamCard<ConceptItem> = {
  idOf: (it) => it.revisionId, // 원장 행 — 흐름 안에서 유일, 재조회 뒤에도 같다
  label: (it) => `${short(it.methodName)} · ${ACTION_LABEL[it.action]}`,
  actions,
  Evidence: ({ item, from }) => <ConceptEvidence it={item} from={from} />,
};
