/**
 * 수집 복구 흐름의 회색 기록 목록 "서재 밖 논문"(2026-11-24 · 포착 스펙 §9) — 대화에서 다룬 논문인데 Semantic Scholar가 알아봤고 arXiv 판이 없다.
 * 서재는 arXiv 논문만 들이므로 카드(할 일)가 아니라 기록이고 대기 수에 들지 않는다 — 노트 대기 줄과 같은 자리(카드 아래 회색 줄)에 접혀 선다.
 * 재료는 capture/ledger listOutsideCaptures(OUTSIDE_LIBRARY_CAPTURE — 카드 술어 UNRESOLVED_CAPTURE와 겹치지 않는다). 한 줄 = 논문 하나(S2 논문 id —
 * 같은 논문을 DOI로도 제목으로도 포착했으면 한 줄): 제목(S2) · 해 · 출처 · DOI 링크(없으면 Semantic Scholar 링크) · 공개 PDF(있을 때만) · 몇 번 포착 ·
 * 가장 늦은 포착의 이유.
 * 서버 렌더만(행동 없음 — 펼치기는 <details> 기본 동작). 문구는 outside-words.ts 한 벌(기관 스펙 §17.1 용어집).
 */
import type { OutsideCapture } from "@/capture/ledger";
import { fmtAbs } from "@/app/format-time";
import { FS, GAP } from "@/app/home/home-scale";
import { mutedLine } from "./stage-parts";
import { OUTSIDE_LIBRARY_ANCHOR, OUTSIDE_LIBRARY_NOTE, outsideCaptureCount, outsideLibraryHeading } from "./outside-words";

const link = { color: "var(--link)" } as const;

/** 한 줄의 덧말 조각 — 해 · 출처 · 서지 링크 · 공개 PDF · 포착 횟수(빈 조각은 빼고 " · "로 잇는다). 순수 — 렌더 테스트가 순서를 핀한다. */
export function outsideMetaParts(o: OutsideCapture): { key: string; text: string; href?: string }[] {
  const r = o.record;
  const parts: { key: string; text: string; href?: string }[] = [];
  if (r.year != null) parts.push({ key: "year", text: String(r.year) });
  if (r.venue) parts.push({ key: "venue", text: r.venue });
  if (r.doi) parts.push({ key: "doi", text: `DOI ${r.doi} ↗`, href: `https://doi.org/${r.doi}` });
  else if (r.s2Id) parts.push({ key: "s2", text: "Semantic Scholar ↗", href: `https://www.semanticscholar.org/paper/${encodeURIComponent(r.s2Id)}` });
  if (r.openPdfUrl) parts.push({ key: "pdf", text: "공개 PDF ↗", href: r.openPdfUrl });
  parts.push({ key: "count", text: outsideCaptureCount(o.repeats) });
  return parts;
}

export default function OutsideLibrary({ items }: { items: readonly OutsideCapture[] }) {
  if (items.length === 0) return null;
  return (
    <details id={OUTSIDE_LIBRARY_ANCHOR} style={{ minWidth: 0 }}>
      <summary style={{ ...mutedLine, cursor: "pointer" }}>{outsideLibraryHeading(items.length)}</summary>
      <div style={{ display: "flex", flexDirection: "column", gap: GAP.inner, paddingTop: GAP.inner }}>
        <p style={mutedLine}>{OUTSIDE_LIBRARY_NOTE}</p>
        <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: GAP.inner }}>
          {items.map((o) => (
            <li key={o.key} style={{ minWidth: 0 }}>
              <div style={{ fontSize: FS[0], color: "var(--muted)", lineHeight: 1.4, overflowWrap: "anywhere" }}>{o.record.title}</div>
              <div style={{ ...mutedLine, overflowWrap: "anywhere" }}>
                {outsideMetaParts(o).map((p, i) => (
                  <span key={p.key}>
                    {i > 0 && " · "}
                    {p.href ? <a href={p.href} target="_blank" rel="noreferrer" style={link}>{p.text}</a> : p.text}
                  </span>
                ))}
              </div>
              <div style={{ ...mutedLine, overflowWrap: "anywhere" }} title={`마지막 포착 ${fmtAbs(new Date(o.lastCapturedAt))}`}>이유: {o.why}</div>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
