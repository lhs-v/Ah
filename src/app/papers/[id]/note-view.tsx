// 정리 노트 뷰(H-1 §5) — 허브 개요 탭 예약석(paper-tabs 주석: "D-2c 위키 뷰의 예약석")의 실현.
// 페이지=뷰: paper_notes.sections를 조립 렌더. 앵커는 인용문+p.N 표기(verified=false는 "미배치" 뱃지 —
// §4 정직 표기). 앵커→리더 페이지 점프·대조 패널은 H-2. ReactMarkdown+KaTeX는 wiki 페이지 전례.
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { NOTE_SECTIONS, type NoteSections, type NoteAnchor } from "@/notes/types";

function AnchorChips({ anchors }: { anchors: NoteAnchor[] }) {
  if (anchors.length === 0) return null;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
      {anchors.map((a, i) => (
        <span
          key={i}
          title={a.quote}
          style={{
            fontSize: 10.5, padding: "1px 8px", borderRadius: 999,
            border: `1px solid ${a.verified ? "var(--border)" : "var(--err)"}`,
            color: a.verified ? "var(--muted)" : "var(--err)",
            maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
          }}
        >
          {a.verified ? `“${a.quote.slice(0, 40)}…”${a.page != null ? ` · p.${a.page}` : ""}` : "미배치 인용"}
        </span>
      ))}
    </div>
  );
}

export default function NoteView({ sections, model, createdAt }: { sections: NoteSections; model: string; createdAt: Date }) {
  const visible = NOTE_SECTIONS.filter((s) => sections[s.key]?.status !== "na");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <p style={{ margin: 0, fontSize: 11, color: "var(--muted)" }}>
        정리 노트 · {model} · {createdAt.toISOString().slice(0, 10)} — 인용 칩에 마우스를 올리면 원문 발췌
      </p>
      {visible.map((s) => {
        const sec = sections[s.key];
        return (
          <section key={s.key}>
            <h3 style={{ fontSize: 13, fontWeight: 600, margin: "0 0 4px", color: "var(--text)" }}>
              {s.label}
              {sec.status === "insufficient" && (
                <span style={{ marginLeft: 8, fontSize: 10.5, color: "var(--muted)" }}>(본문 근거 부족)</span>
              )}
            </h3>
            <div style={{ fontSize: 13, lineHeight: 1.65 }}>
              <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>{sec.md}</ReactMarkdown>
            </div>
            <AnchorChips anchors={sec.anchors} />
          </section>
        );
      })}
    </div>
  );
}
