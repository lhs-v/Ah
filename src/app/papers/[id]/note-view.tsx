// 정리 노트 뷰(H-1 §5) — 허브 개요 탭 예약석(paper-tabs 주석: "D-2c 위키 뷰의 예약석")의 실현.
// 페이지=뷰: paper_notes.sections를 조립 렌더. H-1b(사용자 검수): 본문 글씨 확대(한눈에)·앵커 칩을
// 클릭 점프 버튼으로(NoteAnchorChips — 리더 jumpTo 재사용)·md 다이어그램/표를 위한 넓은 markdown 스타일.
// verified=false는 "미배치"(원문 대조 실패 — §4 정직 표기). KaTeX CSS는 layout 전역 로드(관례).
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import { NOTE_SECTIONS, NOTE_GROUP_LABEL, SUMMARY_KEY, getNoteSummary, noteSectionElementId, type NoteSections } from "@/notes/types";
import { noteToMarkdown } from "@/notes/to-markdown";
import { anchorSectionColor } from "@/notes/anchor-color";
import NoteAnchorChips from "./note-anchor-chips";
import NoteCopyButton from "./note-copy-button";
import { fmtYmd } from "@/app/format-time";
// 깊이 읽기 글자(2026-10-07 통일 2묶음): 본문·리드 요약 FS_READ 15/READ_LINE_H 1.7(옛 14.5/1.75·15.5/1.7), 절 라벨 FS[1] 17(옛 15.5 —
// globals.css의 md h1 17보다 작아지지 않게). 글 열 640은 globals.css `.note-view` 문단 규칙(표·코드는 그 밖으로 나가도 된다).
import { FS, FS_BADGE, FS_READ, READ_LINE_H } from "@/app/home/home-scale";

// effort는 model과 달리 null일 수 있다(도입 전 노트 = 미기록). 그 경우 자리를 통째로 비운다 —
// "미기록"을 매 노트에 찍으면 소음이고, 값이 있는 노트만 비교 대상이라는 사실이 그대로 드러난다.
export default function NoteView({ title, sections, model, effort, createdAt }: { title: string; sections: NoteSections; model: string; effort: string | null; createdAt: Date }) {
  // 가시 섹션만(na 제외)에 순번(1..N)·id·그룹을 부여 — 그룹 헤더·PDF 앵커 역점프의 단일 원천.
  // (목차는 07-24 제거 — 사용자 "개요 내 목차 링크는 없어도 괜찮다". id는 역점프가 계속 쓴다.)
  const visible = NOTE_SECTIONS.filter((s) => sections[s.key]?.status !== "na").map((s, i) => ({
    ...s,
    num: i + 1,
    id: noteSectionElementId(s.key), // scrollIntoView 대상(PDF 앵커 → 개요 역점프)
  }));
  // 리드 요약(h1-4 A): 최상단 "이게 무슨 논문인가" 블록. 구 노트(summary 신설 전)는 null → 미표시(하위호환).
  const summary = getNoteSummary(sections);
  const summaryColor = anchorSectionColor(SUMMARY_KEY);
  return (
    <div className="note-view" style={{ display: "flex", flexDirection: "column", gap: 26 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <p style={{ margin: 0, fontSize: FS_BADGE, color: "var(--muted)" }}>
          정리 노트 · {model}{effort ? ` · effort ${effort}` : ""} · {fmtYmd(createdAt)} — 인용 칩(↳)을 누르면 원문 해당 위치로 이동
        </p>
        <NoteCopyButton markdown={noteToMarkdown(title, sections)} />
      </div>
      {/* method 칩(구 H-1e J) 07-24 제거: signals.methods는 미승인 정리 노트 날것 신호라, 확정처럼 노출하면
          "판단 계층=제안→승인"(스펙 §0) 2단계 분류를 우회한다(사용자 지적). methods는 화면 칩이 아니라
          연결 제안 입력·향후 개념층으로만 흐른다. note.signals는 DB에 그대로 보존(표시만 내림). */}
      {/* 리드 요약(h1-4 A): "이게 무슨 논문인가"를 최상단에. 좌측 금색 accent 바 + 약간 큰 글씨.
          앵커 칩(_summary 키 → 금색)으로 근거 원문 점프. 구 노트는 summary=null이라 이 블록이 통째로 빠진다. */}
      {summary && (
        <div id={noteSectionElementId(SUMMARY_KEY)} style={{ borderLeft: `3px solid ${summaryColor}`, paddingLeft: 14, scrollMarginTop: 12 }}>
          <div style={{ fontSize: FS_BADGE, fontWeight: 700, color: "var(--muted)", letterSpacing: 0.4, textTransform: "uppercase", margin: "0 0 6px" }}>
            요약
            {/* D-1 Task 3: 11섹션과 동일한 정직 표기(§2) — 요약도 본문 근거가 부족하면 감춘다 대신 티를 낸다. */}
            {summary.status === "insufficient" && (
              <span style={{ marginLeft: 8, fontSize: FS_BADGE, fontWeight: 400, textTransform: "none", letterSpacing: 0, color: "var(--muted)" }}>
                (본문 근거 부족)
              </span>
            )}
          </div>
          <div style={{ fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--text)" }}>
            <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{summary.md}</ReactMarkdown>
          </div>
          <NoteAnchorChips anchors={summary.anchors} sectionKey={SUMMARY_KEY} />
        </div>
      )}
      {visible.map((s, i) => {
        const sec = sections[s.key];
        // 그룹 경계(C+D ②): 이 섹션이 새 그룹의 시작이면 위에 그룹 헤더(동기·접근·결과·평가)를 낸다.
        const isGroupStart = i === 0 || visible[i - 1].group !== s.group;
        return (
          <section key={s.key} id={s.id} style={{ scrollMarginTop: 12 }}>
            {isGroupStart && (
              <div style={{ fontSize: FS_BADGE, fontWeight: 700, color: "var(--muted)", letterSpacing: 0.4, textTransform: "uppercase", margin: "0 0 10px" }}>
                {NOTE_GROUP_LABEL[s.group]}
              </div>
            )}
            {/* 섹션 라벨은 h 태그가 아닌 div[role=heading] — globals `.note-view h1~h4`(md 내부 강등 규칙)의
                영향을 받지 않아 항상 md 내부 heading보다 크다(H-1e B 위계 역전 수정의 핵심).
                순번(C+D ①): 라벨 앞에 "N." — 가시 섹션 기준 1..N. */}
            <div role="heading" aria-level={3} style={{ fontSize: FS[1], fontWeight: 700, margin: "0 0 8px", color: "var(--text)", letterSpacing: -0.1 }}>
              <span style={{ color: "var(--muted)", fontWeight: 600, marginRight: 6 }}>{s.num}.</span>
              {s.label}
              {sec.status === "insufficient" && (
                <span style={{ marginLeft: 8, fontSize: FS_BADGE, fontWeight: 400, color: "var(--muted)" }}>(본문 근거 부족)</span>
              )}
            </div>
            {/* 본문 글씨(사용자 "한눈에" → 2묶음 읽기 글자 FS_READ 15·행간 1.7). md 표·다이어그램은 note-view 스타일(globals.css) 소관. */}
            <div style={{ fontSize: FS_READ, lineHeight: READ_LINE_H, color: "var(--text)" }}>
              <ReactMarkdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]}>{sec.md}</ReactMarkdown>
            </div>
            {/* H-1d 요구 3: 섹션 key를 넘겨 칩 색 = PDF 앵커 밑줄 색(같은 섹션색). */}
            <NoteAnchorChips anchors={sec.anchors} sectionKey={s.key} />
          </section>
        );
      })}
    </div>
  );
}
