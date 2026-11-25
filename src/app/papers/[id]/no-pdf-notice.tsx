/**
 * 서지만 있는 논문 알림(2026-11-25 — 공개 PDF를 얻지 못해 본문이 없는 논문, src/papers/no-pdf.ts) — 논문 페이지 머리의 메타 줄 바로 아래 한 덩어리.
 * 읽는 순서(이 블록이 답하는 질문 "왜 본문이 없고, 어떻게 붙이나"): 머리(무엇이 없나) → 까닭과 확인한 날 → 사람이 PDF를 구할 곳(공개 PDF 주소 · DOI —
 * 자동 내려받기만 막히고 브라우저로는 열리는 일이 많다) → 올리는 칸(기존 PDF 붙이기 — attach-pdf.tsx, 올리면 까닭이 지워지고 보통 사슬이 돈다).
 * 서버 렌더(올리는 칸만 클라). 말은 src/papers/no-pdf.ts 한 벌(기관 스펙 §17.1 용어집).
 */
import { fmtDayKo } from "@/app/format-time";
import { FS, FS_BADGE, GAP } from "@/app/home/home-scale";
import {
  BIBLIO_ONLY_HEAD, OPEN_PDF_LINK_NOTE, PDF_UPLOAD_HINT, noPdfReasonLine, openPdfLinkText, type NoPdfReason,
} from "@/papers/no-pdf";
import { AttachPdf } from "./attach-pdf";

/** 주소의 호스트(링크 글자) — 못 읽으면 null(링크를 내지 않는다). */
export function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** 알림의 링크 조각(순수 — 렌더 테스트가 순서를 핀한다): 공개 PDF 주소(받지 못한 까닭일 때만 — 없다는 까닭엔 주소가 없다) · DOI. */
export function noPdfLinks(p: { reason: NoPdfReason; openAccessPdfUrl: string | null; doi: string | null }): { key: string; text: string; href: string }[] {
  const out: { key: string; text: string; href: string }[] = [];
  const host = p.reason !== "no_open_pdf" ? hostOf(p.openAccessPdfUrl) : null;
  if (host && p.openAccessPdfUrl) out.push({ key: "pdf", text: openPdfLinkText(host), href: p.openAccessPdfUrl });
  if (p.doi) out.push({ key: "doi", text: `DOI ${p.doi} ↗`, href: `https://doi.org/${p.doi}` });
  return out;
}

export function NoPdfNotice({ paperId, reason, at, openAccessPdfUrl, doi }: {
  paperId: string; reason: NoPdfReason; at: Date | null; openAccessPdfUrl: string | null; doi: string | null;
}) {
  const links = noPdfLinks({ reason, openAccessPdfUrl, doi });
  return (
    <section
      data-no-pdf=""
      style={{ marginTop: GAP.inner, border: "1px dashed var(--border)", borderRadius: 8, padding: `${GAP.inner}px ${GAP.inner * 1.5}px`, background: "var(--surface)" }}
    >
      <div style={{ fontSize: FS[0], fontWeight: 600, color: "var(--text)" }}>{BIBLIO_ONLY_HEAD}</div>
      <div style={{ fontSize: FS[0], color: "var(--muted)", marginTop: GAP.inner / 2 }}>{noPdfReasonLine(reason, at ? fmtDayKo(at) : null)}</div>
      {links.length > 0 && (
        <div style={{ fontSize: FS_BADGE, color: "var(--muted)", marginTop: GAP.inner / 2, overflowWrap: "anywhere" }}>
          {links.map((l, i) => (
            <span key={l.key}>
              {i > 0 && " · "}
              <a href={l.href} target="_blank" rel="noreferrer" style={{ color: "var(--link)" }}>{l.text}</a>
            </span>
          ))}
          {" — "}{OPEN_PDF_LINK_NOTE}
        </div>
      )}
      <AttachPdf paperId={paperId} lead={PDF_UPLOAD_HINT} bare />
    </section>
  );
}
