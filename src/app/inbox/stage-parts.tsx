/**
 * 인박스 공용 조각(스펙 §3) — 무대(클라)·레일(서버)·page(서버)가 같이 쓰는 표시 부품과 흐름 주소.
 * 순수 — 상태 없음, 서버 모듈 import 없음(클라 번들에 들어간다). 치수는 home-scale.ts, 색은 globals.css 변수만.
 */
import type { CSSProperties } from "react";
import Link from "next/link";
import { STREAM_META, inboxHref, type StreamKey } from "@/inbox/streams";
import { withFrom } from "@/app/nav-back";
import { BUTTON_H, BUTTON_PAD_X, CHIP_MIN_H, FS, GAP, RADIUS } from "@/app/home/home-scale";

/** 흐름 주소 — 받은 from이 있으면 이어 붙인다(레일 줄 — 흐름을 옮겨도 백링크의 복귀처를 잃지 않는다). */
export function streamHref(k: StreamKey, from: string | null): string {
  return from ? withFrom(inboxHref(k), from) : inboxHref(k);
}

/** 인박스를 나가는 곳 — 백링크(page). 받은 유효한 ?from, 없으면 홈(들어온 곳으로). */
export function exitTarget(from: string | null): string {
  return from ?? "/";
}

/** 카드 상자 — 질문 → 근거 → 행동 → "판단하면" 줄이 세로로 선다. */
export const cardFrame: CSSProperties = {
  border: "1px solid var(--border)", borderRadius: RADIUS, padding: GAP.block,
  display: "flex", flexDirection: "column", gap: GAP.inner, minWidth: 0,
};

/** 카드 질문 — 화면에서 가장 큰 글자(스펙 §3). */
export const questionStyle: CSSProperties = { margin: 0, fontSize: FS[2], fontWeight: 600, lineHeight: 1.3 };

export const mutedLine: CSSProperties = { margin: 0, fontSize: FS[0], color: "var(--muted)", lineHeight: 1.5 };

/** 카드 안 입력칸·select 한 벌(출처·수집 복구·소속 표기 카드가 같이 쓴다 — 셋에 복제돼 있던 것). */
export const field: CSSProperties = {
  height: CHIP_MIN_H, padding: `0 ${GAP.inner}px`, borderRadius: RADIUS, fontSize: FS[0], fontFamily: "inherit",
  border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text)",
};

/** 행동 버튼 — 강조(첫 행동)는 금색 테두리·굵게. */
export function actionButton(emphasized: boolean): CSSProperties {
  return {
    height: BUTTON_H, padding: `0 ${BUTTON_PAD_X}px`, borderRadius: RADIUS, fontSize: FS[0], fontFamily: "inherit",
    border: `1px solid ${emphasized ? "var(--accent-gold)" : "var(--border)"}`, background: "var(--surface)",
    color: emphasized ? "var(--accent-gold)" : "var(--text)", fontWeight: emphasized ? 600 : 400, cursor: "pointer",
    display: "inline-flex", alignItems: "center", gap: GAP.inner,
  };
}

/** ?paper=·?expand=가 가리킨 논문이 수집 복구 덱에 없을 때(처리 중 — 큐가 세우지 않는다 · 이미 끝남) 무대 위 한 줄 —
 *  그 논문이 없는 덱에 말없이 떨어지지 않게 논문 페이지로 잇는다(page.tsx above). */
export function LeadMissingLine({ paperId }: { paperId: string }) {
  return (
    <p style={mutedLine}>
      이 논문은 지금 판단할 것이 없습니다(처리 중이거나 끝남) —{" "}
      <Link href={withFrom(`/papers/${encodeURIComponent(paperId)}`, inboxHref("repair"))} style={{ color: "var(--link)" }}>
        논문 페이지 →
      </Link>
    </p>
  );
}

/** 기계 차례 줄(인용·출처 흐름 아래 — 스펙 §7) — LLM 검증 잡이 볼 차례인 수·지금 상태·마지막 회차 한 문장(문구는 src/inbox/llm-turn-text.ts
 *  llmTurnText)과 대기 목록(수가 있을 때만)·잡 관리 링크. 수가 0이어도 그린다 — "다 봤다"와 "안 돌았다"를 가른다. */
export function LlmTurnLine({ text, listHref, jobsHref }: { text: string; listHref: string | null; jobsHref: string }) {
  return (
    <p style={mutedLine}>
      {text}
      {listHref != null && <>{" · "}<Link href={listHref} style={{ color: "var(--link)" }}>대기 목록 →</Link></>}
      {" · "}<Link href={jobsHref} style={{ color: "var(--link)" }}>잡 관리 →</Link>
    </p>
  );
}

/** 기계 차례 목록(`?scope=turn` — 읽기 전용). 판단할 것이 없는 목록이라 카드·행동이 없다: 논문 제목(링크) + 무엇을 확인하려는지 한 마디. */
export function LlmTurnList({ rows, from }: { rows: readonly { key: string; paperId: string; title: string; note: string }[]; from: string }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: GAP.inner }}>
      {rows.map((r) => (
        <li key={r.key} style={{ minWidth: 0 }}>
          <Link href={withFrom(`/papers/${encodeURIComponent(r.paperId)}`, from)} style={{ fontSize: FS[0], color: "var(--link)" }}>{r.title}</Link>
          <div style={mutedLine}>{r.note}</div>
        </li>
      ))}
    </ul>
  );
}

/** 0건 흐름 — "진행할 목록 없음" + 이 흐름이 무엇인지 한 줄(스펙 H3·§3). */
export function StageEmpty({ stream }: { stream: StreamKey }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, padding: `${GAP.block}px 0` }}>
      <span style={{ fontSize: FS[1], color: "var(--muted)" }}>진행할 목록 없음</span>
      <span style={mutedLine}>{STREAM_META[stream].emptyNote}</span>
    </div>
  );
}
